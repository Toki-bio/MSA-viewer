/*
 * linked-columns-ui.js - the Linked columns block of the Clustering panel.
 * Runs LinkedColumns.compute (linked-columns.js) on the alignment, draws the tree of row patterns
 * (strong ones; weak ones faded when "Show weak patterns" is ticked) and, on a click, selects the
 * pattern's rows and the columns that mark it. Uses script.js globals: state, el, showMessage,
 * confirmIfLarge, _refreshRowColNucDom, _geScrollToSeq.
 */
(function () {
  'use strict';
  let last = null;   // { result, ids } of the last run

  // Column share (%): a column marks a pattern when >= this share of its letter's carriers are the pattern's rows
  function ownShare() {
    const inp = document.getElementById('linkedColumnsOwnShare');
    let v = inp ? parseFloat(inp.value) : 90;
    if (!isFinite(v)) v = 90;
    v = Math.min(100, Math.max(50, v));
    if (inp && String(v) !== inp.value) inp.value = String(v);
    return v / 100;
  }

  function status(t) { const s = document.getElementById('linkedColumnsStatus'); if (s) s.textContent = t; }

  function draw() {
    const box = document.getElementById('linkedColumnsTree');
    if (!box) return;
    box.textContent = '';
    const opts = document.getElementById('linkedColumnsOptions');   // the options act on a result: shown once there is one
    if (opts) opts.hidden = !last;
    if (!last || stale()) { if (opts) opts.hidden = !last; return; }
    const weak = !!document.getElementById('linkedColumnsWeak')?.checked;
    const pats = last.result.patterns.filter(p => weak || p.strong);
    const parentOf = p => weak ? p.parent : p.strongParent;
    const shown = new Set(pats.map(p => p.id));
    const kids = id => pats.filter(p => parentOf(p) === id);
    const ul = document.createElement('ul');
    const add = (p, into) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lc-node' + (p.strong ? '' : ' lc-weak');
      b.dataset.pattern = p.id;
      b.textContent = `${p.id}: ${p.rows.length} rows, ${p.columns.length} column${p.columns.length === 1 ? '' : 's'}`;
      b.title = 'Click: select these rows and the columns that mark them.\nRows: ' +
        p.rows.slice(0, 12).map(i => last.ids[i]).join(', ') + (p.rows.length > 12 ? ` ... (${p.rows.length})` : '') +
        '\nColumns: ' + (p.columns.length ? p.columns.map((c, k) => `${c + 1} ${p.changes[k]}`).join(', ') : 'none of its own (seen where wider columns overlap)');
      li.appendChild(b);
      const k = kids(p.id);
      if (k.length) { const sub = document.createElement('ul'); k.forEach(q => add(q, sub)); li.appendChild(sub); }
      into.appendChild(li);
    };
    pats.filter(p => !parentOf(p) || !shown.has(parentOf(p))).forEach(p => add(p, ul));
    box.appendChild(ul);
  }

  // The result belongs to the exact alignment it ran on (row names AND letters; a deleted or inserted column shifts
  // every column index). If anything changed, drop the tree and say so (GLM logic review 2026-12-04).
  function stale() {
    if (!last || typeof state === 'undefined') return false;
    const same = state.seqs.length === last.ids.length && state.seqs.every((s, i) => s.header === last.ids[i] && s.seq === last.seqs[i]);
    if (same) return false;
    last = null;
    const box = document.getElementById('linkedColumnsTree'); if (box) box.textContent = '';
    status('The alignment changed since Find linked columns ran. Run it again.');
    if (typeof showMessage === 'function') showMessage('The alignment changed since Find linked columns ran. Run it again.', 4000);
    return true;
  }

  function select(id) {
    if (!last || typeof state === 'undefined') return;
    const p = last.result.patterns.find(q => q.id === id);
    if (!p) return;
    if (stale()) return;
    state.selectedRows = new Set(p.rows);
    state.selectedColumns = new Set(p.columns);
    _refreshRowColNucDom();
    if (typeof _geScrollToSeq === 'function' && p.rows.length) _geScrollToSeq(state.seqs[p.rows[0]].header);
    document.querySelectorAll('#linkedColumnsTree .lc-node.lc-on').forEach(e => e.classList.remove('lc-on'));
    document.querySelector(`#linkedColumnsTree .lc-node[data-pattern="${id}"]`)?.classList.add('lc-on');
  }

  function run() {
    if (typeof state === 'undefined' || !state.seqs || state.seqs.length < 3) { showMessage('Need at least 3 sequences.', 3000); return; }
    const L = Math.max(...state.seqs.map(s => s.seq.length));
    if (typeof confirmIfLarge === 'function' && !confirmIfLarge('Linked columns', state.seqs.length * L, 2000000,
      'compares every pair of unusual letters, six times (the alignment and 5 shuffled copies)')) return;
    last = null; draw();   // no stale tree while the new run works
    status('Finding linked columns...');
    setTimeout(() => {
      const t0 = performance.now();
      const ids = state.seqs.map(s => s.header);
      const result = LinkedColumns.compute(state.seqs.map(s => s.seq), { ownShare: ownShare() });
      last = { result, ids, seqs: state.seqs.map(s => s.seq) };
      const weakN = result.patterns.length - result.strongCount;
      status(`${result.called} linked pairs (beat 5 shuffled copies), ${result.strongCount} patterns marked by 3 or more columns` +
        (weakN ? `, ${weakN} weaker` : '') + ` (${Math.round(performance.now() - t0)} ms).` +
        (result.called === 0 ? ' Nothing beats the shuffled copies: too few rows, or no linked letters.' : ''));
      draw();
    }, 30);
  }

  function clear() { last = null; draw(); status(''); }

  function init() {
    document.getElementById('linkedColumnsButton')?.addEventListener('click', run);
    document.getElementById('linkedColumnsClearButton')?.addEventListener('click', clear);
    document.getElementById('linkedColumnsWeak')?.addEventListener('change', draw);
    document.getElementById('linkedColumnsOwnShare')?.addEventListener('change', () => { if (last) run(); else ownShare(); });
    document.getElementById('linkedColumnsTree')?.addEventListener('click', e => {
      const b = e.target.closest('.lc-node'); if (b) select(b.dataset.pattern);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
