/**
 * paf-parser.js — Zero-dependency PAF (Pairwise mApping Format) parser.
 *
 * PAF is the tab-delimited mapping format of minimap2/miniasm:
 *   https://github.com/lh3/miniasm/blob/master/PAF.md
 *
 * For the second-assembly track of the genome (Reads) view, the PAF is made by
 * aligning assembly B to the open reference A:
 *   minimap2 -cx asm5 -c --cs --eqx A.fa B.fa > B_to_A.paf
 * In that file the QUERY is assembly B and the TARGET is reference A (the same
 * order minimap2 takes its inputs on the command line). Column pairs used here:
 *   1-5   qName, qLen, qStart, qEnd (0-based BED-like, forward query strand),
 *         relative strand '+'/'-'.
 *   6-9   tName, tLen, tStart, tEnd (0-based, always on the target's forward
 *         strand — a minus-strand row swaps orientation, never coordinates).
 *   10-12 number of residue matches, alignment block length, MAPQ (0-255, 255 missing).
 * Optional tags read: tp (P primary / S secondary / I,i inversion), cg (CIGAR),
 * cs (difference string, ':' run / '=' bases / '*xy' substitution /
 * '+seq' insertion to the reference / '-seq' deletion from the reference /
 * '~n' intron), de and dv (per-base divergence), NM, MD, AS, ms, s1, s2.
 *
 * Absent sequence on either side has no PAF rows at all: on the reference axis
 * it is simply the stretches no block covers, and no parser can say more.
 *
 * No npm dependencies. No build step.
 */

// ── Column parsing ──────────────────────────────────────────────────────────

/**
 * Parse PAF text into blocks. Malformed lines are skipped with a reason, never
 * guessed at. Returns:
 *   { blocks, byTarget: Map(tName -> blocks sorted by tStart),
 *     targets: Map(tName -> tLen), queries: Map(qName -> qLen),
 *     skipped: [{ line: <1-based>, reason }] }
 * Block fields: the 12 columns as named plus `tags` (Map tag -> { type, value }),
 * `identity` (matches/blockLen, 0-1), `inv` (tp of I/i), and, when present,
 * `cigar` ([{ len, op }]) and `cs` (parsed ops, same field names as parseCs).
 */
function parsePAF(text) {
    const lines = String(text).split(/\r?\n/), blocks = [], skipped = [];
    const byTarget = new Map(), targets = new Map(), queries = new Map();
    for (let n = 0; n < lines.length; n++) {
        const line = lines[n];
        if (!line || line.startsWith('#')) continue;
        const bad = reason => skipped.push({ line: n + 1, reason });
        const f = line.split('\t');
        if (f.length < 12) { bad('has ' + f.length + ' of the 12 columns'); continue; }
        // tags may contain colons; the columns before them never do
        const num = (s, name) => { const v = Number(s); return Number.isFinite(v) && v >= 0 ? Math.round(v) : null; };
        const qLen = num(f[1]), qStart = num(f[2]), qEnd = num(f[3]),
              tLen = num(f[6]), tStart = num(f[7]), tEnd = num(f[8]),
              matches = num(f[9]), blockLen = num(f[10]), mapq = num(f[11]);
        if (qLen === null || qStart === null || qEnd === null || tLen === null || tStart === null || tEnd === null || matches === null || blockLen === null) { bad('a numeric column is not a number'); continue; }
        if (mapq === null || mapq > 255) { bad('MAPQ is not 0-255: "' + f[11] + '"'); continue; }
        if (qEnd <= qStart || tEnd <= tStart) { bad('an end column is not above its start: q ' + qStart + '-' + qEnd + ', t ' + tStart + '-' + tEnd); continue; }
        if (f[4] !== '+' && f[4] !== '-') { bad('strand is not + or -: "' + f[4] + '"'); continue; }
        const tags = new Map(), rawTags = [];
        for (let i = 12; i < f.length; i++) {
            const m = /^(\S+?):([i f a Z H B])\b:?/; // tag:type: — the value ends at the field end
            const parts = f[i].split(':');
            if (parts.length < 3) { bad('tag "' + f[i] + '" is not tag:type:value'); continue; }
            const [tag, type] = [parts[0], parts[1]];
            const value = parts.slice(2).join(':');
            let typed = value;
            if (type === 'i') { const v = Number(value); typed = Number.isFinite(v) ? Math.round(v) : value; }
            else if (type === 'f') { const v = Number(value); typed = Number.isFinite(v) ? v : value; }
            else if (type === 'B') { const b = value.split(','); typed = { sub: b[0], array: b.slice(1).map(Number) }; }
            tags.set(tag, { type, value: typed });
            rawTags.push(tag);
        }
        const b = {
            qName: f[0], qLen, qStart, qEnd, strand: f[4],
            tName: f[5], tLen, tStart, tEnd, matches, blockLen, mapq,
            tags, identity: blockLen ? matches / blockLen : 1,
            inv: (tags.get('tp') && /^[Ii]$/.test(String(tags.get('tp').value))) || false,
        };
        const cg = tags.get('cg'), cs = tags.get('cs');
        if (cg) {
            b.cigar = parseCigarText(cg.value);
            if (!b.cigar) bad('the cg tag is not a CIGAR: "' + cg.value.slice(0, 60) + '"');
        }
        if (cs) {
            b.cs = parseCs(cs.value);
            if (!b.cs) bad('the cs tag does not parse: "' + cs.value.slice(0, 60) + '"');
        }
        blocks.push(b);
        if (!targets.has(b.tName)) targets.set(b.tName, tLen);
        if (!queries.has(b.qName)) queries.set(b.qName, qLen);
    }
    for (const [name, list] of byTargetIterable(byTarget, blocks)) byTarget.set(name, list);
    return { blocks, byTarget, targets, queries, skipped };
}

