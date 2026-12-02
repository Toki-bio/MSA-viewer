// Position-in-consensus gradient (posgrad-worker.js): known-answer checks on a synthetic row.
// The row is: random flank + whole monomer + monomer with substitutions + a reverse-complemented
// part of the monomer (consensus 30..100) + a monomer with a 3-bp insertion + random flank.
// Every residue's expected consensus position is known by construction.
//
//   node tests/unit/posgrad.test.js
const path = require('path');
const { pgFindAll, pgRevComp } = require(path.join(__dirname, '..', '..', 'posgrad-worker.js'));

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
console.log(fails ? `${fails} check(s) failed` : 'all posgrad checks passed');
process.exit(fails ? 1 : 0);
