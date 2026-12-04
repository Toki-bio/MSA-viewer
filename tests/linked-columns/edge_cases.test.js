'use strict';
/**
 * Extensive tests of linked-columns.js (ViewAlign "Linked columns", experimental).
 * Written by the orchestrator (Claude): the helpers and checkInvariants() - the independent oracle.
 * Written by GLM: the bodies of the case functions (each starts with a to-do comment).
 *
 * Rules for every case:
 *  - Never edit linked-columns.js. Never change checkInvariants, ok, finding, rnd, makeRandom, plant, normalise.
 *  - Each case builds its own input (no files), calls LC.compute, runs checkInvariants on every result,
 *    and asserts its own expectations with ok(name, cond, detail).
 *  - If an expectation fails and you think the MODULE is wrong (not your test), keep the assertion and
 *    call finding('what is wrong, with the input that shows it') instead of changing the expectation.
 *  - The file always exits 0; FAIL and FINDING lines are read by a person.
 * Run: node tests/linked-columns/edge_cases.test.js
 */
const LC = require('../../linked-columns.js');

let failed = 0, passed = 0; const findings = [];
function ok(name, cond, detail) { if (cond) { passed++; console.log('  ok   ' + name); } else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ': ' + String(detail).slice(0, 300) : '')); } }
function finding(text) { findings.push(text); console.log('  FINDING ' + text); }

