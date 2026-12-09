// The genome / reads view by mouse (owner's requests 2026-12-09): the name column's width, the coverage track's height, the "+"
// button's word at the closest zoom, and the Sites list window. Each check uses real mouse events on the canvas and an oracle
// that does not come from the page's own drawing code (the FASTA the test wrote, hand-set positions).
// Run: node tests/regression/genome-ui.js   (CHECK_FILTER="part of name" runs some.)
const { start } = require('../lib/static-server');
const { launch, closeLaunched } = require('../lib/browser');
const { mulberry } = require('../lib/synth-bam.js');

const CHECKS = [];
const check = (name, fn) => CHECKS.push({ name, fn });

// ---- test data: a long-named chromosome and a short one, a PAF of B on the long one ------------------------------------------
const LONG = 'chrA_with_a_rather_long_name_for_tests_01';   // 41 characters: the reads view cut names at 24
const REFS = [[LONG, 100000], ['chrB', 30000]];
let data = null;
function getData() {
    if (data) return data;
    const rnd = mulberry(5), seqs = REFS.map(([n, L]) => { const a = Buffer.alloc(L); for (let i = 0; i < L; i++) a[i] = 'ACGT'.charCodeAt((rnd() * 4) | 0); return [n, a.toString('latin1')]; });
    let text = '', fai = '';
    for (const [name, seq] of seqs) {
        const head = '>' + name + '\n', off = Buffer.byteLength(text) + head.length, lines = [];
        for (let i = 0; i < seq.length; i += 60) lines.push(seq.slice(i, i + 60));
        text += head + lines.join('\n') + '\n';
        fai += [name, seq.length, off, 60, 61].join('\t') + '\n';
    }
    const paf = [['b1', 600, 0, 500, '+', LONG, 100000, 1000, 1500, 500, 500, 60, 'tp:A:P', 'cg:Z:500M']].map(r => r.join('\t')).join('\n') + '\n';
    data = { seqs: Object.fromEntries(seqs), fasta: Buffer.from(text), fai: Buffer.from(fai), paf: Buffer.from(paf) };
    return data;
}
const file = (name, buffer) => ({ name, mimeType: 'application/octet-stream', buffer });
const genomeFiles = (...extra) => { const d = getData(); return [file('g.fa', d.fasta), file('g.fa.fai', d.fai), file('B_to_A.paf', d.paf), ...extra]; };

