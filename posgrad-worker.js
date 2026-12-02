'use strict';
// ============================================================
//  posgrad-worker.js - position-in-consensus gradient (Display > Gradient)
//
//  For every row, find ALL local matches of one consensus (a satellite monomer or a SINE) on
//  both strands, and give every matched residue its position in the consensus (1..N, counted on
//  the consensus strand). The main script colours residues by that number.
//
//  Method (own code, MIT; the idea comes from the owner's 2022 forJalView.sh, which used
//  ssearch36 + mafft per hit):
//   - Affine-gap Smith-Waterman (Gotoh), consensus x row, both strands (the minus strand aligns
//     the reverse complement of the consensus to the row; its query index i maps back to
//     consensus position N - i + 1).
//   - All hits, in rounds: one DP pass per free stretch of the row; every column peak of the best
//     ending score is a candidate; candidates are traced back and taken best score first; a
//     candidate that touches a residue already taken by a better hit is dropped in this round.
//     The next round aligns again only inside the stretches still free (taken residues are
//     walls), so a weaker monomer next to a strong one is found by itself. Rounds stop when a
//     round takes nothing.
//   - A hit is kept when it covers >= minLen row residues at >= minId % identity (identity =
//     identical pairs / alignment columns, gaps included). Defaults 40 and 70, the thresholds of
//     forJalView.sh. It must also score >= minScore (default 40, owner approved 2026-12-02):
//     calibrated on 1 Mb of random sequence per consensus length, the false hits that pass 70 %/40 nt
//     scored at most 30 (consensus 100 nt), 29 (250 nt), 36 (1000 nt; 13 hits per Mb); in the owner's
//     snake satellite alignments every hit the 2022 forJalView.sh run also found scores >= 44.
//   - Residues of the row that sit opposite a gap in the consensus (insertions) get no position:
//     stored as -(the consensus position aligned just before them in row order), so the tooltip
//     can say where they sit, and drawn without colour (as in 2022: position 0).
//   - IUPAC: a consensus R matches A or G (bit masks intersect); N on either side scores 0.
//
//  Message in:  { type:'run', jobId, consensus, minId, minLen, seqs:[{key, seq}] } (seq ungapped)
//  Messages out: { type:'progress', jobId, done, total }
//                { type:'result', jobId, key, pos:Int16Array, hit:Uint16Array, hits:[...] } per seq
//                { type:'done', jobId }
// ============================================================

const PG_MATCH = 2, PG_MISMATCH = -2, PG_GAP_OPEN = 6, PG_GAP_EXT = 3;   // gap of k residues costs 6 + 3k
const PG_MIN_SCORE = 16;          // a candidate must score at least this before the length/identity test
const PG_MAX_CELLS = 4000000;     // one DP window: consensus length x window length (traceback bytes)
const PG_MAX_ROUNDS = 25;
// Consensus limit (audit fixes v359, owner 2026-12-02): at most 5000 nt. Positions are stored as Int16Array
// (range -32768..32767); a position is at most 5000 and an insertion is stored as -(position), so 5000 < 32767 is safe.
// Longer consensuses (a whole element, not a monomer) are refused by the page and, here, give no hits instead of
// allocating consensus x window traceback bytes.
const PG_MAX_CONS = 5000;

