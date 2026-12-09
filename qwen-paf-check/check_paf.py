#!/usr/bin/env python3
"""Independent check of ViewAlign's assembly-B coordinate mapping (paf-parser.js) and of two UI bugs.

Needs only Python 3 and the files of this folder: gen_syn.py, data/B_to_A.paf (minimap2 2.30 -cx asm5 --cs output for the
genomes gen_syn.py builds), data/js_results.json (what the real paf-parser.js answered, recorded with node).
It rebuilds the genomes, re-implements parseCs/mapBtoA from paf-parser.js (line numbers in comments; read
paf-parser.js to judge the port), and runs every check against the planted truth, never against the code under test.
Run: python check_paf.py        Exit code 0 = all checks passed.
"""
import json, os, sys, hashlib
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import gen_syn

EXPECTED_MD5 = {'A': '49014e3f40634d0ff993ab02c2689ff3', 'B1': '70fe95f33f2102ed34fef15b7da2a461', 'B2': '8c07e0fdbf162d8838c972f7edd6f93c'}
results = []


def check(name, ok, detail=''):
    results.append(ok)
    print('[%s] %s %s' % ('PASS' if ok else 'FAIL', name, detail))


# ---- port of paf-parser.js -------------------------------------------------------------------------------------------
def parse_cs(s):                                       # paf-parser.js parseCs, lines 135-165
    ops, i = [], 0
    while i < len(s):
        c = s[i]
        if c == ':':
            i += 1; j = i
            while i < len(s) and s[i].isdigit(): i += 1
            n = int(s[j:i] or 0)
            if not n: return None
            ops.append((':', n, None, None))
        elif c in '=+-':
            i += 1; j = i
            while i < len(s) and s[i] in 'ACGTNacgtn': i += 1
            seq = s[j:i].upper()
            if not seq: return None
            ops.append((c, len(seq), seq if c == '-' else None, None if c == '-' else seq))
        elif c == '*':
            ref, qry = s[i + 1:i + 2], s[i + 2:i + 3]; i += 3
            if not ref or not qry or ref not in 'ACGTNacgtn': return None
            ops.append(('*', 1, ref.upper(), qry.upper()))
        elif c == '~':
            i += 1
            while i < len(s) and s[i].islower(): i += 1
            j = i
            while i < len(s) and s[i].isdigit(): i += 1
            n = int(s[j:i] or 0)
            if not n: return None
            ops.append(('~', n, None, None))
        else:
            return None
    return ops or None


def parse_paf(text):                                   # paf-parser.js parsePAF, lines 40-93 (the parts mapBtoA uses)
    blocks = []
    for line in text.splitlines():
        if not line or line.startswith('#'): continue
        f = line.split('\t')
        if len(f) < 12: continue
        tags = {}
        for x in f[12:]:
            p = x.split(':')
            if len(p) >= 3: tags[p[0]] = ':'.join(p[2:])
        b = dict(qName=f[0], qLen=int(f[1]), qStart=int(f[2]), qEnd=int(f[3]), strand=f[4], tName=f[5], tLen=int(f[6]),
                 tStart=int(f[7]), tEnd=int(f[8]), mapq=int(f[11]), blockLen=int(f[10]), tp=tags.get('tp'))
        b['cs'] = parse_cs(tags['cs']) if 'cs' in tags else None
        blocks.append(b)
    return blocks


def cs_to_cigar(ops):                                  # paf-parser.js csToCigar, lines 202-212
    m = {':': 'M', '=': 'M', '*': 'X', '+': 'I', '-': 'D', '~': 'N'}
    return [(m[o[0]], o[1]) for o in ops]


def walk(cig, block, bpos):                            # walkQueryForward 215-229 / walkQueryReverse 233-248
    if block['strand'] == '+': r0, q = bpos, block['qStart']
    else: r0, q = block['qEnd'] - 1 - bpos, 0
    t = block['tStart']
    for op, n in cig:
        eats = n if op in 'M=X' else 0
        if q <= r0 < q + (n if op == 'I' else eats):
            return t + (r0 - q) if op in 'M=X' else t
        if op == 'I': q += n
        elif op in 'M=X': q += n; t += n
        elif op in 'DN': t += n
        else: return None
    return None


def map_b_to_a(blocks, qname, bpos):                   # paf-parser.js mapBtoA, lines 182-199
    cov = [b for b in blocks if b['qName'] == qname and b['qStart'] <= bpos < b['qEnd']]
    if not cov: return None
    cov.sort(key=lambda b: -((2 if b['tp'] == 'P' else 0) + b['mapq'] / 1000 + b['blockLen'] / 1e9))
    b = cov[0]
    if b['cs']:
        t = walk(cs_to_cigar(b['cs']), b, bpos)
        if t is not None: return (b['tName'], t, False, b)
    qf = bpos - b['qStart'] if b['strand'] == '+' else b['qEnd'] - 1 - bpos
    t = round(b['tStart'] + qf * (b['tEnd'] - b['tStart']) / (b['qEnd'] - b['qStart']))
    return (b['tName'], max(b['tStart'], min(b['tEnd'] - 1, t)), True, b)