// seeded random (xorshift32), deterministic
function rnd(seed) { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
// N rows x L columns: each column has a random majority base; each cell is the majority, except with
// probability `noise` a random other base. Returns an array of strings.
function makeRandom(N, L, noise, seed) {
  const r = rnd(seed), B = 'ACGT', out = Array.from({ length: N }, () => []);
  for (let c = 0; c < L; c++) {
    const maj = B[Math.floor(r() * 4)];
    for (let i = 0; i < N; i++) out[i].push(r() < noise ? B.replace(maj, '')[Math.floor(r() * 3)] : maj);
  }
  return out.map(a => a.join(''));
}
// give rows `rows` the base `base` at column `col` (returns a new array)
function plant(seqs, rows, col, base) {
  return seqs.map((s, i) => rows.includes(i) ? s.slice(0, col) + base + s.slice(col + 1) : s);
}
// what the module treats as a base: A C G T (U = T, case ignored); anything else is missing
function normalise(seqs) {
  const L = Math.max(0, ...seqs.map(s => s.length));
  return seqs.map(s => { let o = ''; for (let c = 0; c < L; c++) { let ch = (s[c] || '-').toUpperCase(); if (ch === 'U') ch = 'T'; o += 'ACGT'.includes(ch) ? ch : '-'; } return o; });
}

// THE ORACLE (orchestrator's): properties every result must have, recomputed from the raw rows.
function checkInvariants(tag, seqs, r, opts) {
  const P = Object.assign({}, LC.DEFAULTS, opts || {});
  const M = normalise(seqs), N = M.length, L = N ? M[0].length : 0;
  const bad = [];
  if (r.rows !== N) bad.push(`rows ${r.rows} != ${N}`);
  if (!(r.called <= r.pairs)) bad.push(`called ${r.called} > pairs ${r.pairs}`);
  const byId = new Map(r.patterns.map(p => [p.id, p]));
  let strong = 0;
  for (const p of r.patterns) {
    if (p.rows.some((x, k) => !Number.isInteger(x) || x < 0 || x >= N || (k && x <= p.rows[k - 1]))) bad.push(`${p.id}: rows not sorted unique in range`);
    if (p.columns.length !== p.changes.length) bad.push(`${p.id}: columns/changes length differ`);
    if (new Set(p.columns).size !== p.columns.length) bad.push(`${p.id}: repeated column`);
    const inP = new Set(p.rows);
    p.columns.forEach((c, k) => {
      if (!(c >= 0 && c < L)) { bad.push(`${p.id}: column ${c} out of range`); return; }
      const m = /^([ACGT])>([ACGT])$/.exec(p.changes[k] || '');
      if (!m) { bad.push(`${p.id}: change '${p.changes[k]}' not X>Y`); return; }
      const cnt = {}; for (let i = 0; i < N; i++) { const ch = M[i][c]; if (ch !== '-') cnt[ch] = (cnt[ch] || 0) + 1; }
      const maxN = Math.max(...Object.values(cnt));
      if ((cnt[m[1]] || 0) !== maxN) bad.push(`${p.id}: col ${c} '${m[1]}' is not the most common base ${JSON.stringify(cnt)}`);
      if (!((cnt[m[2]] || 0) <= maxN) || m[1] === m[2]) bad.push(`${p.id}: col ${c} '${m[2]}' is not a minority base (ties allowed) ${JSON.stringify(cnt)}`);
      let carriers = 0, inside = 0; for (let i = 0; i < N; i++) if (M[i][c] === m[2]) { carriers++; if (inP.has(i)) inside++; }
      // pairs merge into a pattern at Jaccard >= merge, so >= merge * ownShare of the letter's carriers are pattern rows
      if (inside < P.merge * P.ownShare * carriers - 1e-9) bad.push(`${p.id}: col ${c} ${m[2]}: only ${inside}/${carriers} carriers in the pattern`);
    });
    if (p.strong !== (p.columns.length >= P.strongCols)) bad.push(`${p.id}: strong=${p.strong} with ${p.columns.length} columns`);
    if (p.strong) strong++;
    if (p.parent) {
      const q = byId.get(p.parent);
      if (!q) bad.push(`${p.id}: parent ${p.parent} missing`);
      else {
        const shared = p.rows.filter(x => q.rows.includes(x)).length;
        if (!(q.rows.length > p.rows.length || (q.rows.length === p.rows.length && q.id !== p.id))) bad.push(`${p.id}: parent ${q.id} not larger`);
        if (shared < P.nestShare * p.rows.length - 1e-9) bad.push(`${p.id}: parent ${q.id} holds ${shared}/${p.rows.length} rows`);
      }
    }
    if (p.strongParent) { const q = byId.get(p.strongParent); if (!q || !q.strong) bad.push(`${p.id}: strongParent ${p.strongParent} not a strong pattern`); }
  }
  if (r.strongCount !== strong) bad.push(`strongCount ${r.strongCount} != ${strong}`);
  ok(`invariants: ${tag}`, !bad.length, bad.slice(0, 5).join('; '));
  return !bad.length;
}

// ---------------- cases (GLM writes each body; keep the names) ----------------
// Each case: build input -> r = LC.compute(seqs, opts) inside try/catch (a throw is a FAIL with the message)
// -> checkInvariants(name, seqs, r, opts) -> the case's own ok(...) assertions.

function case01_tinyInputs() {
  // TODO-GLM: 0 rows, 1 row, 2 rows, 3 identical rows, rows of length 0, one column only.
  // Expect: no throw; called === 0; patterns.length === 0.
}
function case02_identicalRows() {
  // TODO-GLM: 20 identical rows of 100 bases. Expect items === 0, called === 0, no patterns.
}
function case03_caseAndU() {
  // TODO-GLM: take makeRandom(30, 120, 0.05, 7) with one planted group (rows 0-7 get a minority base at 5 columns).
  // Lower-case the whole input -> result identical (JSON of patterns) to the upper-case input.
  // Replace T by U everywhere -> identical result.
}
function case04_missingData() {
  // TODO-GLM: same planted input; replace 'A' by 'N' in 3 random cells (seeded) and by '-' in the same cells
  // in a second copy -> both give identical results. Also IUPAC codes (R, Y, S, W, K, M) behave like '-'.
}
function case05_raggedRows() {
  // TODO-GLM: planted input with the last 10 characters cut from 5 rows -> same result as padding those rows with '-'.
}
function case06_plantedGroup() {
  // TODO-GLM: makeRandom(40, 300, 0.02, 11); rows 3,8,15,22,30,31,35,39 (8 rows) get a minority base at 6 columns
  // (choose columns 20, 60, 100, 150, 200, 260; base = any base that is not the column's majority).
  // Expect: one strong pattern whose rows are exactly those 8 and whose columns include all 6.
}
function case07_nestedGroups() {
  // TODO-GLM: makeRandom(48, 400, 0.02, 13); 16 rows (0-15) share 5 planted columns; of these, rows 0-5 share
  // 5 more planted columns. Expect: a strong 16-row pattern and a strong 6-row pattern whose parent
  // (and strongParent) is the 16-row pattern; the 6-row pattern's columns are its own 5, not the 16-row ones.
}
function case08_twoSeparateGroups() {
  // TODO-GLM: two disjoint planted groups of 7 rows, 4 columns each, in makeRandom(50, 300, 0.02, 17).
  // Expect: two strong patterns, disjoint rows, neither is the other's parent.
}
function case09_pureNoise() {
  // TODO-GLM: for seeds 1..20: makeRandom(30, 300, 0.05, seed) with nothing planted. Count results with
  // strongCount > 0 and total called. Expect strongCount === 0 for at least 18 of 20 seeds; print the counts.
}
function case10_rowPermutation() {
  // TODO-GLM: planted input from case07; permute the rows with a seeded permutation; map each pattern's rows back
  // through the permutation. Expect: the set of (sorted rows + sorted columns) of the STRONG patterns is the same.
  // If it differs, that is a FINDING (row order should not matter), not a test to loosen.
}
function case11_columnPermutation() {
  // TODO-GLM: planted input from case07; permute the columns (seeded); map columns back. Expect the same
  // strong patterns (rows identical; columns identical after mapping). Note: the shuffle control is seeded per
  // column, so called counts may differ slightly - report how much, assert only on the strong patterns.
}
function case12_ownShare() {
  // TODO-GLM: planted input from case07 plus 3 extra rows outside the groups carrying ONE of the 16-row columns.
  // For ownShare in [1, 0.95, 0.9, 0.85, 0.8, 0.7, 0.6, 0.5]: called must not change; strongCount must never
  // decrease as ownShare decreases; invariants hold for each. ownShare values outside 0..1 (e.g. 1.5, -1): no throw.
}
function case13_otherOptions() {
  // TODO-GLM: on case06 input: shuffles 1, 5, 10 and seed 1, 2, 3 -> no throw, invariants hold, the planted
  // group is still found as a strong pattern each time. strongCols 1 and 5 -> strong flag follows the column count.
}
function case14_determinism() {
  // TODO-GLM: case07 input computed 3 times -> identical JSON. compute must not modify its input array or strings.
}
function case15_gapRichColumns() {
  // TODO-GLM: case06 input where 60 % of rows have '-' at 50 columns (incl. two of the planted ones).
  // Expect: no column with < 50 % bases (core 0.5) appears in any pattern's columns.
}
function case16_size() {
  // TODO-GLM: makeRandom(1000, 600, 0.03, 21) with a planted 30-row group at 5 columns. Time compute; print ms.
  // Expect: finished, the group found, time < 30000 ms.
}

const CASES = [case01_tinyInputs, case02_identicalRows, case03_caseAndU, case04_missingData, case05_raggedRows,
  case06_plantedGroup, case07_nestedGroups, case08_twoSeparateGroups, case09_pureNoise, case10_rowPermutation,
  case11_columnPermutation, case12_ownShare, case13_otherOptions, case14_determinism, case15_gapRichColumns, case16_size];
for (const c of CASES) {
  console.log('CASE ' + c.name);
  try { c(); } catch (e) { failed++; console.log('  FAIL ' + c.name + ' threw: ' + (e && e.stack || e).toString().split('\n').slice(0, 3).join(' | ')); }
}
console.log(`SUMMARY passed=${passed} failed=${failed} findings=${findings.length}`);
process.exit(0);