// Thresholds from a message or a form: a typed 0 clamps to the lowest allowed value (Min identity 1, Min length 5,
// Min score 0); only a missing or non-numeric value falls back to the default (70, 40, 40).
function pgNormParams(d) {
    const num = (v, def, lo, hi) => { if (v === undefined || v === null || v === '') return def; const x = Math.round(+v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : def; };
    return { minId: num(d && d.minId, 70, 1, 100), minLen: num(d && d.minLen, 40, 5, 1e9), minScore: num(d && d.minScore, 40, 0, 1e9) };
}

const PG_MASK = new Uint8Array(128);
(function () {
    const m = { A: 1, C: 2, G: 4, T: 8, U: 8, R: 5, Y: 10, S: 6, W: 9, K: 12, M: 3, B: 14, D: 13, H: 11, V: 7, N: 15 };
    for (const k in m) { PG_MASK[k.charCodeAt(0)] = m[k]; PG_MASK[k.toLowerCase().charCodeAt(0)] = m[k]; }
})();
const PG_COMP = { A: 'T', C: 'G', G: 'C', T: 'A', U: 'A', R: 'Y', Y: 'R', S: 'S', W: 'W', K: 'M', M: 'K', B: 'V', V: 'B', D: 'H', H: 'D', N: 'N' };

function pgEncode(s) {
    const a = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a[i] = c < 128 ? PG_MASK[c] : 0; }
    return a;
}
function pgRevComp(s) {
    let o = '';
    for (let i = s.length - 1; i >= 0; i--) o += PG_COMP[s[i].toUpperCase()] || 'N';
    return o;
}

