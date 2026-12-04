'use strict';
/**
 * Extensive tests of linked-columns.js (ViewAlign "Linked columns", experimental).
 * Written by the orchestrator (Claude): the helpers and checkInvariants() - the independent oracle.
 * Written by GLM (glm-5.3): the case bodies; reviewed and corrected by Claude (majority finder, column expectations).
 *
 * Rules for every case:
 *  - Never edit linked-columns.js. Never change checkInvariants, ok, finding, rnd, makeRandom, plant, normalise.
 *  - Each case builds its own input (no files), calls LC.compute, runs checkInvariants on every result,
 *    and asserts its own expectations with ok(name, cond, detail).
 *  - If an expectation fails and you think the MODULE is wrong (not your test), keep the assertion and
 *    call finding('what is wrong, with the input that shows it') instead of changing the expectation.
 *  - Exits 1 if any check fails (part of tests/run-all.js); FINDING lines are read by a person.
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
      // the rule itself: >= ownShare of the letter's carriers are the pattern's (final) rows
      if (inside < P.ownShare * carriers - 1e-9) bad.push(`${p.id}: col ${c} ${m[2]}: only ${inside}/${carriers} carriers in the pattern`);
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
  const inputs = [
    ['0 rows', makeRandom(0, 10, 0, 1)],
    ['1 row', makeRandom(1, 10, 0, 2)],
    ['2 rows', makeRandom(2, 10, 0.5, 3)],
    ['3 identical rows', makeRandom(3, 10, 0, 4)],
    ['rows of length 0', makeRandom(3, 0, 0, 5)],
    ['one column only', makeRandom(6, 1, 0.3, 6)]
  ];
  for (const [label, seqs] of inputs) {
    let r = null;
    try { r = LC.compute(seqs); } catch (e) { ok('case01 ' + label + ': no throw', false, String((e && e.message) || e)); }
    if (!r) continue;
    checkInvariants('case01 ' + label, seqs, r);
    ok('case01 ' + label + ': called === 0', r.called === 0, 'called=' + r.called);
    ok('case01 ' + label + ': patterns.length === 0', r.patterns.length === 0, 'patterns=' + r.patterns.length);
  }
}
function case02_identicalRows() {
  const one = makeRandom(1, 100, 0, 5)[0];
  const seqs = Array.from({ length: 20 }, () => one);
  let r = null;
  try { r = LC.compute(seqs); } catch (e) { ok('case02: no throw', false, String((e && e.message) || e)); }
  if (!r) return;
  checkInvariants('case02', seqs, r);
  ok('case02: items === 0', r.items === 0, 'items=' + r.items);
  ok('case02: called === 0', r.called === 0, 'called=' + r.called);
  ok('case02: no patterns', r.patterns.length === 0, 'patterns=' + r.patterns.length);
}
function case03_caseAndU() {
  const raw = makeRandom(30, 120, 0.05, 7), cols = [10, 30, 50, 70, 90], prows = [0, 1, 2, 3, 4, 5, 6, 7];
  const plantMinority = (seqs, rows, cs) => cs.reduce((s, c) => {
    const cnt = {};
    for (let i = 0; i < raw.length; i++) { const ch = raw[i][c]; cnt[ch] = (cnt[ch] || 0) + 1; }
    let maj = 'A', bn = -1;
    for (const b of 'ACGT') if ((cnt[b] || 0) > bn) { bn = cnt[b] || 0; maj = b; }
    return plant(s, rows, c, 'ACGT'.split('').find(x => x !== maj));
  }, seqs);
  const seqs = plantMinority(raw, prows, cols);
  const run = (label, input) => {
    let res = null;
    try { res = LC.compute(input); } catch (e) { ok('case03 ' + label + ': no throw', false, String((e && e.message) || e)); return null; }
    checkInvariants('case03 ' + label, input, res);
    return res;
  };
  const rUp = run('upper', seqs);
  const rLow = run('lower', seqs.map(s => s.toLowerCase()));
  const rU = run('U', seqs.map(s => s.replace(/T/g, 'U')));
  if (!rUp || !rLow || !rU) return;
  ok('case03: planted group appears as a pattern (sanity)',
    rUp.patterns.some(p => p.rows.join(',') === prows.join(',')),
    'patterns=' + JSON.stringify(rUp.patterns.map(p => p.rows)));
  ok('case03: lower-case input gives identical patterns', JSON.stringify(rLow.patterns) === JSON.stringify(rUp.patterns));
  ok('case03: T->U input gives identical patterns', JSON.stringify(rU.patterns) === JSON.stringify(rUp.patterns));
}
function case04_missingData() {
  const raw = makeRandom(30, 120, 0.05, 7), cols = [10, 30, 50, 70, 90], prows = [0, 1, 2, 3, 4, 5, 6, 7];
  const plantMinority = (seqs, rows, cs) => cs.reduce((s, c) => {
    const cnt = {};
    for (let i = 0; i < raw.length; i++) { const ch = raw[i][c]; cnt[ch] = (cnt[ch] || 0) + 1; }
    let maj = 'A', bn = -1;
    for (const b of 'ACGT') if ((cnt[b] || 0) > bn) { bn = cnt[b] || 0; maj = b; }
    return plant(s, rows, c, 'ACGT'.split('').find(x => x !== maj));
  }, seqs);
  const seqs = plantMinority(raw, prows, cols);
  const withAt = (cells, chars) => seqs.map((s, i) => {
    let t = s;
    cells.forEach((p, k) => { if (p[0] === i) t = t.slice(0, p[1]) + chars[k] + t.slice(p[1] + 1); });
    return t;
  });
  const pickA = (seed, n, used) => {
    const r = rnd(seed), cells = [];
    for (let t = 0; t < 100000 && cells.length < n; t++) {
      const i = Math.floor(r() * 30), c = Math.floor(r() * 120);
      if (seqs[i][c] === 'A' && !used.some(p => p[0] === i && p[1] === c) && !cells.some(p => p[0] === i && p[1] === c)) cells.push([i, c]);
    }
    return cells;
  };
  const run = (label, input) => {
    let res = null;
    try { res = LC.compute(input); } catch (e) { ok('case04 ' + label + ': no throw', false, String((e && e.message) || e)); return null; }
    checkInvariants('case04 ' + label, input, res);
    return res;
  };
  const cells = pickA(9, 3, []);
  ok('case04: found 3 cells holding A', cells.length === 3, 'found ' + cells.length);
  const rN = cells.length === 3 ? run('N', withAt(cells, ['N', 'N', 'N'])) : null;
  const rD = cells.length === 3 ? run('dash', withAt(cells, ['-', '-', '-'])) : null;
  if (rN && rD) ok('case04: A->N and A->- give identical patterns', JSON.stringify(rN.patterns) === JSON.stringify(rD.patterns));
  const cells2 = pickA(10, 6, cells);
  ok('case04: found 6 more cells holding A', cells2.length === 6, 'found ' + cells2.length);
  const rI = cells2.length === 6 ? run('IUPAC', withAt(cells2, ['R', 'Y', 'S', 'W', 'K', 'M'])) : null;
  const rD2 = cells2.length === 6 ? run('dash2', withAt(cells2, ['-', '-', '-', '-', '-', '-'])) : null;
  if (rI && rD2) ok('case04: IUPAC codes behave like -', JSON.stringify(rI.patterns) === JSON.stringify(rD2.patterns));
}
function case05_raggedRows() {
  const raw = makeRandom(30, 120, 0.05, 7), cols = [10, 30, 50, 70, 90], prows = [0, 1, 2, 3, 4, 5, 6, 7];
  const plantMinority = (seqs, rows, cs) => cs.reduce((s, c) => {
    const cnt = {};
    for (let i = 0; i < raw.length; i++) { const ch = raw[i][c]; cnt[ch] = (cnt[ch] || 0) + 1; }
    let maj = 'A', bn = -1;
    for (const b of 'ACGT') if ((cnt[b] || 0) > bn) { bn = cnt[b] || 0; maj = b; }
    return plant(s, rows, c, 'ACGT'.split('').find(x => x !== maj));
  }, seqs);
  const seqs = plantMinority(raw, prows, cols);
  const cutRows = [2, 9, 17, 23, 28];
  const ragged = seqs.map((s, i) => cutRows.includes(i) ? s.slice(0, 110) : s);
  const padded = seqs.map((s, i) => cutRows.includes(i) ? s.slice(0, 110) + '----------' : s);
  const run = (label, input) => {
    let res = null;
    try { res = LC.compute(input); } catch (e) { ok('case05 ' + label + ': no throw', false, String((e && e.message) || e)); return null; }
    checkInvariants('case05 ' + label, input, res);
    return res;
  };
  const rR = run('ragged', ragged), rP = run('padded', padded);
  if (rR && rP) ok('case05: ragged rows give the same result as padding with -', JSON.stringify(rR) === JSON.stringify(rP));
}
// share of the rows carrying row g's letter at column c that are in `rows` (orchestrator fix 2026-12-04)
function groupShare(seqs, rows, c) { const b = seqs[rows[0]][c]; let all = 0, inG = 0; seqs.forEach((s, i) => { if (s[c] === b) { all++; if (rows.includes(i)) inG++; } }); return inG / all; }

function case06_plantedGroup() {
  const raw = makeRandom(40, 300, 0.02, 11);
  const prows = [3, 8, 15, 22, 30, 31, 35, 39], pcols = [20, 60, 100, 150, 200, 260];
  const plantMinority = (seqs, rows, cs) => cs.reduce((s, c) => {
    const cnt = {};
    for (let i = 0; i < raw.length; i++) { const ch = raw[i][c]; cnt[ch] = (cnt[ch] || 0) + 1; }
    let maj = 'A', bn = -1;
    for (const b of 'ACGT') if ((cnt[b] || 0) > bn) { bn = cnt[b] || 0; maj = b; }
    return plant(s, rows, c, 'ACGT'.split('').find(x => x !== maj));
  }, seqs);
  const seqs = plantMinority(raw, prows, pcols);
  let r = null;
  try { r = LC.compute(seqs); } catch (e) { ok('case06: no throw', false, String((e && e.message) || e)); }
  if (!r) return;
  checkInvariants('case06', seqs, r);
  const hits = r.patterns.filter(p => p.strong && p.rows.join(',') === prows.join(','));
  ok('case06: exactly one strong pattern with exactly the planted rows', hits.length === 1,
    'hits=' + hits.length + ' strongCount=' + r.strongCount +
    ' patterns=' + JSON.stringify(r.patterns.map(p => ({ rows: p.rows, cols: p.columns, strong: p.strong }))));
  if (hits.length === 1) {
    // a planted column marks the group exactly when >= 90 % of its letter's carriers are group rows (noise may add carriers)
    const want = pcols.filter(c => groupShare(seqs, prows, c) >= 0.9), notWant = pcols.filter(c => !want.includes(c));
    const missing = want.filter(c => !hits[0].columns.includes(c)), extra = notWant.filter(c => hits[0].columns.includes(c));
    ok('case06: planted columns with >= 90 % of carriers in the group mark it, the others do not', !missing.length && !extra.length,
      'want=' + want + ' missing=' + missing + ' extra=' + extra + ' columns=' + JSON.stringify(hits[0].columns));
  }
}
function case07_nestedGroups() {
  const raw = makeRandom(48, 400, 0.02, 13);
  const grows = Array.from({ length: 16 }, (_, i) => i), srows = [0, 1, 2, 3, 4, 5];
  const gcols = [20, 100, 180, 260, 340], scols = [60, 140, 220, 300, 380];
  const plantMinority = (seqs, rows, cs) => cs.reduce((s, c) => {
    const cnt = {};
    for (let i = 0; i < raw.length; i++) { const ch = raw[i][c]; cnt[ch] = (cnt[ch] || 0) + 1; }
    let maj = 'A', bn = -1;
    for (const b of 'ACGT') if ((cnt[b] || 0) > bn) { bn = cnt[b] || 0; maj = b; }
    return plant(s, rows, c, 'ACGT'.split('').find(x => x !== maj));
  }, seqs);
  let seqs = plantMinority(raw, grows, gcols);
  seqs = plantMinority(seqs, srows, scols);
  let r = null;
  try { r = LC.compute(seqs); } catch (e) { ok('case07: no throw', false, String((e && e.message) || e)); }
  if (!r) return;
  checkInvariants('case07', seqs, r);
  const big = r.patterns.filter(p => p.strong && p.rows.join(',') === grows.join(','));
  const small = r.patterns.filter(p => p.strong && p.rows.join(',') === srows.join(','));
  ok('case07: one strong 16-row pattern', big.length === 1, 'hits=' + big.length + ' strongCount=' + r.strongCount);
  ok('case07: one strong 6-row pattern', small.length === 1, 'hits=' + small.length);
  if (big.length === 1 && small.length === 1) {
    ok('case07: 6-row parent is the 16-row pattern', small[0].parent === big[0].id, 'parent=' + small[0].parent);
    ok('case07: 6-row strongParent is the 16-row pattern', small[0].strongParent === big[0].id, 'strongParent=' + small[0].strongParent);
    const sc = small[0].columns;
    const want = scols.filter(c => groupShare(seqs, srows, c) >= 0.9);
    ok('case07: 6-row columns are its planted columns with >= 90 % of carriers in the group', want.every(c => sc.includes(c)) && scols.filter(c => !want.includes(c)).every(c => !sc.includes(c)),
      'want=' + want + ' columns=' + JSON.stringify(sc));
    ok('case07: 6-row columns exclude the 16-row planted columns', gcols.every(c => !sc.includes(c)),
      'columns=' + JSON.stringify(sc));
  }
}
function case08_twoSeparateGroups() {
  const raw = makeRandom(50, 300, 0.02, 17);
  const g1 = [0, 1, 2, 3, 4, 5, 6], c1 = [20, 90, 160, 230];
  const g2 = [20, 21, 22, 23, 24, 25, 26], c2 = [40, 110, 180, 250];
  const plantMinority = (seqs, rows, cs) => cs.reduce((s, c) => {
    const cnt = {};
    for (let i = 0; i < raw.length; i++) { const ch = raw[i][c]; cnt[ch] = (cnt[ch] || 0) + 1; }
    let maj = 'A', bn = -1;
    for (const b of 'ACGT') if ((cnt[b] || 0) > bn) { bn = cnt[b] || 0; maj = b; }
    return plant(s, rows, c, 'ACGT'.split('').find(x => x !== maj));
  }, seqs);
  let seqs = plantMinority(raw, g1, c1);
  seqs = plantMinority(seqs, g2, c2);
  let r = null;
  try { r = LC.compute(seqs); } catch (e) { ok('case08: no throw', false, String((e && e.message) || e)); }
  if (!r) return;
  checkInvariants('case08', seqs, r);
  const p1 = r.patterns.filter(p => p.strong && p.rows.join(',') === g1.join(','));
  const p2 = r.patterns.filter(p => p.strong && p.rows.join(',') === g2.join(','));
  ok('case08: one strong pattern with exactly group 1 rows', p1.length === 1, 'hits=' + p1.length + ' strongCount=' + r.strongCount);
  ok('case08: one strong pattern with exactly group 2 rows', p2.length === 1, 'hits=' + p2.length);
  if (p1.length === 1 && p2.length === 1) {
    const shared = p1[0].rows.filter(x => p2[0].rows.includes(x));
    ok('case08: the two patterns have disjoint rows', shared.length === 0, 'shared=' + JSON.stringify(shared));
    ok('case08: neither pattern is the other\'s parent', p1[0].parent !== p2[0].id && p2[0].parent !== p1[0].id,
      'parents=' + p1[0].parent + ',' + p2[0].parent);
  }
}
function case09_pureNoise() {
  let strongSeeds = 0, totalCalled = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const seqs = makeRandom(30, 300, 0.05, seed);
    let r = null;
    try { r = LC.compute(seqs); } catch (e) { ok('case09 seed ' + seed + ': no throw', false, String((e && e.message) || e)); continue; }
    checkInvariants('case09 seed ' + seed, seqs, r);
    totalCalled += r.called;
    if (r.strongCount > 0) strongSeeds++;
    console.log('  case09 seed ' + seed + ': called=' + r.called + ' strongCount=' + r.strongCount);
  }
  console.log('  case09: seeds with strongCount>0 = ' + strongSeeds + ' of 20, total called = ' + totalCalled);
  ok('case09: strongCount === 0 for at least 18 of 20 seeds', strongSeeds <= 2, strongSeeds + ' seeds had strongCount>0');
}
function case10_rowPermutation() {
  const raw = makeRandom(48, 400, 0.02, 13);
  const grows = Array.from({ length: 16 }, (_, i) => i), srows = [0, 1, 2, 3, 4, 5];
  const gcols = [20, 100, 180, 260, 340], scols = [60, 140, 220, 300, 380];
  const plantMinority = (seqs, rows, cs) => cs.reduce((s, c) => {
    const cnt = {};
    for (let i = 0; i < raw.length; i++) { const ch = raw[i][c]; cnt[ch] = (cnt[ch] || 0) + 1; }
    let maj = 'A', bn = -1;
    for (const b of 'ACGT') if ((cnt[b] || 0) > bn) { bn = cnt[b] || 0; maj = b; }
    return plant(s, rows, c, 'ACGT'.split('').find(x => x !== maj));
  }, seqs);
  let seqs = plantMinority(raw, grows, gcols);
  seqs = plantMinority(seqs, srows, scols);
  const r0 = rnd(101), perm = Array.from({ length: seqs.length }, (_, i) => i);
  for (let i = perm.length - 1; i > 0; i--) { const j = Math.floor(r0() * (i + 1)); const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
  const permuted = perm.map(i => seqs[i]);   // new row i is old row perm[i]
  let rA = null, rB = null;
  try { rA = LC.compute(seqs); } catch (e) { ok('case10: no throw (original)', false, String((e && e.message) || e)); }
  try { rB = LC.compute(permuted); } catch (e) { ok('case10: no throw (permuted)', false, String((e && e.message) || e)); }
  if (rA) checkInvariants('case10 original', seqs, rA);
  if (rB) checkInvariants('case10 permuted', permuted, rB);
  if (!rA || !rB) return;
  const key = (rows, cols) => JSON.stringify({ rows: rows.slice().sort((a, b) => a - b), columns: cols.slice().sort((a, b) => a - b) });
  const setA = new Set(rA.patterns.filter(p => p.strong).map(p => key(p.rows, p.columns)));
  const setB = new Set(rB.patterns.filter(p => p.strong).map(p => key(p.rows.map(i => perm[i]), p.columns)));
  const same = setA.size === setB.size && Array.from(setA).every(k => setB.has(k));
  ok('case10: strong patterns (rows + columns) unchanged by row permutation', same,
    'original=' + JSON.stringify(Array.from(setA)) + ' permuted=' + JSON.stringify(Array.from(setB)));
  if (!same) finding('row order changes the strong patterns (case07 input 48x400 seed 13, row perm seed 101): original=' +
    JSON.stringify(Array.from(setA)) + ' mapped-back=' + JSON.stringify(Array.from(setB)));
}
function case11_columnPermutation() {
  const raw = makeRandom(48, 400, 0.02, 13);
  const grows = Array.from({ length: 16 }, (_, i) => i), srows = [0, 1, 2, 3, 4, 5];
  const gcols = [20, 100, 180, 260, 340], scols = [60, 140, 220, 300, 380];
  const plantMinority = (seqs, rows, cs) => cs.reduce((s, c) => {
    const cnt = {};
    for (let i = 0; i < raw.length; i++) { const ch = raw[i][c]; cnt[ch] = (cnt[ch] || 0) + 1; }
    let maj = 'A', bn = -1;
    for (const b of 'ACGT') if ((cnt[b] || 0) > bn) { bn = cnt[b] || 0; maj = b; }
    return plant(s, rows, c, 'ACGT'.split('').find(x => x !== maj));
  }, seqs);
  let seqs = plantMinority(raw, grows, gcols);
  seqs = plantMinority(seqs, srows, scols);
  const r0 = rnd(103), cperm = Array.from({ length: seqs[0].length }, (_, i) => i);
  for (let i = cperm.length - 1; i > 0; i--) { const j = Math.floor(r0() * (i + 1)); const t = cperm[i]; cperm[i] = cperm[j]; cperm[j] = t; }
  const permuted = seqs.map(s => cperm.map(c => s[c]).join(''));   // new column c is old column cperm[c]
  let rA = null, rB = null;
  try { rA = LC.compute(seqs); } catch (e) { ok('case11: no throw (original)', false, String((e && e.message) || e)); }
  try { rB = LC.compute(permuted); } catch (e) { ok('case11: no throw (permuted)', false, String((e && e.message) || e)); }
  if (rA) checkInvariants('case11 original', seqs, rA);
  if (rB) checkInvariants('case11 permuted', permuted, rB);
  if (!rA || !rB) return;
  console.log('  case11: called original=' + rA.called + ' permuted=' + rB.called + ' (diff ' + Math.abs(rA.called - rB.called) + ')');
  const key = (rows, cols) => JSON.stringify({ rows: rows.slice().sort((a, b) => a - b), columns: cols.slice().sort((a, b) => a - b) });
  const setA = new Set(rA.patterns.filter(p => p.strong).map(p => key(p.rows, p.columns)));
  const setB = new Set(rB.patterns.filter(p => p.strong).map(p => key(p.rows, p.columns.map(c => cperm[c]))));
  const same = setA.size === setB.size && Array.from(setA).every(k => setB.has(k));
  ok('case11: strong patterns unchanged by column permutation', same,
    'original=' + JSON.stringify(Array.from(setA)) + ' permuted=' + JSON.stringify(Array.from(setB)));
  if (!same) finding('column order changes the strong patterns (case07 input 48x400 seed 13, column perm seed 103): original=' +
    JSON.stringify(Array.from(setA)) + ' mapped-back=' + JSON.stringify(Array.from(setB)));
}
function case12_ownShare() {
  const raw = makeRandom(48, 400, 0.02, 13);
  const grows = Array.from({ length: 16 }, (_, i) => i), srows = [0, 1, 2, 3, 4, 5];
  const gcols = [20, 100, 180, 260, 340], scols = [60, 140, 220, 300, 380];
  const plantMinority = (seqs, rows, cs) => cs.reduce((s, c) => {
    const cnt = {};
    for (let i = 0; i < raw.length; i++) { const ch = raw[i][c]; cnt[ch] = (cnt[ch] || 0) + 1; }
    let maj = 'A', bn = -1;
    for (const b of 'ACGT') if ((cnt[b] || 0) > bn) { bn = cnt[b] || 0; maj = b; }
    return plant(s, rows, c, 'ACGT'.split('').find(x => x !== maj));
  }, seqs);
  let seqs = plantMinority(raw, grows, gcols);
  seqs = plantMinority(seqs, srows, scols);
  // 3 extra rows outside the groups carrying the minority base of ONE 16-row column (gcols[0])
  const c0 = gcols[0];
  const cnt = {}; for (let i = 0; i < raw.length; i++) { const ch = raw[i][c0]; cnt[ch] = (cnt[ch] || 0) + 1; }
  let maj = 'A', bn = -1;
  for (const b of 'ACGT') if ((cnt[b] || 0) > bn) { bn = cnt[b] || 0; maj = b; }
  const extra = makeRandom(3, 400, 0.02, 19).map(s => s.slice(0, c0) + 'ACGT'.split('').find(x => x !== maj) + s.slice(c0 + 1));
  const input = seqs.concat(extra);
  const shares = [1, 0.95, 0.9, 0.85, 0.8, 0.7, 0.6, 0.5];
  let called0 = null, prev = -1, mono = true;
  const strongCounts = [];
  for (const os of shares) {
    let r = null;
    try { r = LC.compute(input, { ownShare: os }); } catch (e) { ok('case12 ownShare=' + os + ': no throw', false, String((e && e.message) || e)); continue; }
    checkInvariants('case12 ownShare=' + os, input, r, { ownShare: os });
    if (called0 === null) called0 = r.called;
    ok('case12 ownShare=' + os + ': called unchanged', r.called === called0, 'called=' + r.called + ' first=' + called0);
    if (r.strongCount < prev) mono = false;
    prev = r.strongCount;
    strongCounts.push(os + ':' + r.strongCount);
    console.log('  case12 ownShare=' + os + ': called=' + r.called + ' strongCount=' + r.strongCount);
  }
  ok('case12: strongCount never decreases as ownShare decreases', mono, 'strongCounts=' + strongCounts.join(' '));
  for (const bad of [1.5, -1]) {
    let threw = false, msg = '';
    try { LC.compute(input, { ownShare: bad }); } catch (e) { threw = true; msg = String((e && e.message) || e); }
    ok('case12 ownShare=' + bad + ': no throw', !threw, msg);
  }
}
function case13_otherOptions() {
  const raw = makeRandom(40, 300, 0.02, 11);
  const prows = [3, 8, 15, 22, 30, 31, 35, 39], pcols = [20, 60, 100, 150, 200, 260];
  const plantMinority = (seqs, rows, cs) => cs.reduce((s, c) => {
    const cnt = {};
    for (let i = 0; i < raw.length; i++) { const ch = raw[i][c]; cnt[ch] = (cnt[ch] || 0) + 1; }
    let maj = 'A', bn = -1;
    for (const b of 'ACGT') if ((cnt[b] || 0) > bn) { bn = cnt[b] || 0; maj = b; }
    return plant(s, rows, c, 'ACGT'.split('').find(x => x !== maj));
  }, seqs);
  const seqs = plantMinority(raw, prows, pcols);
  for (const sh of [1, 5, 10]) for (const sd of [1, 2, 3]) {
    const opts = { shuffles: sh, seed: sd };
    let r = null;
    try { r = LC.compute(seqs, opts); } catch (e) { ok('case13 shuffles=' + sh + ' seed=' + sd + ': no throw', false, String((e && e.message) || e)); continue; }
    checkInvariants('case13 shuffles=' + sh + ' seed=' + sd, seqs, r, opts);
    const hit = r.patterns.filter(p => p.strong && p.rows.join(',') === prows.join(','));
    ok('case13 shuffles=' + sh + ' seed=' + sd + ': planted group found as a strong pattern', hit.length === 1,
      'hits=' + hit.length + ' strongCount=' + r.strongCount);
  }
  for (const sc of [1, 5]) {
    const opts = { strongCols: sc };
    let r = null;
    try { r = LC.compute(seqs, opts); } catch (e) { ok('case13 strongCols=' + sc + ': no throw', false, String((e && e.message) || e)); continue; }
    checkInvariants('case13 strongCols=' + sc, seqs, r, opts);
    const bad = r.patterns.filter(p => p.strong !== (p.columns.length >= sc));
    ok('case13 strongCols=' + sc + ': strong flag follows the column count', bad.length === 0,
      'bad=' + JSON.stringify(bad.map(p => ({ id: p.id, strong: p.strong, columns: p.columns.length }))));
  }
}
function case14_determinism() {
  const raw = makeRandom(48, 400, 0.02, 13);
  const grows = Array.from({ length: 16 }, (_, i) => i), srows = [0, 1, 2, 3, 4, 5];
  const gcols = [20, 100, 180, 260, 340], scols = [60, 140, 220, 300, 380];
  const plantMinority = (seqs, rows, cs) => cs.reduce((s, c) => {
    const cnt = {};
    for (let i = 0; i < raw.length; i++) { const ch = raw[i][c]; cnt[ch] = (cnt[ch] || 0) + 1; }
    let maj = 'A', bn = -1;
    for (const b of 'ACGT') if ((cnt[b] || 0) > bn) { bn = cnt[b] || 0; maj = b; }
    return plant(s, rows, c, 'ACGT'.split('').find(x => x !== maj));
  }, seqs);
  let seqs = plantMinority(raw, grows, gcols);
  seqs = plantMinority(seqs, srows, scols);
  const before = JSON.stringify(seqs);
  const jsons = [];
  for (let t = 0; t < 3; t++) {
    let r = null;
    try { r = LC.compute(seqs); } catch (e) { ok('case14: no throw (run ' + (t + 1) + ')', false, String((e && e.message) || e)); return; }
    checkInvariants('case14 run ' + (t + 1), seqs, r);
    jsons.push(JSON.stringify(r));
  }
  ok('case14: three runs give identical JSON', jsons.length === 3 && jsons[0] === jsons[1] && jsons[1] === jsons[2]);
  ok('case14: compute does not modify its input', JSON.stringify(seqs) === before);
}
function case15_gapRichColumns() {
  const raw = makeRandom(40, 300, 0.02, 11);
  const prows = [3, 8, 15, 22, 30, 31, 35, 39], pcols = [20, 60, 100, 150, 200, 260];
  const plantMinority = (seqs, rows, cs) => cs.reduce((s, c) => {
    const cnt = {};
    for (let i = 0; i < raw.length; i++) { const ch = raw[i][c]; cnt[ch] = (cnt[ch] || 0) + 1; }
    let maj = 'A', bn = -1;
    for (const b of 'ACGT') if ((cnt[b] || 0) > bn) { bn = cnt[b] || 0; maj = b; }
    return plant(s, rows, c, 'ACGT'.split('').find(x => x !== maj));
  }, seqs);
  const seqs = plantMinority(raw, prows, pcols);
  // 24 of 40 rows (60 %) get '-' at 50 columns, two of which are planted columns
  const rr = rnd(29);
  const rows = Array.from({ length: 40 }, (_, i) => i);
  for (let i = rows.length - 1; i > 0; i--) { const j = Math.floor(rr() * (i + 1)); const t = rows[i]; rows[i] = rows[j]; rows[j] = t; }
  const gapRows = rows.slice(0, 24);
  const others = Array.from({ length: 300 }, (_, i) => i).filter(c => !pcols.includes(c));
  for (let i = others.length - 1; i > 0; i--) { const j = Math.floor(rr() * (i + 1)); const t = others[i]; others[i] = others[j]; others[j] = t; }
  const gapCols = pcols.slice(0, 2).concat(others.slice(0, 48));
  const gapped = seqs.map((s, i) => gapRows.includes(i)
    ? gapCols.reduce((t, c) => t.slice(0, c) + '-' + t.slice(c + 1), s) : s);
  let r = null;
  try { r = LC.compute(gapped); } catch (e) { ok('case15: no throw', false, String((e && e.message) || e)); return; }
  checkInvariants('case15', gapped, r);
  const M = normalise(gapped), N = M.length;
  const bad = [];
  r.patterns.forEach(p => p.columns.forEach(c => {
    let cov = 0; for (let i = 0; i < N; i++) if (M[i][c] !== '-') cov++;
    if (cov < 0.5 * N) bad.push('col ' + c + ' (' + cov + '/' + N + ' bases)');
  }));
  ok('case15: no pattern column has < 50 % bases', bad.length === 0, 'bad=' + JSON.stringify(bad.slice(0, 10)));
}
function case16_size() {
  const raw = makeRandom(1000, 600, 0.03, 21);
  const rr = rnd(31), all = Array.from({ length: 1000 }, (_, i) => i);
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rr() * (i + 1)); const t = all[i]; all[i] = all[j]; all[j] = t; }
  const prows = all.slice(0, 30).sort((a, b) => a - b);
  const pcols = [50, 150, 250, 350, 550];
  const plantMinority = (seqs, rows, cs) => cs.reduce((s, c) => {
    const cnt = {};
    for (let i = 0; i < raw.length; i++) { const ch = raw[i][c]; cnt[ch] = (cnt[ch] || 0) + 1; }
    let maj = 'A', bn = -1;
    for (const b of 'ACGT') if ((cnt[b] || 0) > bn) { bn = cnt[b] || 0; maj = b; }
    return plant(s, rows, c, 'ACGT'.split('').find(x => x !== maj));
  }, seqs);
  const seqs = plantMinority(raw, prows, pcols);
  const t0 = Date.now();
  let r = null;
  try { r = LC.compute(seqs); } catch (e) { ok('case16: no throw', false, String((e && e.message) || e)); return; }
  const ms = Date.now() - t0;
  console.log('  case16: compute took ' + ms + ' ms (rows=' + r.rows + ', items=' + r.items + ', pairs=' + r.pairs + ', called=' + r.called + ')');
  checkInvariants('case16', seqs, r);
  ok('case16: finished in under 30000 ms', ms < 30000, ms + ' ms');
  const hit = r.patterns.filter(p => p.rows.length <= 32 && prows.every(x => p.rows.includes(x)));
  ok('case16: planted 30-row group found', hit.length >= 1,
    'hits=' + hit.length + ' first=' + (hit[0] ? JSON.stringify({ rows: hit[0].rows.length, columns: hit[0].columns, strong: hit[0].strong }) : 'none'));
}

const CASES = [case01_tinyInputs, case02_identicalRows, case03_caseAndU, case04_missingData, case05_raggedRows,
  case06_plantedGroup, case07_nestedGroups, case08_twoSeparateGroups, case09_pureNoise, case10_rowPermutation,
  case11_columnPermutation, case12_ownShare, case13_otherOptions, case14_determinism, case15_gapRichColumns, case16_size];
for (const c of CASES) {
  console.log('CASE ' + c.name);
  try { c(); } catch (e) { failed++; console.log('  FAIL ' + c.name + ' threw: ' + (e && e.stack || e).toString().split('\n').slice(0, 3).join(' | ')); }
}
console.log(`SUMMARY passed=${passed} failed=${failed} findings=${findings.length}`);
process.exit(failed ? 1 : 0);
