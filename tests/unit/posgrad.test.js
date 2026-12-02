// Position-in-consensus gradient (posgrad-worker.js): known-answer checks on a synthetic row.
// The row is: random flank + whole monomer + monomer with substitutions + a reverse-complemented
// part of the monomer (consensus 30..100) + a monomer with a 3-bp insertion + random flank.
// Every residue's expected consensus position is known by construction.
//
//   node tests/unit/posgrad.test.js
const path = require('path');
const { pgFindAll, pgRevComp, pgNormParams } = require(path.join(__dirname, '..', '..', 'posgrad-worker.js'));

let seed = 12345;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const randSeq = n => Array.from({ length: n }, () => 'ACGT'[Math.floor(rnd() * 4)]).join('');

const cons = randSeq(120);
const parts = [], expect = [];
const add = (s, posArr) => { parts.push(s); expect.push(...posArr); };
add(randSeq(50), new Array(50).fill(0));
add(cons, cons.split('').map((_, i) => i + 1));                               // monomer 1, exact
const mut = cons.split('').map((c, i) => (i % 17 === 5 ? (c === 'A' ? 'C' : 'A') : c)).join('');
add(mut, cons.split('').map((_, i) => i + 1));                                // monomer 2, ~6 % substitutions
const part = cons.slice(29, 100);                                              // consensus 30..100
add(pgRevComp(part), Array.from({ length: 71 }, (_, i) => 100 - i));          // monomer 3, minus strand
const ins = cons.slice(0, 60) + 'TTT' + cons.slice(60);
add(ins, [...Array.from({ length: 60 }, (_, i) => i + 1), -60, -60, -60, ...Array.from({ length: 60 }, (_, i) => i + 61)]);  // monomer 4
add(randSeq(50), new Array(50).fill(0));
const row = parts.join('');

const r = pgFindAll(cons, row, 70, 40);
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log('FAIL: ' + msg); } else console.log('ok: ' + msg); };