// One DP pass of q (consensus, length m) against s[from..to). Returns candidate hits (traced back)
// at the column peaks of the best M score. Each hit: { score, sFrom, sTo (row residues, 0-based,
// end exclusive), pairs: Int32Array of [qi or -1, sj or -1] (0-based), ident, cols }.
function pgScanWindow(q, s, from, to) {
    const m = q.length, n = to - from;
    if (m === 0 || n <= 0) return [];
    const W = n + 1;
    const tb = new Uint8Array((m + 1) * W);
    let Mprev = new Int32Array(W), Mcur = new Int32Array(W);
    const NEG = -100000000;
    let Xprev = new Int32Array(W).fill(NEG), Xcur = new Int32Array(W);
    let Yprev = new Int32Array(W).fill(NEG), Ycur = new Int32Array(W);
    const best = new Int32Array(W), bestI = new Int32Array(W);
    const go = PG_GAP_OPEN + PG_GAP_EXT, ge = PG_GAP_EXT;
    for (let i = 1; i <= m; i++) {
        const qc = q[i - 1], rb = i * W;
        Mcur[0] = 0; Xcur[0] = NEG; Ycur[0] = NEG;
        let Y = NEG;
        for (let j = 1; j <= n; j++) {
            const sc = s[from + j - 1];
            // X: gap in the row (consumes a consensus residue): from the cell above
            const xo = Mprev[j] - go, xe = Xprev[j] - ge;
            let t = 0, X;
            if (xe > xo) { X = xe; t |= 4; } else X = xo;
            // Y: gap in the consensus (consumes a row residue): from the cell to the left
            const yo = Mcur[j - 1] - go, ye = Y - ge;
            if (ye > yo) { Y = ye; t |= 8; } else Y = yo;
            // M: an aligned pair after the best of the three states on the diagonal (or a restart)
            const sub = (qc === 0 || sc === 0) ? PG_MISMATCH : (qc === 15 || sc === 15) ? 0 : (qc & sc) ? PG_MATCH : PG_MISMATCH;
            let p = Mprev[j - 1], d = 1;
            if (Xprev[j - 1] > p) { p = Xprev[j - 1]; d = 2; }
            if (Yprev[j - 1] > p) { p = Yprev[j - 1]; d = 3; }
            let M = p + sub;
            if (p <= 0 || M <= 0) { M = sub > 0 ? sub : 0; d = 0; }
            Mcur[j] = M; Xcur[j] = X; Ycur[j] = Y;
            tb[rb + j] = t | d;
            if (M > best[j]) { best[j] = M; bestI[j] = i; }
        }
        let tmp = Mprev; Mprev = Mcur; Mcur = tmp;
        tmp = Xprev; Xprev = Xcur; Xcur = tmp;
        tmp = Yprev; Yprev = Ycur; Ycur = tmp;
    }
    // column peaks
    const out = [];
    for (let j = 1; j <= n; j++) {
        const v = best[j];
        if (v < PG_MIN_SCORE) continue;
        if (j > 1 && best[j - 1] >= v) continue;
        if (j < n && best[j + 1] > v) continue;
        out.push(pgTrace(tb, W, bestI[j], j, v, q, s, from));
    }
    return out;
}
function pgTrace(tb, W, i, j, score, q, s, from) {
    const pairs = [];
    let state = 1, ident = 0, cols = 0;
    while (i > 0 && j > 0) {
        const t = tb[i * W + j];
        if (state === 1) {
            pairs.push(i - 1, from + j - 1); cols++;
            const qc = q[i - 1], sc = s[from + j - 1];
            if (qc !== 0 && sc !== 0 && qc !== 15 && sc !== 15 && (qc & sc)) ident++;
            const d = t & 3;
            if (d === 0) break;
            state = d; i--; j--;
        } else if (state === 2) {
            pairs.push(i - 1, -1); cols++;
            state = (t & 4) ? 2 : 1; i--;
        } else {
            pairs.push(-1, from + j - 1); cols++;
            state = (t & 8) ? 3 : 1; j--;
        }
    }
    // pairs were pushed end -> start; reverse into start -> end order
    const Pall = new Int32Array(pairs.length);
    for (let k = 0, L = pairs.length; k < L; k += 2) { Pall[L - 2 - k] = pairs[k]; Pall[L - 1 - k] = pairs[k + 1]; }
    // Trim the tail to the highest running score. A column peak further right than the true end of a
    // match is the same path carried on through non-matching residues with a falling (still positive)
    // score; a local alignment never ends on a stretch that lowers its score. Without this a match just
    // under Min length was padded with non-homologous residues until it passed (owner approved fix
    // 2026-12-02; GLM adversarial test t10/t13/t19).
    let run = 0, bestRun = 0, bestEnd = 0, prevGap = 0;   // prevGap: 0 none, 2 gap in row, 3 gap in consensus
    for (let k = 0; k < Pall.length; k += 2) {
        const qi = Pall[k], sj = Pall[k + 1];
        if (qi >= 0 && sj >= 0) {
            const qc = q[qi], sc = s[sj];
            run += (qc === 0 || sc === 0) ? PG_MISMATCH : (qc === 15 || sc === 15) ? 0 : (qc & sc) ? PG_MATCH : PG_MISMATCH;
            prevGap = 0;
        } else {
            const g = qi >= 0 ? 2 : 3;
            run -= (prevGap === g) ? PG_GAP_EXT : PG_GAP_OPEN + PG_GAP_EXT;
            prevGap = g;
        }
        if (run > bestRun) { bestRun = run; bestEnd = k + 2; }
    }
    const P = bestEnd < Pall.length ? Pall.slice(0, bestEnd) : Pall;
    if (P !== Pall) {
        ident = 0; cols = P.length >> 1;
        for (let k = 0; k < P.length; k += 2) {
            const qi = P[k], sj = P[k + 1];
            if (qi >= 0 && sj >= 0) { const qc = q[qi], sc = s[sj]; if (qc !== 0 && sc !== 0 && qc !== 15 && sc !== 15 && (qc & sc)) ident++; }
        }
        score = bestRun;
    }
    let sFrom = -1, sTo = -1;
    for (let k = 1; k < P.length; k += 2) if (P[k] >= 0) { if (sFrom < 0) sFrom = P[k]; sTo = P[k] + 1; }
    return { score, sFrom, sTo, pairs: P, ident, cols };
}

