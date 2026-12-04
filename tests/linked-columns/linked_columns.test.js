'use strict';
/**
 * Linked columns (linked-columns.js): which minority letters at different columns travel together.
 * Known answers, from the prototype test on eastern mole (Scalopus aquaticus) SINE rows, 2026-12-04
 * (private repo Toki-bio/aln_combos, saq_test/RESULTS.md):
 *  - toy_pair: columns 4 and 9 change in exactly the same 4 of 10 rows: 4 carriers, 1.6 expected, ratio 2.5.
 *  - toy_nested: a 6-row change (columns 3, 7) and a 3-row change (columns 9, 11) inside it: the 3-row
 *    pattern must sit under the 6-row one.
 *  - saq_subfam_n30: 29 SubFam rows (N = 30) of 866 s1-s9 copies. 291 pairs beat 5 column shuffles (281 before tied
 *    letters both became items, owner 2026-12-04); the
 *    7 strong patterns (>= 3 marking columns) are branch B (14 rows) > 12-row core > two 10-row groups,
 *    branch A without the s2 rows (12) > 10-row core, and the 4 s2 rows. A column marks a pattern by ALL rows
 *    carrying its letter (the prototype counted only rows covering both columns and so gave column 23,
 *    carried by all 12 rows of P2, to the 10-row P9 as well).
 *  - shuffled copy of the saq rows (seed 101, never used by the cutoff): at most a handful of pairs, no strong pattern.
 * Run: node tests/linked-columns/linked_columns.test.js
 */
const fs = require('fs');
const path = require('path');
const LC = require('../../linked-columns.js');
const FX = path.join(__dirname, '..', 'fixtures', 'linked-columns');
function readFa(f) { const o = []; let c = null; for (const l of fs.readFileSync(path.join(FX, f), 'utf8').split(/\r?\n/)) { if (l[0] === '>') { c = { id: l.slice(1).trim(), seq: '' }; o.push(c); } else if (c) c.seq += l.trim(); } return o; }
let failed = 0;
function ok(name, cond, detail) { if (cond) console.log('  ok  ' + name); else { failed++; console.log('  FAIL ' + name + (detail ? ': ' + detail : '')); } }

// toy: one linked pair
{
  const s = readFa('toy_pair.fa');
  const r = LC.compute(s.map(x => x.seq), { minBoth: 1 });
  const p = r.patterns.find(q => q.rows.length === 4);
  ok('toy pair: the 4-row pattern exists', !!p, JSON.stringify(r.patterns.map(q => q.rows)));
  ok('toy pair: its rows are copies 1-4', p && p.rows.join(',') === '0,1,2,3', p && p.rows.join(','));
  ok('toy pair: marked by columns 4 and 9', p && p.columns.join(',') === '3,8', p && p.columns.join(','));
}
// toy: nesting
{
  const s = readFa('toy_nested.fa');
  const r = LC.compute(s.map(x => x.seq));
  // columns 3 and 7 split the rows 6/6: both halves are patterns (tied letters are both items); the 3-row group is in rows 1-6
  const big = r.patterns.find(q => q.rows.length === 6 && q.rows.includes(0)), small = r.patterns.find(q => q.rows.length === 3);
  ok('toy nested: 6-row and 3-row patterns', big && small, JSON.stringify(r.patterns.map(q => q.rows.length)));
  ok('toy nested: a 6/6 tie gives both halves as patterns (tied letters are both items)', r.patterns.filter(q => q.rows.length === 6).map(q => q.rows.join(',')).sort().join(' | ') === '0,1,2,3,4,5 | 6,7,8,9,10,11', JSON.stringify(r.patterns.map(q => q.rows)));
  ok('toy nested: the 3-row pattern sits under the 6-row one', big && small && small.parent === big.id, small && small.parent);
  ok('toy nested: columns 9 and 11 mark the 3-row pattern only', small && small.columns.join(',') === '8,10' && !big.columns.includes(8), small && small.columns.join(','));
}
// real rows
const saq = readFa('saq_subfam_n30.aln.fa');
const name = i => saq[i].id.replace('saq_n30_', '');
{
  const r = LC.compute(saq.map(x => x.seq));
  ok('saq N=30: 291 pairs called', r.called === 291, r.called);
  const strong = r.patterns.filter(p => p.strong);
  ok('saq N=30: 7 strong patterns', strong.length === 7, strong.length);
  const sig = strong.map(p => p.rows.length + ':' + (p.strongParent ? r.patterns.find(q => q.id === p.strongParent).rows.length : '-')).sort().join(' ');
  ok('saq N=30: tree 14 > 12 > 10,10; 12 > 10; 4', sig === '10:12 10:12 10:12 12:- 12:14 14:- 4:-', sig);
  const s2 = strong.find(p => p.rows.length === 4);
  ok('saq N=30: the 4-row pattern is the s2 rows 01 13 29 14', s2 && s2.rows.map(name).sort().join(',') === '01,13,14,29', s2 && s2.rows.map(name).join(','));
  const p2 = strong.find(p => p.rows.length === 12 && p.rows.map(name).includes('17'));
  ok('saq N=30: column 23 (C, all 12 rows of the B core) marks the 12-row core, not the 10-row groups',
    p2 && p2.columns.includes(22) && strong.filter(p => p.rows.length === 10).every(p => !p.columns.includes(22)));
}
// Column share is adjustable (owner 2026-12-04): it changes which columns mark a pattern, never the called pairs.
// N=30 rows: share 0.9 -> 7 strong, 0.85 -> 9, 0.5 -> 20; strong patterns never get fewer as the share drops.
{
  const at = s => LC.compute(saq.map(x => x.seq), { ownShare: s });
  const a85 = at(0.85), a50 = at(0.5);
  ok('saq N=30, column share 85 %: 9 strong patterns, still 291 pairs', a85.strongCount === 9 && a85.called === 291, a85.strongCount + '/' + a85.called);
  ok('saq N=30, column share 50 %: 20 strong patterns', a50.strongCount === 20, a50.strongCount);
  const seq = [1, 0.95, 0.9, 0.85, 0.8, 0.7, 0.5].map(s => at(s).strongCount);
  ok('saq N=30: strong patterns never fewer as the column share drops', seq.every((v, i) => !i || v >= seq[i - 1]), seq.join(','));
}
// a shuffled copy is noise
{
  const sh = LC._shuffled(LC._matrix(saq.map(x => x.seq)), 101).M.map(r => r.join(''));
  const r = LC.compute(sh);
  ok('saq shuffled (seed 101): no strong pattern', r.strongCount === 0, r.strongCount);
  ok('saq shuffled (seed 101): at most 6 pairs called', r.called <= 6, r.called);
}
// determinism
{
  const a = JSON.stringify(LC.compute(saq.map(x => x.seq)).patterns), b = JSON.stringify(LC.compute(saq.map(x => x.seq)).patterns);
  ok('same input, same output', a === b);
}
console.log(failed ? failed + ' failed' : 'all passed');
process.exit(failed ? 1 : 0);