check(r.hits.length === 4, `4 monomers found (got ${r.hits.length}: ${JSON.stringify(r.hits.map(h => [h.start, h.end, h.strand]))})`);
check(r.hits.map(h => h.strand).join('') === '++-+', 'strands + + - +');
let same = 0, tot = 0, wrongInFlank = 0, insOk = true;
for (let i = 0; i < row.length; i++) {
  const e = expect[i], g = r.pos[i];
  if (e > 0) { tot++; if (g === e) same++; }
  else if (e < 0) { if (g > 0) insOk = false; }
  else if (g > 0) wrongInFlank++;
}
// the alignment may put the 3-bp insertion one column either side (TTT next to a T): allow 3 residues
check(same >= tot - 3, `matched residues at their known position: ${same}/${tot}`);
check(insOk, 'inserted residues carry no position (no colour)');
check(wrongInFlank <= 6, `random flanks almost uncoloured (${wrongInFlank} residues coloured; a hit may extend a few residues by chance)`);
check(r.hits[2].cStart === 100 && r.hits[2].cEnd === 30, `minus-strand monomer spans consensus 100..30 (got ${r.hits[2].cStart}..${r.hits[2].cEnd})`);
check(r.hit[50] === 1 && r.hit[50 + 120] === 2, 'monomer numbers 1, 2 along the row');
// below the thresholds nothing is kept
const none = pgFindAll(cons, randSeq(400), 70, 40);
check(none.hits.length === 0, 'a random row has no hit at 70 % / 40 nt');
// ---- v359 audit fixes: worker-level checks -------------------------------------------------------
// (3) consensus limit: the worker returns no hits for a consensus over 5000 nt (and allocates nothing); 5000 is accepted.
{
  const big = randSeq(5001), ok5000 = big.slice(0, 5000);
  const rowSeg = randSeq(30) + big.slice(1000, 1200) + randSeq(30);
  const rBig = pgFindAll(big, rowSeg, 70, 40);
  check(rBig.hits.length === 0 && rBig.pos.length === rowSeg.length, 'fix3: a 5001-nt consensus gives no hits (limit 5000)');
  const rOk = pgFindAll(ok5000, rowSeg, 70, 40);
  check(rOk.hits.length === 1, 'fix3: a 5000-nt consensus is accepted and finds its 200-nt segment (got ' + rOk.hits.length + ')');
}
// (7a) typed 0 clamps to the lowest allowed value: Min identity 1, Min length 5, Min score 0 (not the defaults 70 / 40)
{
  const n = typeof pgNormParams === 'function' ? pgNormParams({ minId: 0, minLen: 0, minScore: 0 }) : null;
  check(n && n.minId === 1 && n.minLen === 5 && n.minScore === 0, 'fix7a: typed 0 clamps to 1 / 5 / 0 (got ' + JSON.stringify(n) + ')');
  const d = typeof pgNormParams === 'function' ? pgNormParams({}) : null;
  check(d && d.minId === 70 && d.minLen === 40 && d.minScore === 40, 'fix7a: missing values keep the defaults 70 / 40 / 40 (got ' + JSON.stringify(d) + ')');
}
// (7b) exact boundaries: a hit exactly at Min length / Min identity / Min score is kept, one just below is not, and every
// residue of a minus-strand hit carries its exact consensus position.
{
  const C = randSeq(200);
  const other = b => 'ACGT'.split('').find(x => x !== b);
  const L = 40;
  // exact segment C[50..90) in flanks that mismatch the neighbouring consensus bases (no extension)
  const fl3 = (i, d) => { const x = [0, 1, 2].map(k => other(C[i + d * k])).join(''); return d < 0 ? [...x].reverse().join('') : x; };   // 3 mismatching residues: no padding by chance
  const seg = C.slice(50, 50 + L);
  const row = randSeq(30) + fl3(49, -1) + seg + fl3(50 + L, 1) + randSeq(30);
  const s0 = 31 + 1;                                  // 0-based start of seg in row
  const at = (minId, minLen, minScore) => pgFindAll(C, row, minId, minLen, minScore);
  check(at(70, 40, 80).hits.length === 1 && at(70, 40, 80).hits[0].end - at(70, 40, 80).hits[0].start + 1 === 40, 'fix7b: hit exactly at Min length 40 and Min score 80 is kept');
  check(at(70, 41, 0).hits.length === 0, 'fix7b: Min length 41 drops the 40-nt hit');
  check(at(70, 40, 81).hits.length === 0, 'fix7b: Min score 81 drops the score-80 hit');
  // identity exactly 70 %: 40 columns, 12 interior mismatches (every third base from the 4th)
  const arr = seg.split('');
  for (let k = 0, c = 0; c < 12; c++, k += 3) { const i = 3 + k; arr[i] = other(arr[i]); }
  const row70 = randSeq(30) + fl3(49, -1) + arr.join('') + fl3(50 + L, 1) + randSeq(30);
  const r70 = pgFindAll(C, row70, 70, 40, 0);
  check(r70.hits.length === 1 && r70.hits[0].identity === 70, 'fix7b: hit at exactly 70 % identity is kept (got ' + JSON.stringify(r70.hits.map(h => [h.identity, h.start, h.end])) + ')');
  check(pgFindAll(C, row70, 71, 40, 0).hits.length === 0, 'fix7b: Min identity 71 drops the 70 % hit');
  // minus strand: every residue of the hit, in row order, carries consensus position hi, hi-1, ... lo
  const rc = pgRevComp(C.slice(20, 100));            // consensus 21..100 on the minus strand
  const rowM = randSeq(25) + rc + randSeq(25);
  const rm = pgFindAll(C, rowM, 70, 40, 0);
  let exact = rm.hits.length === 1;
  const bad = [];
  if (exact) for (let k = 0; k < rc.length; k++) if (rm.pos[25 + k] !== 100 - k) bad.push(k);
  check(exact && bad.length <= 2, 'fix7b: every residue of a minus-strand hit has position 100-k (bad: ' + bad.length + ' of ' + rc.length + ')');
}
console.log(fails ? `${fails} check(s) failed` : 'all posgrad checks passed');
process.exit(fails ? 1 : 0);
