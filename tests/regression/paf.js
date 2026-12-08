// Assembly B in the page: a .paf of a second assembly against the open reference loads with the genome or after it,
// draws its blocks (strand colours, mismatch letters, insertion ticks, deletion fills), takes B places in the jump box
// through the PAF's own walk, and refuses a PAF whose targets don't name the reference (a swapped minimap2). All oracle
// values are hand-computed from the PAF below, as in tests/unit/paf-parser.test.js; pixels are read off the canvas.
// Run: node tests/regression/paf.js   (CHECK_FILTER="part of name" runs some.)
const { start } = require('../lib/static-server');
const { launch, closeLaunched } = require('../lib/browser');
const { mulberry } = require('../lib/synth-bam.js');

const CHECKS = [];
const check = (name, fn) => CHECKS.push({ name, fn });

// ---- test data: 2 chromosomes, 1 PAF (every number hand-checked in the unit test) ----------------------------------------
const REFS = [['chrA', 100000], ['chrB', 30000]];
let data = null;
function getData() {
    if (data) return data;
    const rnd = mulberry(99), seqs = REFS.map(([n, L]) => { const a = Buffer.alloc(L); for (let i = 0; i < L; i++) a[i] = 'ACGT'.charCodeAt((rnd() * 4) | 0); return [n, a.toString('latin1')]; });
    let text = '', fai = '';
    for (const [name, seq] of seqs) {
        const head = '>' + name + ' test\n', off = Buffer.byteLength(text) + head.length, lines = [];
        for (let i = 0; i < seq.length; i += 60) lines.push(seq.slice(i, i + 60));
        text += head + lines.join('\n') + '\n';
        fai += [name, seq.length, off, 60, 61].join('\t') + '\n';
    }
    // a1: q0-252 -> chrA 100-352, cs 100= *ac 20= +gg 50= -tt 80= ; a3 overlaps it (2nd lane); a2 is a reverse block;
    // the last row is secondary, on chrB. Lanes on chrA: a1 0, a3 1, a2 0 => 2 lanes * 14 + 4.
    const PAF = [
        ['a1', 600, 0, 253, '+', 'chrA', 100000, 100, 353, 250, 253, 60, 'tp:A:P', 'cs:Z::100*ac:20+gg:50-tt:80'],
        ['a3', 100, 0, 150, '+', 'chrA', 100000, 300, 450, 140, 150, 40, 'tp:A:P', 'cg:Z:150M'],
        ['a2', 400, 100, 300, '-', 'chrA', 100000, 500, 702, 190, 202, 50, 'tp:A:P', 'cg:Z:100M2D100M'],
        ['a1', 600, 0, 253, '+', 'chrB', 30000, 0, 253, 200, 253, 10, 'tp:A:S'],
    ].map(r => r.join('\t')).join('\n') + '\n';
    // the same a1 content aimed at reference names it never had: what minimap2 B-against-B writes when arguments are swapped
    const swapped = [['a1', 600, 0, 253, '+', 'ctgX', 100000, 100, 353, 250, 253, 60, 'tp:A:P', 'cs:Z::100*ac:20+gg:50-tt:80']].map(r => r.join('\t')).join('\n') + '\n';
    data = { fasta: Buffer.from(text), fai: Buffer.from(fai), paf: Buffer.from(PAF), swapped: Buffer.from(swapped) };
    return data;
}
const file = (name, buffer) => ({ name, mimeType: 'application/octet-stream', buffer });
const genomeFiles = withPaf => { const d = getData(); const f = [file('g.fa', d.fasta), file('g.fa.fai', d.fai)]; if (withPaf) f.push(file('B_to_A.paf', d.paf)); return f; };

async function open(page, files) {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.setInputFiles('#genomeFileInput', files);
    await page.waitForFunction(() => typeof _genome !== 'undefined' && _genome && _readsView, null, { timeout: 15000 });
    await page.waitForFunction(() => typeof _genomeIdle === 'function' && _genomeIdle(), null, { timeout: 30000 });
    return errors;
}
async function jump(page, text) {
    await page.fill('#readsJumpBox', text);
    await page.press('#readsJumpBox', 'Enter');
    await page.waitForTimeout(30);
    await page.waitForFunction(() => typeof _genomeIdle === 'function' && _genomeIdle(), null, { timeout: 30000 });
}
const centre = page => page.evaluate(() => { const v = _readsView; return (_readsLeft() + (v.w - _READS_NAME_W) / 2) / v.cell; });

