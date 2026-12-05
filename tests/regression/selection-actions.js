// Selections menu: Names / FASTA / Gather on the lines that stand for sequences (owner, 2026-11-12: Rows, Residues,
// Search hits; FASTA = whole rows as aligned, gaps kept; Gather = together under the topmost of them).
// The answers come from examples/svk_k4.fa read here, not from the viewer.
// Run: node tests/regression/selection-actions.js   (CHECK_FILTER="part of name" runs some)
const fs = require('fs');
const path = require('path');
const { start } = require('../lib/static-server');
const { launch, closeLaunched } = require('../lib/browser');

const FILE = 'examples/svk_k4.fa';
const REC = fs.readFileSync(path.join(__dirname, '..', '..', FILE), 'utf8').replace(/\r/g, '').trim().split('>').filter(Boolean)
    .map(b => { const [h, ...s] = b.split('\n'); return { h: h.trim(), s: s.join('').trim() }; });
const NAMES = REC.map(r => r.h);

const CHECKS = [];
const check = (name, fn) => CHECKS.push({ name, fn });

async function open(page, baseUrl) {
    await page.goto(baseUrl + '/index.html?url=' + FILE, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => typeof state !== 'undefined' && state.seqs.length > 0, null, { timeout: 20000 });
    await page.evaluate(() => { window.__copied = []; navigator.clipboard.writeText = t => { window.__copied.push(t); return Promise.resolve(); }; });
}
// select, then open the Selections menu the way a user does
async function selectAndOpen(page, how) {
    await page.evaluate(how);
    await page.evaluate(() => { _refreshRowColNucDom(); scheduleSelectionsPanelRefresh(); });
    await page.waitForTimeout(150);
    await page.click('.section-header[data-section="selections"]');
    await page.waitForTimeout(200);
}
const lineSel = (key) => `#selectionsList .sel-item[data-key="${key}"]`;
async function actions(page, key) {
    await page.click(`${lineSel(key)} .sel-more`);
    await page.waitForTimeout(150);
    return page.evaluate(() => [...document.querySelectorAll('#selectionsList .sel-actions button')].map(b => ({ t: b.textContent, d: b.disabled })));
}
const clickAction = (page, label) => page.locator('#selectionsList .sel-actions button', { hasText: label }).click();
const namesShown = (page) => page.evaluate(() => {
    const w = document.getElementById('selNamesWindow');
    return { vis: !!w && getComputedStyle(w).display !== 'none', text: document.getElementById('selNamesText')?.value };
});

check('rows: Names lists the selected sequences top to bottom', async (page, baseUrl) => {
    await open(page, baseUrl);
    await selectAndOpen(page, () => { state.selectedRows = new Set([30, 3, 12]); });
    const acts = await actions(page, 'rows');
    await clickAction(page, 'Names');
    await page.waitForTimeout(150);
    const n = await namesShown(page);
    const want = [3, 12, 30].map(i => NAMES[i]).join('\n');
    const okActs = JSON.stringify(acts) === JSON.stringify([{ t: 'Names', d: false }, { t: 'FASTA', d: false }, { t: 'Gather', d: false }, { t: 'Specific SNPs', d: false }]);
    return { pass: okActs && n.vis && n.text === want, detail: JSON.stringify({ acts, n, want }) };
});

check('rows: FASTA copies the whole rows as aligned, gaps kept', async (page, baseUrl) => {
    await open(page, baseUrl);
    await selectAndOpen(page, () => { state.selectedRows = new Set([30, 3, 12]); });
    await actions(page, 'rows');
    await clickAction(page, 'FASTA');
    await page.waitForTimeout(200);
    const got = await page.evaluate(() => window.__copied);
    const want = [3, 12, 30].map(i => `>${REC[i].h}\n${REC[i].s}`).join('\n');
    const gapped = [3, 12, 30].some(i => REC[i].s.includes('-'));
    return { pass: gapped && got.length === 1 && got[0] === want, detail: JSON.stringify({ gapped, got: got.map(t => t.slice(0, 120)), want: want.slice(0, 120) }) };
});

