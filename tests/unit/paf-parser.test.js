// PAF parser: oracles are hand-computed blocks (forward cs with sub/ins/del, reverse
// CIGAR with a deletion, a competing secondary block, malformed lines both skipped
// with reasons) and the cs->CIGAR equivalence.
// Run: node tests/unit/paf-parser.test.js
const assert = require('assert');
const P = require('../../paf-parser.js');

const ROWS = [
    'b1\t600\t0\t253\t+\tchr1\t1000\t100\t353\t250\t253\t60\ttp:A:P\tcs:Z::100*ac:20+gg:50-tt:80',
    'b2\t400\t100\t300\t-\tchr1\t1000\t500\t702\t190\t202\t50\ttp:A:P\tcg:Z:100M2D100M',
    '# a comment line',
    'b1\t600\t0\t100\t+',                                   // 5 of 12 columns -> skipped
    'b1\t600\t400\t500\tbadstrand\tchr1\t1000\t0\t100\t90\t100\t60\ttp:A:P', // bad strand -> skipped
    'b1\t600\t0\t253\t+\tchr2\t900\t0\t253\t200\t253\t10\ttp:A:S',           // secondary, loses to chr1
];

for (const eol of ['\n', '\r\n']) {
    const paf = P.parsePAF(ROWS.join(eol) + eol);

    assert.strictEqual(paf.blocks.length, 3);
    assert.deepStrictEqual(paf.skipped.map(s => s.line), [4, 5]);
    assert.deepStrictEqual(paf.skipped.map(s => s.reason), ['has 5 of the 12 columns', 'strand is not + or -: "badstrand"']);
    assert.deepStrictEqual(Object.fromEntries(paf.targets), { chr1: 1000, chr2: 900 });
    assert.deepStrictEqual(Object.fromEntries(paf.queries), { b1: 600, b2: 400 });
    assert.deepStrictEqual(Array.from(paf.byTarget, ([k, v]) => [k, v.length]), [['chr1', 2], ['chr2', 1]]);

    const b1 = paf.blocks[0];
    assert.strictEqual(+b1.identity.toFixed(4), 0.9881);            // 250/253
    assert.strictEqual(b1.inv, false);
    assert.deepStrictEqual(b1.cs.map(o => o.op + o.len), [':100', '*1', ':20', '+2', ':50', '-2', ':80']);
    assert.deepStrictEqual(paf.blocks[1].cigar, [{ len: 100, op: 'M' }, { len: 2, op: 'D' }, { len: 100, op: 'M' }]);

    // cs -> CIGAR must equal the alignment: :n/= -> M, * -> X, + -> I, - -> D
    assert.deepStrictEqual(P.csToCigar(b1.cs), [{ len: 100, op: 'M' }, { len: 1, op: 'X' }, { len: 20, op: 'M' },
        { len: 2, op: 'I' }, { len: 50, op: 'M' }, { len: 2, op: 'D' }, { len: 80, op: 'M' }]);

    // forward block: q0-99<->t100-199, q100<->t200, q101-120<->t201-220, q121-122 ins->t221,
    // q123-172<->t221-270, t271-272 del, q173-252<->t273-352
    const F = [[0, 100], [99, 199], [100, 200], [120, 220], [121, 221], [123, 221], [172, 270], [173, 273], [252, 352]];
    for (const [q, t] of F) {
        const r = P.mapBtoA(paf, 'b1', q);
        assert.ok(r.hit && !r.approx, `q${q} exact`);
        assert.strictEqual(r.tPos, t, `q${q} -> t${t}`);
    }

    // reverse block (cigar 100M2D100M): rc0 = qEnd-1-bPos; rc0-99<->t500-599, t600-601 del, rc100-199<->t602-701
    const R = [[299, 500], [200, 599], [199, 602], [100, 701]];
    for (const [q, t] of R) assert.strictEqual(P.mapBtoA(paf, 'b2', q).tPos, t, `q${q} -> t${t}`);

    // competing blocks: primary chr1 wins over secondary chr2
    const pick = P.mapBtoA(paf, 'b1', 10);
    assert.strictEqual(pick.tName, 'chr1');
    assert.deepStrictEqual(pick.others.map(o => o.tName), ['chr2']);

    // outside every block
    assert.strictEqual(P.mapBtoA(paf, 'b1', 500).hit, false);
}

// a blockless cs -> null; bad CIGARs -> null
assert.strictEqual(P.parseCs(''), null);
assert.strictEqual(P.parseCs(':10+xx*ab'), null);                  // x is not a base: +xx must not parse
assert.strictEqual(P.parseCigarText('10Q'), null);
assert.strictEqual(P.parseCigarText('10'), null);
assert.deepStrictEqual(P.parseCigarText('10M1I2=3X'), [{ len: 10, op: 'M' }, { len: 1, op: 'I' }, { len: 2, op: '=' }, { len: 3, op: 'X' }]);

// the genome picker routes a .paf with the reference (genome-window.js pickFiles), and normName is exported for the
// PAF's target-name check: case, 'chr' prefix, '.version' suffix and M/MT (as matchChromosomes)
const GW = require('../../genome-window.js');
const named = n => ({ name: n });
{
    const r = GW.pickFiles([named('A.fa'), named('A.fa.fai'), named('B_to_A.paf')]);
    assert.ok(!r.errors.length, r.errors);
    assert.strictEqual(r.paf.name, 'B_to_A.paf');
    assert.strictEqual(r.fasta.name, 'A.fa');
}
{
    const lone = GW.pickFiles([named('B_to_A.paf')]);              // no .fai: not a genome set; the drop router says the reference is missing
    assert.strictEqual(lone.paf.name, 'B_to_A.paf');
    assert.ok(lone.errors.length);
    assert.strictEqual(lone.fasta, null);
}
assert.strictEqual(GW.normName('chrM7.1'), 'm7');   // '.1' is the version suffix; M7 keeps its 7
assert.strictEqual(GW.normName('ChrMT.2'), 'm');
assert.strictEqual(GW.normName('Chr13'), '13');

console.log('paf-parser: all hand-computed oracles pass (LF and CRLF)');