// All hits of the consensus in one row. seqStr: ungapped row. Returns { pos, hit, hits }.
function pgFindAll(consensus, seqStr, minId, minLen, minScore = 0) {
    const n = seqStr.length, m = consensus.length;
    const pos = new Int16Array(n), hitOf = new Uint16Array(n);
    const hits = [];
    if (!n || !m || m > PG_MAX_CONS) return { pos, hit: hitOf, hits };
    const s = pgEncode(seqStr);
    const strands = [{ q: pgEncode(consensus), strand: '+' }, { q: pgEncode(pgRevComp(consensus)), strand: '-' }];
    const taken = new Uint8Array(n);
    const winLen = Math.max(4 * m, Math.floor(PG_MAX_CELLS / Math.max(1, m)));
    const overlap = Math.min(winLen >> 1, 2 * m + 20);
    for (let round = 0; round < PG_MAX_ROUNDS; round++) {
        const cands = [];
        // free stretches long enough to hold a hit
        let a = 0;
        while (a < n) {
            while (a < n && taken[a]) a++;
            let b = a;
            while (b < n && !taken[b]) b++;
            if (b - a >= minLen) {
                for (let w = a; w < b; w += winLen - overlap) {
                    const e = Math.min(b, w + winLen);
                    for (const st of strands) {
                        for (const c of pgScanWindow(st.q, s, w, e)) { c.strand = st.strand; cands.push(c); }
                    }
                    if (e >= b) break;
                }
            }
            a = b;
        }
        cands.sort((x, y) => y.score - x.score || x.sFrom - y.sFrom);
        let took = 0;
        for (const c of cands) {
            const len = c.sTo - c.sFrom;
            if (len < minLen || c.score < minScore || c.ident * 100 < minId * c.cols) continue;
            let clash = false;
            for (let k = c.sFrom; k < c.sTo; k++) if (taken[k]) { clash = true; break; }
            if (clash) continue;
            for (let k = c.sFrom; k < c.sTo; k++) taken[k] = 1;
            hits.push(c); took++;
        }
        if (!took) break;
    }
    // number monomers along the row; write positions
    hits.sort((x, y) => x.sFrom - y.sFrom);
    const out = [];
    hits.forEach((h, idx) => {
        const k = idx + 1, P = h.pairs;
        let cMin = 1e9, cMax = 0, last = 0;
        for (let t = 0; t < P.length; t += 2) {
            const qi = P[t], sj = P[t + 1];
            if (qi >= 0) {
                const cp = h.strand === '+' ? qi + 1 : m - qi;
                last = cp;
                if (cp < cMin) cMin = cp;
                if (cp > cMax) cMax = cp;
                if (sj >= 0) { pos[sj] = cp; hitOf[sj] = k; }
            } else if (sj >= 0) { pos[sj] = -last; hitOf[sj] = k; }
        }
        out.push({ k, strand: h.strand, score: h.score, start: h.sFrom + 1, end: h.sTo,
            identity: Math.round(1000 * h.ident / h.cols) / 10, cStart: h.strand === '+' ? cMin : cMax, cEnd: h.strand === '+' ? cMax : cMin });
    });
    return { pos, hit: hitOf, hits: out };
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof module === 'undefined') {
    self.onmessage = ({ data }) => {
        if (!data || data.type !== 'run') return;
        const { jobId, consensus, seqs } = data;
        const { minId, minLen, minScore } = pgNormParams(data);
        let done = 0, t0 = Date.now();
        for (const it of seqs) {
            const r = pgFindAll(consensus, it.seq, minId, minLen, minScore);
            self.postMessage({ type: 'result', jobId, key: it.key, pos: r.pos, hit: r.hit, hits: r.hits }, [r.pos.buffer, r.hit.buffer]);
            done++;
            if (Date.now() - t0 > 200) { t0 = Date.now(); self.postMessage({ type: 'progress', jobId, done, total: seqs.length }); }
        }
        self.postMessage({ type: 'done', jobId, total: seqs.length });
    };
}
if (typeof module !== 'undefined') module.exports = { pgFindAll, pgNormParams, PG_MAX_CONS, pgRevComp, pgEncode, PG_MATCH, PG_MISMATCH, PG_GAP_OPEN, PG_GAP_EXT };