check('rows: Gather puts them together under the topmost, in order; the selection follows; Undo restores the order', async (page, baseUrl) => {
    await open(page, baseUrl);
    await selectAndOpen(page, () => { state.selectedRows = new Set([30, 3, 12]); });
    await actions(page, 'rows');
    await clickAction(page, 'Gather');
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => ({ order: state.seqs.map(q => q.header), sel: [...state.selectedRows].sort((a, b) => a - b).map(i => state.seqs[i].header) }));
    const members = [3, 12, 30].map(i => NAMES[i]);
    const want = [];
    NAMES.forEach((n, i) => { if (members.includes(n)) { if (i === 3) want.push(...members); } else want.push(n); });
    await page.click('#undoButton');
    await page.waitForTimeout(400);
    const undone = await page.evaluate(() => state.seqs.map(q => q.header));
    const ok = JSON.stringify(after.order) === JSON.stringify(want) && JSON.stringify(after.sel) === JSON.stringify(members) && JSON.stringify(undone) === JSON.stringify(NAMES);
    return { pass: ok, detail: JSON.stringify({ first8: after.order.slice(0, 8), want8: want.slice(0, 8), sel: after.sel, undoOk: JSON.stringify(undone) === JSON.stringify(NAMES) }) };
});

check('residues: Names lists the rows that hold selected residues', async (page, baseUrl) => {
    await open(page, baseUrl);
    await selectAndOpen(page, () => { state.selectedNucs = new Map([[20, new Set([5])], [7, new Set([10, 11])]]); });
    await actions(page, 'nucs');
    await clickAction(page, 'Names');
    await page.waitForTimeout(150);
    const n = await namesShown(page);
    const want = [7, 20].map(i => NAMES[i]).join('\n');
    return { pass: n.vis && n.text === want, detail: JSON.stringify({ n, want }) };
});

// a motif in some rows but not all, chosen here from the file
const MOTIF = (() => {
    const deg = REC.map(r => r.s.replace(/[-.]/g, '').toUpperCase());
    for (let i = 20; i < deg[0].length - 8; i++) {
        const m = deg[0].slice(i, i + 8);
        const k = deg.filter(s => s.includes(m)).length;
        if (k >= 8 && k <= 25) return m;
    }
    return null;
})();
check('search: Names lists exactly the rows with a match (forward strand, gaps ignored)', async (page, baseUrl) => {
    if (!MOTIF) return { pass: false, detail: 'no motif found for the test' };
    await open(page, baseUrl);
    await page.click('.section-header[data-section="search"]');
    await page.fill('#searchInput', MOTIF);
    await page.click('#searchButton');
    await page.waitForTimeout(500);
    await page.click('.section-header[data-section="selections"]');
    await page.waitForTimeout(200);
    const key = await page.evaluate(() => [...document.querySelectorAll('#selectionsList .sel-item')].map(e => e.dataset.key).find(k => k.startsWith('search:')));
    if (!key) return { pass: false, detail: 'no search line' };
    await actions(page, key);
    await clickAction(page, 'Names');
    await page.waitForTimeout(150);
    const n = await namesShown(page);
    const want = REC.filter(r => r.s.replace(/[-.]/g, '').toUpperCase().includes(MOTIF)).map(r => r.h).join('\n');
    return { pass: n.vis && n.text === want, detail: JSON.stringify({ MOTIF, got: (n.text || '').split('\n').length, want: want.split('\n').length }) };
});

check('a switched-off line has its actions disabled; Columns has none; Escape closes the names', async (page, baseUrl) => {
    await open(page, baseUrl);
    await selectAndOpen(page, () => { state.selectedRows = new Set([1, 2]); state.selectedColumns = new Set([4, 5]); });
    const colsMore = await page.locator(`${lineSel('cols')} .sel-more`).count();
    await actions(page, 'rows');
    await clickAction(page, 'Names');
    await page.waitForTimeout(100);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    const closed = !(await namesShown(page)).vis;
    await page.locator(`${lineSel('rows')} input[type="checkbox"]`).click();
    await page.waitForTimeout(300);
    const dis = await page.evaluate(() => [...document.querySelectorAll('#selectionsList .sel-actions button')].map(b => b.disabled));
    return { pass: colsMore === 0 && closed && dis.length === 4 && dis.every(Boolean), detail: JSON.stringify({ colsMore, closed, dis }) };
});