// group the blocks by target and sort each list by tStart (the axis the viewer reads)
function byTargetIterable(byTarget, blocks) {
    const groups = new Map();
    for (const b of blocks) {
        if (!groups.has(b.tName)) groups.set(b.tName, []);
        groups.get(b.tName).push(b);
    }
    for (const list of groups.values()) list.sort((x, y) => x.tStart - y.tStart || x.tEnd - y.tEnd);
    return groups;
}

// ── Tag parsing ─────────────────────────────────────────────────────────────

/**
 * The cg tag: a plain-text CIGAR, e.g. "30M2I28M". Returns [{ len, op }] with
 * ops from 'MIDNSHP=X', or null when the string contains anything else.
 */
function parseCigarText(s) {
    const str = String(s || ''), ops = [];
    for (let i = 0; i < str.length;) {
        let n = 0, digits = 0;
        while (i < str.length && str[i] >= '0' && str[i] <= '9') { n = n * 10 + (str.charCodeAt(i) - 48); i++; digits++; }
        if (!digits) return null;
        const op = str[i++];
        if ('MIDNSHP=X'.indexOf(op) < 0 || !n) return null;
        ops.push({ len: n, op });
    }
    return ops.length ? ops : null;
}

/**
 * The cs tag: minimap2's difference string. Returns [{ op, len, ref, qry }] or
 * null. Ops:
 *   ':n'   n identical bases            (short form)
 *   '=SEQ' identically aligned SEQ       (long form)
 *   '*xy'  substitution, ref base x -> query base y
 *   '+SEQ' insertion to the reference = query bases SEQ present, ref absent
 *   '-SEQ' deletion from the reference = ref bases SEQ present, query absent
 *   '~n'   intron of length n (skipped on the target)
 */
function parseCs(s) {
    const str = String(s || ''), ops = [];
    for (let i = 0; i < str.length;) {
        const c = str[i];
        let len = 0, seq = '';
        if (c === ':') {
            i++;
            while (i < str.length && str[i] >= '0' && str[i] <= '9') { len = len * 10 + (str.charCodeAt(i) - 48); i++; }
            if (!len) return null;
            ops.push({ op: ':', len });
        } else if (c === '=' || c === '+' || c === '-') {
            i++;
            while (i < str.length && /[ACGTNacgtn]/.test(str[i])) { seq += str[i++].toUpperCase(); }
            if (!seq) return null;
            ops.push({ op: c, len: seq.length, ref: c === '-' ? seq : null, qry: c === '-' ? null : seq });
        } else if (c === '~') {
            i++;
            let post = '';
            while (i < str.length && /[a-z]/.test(str[i])) { post += str[i++]; }   // splice signal, e.g. gt, ag: allowed, not read
            while (i < str.length && str[i] >= '0' && str[i] <= '9') { len = len * 10 + (str.charCodeAt(i) - 48); i++; }
            if (!len) return null;
            ops.push({ op: '~', len });
        } else if (c === '*') {
            const ref = str[i + 1], qry = str[i + 2];
            i += 3;
            if (!ref || !qry || /[ACGTNacgtn]/.test(ref) === false) return null;
            ops.push({ op: '*', len: 1, ref: ref.toUpperCase(), qry: qry.toUpperCase() });
        } else return null;
    }
    return ops.length ? ops : null;
}

// ── Mapping between the two genomes ─────────────────────────────────────────