// pixels of the canvas around a target position and a lane of the PAF track: [x, y] and the colours found there
function probe(page, t, lane, rad) {
    return page.evaluate(([t, lane, rad]) => {
        const v = _readsView, dpr = v.dpr || 1, cell = v.cell;
        const x = Math.round(_READS_NAME_W + (t - bamState.refStart) * cell - _readsLeft());
        const pafTop = _readsHeadH() - _READS_STATUS_H - v.pafH, y = pafTop + 2 + lane * _PAF_LANE;
        const g = v.ctx.getImageData((x - rad) * dpr, (y - rad) * dpr, Math.max(1, Math.round((2 * rad + 1) * dpr)), Math.max(1, Math.round((2 * rad + 1) * dpr))).data;
        const out = [];
        for (let i = 0; i < g.length; i += 4) out.push([g[i], g[i + 1], g[i + 2]]);
        return { x, y, out };
    }, [t, lane, rad]);
}
const near = (px, want, tol) => px && Math.abs(px[0] - want[0]) <= tol && Math.abs(px[1] - want[1]) <= tol && Math.abs(px[2] - want[2]) <= tol;

// ---- checks ----------------------------------------------------------------------------------------------------------------
check('PAF: open with the genome, the track is laid out (4 blocks, 3 on chrA, 2 lanes)', async (page) => {
    const errors = await open(page, genomeFiles(true));
    const r = await page.evaluate(() => ({ blocks: _genome.paf.blocks.length, onA: _readsView.paf.length, pafH: _readsView.pafH, chrom: bamState.refName, src: document.getElementById('sourceInfo').textContent }));
    const ok = !errors.length && r.blocks === 4 && r.onA === 3 && r.pafH === 32 && r.chrom === 'chrA' && /B_to_A\.paf/.test(r.src);
    return { pass: ok, detail: JSON.stringify({ ...r, errors }) };
});

check('PAF: jump box takes B places — a1:250 lands on the hand-computed base 349, a2:200 on 602, a1 alone on its primary block, a1:500 refused', async (page) => {
    await open(page, genomeFiles(true));
    await jump(page, 'a1:250');                     // jump text is 1-based: 0-based 249; a1's walk: q173-252 <-> t273-352 -> t349
    const c1 = await centre(page);
    await jump(page, 'a2:200');                      // 0-based 199, rc0=100: past the 100M, past the 2D -> t602
    const c2 = await centre(page);
    await jump(page, 'a1');                          // the contig name alone: its first block, chrA 100-353, centred
    const c3 = await centre(page);
    await jump(page, 'a1:500');                      // inside a1's 600 bp, outside every aligned block
    const refused = await page.evaluate(() => document.body.textContent.includes('no aligned block'));
    const r1 = await page.evaluate(() => bamState.refName);
    const ok = Math.abs(c1 - 349.5) <= 1.5 && Math.abs(c2 - 602.5) <= 1.5 && r1 === 'chrA' && Math.abs(c3 - 226) <= 40 && refused;
    return { pass: ok, detail: JSON.stringify({ c1, c2, c3, refused, r1 }) };
});

check('PAF: red mismatch letter at 200, orange insertion tick at 221, grey deletion fill at 271, pink block elsewhere', async (page) => {
    await open(page, genomeFiles(true));
    await jump(page, 'chrA:250');
    await page.evaluate(c => { const v = _readsView; _readsZoomTo(c, _READS_NAME_W + (v.w - _READS_NAME_W) / 2); }, 12);
    await page.waitForFunction(() => typeof _genomeIdle === 'function' && _genomeIdle(), null, { timeout: 30000 });
    await page.waitForTimeout(100);
    // colours sampled off the canvas by a probe run before this check: canvas glyphs are antialiased, so a letter or
    // tick never lands on its pure colour — hence the widths of these windows. The mismatch letter's centre is
    // cell/2 (6 px) right of the target base (the read painter's own rule), so the probe goes to base 200.5.
    const mis = await probe(page, 200.5, 0, 5), ins = await probe(page, 221, 0, 4), del = await probe(page, 271, 0, 4), fill = await probe(page, 260, 0, 3);
    const ok = mis.out.some(p => near(p, [231, 76, 60], 45)) && ins.out.some(p => near(p, [230, 126, 34], 60))
        && del.out.some(p => near(p, [176, 176, 176], 20)) && fill.out.some(p => near(p, [243, 211, 214], 12));
    return { pass: ok, detail: JSON.stringify({ mis: mis.out.slice(0, 4), ins: ins.out.length, del: !!del.out.find(p => near(p, [176, 176, 176], 25)), fill: fill.out.slice(0, 3) }) };
});