// ---- 2026-12-05: Save .txt in Names, Specific SNPs, Select by names (owner) ----
// Independent count of specific letters (not the viewer's module): a letter in >= inP of the set's rows with a base
// and <= outP of the other rows with a base; ACGT only; >= half of the set must have a base; another row must too.
function oracleSpecific(setIdx, inP, outP) {
    const inSet = new Set(setIdx), L = Math.max(...REC.map(r => r.s.length)), out = [];
    for (let c = 0; c < L; c++) {
        const a = {}, b = {}; let na = 0, nb = 0;
        REC.forEach((r, i) => { const x = (r.s[c] || '-').toUpperCase(); if (!'ACGT'.includes(x)) return; if (inSet.has(i)) { na++; a[x] = (a[x] || 0) + 1; } else { nb++; b[x] = (b[x] || 0) + 1; } });
        if (!na || !nb || na < 0.5 * setIdx.length) continue;
        for (const x of Object.keys(a)) if (a[x] >= inP * na - 1e-9 && (b[x] || 0) <= outP * nb + 1e-9) out.push(c);
    }
    return out;
}
const K3 = NAMES.map((n, i) => n.startsWith('K3_') ? i : -1).filter(i => i >= 0);
const K2 = NAMES.map((n, i) => n.startsWith('K2_') ? i : -1).filter(i => i >= 0);

check('rows: Names > Save .txt saves the names, one per line, as <file>_names.txt', async (page, baseUrl) => {
    await open(page, baseUrl);
    await selectAndOpen(page, () => { state.selectedRows = new Set([30, 3, 12]); });
    await actions(page, 'rows');
    await clickAction(page, 'Names');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#selNamesSave')]);
    const text = fs.readFileSync(await dl.path(), 'utf8');
    const want = [3, 12, 30].map(i => NAMES[i]).join('\n') + '\n';
    return { pass: dl.suggestedFilename() === 'svk_k4_names.txt' && text === want, detail: JSON.stringify({ name: dl.suggestedFilename(), text, want }) };
});

check('rows: Specific SNPs lists and highlights the letters of the K3 copies (90/10, then 100/10), rows stay selected', async (page, baseUrl) => {
    await open(page, baseUrl);
    await page.evaluate((k) => { state.selectedRows = new Set(k); }, K3);
    await selectAndOpen(page, () => {});
    await actions(page, 'rows');
    await clickAction(page, 'Specific SNPs');
    await page.waitForTimeout(200);
    const read = () => page.evaluate(() => ({
        vis: getComputedStyle(document.getElementById('selSnpsWindow')).display !== 'none',
        cols: [...document.querySelectorAll('#selSnpsTable tr')].map(tr => +tr.cells[0].textContent - 1),
        rows: [...state.selectedRows].sort((a, b) => a - b),
        nucRows: [...state.selectedNucs.keys()].sort((a, b) => a - b),
        nucCols: [...new Set([...state.selectedNucs.values()].flatMap(s => [...s]))].sort((a, b) => a - b) }));
    const a = await read();
    const want90 = oracleSpecific(K3, 0.9, 0.1);
    await page.fill('#selSnpsIn', '100'); await page.dispatchEvent('#selSnpsIn', 'change'); await page.waitForTimeout(150);
    const b = await read();
    const want100 = oracleSpecific(K3, 1, 0.1);
    const bad = [];
    if (!a.vis) bad.push('window not shown');
    if (a.cols.join() !== want90.join()) bad.push(`90/10 columns ${a.cols.join(',')} != ${want90.join(',')}`);
    if (b.cols.join() !== want100.join()) bad.push(`100/10 columns ${b.cols.join(',')} != ${want100.join(',')}`);
    if (!want90.length || want100.length >= want90.length) bad.push(`control: expected fewer columns at 100 % (${want100.length}) than at 90 % (${want90.length})`);
    if (a.rows.join() !== K3.join()) bad.push('rows not kept selected');
    if (a.nucRows.some(r => !K3.includes(r))) bad.push('a residue outside the K3 rows is highlighted');
    if (a.nucCols.join() !== [...new Set(want90)].sort((x, y) => x - y).join()) bad.push('highlighted columns differ from the list');
    return { pass: !bad.length, detail: bad.join('; ') + ' ' + JSON.stringify({ n90: a.cols.length, n100: b.cols.length }) };
});

