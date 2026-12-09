#!/usr/bin/env python3
"""Planted-edit test genomes for ViewAlign's assembly-B track (paf-parser.js).

Deterministic: only random.Random(SEED).random() is used (Mersenne Twister, identical in every Python 3).
Reference A = 300,000 random bases. Assembly B is built from A with logged edits:
  - 30 single-base substitutions (SNP), 8 insertions and 8 deletions of 1,3,7,15,30,60,120,250 bp,
    on a 3-kb grid, kinds shuffled along the sequence;
  - INV: A[60000,80000) reverse-complemented inside B1;  BIGDEL: A[120000,125000) absent from B1;
  - B1 = edited A[0,200000);  B2 = reverse complement of edited A[200000,300000) (a whole contig on the '-' strand).
Writes A.fa, B.fa, truth.tsv (every edit, 0-based A position), anchors.tsv (A position <-> B contig, 1-based B position).
Run: python gen_syn.py OUTDIR
"""
import os, sys, hashlib

SEED = 20261209
L = 300000
COMP = {'A': 'T', 'C': 'G', 'G': 'C', 'T': 'A', 'N': 'N'}


def rc(s):
    return ''.join(COMP[c] for c in reversed(s))


def alt(c):
    return {'A': 'G', 'G': 'T', 'T': 'C', 'C': 'A'}[c]


def build():
    r = __import__('random').Random(SEED)
    A = ''.join('ACGT'[int(r.random() * 4)] for _ in range(L))
    grid = [p for p in range(2000, L - 2000, 3000) if not (60000 <= p < 84000) and not (120000 <= p < 128000)]
    lens = [1, 3, 7, 15, 30, 60, 120, 250]
    kinds = ['SNP'] * 30 + ['INS'] * 8 + ['DEL'] * 8
    ln = [0] * 30 + lens + lens
    for i in range(45, 0, -1):                     # Fisher-Yates over the first 46 grid slots
        j = int(r.random() * (i + 1))
        kinds[i], kinds[j] = kinds[j], kinds[i]
        ln[i], ln[j] = ln[j], ln[i]
    E = {grid[i]: (kinds[i], ln[i]) for i in range(46)}
    truth = [('INV', 60000, 20000, 'A 60000-79999 reverse-complemented in B1'),
             ('BIGDEL', 120000, 5000, 'A 120000-124999 absent from B1')]
    b1, b2, bp1, bp2 = [], [], {}, {}
    n1 = n2 = 0
    p = 0
    while p < L:
        tgt = 1 if p < 200000 else 2
        if p == 60000:
            seg = rc(A[60000:80000]); b1.append(seg); n1 += len(seg); p = 80000; continue
        if p == 120000:
            p = 125000; continue
        c = A[p]
        k = E.get(p)
        if k and k[0] == 'SNP':
            nc = alt(c); truth.append(('SNP', p, 1, c + '>' + nc)); c = nc
        if k and k[0] == 'DEL':
            truth.append(('DEL', p, k[1], 'A %d-%d absent' % (p, p + k[1] - 1))); p += k[1]; continue
        if tgt == 1:
            bp1[p] = n1; b1.append(c); n1 += 1
        else:
            bp2[p] = n2; b2.append(c); n2 += 1
        if k and k[0] == 'INS':
            s = ''.join('ACGT'[int(r.random() * 4)] for _ in range(k[1]))
            truth.append(('INS', p, k[1], 'after A %d' % p))
            if tgt == 1: b1.append(s); n1 += len(s)
            else: b2.append(s); n2 += len(s)
        p += 1
    B1, b2s = ''.join(b1), ''.join(b2)
    B2 = rc(b2s)
    anchors = []
    for p in range(500, L - 500, 997):
        if any(q in E for q in range(p - 60, p + 61)) or 59900 <= p < 80100 or 119900 <= p < 125100:
            continue
        if p < 200000 and p in bp1: anchors.append((p, 'B1', bp1[p] + 1))
        elif p >= 200000 and p in bp2: anchors.append((p, 'B2', len(b2s) - bp2[p]))
    return A, B1, B2, sorted(truth, key=lambda t: t[1]), anchors


def fasta(name, s):
    return '>' + name + '\n' + '\n'.join(s[i:i + 60] for i in range(0, len(s), 60)) + '\n'


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else '.'
    os.makedirs(out, exist_ok=True)
    A, B1, B2, truth, anchors = build()
    open(os.path.join(out, 'A.fa'), 'w').write(fasta('synA', A))
    open(os.path.join(out, 'B.fa'), 'w').write(fasta('B1', B1) + fasta('B2', B2))
    with open(os.path.join(out, 'truth.tsv'), 'w') as f:
        f.write('type\tA_pos0\tlen\tdetail\n')
        for t in truth: f.write('%s\t%d\t%d\t%s\n' % t)
    with open(os.path.join(out, 'anchors.tsv'), 'w') as f:
        f.write('A_pos0\tB\tB_pos1\n')
        for a in anchors: f.write('%d\t%s\t%d\n' % a)
    md5 = lambda s: hashlib.md5(s.encode()).hexdigest()
    print('A %d bp md5 %s | B1 %d bp md5 %s | B2 %d bp md5 %s | edits %d | anchors %d' % (
        len(A), md5(A), len(B1), md5(B1), len(B2), md5(B2), len(truth), len(anchors)))