check('PAF: bringing it after the genome opens works the same through the drop router', async (page) => {
    const errors = await open(page, genomeFiles(false));
    const before = await page.evaluate(() => _readsView.pafH);
    await page.setInputFiles('#fileInput', file('B_to_A.paf', getData().paf));
    await page.waitForFunction(() => _genome.paf && _genome.paf.blocks.length === 4, null, { timeout: 15000 });
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => _readsView.pafH);
    await jump(page, 'a1:250');
    const c = await centre(page);
    const ok = !errors.length && before === 0 && after === 32 && Math.abs(c - 349.5) <= 1.5;
    return { pass: ok, detail: JSON.stringify({ before, after, c, errors }) };
});

check('PAF: a swapped-arguments PAF is refused with the reason, and the genome does not half-open', async (page) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setInputFiles('#genomeFileInput', [file('g.fa', getData().fasta), file('g.fa.fai', getData().fai), file('B.paf', getData().swapped)]);
    await page.waitForTimeout(600);
    const r = await page.evaluate(() => ({ genome: !!_genome, msg: document.getElementById('statusMessage')?.textContent || document.body.textContent.includes('No PAF target matches') }));
    const ok = !errors.length && !r.genome && (r.msg === true || /No PAF target matches/.test(String(r.msg)));
    return { pass: ok, detail: JSON.stringify({ ...r, errors }) };
});

check('PAF: B regions window — lists the chromosome\'s blocks, a click fits the block, follows the chromosome switch', async (page) => {
    await open(page, genomeFiles(true));
    const btn = await page.evaluate(() => { const b = document.getElementById('readsPafButton'); return { seen: !!b, shown: b && b.style.display !== 'none', txt: b?.textContent }; });
    await page.click('#readsPafButton');
    await page.waitForTimeout(30);
    const chrA = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('#pafRegionsItems .dot-region')];
        return { shown: document.getElementById('pafRegionsWindow').style.display !== 'none', n: rows.length,
            summary: document.getElementById('pafRegionsSummary').textContent, third: rows[2]?.textContent.replace(/\s+/g, ' ').trim() };
    });
    await page.click('#pafRegionsItems .dot-region[data-i="2"]');
    await page.waitForTimeout(50);
    const centre = await page.evaluate(() => { const v = _readsView; return (_readsLeft() + (v.w - _READS_NAME_W) / 2) / v.cell; });
    const active = await page.evaluate(() => { const r = document.querySelector('#pafRegionsItems .dot-region.dot-region-active'); return r ? r.dataset.i : null; });
    await page.evaluate(n => { const s = document.getElementById('genomeChrom'); s.value = n; s.dispatchEvent(new Event('change')); }, 'chrB');
    await page.waitForTimeout(50);
    const chrB = await page.evaluate(() => ({ n: document.querySelectorAll('#pafRegionsItems .dot-region').length, summary: document.getElementById('pafRegionsSummary').textContent }));
    const ok = btn.seen && btn.shown && chrA.shown && chrA.n === 3 && /B_to_A\.paf/.test(chrA.summary) && /chrA/.test(chrA.summary)
        && Math.abs(centre - 600.5) <= 1.5 && active === '2' && chrB.n === 1 && /chrB/.test(chrB.summary);
    return { pass: ok, detail: JSON.stringify({ btn, chrA, centre, active, chrB }) };
});

check('PAF: the B regions button stays hidden without a .paf', async (page) => {
    await open(page, genomeFiles(false));
    const r = await page.evaluate(() => ({ shown: document.getElementById('readsPafButton')?.style.display !== 'none', win: document.getElementById('pafRegionsWindow') }));
    return { pass: r.shown === false && r.win === null, detail: JSON.stringify(r) };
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
