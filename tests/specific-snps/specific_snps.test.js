'use strict';
/**
 * Specific SNPs of selected rows (specific-snps.js). Known answers built by hand, one rule per column:
 * 10 rows, rows 0-3 selected.
 *   col 0  all A                                   -> not specific (same letter outside)
 *   col 1  rows 0-3 G, others A                    -> G specific (4/4 in, 0/6 out)
 *   col 2  rows 0-2 G, row 3 A, others A           -> 3/4 = 75 % in: only with inShare <= 0.75
 *   col 3  rows 0-3 C, row 4 C, others T           -> 1/6 = 17 % out: only with outShare >= 0.17
 *   col 4  rows 0-3 T, others gap                  -> no other row has a base: not reported
 *   col 5  rows 0-1 gap, rows 2-3 G, others A      -> 2 of 4 selected have a base (= 50 %): G specific (2/2)
 *   col 6  rows 0-2 gap, row 3 G, others A         -> 1 of 4 selected have a base (< 50 %): not reported
 *   col 7  rows 0-3 N, others A                    -> N is missing data in nucleotides: not reported
 * Run: node tests/specific-snps/specific_snps.test.js
 */
const fs = require('fs');
const path = require('path');
const SS = require('../../specific-snps.js');
const LC = require('../../linked-columns.js');
let failed = 0;
function ok(name, cond, detail) { if (cond) console.log('  ok  ' + name); else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ': ' + detail : '')); } }
const sig = r => r.columns.map(x => x.col + x.letter).join(' ');

// built column by column from the table above (rows 0..9)
const COLS = [
  'AAAAAAAAAA',   // col 0
  'GGGGAAAAAA',   // col 1
  'GGGAAAAAAA',   // col 2
  'CCCCCTTTTT',   // col 3
  'TTTT------',   // col 4
  '--GGAAAAAA',   // col 5
  '---GAAAAAA',   // col 6
  'NNNNAAAAAA'];  // col 7
const toy = Array.from({ length: 10 }, (_, r) => COLS.map(c => c[r]).join(''));
const sel = [0, 1, 2, 3];
ok('toy, defaults (90 % in, 10 % out): columns 2 and 6 (1-based), G', sig(SS.compute(toy, sel)) === '1G 5G', sig(SS.compute(toy, sel)));
ok('toy, in 75 %: column 3 joins', sig(SS.compute(toy, sel, { inShare: 0.75 })) === '1G 2G 5G', sig(SS.compute(toy, sel, { inShare: 0.75 })));
ok('toy, out 20 %: column 4 joins', sig(SS.compute(toy, sel, { outShare: 0.2 })) === '1G 3C 5G', sig(SS.compute(toy, sel, { outShare: 0.2 })));
{
  const c = SS.compute(toy, sel).columns.find(x => x.col === 1);
  ok('toy: counts reported (4/4 in, 0/6 out)', c && c.inN === 4 && c.inBase === 4 && c.outN === 0 && c.outBase === 6, JSON.stringify(c));
}
ok('toy: lower case and U read as upper case and T', sig(SS.compute(toy.map(s => s.toLowerCase().replace(/t/g, 'u')), sel)) === '1G 5G');
ok('toy: rows given in any order, repeated, or out of range give the same result', sig(SS.compute(toy, [3, 1, 0, 2, 2, 99, -1])) === '1G 5G');
ok('nothing selected, or every row selected: nothing reported', !SS.compute(toy, []).columns.length && !SS.compute(toy, toy.map((_, i) => i)).columns.length);
ok('protein: N is a residue (asparagine), X is missing',
  sig(SS.compute(['NA', 'NA', 'KX', 'KX'], [0, 1], { protein: true })) === '0N');

// Real rows: the 4 s2 rows of the eastern mole SubFam alignment (N=30); Linked columns finds them as a strong pattern
// marked by 6 columns. Every column marking that pattern whose letter the 4 rows carry and the 25 others (almost) do
// not must come out as specific.
{
  const FX = path.join(__dirname, '..', 'fixtures', 'linked-columns', 'saq_subfam_n30.aln.fa');
  const rows = []; let cur = null;
  for (const l of fs.readFileSync(FX, 'utf8').split(/\r?\n/)) { if (l[0] === '>') { cur = { id: l.slice(1).trim(), seq: '' }; rows.push(cur); } else if (cur) cur.seq += l.trim(); }
  const seqs = rows.map(r => r.seq);
  const s2 = ['01', '13', '14', '29'].map(n => rows.findIndex(r => r.id === 'saq_n30_' + n));
  const r = SS.compute(seqs, s2);
  const lc = LC.compute(seqs).patterns.find(p => p.strong && p.rows.join(',') === [...s2].sort((a, b) => a - b).join(','));
  ok('saq s2 rows: Linked columns has the 4-row pattern', !!lc);
  const lcCols = lc ? lc.columns.map((c, k) => c + lc.changes[k].slice(-1)) : [];
  const ssCols = new Set(r.columns.map(x => x.col + x.letter));
  ok('saq s2 rows: every Linked-columns marking column is a specific SNP of the 4 rows', lcCols.every(x => ssCols.has(x)), 'lc ' + lcCols.join(' ') + ' | specific ' + [...ssCols].join(' '));
  ok('saq s2 rows: more specific columns than the 6 linked ones (single columns count here)', r.columns.length >= lcCols.length, r.columns.length);
  // a shuffled control: 4 random rows have (almost) no specific columns
  let s = 7; const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const counts = [];
  for (let t = 0; t < 10; t++) { const pick = new Set(); while (pick.size < 4) pick.add(Math.floor(rnd() * seqs.length)); counts.push(SS.compute(seqs, [...pick]).columns.length); }
  console.log('    4 random rows, specific columns per try: ' + counts.join(' ') + '; s2 rows: ' + r.columns.length);
  ok('saq: the s2 rows have more specific columns than any of 10 random 4-row picks', counts.every(n => n < r.columns.length));
}
console.log(failed ? failed + ' failed' : 'all passed');
process.exit(failed ? 1 : 0);