check('Actions > By names: pasted names select those rows (exact, ">" prefix, extra words), unknown names reported; Add keeps the old ones', async (page, baseUrl) => {
    await open(page, baseUrl);
    await page.evaluate(() => { state.selectedRows = new Set([0]); _refreshRowColNucDom(); });
    await page.evaluate(() => document.getElementById('selectByNamesButton').click());
    await page.waitForTimeout(150);
    const list = K2.map((i, k) => k === 0 ? '>' + NAMES[i] : k === 1 ? NAMES[i] + ' some description' : NAMES[i]).concat(['no_such_copy']).join('\n');
    await page.fill('#selByNamesText', list);
    await page.click('#selByNamesSelect');
    const a = await page.evaluate(() => ({ rows: [...state.selectedRows].sort((x, y) => x - y), status: document.getElementById('selByNamesStatus').textContent }));
    await page.fill('#selByNamesText', NAMES[K3[0]]);
    await page.click('#selByNamesAdd');
    const b = await page.evaluate(() => [...state.selectedRows].sort((x, y) => x - y));
    await page.keyboard.press('Escape');
    const closed = await page.evaluate(() => getComputedStyle(document.getElementById('selByNamesWindow')).display === 'none');
    const bad = [];
    if (a.rows.join() !== K2.join()) bad.push(`Select gave ${a.rows.join(',')} not the K2 rows ${K2.join(',')}`);
    if (!/not found \(1\): no_such_copy/.test(a.status)) bad.push('unknown name not reported: ' + a.status);
    if (b.join() !== [...K2, K3[0]].sort((x, y) => x - y).join()) bad.push('Add did not keep the K2 rows: ' + b.join(','));
    if (!closed) bad.push('Esc did not close the window');
    return { pass: !bad.length, detail: bad.join('; ') + ' | ' + a.status };
});

(async () => {
    const { server, baseUrl } = await start();
    const filter = process.env.CHECK_FILTER ? process.env.CHECK_FILTER.toLowerCase() : null;
    const list = filter ? CHECKS.filter(c => c.name.toLowerCase().includes(filter)) : CHECKS;
    if (!list.length) { console.log(`no check matched CHECK_FILTER "${process.env.CHECK_FILTER}"`); server.close(); process.exit(1); }
    let fails = 0;
    for (const { name, fn } of list) {
        const t0 = Date.now(); let browser = null, out;
        try {
            browser = await launch({ canvasBlock: true });
            const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
            page.setDefaultTimeout(15000);
            const errors = [];
            page.on('pageerror', e => errors.push(e.message));
            out = await fn(page, baseUrl);
            if (errors.length) out = { pass: false, detail: out.detail + ' errors: ' + errors.join(' | ') };
        } catch (e) { out = { pass: false, detail: 'threw: ' + e.message.split('\n')[0] }; }
        if (browser) await browser.close().catch(() => {});
        await closeLaunched(5000, []);
        console.log(`[${out.pass ? 'PASS' : 'FAIL'}] (${Date.now() - t0}ms) ${name}${out.pass ? '' : ' - ' + out.detail}`);
        if (!out.pass) fails++;
    }
    server.close();
    console.log(`\n${list.length - fails} of ${list.length} passed`);
    process.exit(fails ? 1 : 0);
})();
