/*
 * specific-snps.js - letters specific to a set of rows (owner 2026-12-05: "for selected sequences, highlight snps
 * specific for them (with fuzzy/threshold)").
 * A column is specific to the selected rows when one letter is carried by >= inShare of the selected rows that have a
 * residue there and by <= outShare of the other rows that have a residue there. Gaps, '.', and (in nucleotides) N and
 * other ambiguity codes are missing data; in proteins X, B, Z, J and '*' are. A column needs a residue in >= minSelBase
 * of the selected rows and in at least one other row.
 * Pure: no DOM. Browser: window.SpecificSnps; Node: module.exports.
 */
(function (root) {
  'use strict';
  var DEFAULTS = { inShare: 0.9, outShare: 0.1, minSelBase: 0.5, protein: false };

  function residue(ch, protein) {
    if (!ch) return null;
    var c = ch.toUpperCase();
    if (protein) return (c >= 'A' && c <= 'Z' && 'XBZJ'.indexOf(c) < 0) ? c : null;
    if (c === 'U') c = 'T';
    return (c === 'A' || c === 'C' || c === 'G' || c === 'T') ? c : null;
  }

  // seqs: array of strings (all rows); sel: array of row indices (the selected rows)
  function compute(seqs, sel, opts) {
    var P = {}, k;
    for (k in DEFAULTS) P[k] = DEFAULTS[k];
    if (opts) for (k in opts) if (opts[k] != null) P[k] = opts[k];
    var N = seqs.length, L = 0, i;
    for (i = 0; i < N; i++) if (seqs[i].length > L) L = seqs[i].length;
    var isSel = new Array(N).fill(false), nSel = 0;
    (sel || []).forEach(function (r) { if (r >= 0 && r < N && !isSel[r]) { isSel[r] = true; nSel++; } });
    var out = [];
    var nOut = N - nSel;
    if (!nSel || !nOut) return { columns: out, nSel: nSel, nOut: nOut, params: P };
    for (var c = 0; c < L; c++) {
      var inCnt = {}, outCnt = {}, inBase = 0, outBase = 0;
      for (i = 0; i < N; i++) {
        var x = residue(seqs[i].charAt(c), P.protein);
        if (!x) continue;
        if (isSel[i]) { inBase++; inCnt[x] = (inCnt[x] || 0) + 1; }
        else { outBase++; outCnt[x] = (outCnt[x] || 0) + 1; }
      }
      if (!inBase || !outBase || inBase < P.minSelBase * nSel) continue;
      Object.keys(inCnt).sort().forEach(function (x) {
        var inN = inCnt[x], outN = outCnt[x] || 0;
        if (inN >= P.inShare * inBase - 1e-9 && outN <= P.outShare * outBase + 1e-9)
          out.push({ col: c, letter: x, inN: inN, inBase: inBase, outN: outN, outBase: outBase });
      });
    }
    return { columns: out, nSel: nSel, nOut: nOut, params: P };
  }

  var api = { compute: compute, DEFAULTS: DEFAULTS, _residue: residue };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SpecificSnps = api;
})(typeof window !== 'undefined' ? window : this);
