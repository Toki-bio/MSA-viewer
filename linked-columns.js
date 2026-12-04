/*
 * linked-columns.js - which letters at different columns travel together across the rows.
 *
 * Item: a letter that differs from its column's majority (A, C, G, T only; gaps, N and other codes
 * are missing data). A pair is two items at two columns; it counts the rows that carry both and
 * compares that with chance (rows with item 1 x rows with item 2 / rows covering both columns).
 * A ratio alone ranks nothing: with 3-4 carriers random columns reach ratios of 7-11. So a pair
 * is CALLED only when its ratio beats every pair with as many or more joint carriers in column-shuffled
 * copies of the same alignment (each column's cells permuted among rows; seeded, reproducible).
 * Called pairs whose carrier rows are >= 90 % the same (Jaccard) merge into one PATTERN; a column marks
 * a pattern only if its own letter is carried by nearly the same rows (>= 90 %). Each pattern sits under
 * the smallest larger pattern that holds >= 90 % of its rows (a tree). Patterns marked by >= 3 columns
 * are "strong"; the others are shown only on request (owner's choice 2026-12-04: tree + >= 3 columns).
 *
 * Tested first as a prototype on SubFam rows of eastern mole SINEs (aln_combos/saq_test, 2026-12-04):
 * held-out shuffles gave 0-6 false calls against 70-422 real ones.
 *
 * Pure functions, no DOM.
 */