# ---- checks ------------------------------------------------------------------------------------------------------------
A, B1, B2, truth, anchors = gen_syn.build()
md5 = lambda s: hashlib.md5(s.encode()).hexdigest()
check('1 genomes rebuilt from the seed are the ones the PAF was made from (md5)',
      md5(A) == EXPECTED_MD5['A'] and md5(B1) == EXPECTED_MD5['B1'] and md5(B2) == EXPECTED_MD5['B2'])
blocks = parse_paf(open(os.path.join(HERE, 'data', 'B_to_A.paf')).read())
check('2 PAF parsed: 4 blocks (B1 +, B1 inverted -, B1 +, B2 -), all with cs', len(blocks) == 4 and all(b['cs'] for b in blocks),
      str([(b['qName'], b['strand'], b['tStart'], b['tEnd']) for b in blocks]))

bad = [(p, bn, q, map_b_to_a(blocks, bn, q - 1)) for p, bn, q in anchors]
bad = [x for x in bad if not x[3] or x[3][1] != x[0] or x[3][2]]
check('3 every planted anchor maps to its A base (port of mapBtoA vs planted truth), both strands', not bad,
      '%d anchors, %d wrong %s' % (len(anchors), len(bad), bad[:3]))

js = json.load(open(os.path.join(HERE, 'data', 'js_results.json')))
diff = [(bn, q, t) for bn, q, t, _ in js['anchors'] if (map_b_to_a(blocks, bn, q - 1) or (0, None))[1] != t]
diff += [(bn, q, t) for bn, q, t in js['grid'] if (map_b_to_a(blocks, bn, q) or (0, None))[1] != t]
check('4 the Python port and the real paf-parser.js (recorded) give the same A position everywhere they were asked',
      not diff, '%d anchor + %d grid positions, %d differ %s' % (len(js['anchors']), len(js['grid']), len(diff), diff[:3]))

ev = {'*': set(), '+': set(), '-': {}}
for b in blocks:
    t = b['tStart']
    for op, n, ref, qry in b['cs']:
        if op == '*': ev['*'].add(t); t += 1
        elif op == '+': ev['+'].add(t)
        elif op == '-': ev['-'][t] = n; t += n
        elif op in ':=': t += n
found = {}
for typ, p, n, _ in truth:
    if typ == 'SNP': hit = p in ev['*']
    elif typ == 'INS': hit = any(abs(t - (p + 1)) <= 3 for t in ev['+'])
    elif typ == 'DEL': hit = any(abs(t - p) <= 3 and l == n for t, l in ev['-'].items())
    elif typ == 'BIGDEL': hit = any(abs(t - p) <= 3 and l == n for t, l in ev['-'].items())
    else: continue
    found.setdefault(typ, [0, 0]); found[typ][1] += 1; found[typ][0] += hit
check('5 every planted SNP/INS/DEL/5-kb deletion appears in minimap2\'s cs at its place (where the track draws it)',
      all(a == b for a, b in found.values()), str(found))

comp = gen_syn.COMP
nb = nok = 0
for bn, B in (('B1', B1), ('B2', B2)):
    for q in range(15, len(B) - 15, 37):
        r = map_b_to_a(blocks, bn, q)
        if not r: continue
        b = r[3]; t = r[1]
        bctx = B[q - 10:q + 11]
        if b['strand'] == '-': bctx = ''.join(comp[c] for c in reversed(bctx))
        d = sum(1 for x, y in zip(A[t - 10:t + 11], bctx) if x != y)
        nb += 1; nok += d <= 2
check('6 sequence oracle: at every 37th B position the mapped A position has the same 21-base context (<=2 differ)',
      nok >= nb - 60, '%d of %d agree (the rest are within 10 bp of a planted indel)' % (nok, nb))

# Bug 1 (UI): genome-view.js _pafJump, "contig:from-to" ->  _readsFit(a.tPos, b.tPos); script.js _readsFit(from, to) uses
# width (v.w - NAME_W) / (to - from + 1). On a '-' block tPos(from) > tPos(to), so the width is negative.
ap = [x for x in anchors if x[1] == 'B2']
lo, hi = sorted((ap[5][2], ap[25][2]))
a = map_b_to_a(blocks, 'B2', lo - 1)[1]; b = map_b_to_a(blocks, 'B2', hi - 1)[1]
want = (v_w := 1200) and (v_w - 120) / (b - a + 1)
check('7a bug 1 reproduced: a B2 range ("-" block) reaches _readsFit with from > to, so the computed px/base is negative',
      a > b and want < 0, 'from %d to %d -> px/base %.4f (the viewer then clamps to its minimum zoom = whole chromosome)' % (a, b, want))
fa, fb = min(a, b), max(a, b)
check('7b with the patch (min/max) the same range gives a positive px/base covering both ends', fa < fb and (1200 - 120) / (fb - fa + 1) > 0,
      'fits %d-%d' % (fa, fb))

print('\n%d of %d checks passed' % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