/**
 * Where does forward-strand B position bPos of contig bContig sit on reference A?
 * Returns { hit: false } when no block covers it, else
 *   { hit: true, block, tName, tPos, approx }:
 *     block  the PAF row used,
 *     tPos   0-based position on A ('approx' false: exact through the CIGAR or
 *            cs ops; an inserted query position maps to the target base it
 *            precedes; true: linear within the block, when the file has no
 *            cg/cs for that block).
 * Blocks carrying the position compete: primary (tp:P) first, then higher MAPQ,
 * then the longer alignment. `others` lists the remaining blocks covering it,
 * so the caller can say a position is repeat-placed.
 */
function mapBtoA(paf, bContig, bPos) {
    const covering = paf.blocks.filter(b => b.qName === bContig && bPos >= b.qStart && bPos < b.qEnd);
    if (!covering.length) return { hit: false };
    const rank = b => (b.tags.get('tp') && String(b.tags.get('tp').value) === 'P' ? 2 : 0) + b.mapq / 1000 + b.blockLen / 1e9;
    covering.sort((x, y) => rank(y) - rank(x));
    const block = covering[0], others = covering.slice(1);
    const walk = block.cigar || (block.cs ? csToCigar(block.cs) : null);
    const span = block.strand === '+' ? walkQueryForward : walkQueryReverse;
    if (walk) {
        const r = span(walk, block, bPos);
        if (r) return { hit: true, block, others, tName: block.tName, tPos: r.tPos, approx: false };
    }
    // no CIGAR: linear inside the block (indel positions drift; blocks without
    // cg/cs are short compared to a window, and this path says so with 'approx')
    const qf = block.strand === '+' ? bPos - block.qStart : block.qEnd - 1 - bPos;
    const tPos = Math.round(block.tStart + qf * (block.tEnd - block.tStart) / (block.qEnd - block.qStart));
    return { hit: true, block, others, tName: block.tName, tPos: Math.max(block.tStart, Math.min(block.tEnd - 1, tPos)), approx: true };
}

// cs ops carry the query bases, so they place insertions exactly like a CIGAR
function csToCigar(csOps) {
    const ops = [];
    for (const o of csOps) {
        if (o.op === ':' || o.op === '=') ops.push({ len: o.len, op: 'M' });
        else if (o.op === '*') ops.push({ len: 1, op: 'X' });
        else if (o.op === '+') ops.push({ len: o.len, op: 'I' });
        else if (o.op === '-') ops.push({ len: o.len, op: 'D' });
        else if (o.op === '~') ops.push({ len: o.len, op: 'N' });
    }
    return ops;
}

// plus strand: query and target advance together through M/=/X, I eats query only, D/N target only
function walkQueryForward(walk, block, bPos) {
    let q = block.qStart, t = block.tStart;
    for (const op of walk) {
        const eats = 'M=X'.includes(op.op) ? op.len : 0;
        if (bPos < q + (op.op === 'I' ? op.len : eats) && bPos >= q) {
            if (op.op === 'M' || op.op === '=' || op.op === 'X') return { tPos: t + (bPos - q) };
            return { tPos: t };                                   // inside an insertion: the target base before it
        }
        if (op.op === 'I') q += op.len;
        else if (op.op === 'M' || op.op === '=' || op.op === 'X') { q += op.len; t += op.len; }
        else if (op.op === 'D' || op.op === 'N') t += op.len;
        else return null;                                         // H, P, S: not placed by PAF
    }
    return null;
}

// minus strand: the walker counts reverse-complemented query bases from 0; a
// forward-strand position bPos is rc position (qEnd-1-bPos)
function walkQueryReverse(walk, block, bPos) {
    const rc0 = block.qEnd - 1 - bPos;
    let r = 0, t = block.tStart;
    for (const op of walk) {
        const eats = 'M=X'.includes(op.op) ? op.len : 0;
        if (rc0 < r + (op.op === 'I' ? op.len : eats) && rc0 >= r) {
            if (op.op === 'M' || op.op === '=' || op.op === 'X') return { tPos: t + (rc0 - r) };
            return { tPos: t };
        }
        if (op.op === 'I') r += op.len;
        else if (op.op === 'M' || op.op === '=' || op.op === 'X') { r += op.len; t += op.len; }
        else if (op.op === 'D' || op.op === 'N') t += op.len;
        else return null;
    }
    return null;
}

// ── Export ──────────────────────────────────────────────────────────────────

const _pafParserApi = { parsePAF, parseCs, parseCigarText, mapBtoA, csToCigar };
if (typeof window !== 'undefined') window.PafParser = _pafParserApi;
if (typeof module !== 'undefined' && module.exports) module.exports = _pafParserApi;