(function (root) {
  'use strict';

  var DEFAULTS = {
    minCarriers: 2,     // an item needs at least this many rows
    minBoth: 3,         // a pair needs at least this many rows carrying both items
    core: 0.5,          // a column is used when at least this share of rows has a base there
    shuffles: 5,        // column-shuffled copies for the cutoff
    seed: 1,            // first shuffle seed (seeds seed .. seed+shuffles-1)
    merge: 0.9,         // Jaccard of carrier rows to merge two sets into one pattern
    ownShare: 0.9,      // a column marks a pattern when >= this share of its own carriers are the pattern's rows
    nestShare: 0.9,     // a pattern sits under a larger one holding >= this share of its rows
    strongCols: 3       // patterns with at least this many marking columns are strong
  };

  function resolve(o) { var P = {}, k; for (k in DEFAULTS) P[k] = DEFAULTS[k]; if (o) for (k in o) if (o[k] != null) P[k] = o[k]; return P; }

  function matrix(seqs) {
    var L = 0, i;
    for (i = 0; i < seqs.length; i++) if (seqs[i].length > L) L = seqs[i].length;
    var M = [];
    for (i = 0; i < seqs.length; i++) {
      var s = seqs[i].toUpperCase(), row = new Array(L);
      for (var c = 0; c < L; c++) { var ch = c < s.length ? s.charAt(c) : '-'; if (ch === 'U') ch = 'T'; row[c] = (ch === 'A' || ch === 'C' || ch === 'G' || ch === 'T') ? ch : '-'; }
      M.push(row);
    }
    return { M: M, N: seqs.length, L: L };
  }

  function xorshift(seed) { var s = (seed >>> 0) || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

  function shuffled(mx, seed) {
    var M = mx.M.map(function (r) { return r.slice(); }), rnd = xorshift(seed), N = mx.N;
    for (var c = 0; c < mx.L; c++) for (var i = N - 1; i > 0; i--) { var j = Math.floor(rnd() * (i + 1)); var t = M[i][c]; M[i][c] = M[j][c]; M[j][c] = t; }
    return { M: M, N: N, L: mx.L };
  }

  // bit sets over rows
  function Bits(N) { this.w = Math.ceil(N / 32); this.a = new Uint32Array(this.w); }
  function pop(x) { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24; }
  function setBit(b, i) { b.a[i >> 5] |= (1 << (i & 31)); }
  function andCount(a, b) { var n = 0; for (var k = 0; k < a.w; k++) n += pop(a.a[k] & b.a[k]); return n; }
  function and3Count(a, b, c) { var n = 0; for (var k = 0; k < a.w; k++) n += pop(a.a[k] & b.a[k] & c.a[k]); return n; }
  function members(a, b, N) { var o = []; for (var i = 0; i < N; i++) { var m = 1 << (i & 31); if ((a.a[i >> 5] & m) && (b.a[i >> 5] & m)) o.push(i); } return o; }

  // items and all pairs with >= minBoth joint carriers
  function pairsOf(mx, P) {
    var N = mx.N, L = mx.L, M = mx.M, cov = [], items = [], c, i;
    for (c = 0; c < L; c++) {
      var cv = new Bits(N), by = {}, nc = 0;
      for (i = 0; i < N; i++) { var ch = M[i][c]; if (ch === '-') continue; setBit(cv, i); nc++; (by[ch] = by[ch] || []).push(i); }
      cov.push(cv);
      if (nc < P.core * N) continue;
      var letters = Object.keys(by).sort(function (x, y) { return by[y].length - by[x].length || (x < y ? -1 : 1); });
      // letters tied for the highest count are all items (owner 2026-12-04), each against the first other tied letter;
      // otherwise every letter but the most common one is an item
      var top = letters.length ? by[letters[0]].length : 0, tied = 0;
      while (tied < letters.length && by[letters[tied]].length === top) tied++;
      for (var k = tied > 1 ? 0 : 1; k < letters.length; k++) {
        var rows = by[letters[k]];
        if (rows.length < P.minCarriers) continue;
        var b = new Bits(N); rows.forEach(function (r) { setBit(b, r); });
        items.push({ col: c, letter: letters[k], majority: letters[k === 0 ? 1 : 0], set: b, n: rows.length });
      }
    }
    var pairs = [];
    for (var x = 0; x < items.length; x++) for (var y = x + 1; y < items.length; y++) {
      var A = items[x], B = items[y];
      if (A.col === B.col) continue;
      var both = andCount(A.set, B.set);
      if (both < P.minBoth) continue;
      var cvb = new Bits(N); for (var w = 0; w < cvb.w; w++) cvb.a[w] = cov[A.col].a[w] & cov[B.col].a[w];
      var nCov = 0; for (w = 0; w < cvb.w; w++) nCov += pop(cvb.a[w]);
      var nA = and3Count(A.set, cvb, cvb), nB = and3Count(B.set, cvb, cvb);
      var expd = nA * nB / nCov;
      pairs.push({ a: A, b: B, both: both, expected: expd, ratio: both / expd });
    }
    return { items: items, pairs: pairs };
  }

  // envelope[b] = highest shuffled ratio among pairs with >= b joint carriers
  function envelope(mx, P) {
    var maxB = 0, rec = [];
    for (var s = 0; s < P.shuffles; s++) {
      var pp = pairsOf(shuffled(mx, P.seed + s), P).pairs;
      pp.forEach(function (p) { rec.push(p); if (p.both > maxB) maxB = p.both; });
    }
    var env = new Array(maxB + 2).fill(0);
    rec.forEach(function (p) { if (p.ratio > env[p.both]) env[p.both] = p.ratio; });
    for (var b = maxB; b >= 0; b--) env[b] = Math.max(env[b], env[b + 1] || 0);
    return { env: env, shuffledPairs: rec.length };
  }

  function compute(seqs, opts) {
    var P = resolve(opts);
    var mx = matrix(seqs), N = mx.N;
    var real = pairsOf(mx, P);
    var E = envelope(mx, P);
    var cut = function (b) { return b < E.env.length ? E.env[b] : 0; };
    var called = real.pairs.filter(function (p) { return p.ratio > cut(p.both); });
    // strongest first: among carrier sets of equal size, the one met first (highest ratio) seeds the pattern
    called.sort(function (p, q) { return q.ratio - p.ratio || q.both - p.both; });
    // exact carrier sets of called pairs
    var exact = new Map();
    called.forEach(function (p) {
      var rows = members(p.a.set, p.b.set, N), key = rows.join(',');
      if (!exact.has(key)) exact.set(key, { rows: rows, cols: new Map(), pairs: 0 });
      var e = exact.get(key); e.pairs++;
      // candidate marking columns (the item at each); whether one marks the pattern is decided on the final rows below
      e.cols.set(p.a.col, p.a); e.cols.set(p.b.col, p.b);
    });
    var sets = Array.from(exact.values()).sort(function (x, y) { return y.rows.length - x.rows.length; });   // stable: ties keep ratio order
    var jac = function (a, bset) { var i = 0; a.forEach(function (x) { if (bset.has(x)) i++; }); return i / (a.length + bset.size - i); };
    var pats = [];
    sets.forEach(function (e) {
      var hit = null;
      for (var q = 0; q < pats.length; q++) if (jac(e.rows, pats[q].rowSet) >= P.merge) { hit = pats[q]; break; }
      if (hit) { e.cols.forEach(function (v, k) { if (!hit.cols.has(k)) hit.cols.set(k, v); }); hit.pairs += e.pairs; hit.merged++; }
      else pats.push({ rows: e.rows, rowSet: new Set(e.rows), cols: new Map(e.cols), pairs: e.pairs, merged: 1 });
    });
    // a column marks a pattern when >= ownShare of the rows carrying its letter are the pattern's rows (its final rows,
    // after merging; GLM logic review 2026-12-04: deciding it per pair let merged patterns keep columns below the share)
    pats.forEach(function (p) {
      var keep = new Map();
      p.cols.forEach(function (it, c) {
        var inside = 0; members(it.set, it.set, N).forEach(function (r) { if (p.rowSet.has(r)) inside++; });
        if (inside >= P.ownShare * it.n) keep.set(c, it.majority + '>' + it.letter);
      });
      p.cols = keep;
    });
    pats.forEach(function (p, i) { p.id = 'P' + (i + 1); p.strong = p.cols.size >= P.strongCols; });
    // tree: parent = smallest larger pattern holding >= nestShare of the rows; computed among all and among strong only
    function parents(pool) {
      var par = {};
      pool.forEach(function (p) {
        var best = null;
        pool.forEach(function (q) {
          if (q === p || q.rows.length <= p.rows.length) return;
          var k = 0; p.rows.forEach(function (r) { if (q.rowSet.has(r)) k++; });
          if (k >= P.nestShare * p.rows.length && (!best || q.rows.length < best.rows.length)) best = q;
        });
        par[p.id] = best ? best.id : null;
      });
      return par;
    }
    var strong = pats.filter(function (p) { return p.strong; });
    var parAll = parents(pats), parStrong = parents(strong);
    var out = pats.map(function (p) {
      var cols = Array.from(p.cols.keys()).sort(function (a, b) { return a - b; });
      return { id: p.id, rows: p.rows, columns: cols, changes: cols.map(function (c) { return p.cols.get(c); }), pairs: p.pairs,
        strong: p.strong, parent: parAll[p.id], strongParent: p.strong ? parStrong[p.id] : null };
    });
    return {
      params: P, rows: N, columns: mx.L, items: real.items.length, pairs: real.pairs.length,
      shuffledPairs: E.shuffledPairs, called: called.length, patterns: out,
      strongCount: strong.length
    };
  }

  var api = { compute: compute, DEFAULTS: DEFAULTS, _shuffled: shuffled, _matrix: matrix };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LinkedColumns = api;
})(typeof self !== 'undefined' ? self : this);