async function idle(page) { await page.waitForFunction(() => typeof _genomeIdle === 'function' && _genomeIdle(), null, { timeout: 30000 }); }
async function open(page, files) {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.setInputFiles('#genomeFileInput', files);
    await page.waitForFunction(() => typeof _genome !== 'undefined' && _genome && _readsView, null, { timeout: 15000 });
    await idle(page);
    return errors;
}
async function jump(page, text) {
    await page.fill('#readsJumpBox', text);
    await page.press('#readsJumpBox', 'Enter');
    await page.waitForTimeout(30);
    await idle(page);
}
const canvasBox = page => page.evaluate(() => { const b = document.getElementById('readsCanvas').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
const cursor = page => page.evaluate(() => document.getElementById('readsCanvas').style.cursor);
async function drag(page, x0, y0, x1, y1) {
    await page.mouse.move(x0, y0); await page.mouse.down();
    await page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2); await page.mouse.move(x1, y1); await page.mouse.up();
    await page.waitForTimeout(50);
}
// every fillText of one synchronous redraw: [text, x, y, font]
const drawnTexts = page => page.evaluate(() => {
    const out = [], orig = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (t, x, y, ...a) { out.push([String(t), x, y, this.font]); return orig.call(this, t, x, y, ...a); };
    try { if (_readsView) _readsView._pafLayer = null; _readsDraw(); } finally { CanvasRenderingContext2D.prototype.fillText = orig; }
    return out;
});

// ---- 1. the name column's width ------------------------------------------------------------------------------------------
// Before: _READS_NAME_W was a const 160, a press at the column's edge panned the view, and the chromosome name was cut at 24
// characters. Now the edge drags (col-resize cursor), a double-click fits the longest name, the width stays on a chromosome switch,
// and the draw, the PAF label and the centring of a jump all follow the new width (letters checked against the FASTA).
check('name column: drag the edge 160 -> 220, letters and labels follow, double-click fits the long name, kept on switch', async (page) => {
    const errors = await open(page, genomeFiles());
    const b = await canvasBox(page);
    await page.mouse.move(b.x + 160, b.y + 300);
    const hover = await cursor(page);
    const before = await page.evaluate(() => ({ nw: _READS_NAME_W, left: _readsLeft(), cell: _readsView.cell }));
    await drag(page, b.x + 160, b.y + 300, b.x + 220, b.y + 300);
    const after = await page.evaluate(() => ({ nw: _READS_NAME_W, left: _readsLeft(), cell: _readsView.cell }));
    const label = (await drawnTexts(page)).find(t => t[0] === 'assembly B');
    // a jump centres on the plot right of the new column: the letter drawn at the centre is the FASTA's base there
    await jump(page, LONG + ':50,000');
    const centre = await page.evaluate(() => { const v = _readsView; return { x: _READS_NAME_W + (v.w - _READS_NAME_W) / 2 + v.cell / 2, cell: v.cell }; });
    const letters = (await drawnTexts(page)).filter(t => t[2] === 10 && /^bold 10px/.test(t[3]));
    const atCentre = letters.find(t => Math.abs(t[1] - centre.x) < 0.01);
    const want = getData().seqs[LONG][49999];
    // the view is scrolled now: the reference row's name box keeps the edge
    await page.mouse.move(b.x + 220, b.y + 10);
    const hover2 = await cursor(page);
    await page.mouse.dblclick(b.x + 220, b.y + 10);
    await page.waitForTimeout(50);
    const fit = await page.evaluate(() => _READS_NAME_W);
    const nameDrawn = (await drawnTexts(page)).some(t => t[0] === LONG);
    await page.evaluate(() => { const s = document.getElementById('genomeChrom'); s.value = 'chrB'; s.dispatchEvent(new Event('change')); });
    await idle(page);
    const kept = await page.evaluate(() => ({ nw: _READS_NAME_W, chrom: bamState.refName }));
    // the width that shows the name whole, measured on a fresh canvas in the reference row's font, plus the 12 px of margin
    const wantFit = await page.evaluate(n => { const c = document.createElement('canvas').getContext('2d'); c.font = 'bold 11px monospace'; return Math.ceil(c.measureText(n).width) + 12; }, LONG);
    const ok = !errors.length && hover === 'col-resize' && after.nw === 220 && after.left === before.left && after.cell === before.cell && label && label[1] === 216
        && centre.cell === 12 && atCentre && atCentre[0] === want && hover2 === 'col-resize' && fit === wantFit && fit > 220 && nameDrawn
        && kept.nw === fit && kept.chrom === 'chrB';
    return { pass: ok, detail: JSON.stringify({ hover, before, after, label: label && label[1], atCentre: atCentre && atCentre[0], want, hover2, fit, wantFit, nameDrawn, kept, errors }) };
});

// ---- 2. the coverage track's height ----------------------------------------------------------------------------------------
// Before: _COV_H was a const 34 and a press on the track's lower edge panned the view. Now the edge drags (row-resize cursor),
// 20-200 px, a double-click resets 34, and the head and the hit tests below it follow: a click on assembly B's block at its new
// place fits the block, whose span (chrA 1000-1500) is from the hand-written PAF above.
check('coverage height: drag the lower edge 34 -> 94, the B block below is still hit, clamps at 20, double-click resets 34', async (page) => {
    const errors = await open(page, genomeFiles());
    await jump(page, LONG + ':1-5,000');   // the B block (1000-1500) on screen
    const b = await canvasBox(page), x = b.x + 700, edge0 = b.y + 22 + 14 + 34;
    await page.mouse.move(x, edge0);
    const hover = await cursor(page);
    const head0 = await page.evaluate(() => _readsHeadH());
    await drag(page, x, edge0, x, edge0 + 60);
    const grown = await page.evaluate(() => ({ cov: _COV_H, head: _readsHeadH() }));
    // the B block's lane at its new place: below the coverage, genes and variants (none here)
    const at = await page.evaluate(() => {
        const v = _readsView, X = t => _READS_NAME_W + (t - bamState.refStart) * v.cell - _readsLeft();
        return { x: X(1250), y: _READS_REF_H + _READS_SCALE_H + _COV_H + v.geneH + v.vcfH + 2 + 5 };
    });
    await page.mouse.click(b.x + at.x, b.y + at.y);
    await page.waitForTimeout(50);
    const fitted = await page.evaluate(() => { const v = _readsView, l = _readsLeft() / v.cell + bamState.refStart; return { left: l, right: l + (v.w - _READS_NAME_W) / v.cell }; });
    await drag(page, x, b.y + 22 + 14 + grown.cov, x, b.y + 22 + 14 + grown.cov - 200);
    const clamped = await page.evaluate(() => _COV_H);
    await page.mouse.dblclick(x, b.y + 22 + 14 + clamped);
    await page.waitForTimeout(50);
    const reset = await page.evaluate(() => _COV_H);
    const ok = !errors.length && hover === 'row-resize' && grown.cov === 94 && grown.head === head0 + 60
        && Math.abs(fitted.left - 1000) <= 2 && Math.abs(fitted.right - 1500) <= 2 && clamped === 20 && reset === 34;
    return { pass: ok, detail: JSON.stringify({ hover, head0, grown, at, fitted, clamped, reset, errors }) };
});

// ---- 3. "+" at the closest zoom says so -----------------------------------------------------------------------------------
// Before: after a jump the view is at 12 px per base, and "+" silently did nothing. Now it says it is the closest zoom; one step
// further out, "+" zooms in again (and says nothing).
check('zoom: "+" at the closest zoom (after a jump) says so; one step out, "+" zooms in again', async (page) => {
    const errors = await open(page, genomeFiles());
    await jump(page, LONG + ':50,000');
    const msg = () => page.evaluate(() => { const s = document.getElementById('statusMessage'); return s && s.style.display !== 'none' ? s.textContent : ''; });
    await page.evaluate(() => { const s = document.getElementById('statusMessage'); if (s) { s.style.display = 'none'; s.textContent = ''; } });
    const cell0 = await page.evaluate(() => _readsView.cell);
    await page.click('#readsZoomIn');
    await page.waitForTimeout(50);
    const said = await msg(), cell1 = await page.evaluate(() => _readsView.cell);
    await page.click('#readsZoomOut');
    await page.evaluate(() => { const s = document.getElementById('statusMessage'); if (s) { s.style.display = 'none'; s.textContent = ''; } });
    await page.click('#readsZoomIn');
    await page.waitForTimeout(50);
    const said2 = await msg(), cell2 = await page.evaluate(() => _readsView.cell);
    const ok = !errors.length && cell0 === 12 && cell1 === 12 && /closest zoom/.test(said) && !/closest zoom/.test(said2) && Math.abs(cell2 - 12) < 1e-9;
    return { pass: ok, detail: JSON.stringify({ cell0, cell1, said, said2, cell2, errors }) };
});

// ---- 4. the Sites window --------------------------------------------------------------------------------------------------
// New: a .tsv (first column contig:position, the jump box's form; other columns text, a header line names them) selected with
// the genome, or a .bed dropped later, lists its sites over all contigs; a click switches contig and shows the site +-5 kb.
// Synthetic sites only, in the column layout of a real review list (jump, class, score, hifiasm_at_site, view_10kb).
const SITES_TSV = ['jump\tclass\tscore\thifiasm_at_site\tview_10kb',
    'chrB:20,001\tMISJOIN\t201.00\tHIFI_EDGE\tchrB:15001-25001',
    LONG + ':50001\tGAP\t28.00\tHIFI_SPANS\t' + LONG + ':45001-55001',
    'ctg_not_here:10\tGAP\t1.00\tNONE\tctg_not_here:1-5010'].join('\n') + '\n';
const SITES_BED = 'track name=test\nchrB\t100\t200\tbed_site_one\n';
check('sites: a .tsv opened with the genome lists 2 sites; a click switches contig and shows +-5 kb; a .bed dropped later replaces it', async (page) => {
    const errors = await open(page, genomeFiles(file('sites.tsv', Buffer.from(SITES_TSV))));
    const shown = await page.evaluate(() => {
        const w = document.getElementById('sitesWindow'), btn = document.getElementById('readsSitesButton');
        return { win: !!w && w.style.display !== 'none', btn: !!btn && btn.style.display !== 'none', rows: [...document.querySelectorAll('#sitesItems .dot-region')].map(r => [...r.cells].map(c => c.textContent.trim()).join(' ')),
            head: [...document.querySelectorAll('#sitesItems th')].map(t => t.textContent), summary: document.getElementById('sitesSummary')?.textContent };
    });
    if (!shown.win || !shown.rows.length) return { pass: false, detail: 'no Sites window after opening: ' + JSON.stringify({ shown, errors }) };
    const view = () => page.evaluate(() => { const v = _readsView, l = _readsLeft() / v.cell + bamState.refStart; return { chrom: bamState.refName, left: Math.round(l), right: Math.round(l + (v.w - _READS_NAME_W) / v.cell), focus: bamState.focusPos }; });
    await page.click('#sitesItems .dot-region[data-i="0"]');
    await idle(page);
    const v1 = await view();
    await page.click('#sitesItems .dot-region[data-i="1"]');
    await idle(page);
    const v2 = await view();
    await page.setInputFiles('#fileInput', file('more.bed', Buffer.from(SITES_BED)));
    await page.waitForFunction(() => _genome.sites && _genome.sites.file === 'more.bed', null, { timeout: 10000 });
    await page.click('#sitesItems .dot-region[data-i="0"]');
    await idle(page);
    const v3 = await view();
    const bedRows = await page.evaluate(() => document.querySelectorAll('#sitesItems .dot-region').length);
    const near = (a, b) => Math.abs(a - b) <= 2;
    const ok = !errors.length && shown.win && shown.btn && shown.rows.length === 2 && /chrB:20,001 MISJOIN 201\.00 HIFI_EDGE/.test(shown.rows[0])
        && shown.head.includes('class') && shown.head.includes('view_10kb') && /1 not in this genome/.test(shown.summary)
        && v1.chrom === 'chrB' && near(v1.left, 15000) && near(v1.right, 25001) && v1.focus === 20000
        && v2.chrom === LONG && near(v2.left, 45000) && near(v2.right, 55001) && v2.focus === 50000
        && bedRows === 1 && v3.chrom === 'chrB' && near(v3.left, 0) && near(v3.right, 5200) && v3.focus === null;
    return { pass: ok, detail: JSON.stringify({ shown, v1, v2, v3, bedRows, errors }) };
});

// ---- the runner -------------------------------------------------------------------------------------------------------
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
            page.setDefaultTimeout(10000);
            await page.goto(baseUrl + '/index.html', { waitUntil: 'networkidle' });
            out = await fn(page);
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
