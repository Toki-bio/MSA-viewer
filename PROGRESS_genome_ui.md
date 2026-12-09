# PROGRESS: genome / reads view UI (branch feat/genome-ui, from main 87da577)

STATE
- done: 1 name column width, 2 coverage height, 3 "+" message, 4 Sites list
- in progress: -
- next: review and merge by the main session

Checks live in tests/regression/genome-ui.js (one suite, registered in tests/run-all.js). Run one with
`NODE_PATH=C:\work\MSA-viewer\node_modules CHECK_FILTER="..." node tests/regression/genome-ui.js`.
FAIL outputs are from the same check file run with script.js / genome-view.js / genome-window.js / index.html checked out at 87da577.

## 1. Name column width by mouse

Think (read first): the reads canvas draws everything in one coordinate, X(p) = _READS_NAME_W + (p - refStart) * cell - left.
The name column is the margin [0, _READS_NAME_W) at the start of the scroll range; only the reference row's name box stays
(sticky, 0.._READS_NAME_W on y < _READS_REF_H). _READS_NAME_W is a `const` used by draw, hit tests, zoom, _readsFit,
_readsCentre, the span text, the coverage-only test, the genome view (genome-view.js:312) and the PAF track label; the PAF
band is cached by a key that does not hold the width (must add it). Plan: make it a `let`, set through _readsSetNameW (keeps
`left`, so the boundary follows the mouse; a whole-chromosome view stays whole), drag zone +-4 px at the boundary (the
sticky box edge on the reference row, the scrolled edge elsewhere), double-click fits the longest name drawn in the column
(reference name, track labels, VCF sample names); names are clipped by width, not by character count. Reset when the genome
closes. Test: hover cursor, drag 160 -> 260, 'assembly B' label and coverage hit follow, dblclick fits a 40-char chromosome
name drawn whole, width kept after switching chromosome.

Done. Check `name column: drag the edge 160 -> 220, ...` in tests/regression/genome-ui.js.
- FAIL on 87da577: `[FAIL] name column: drag the edge 160 -> 220, ... - {"hover":"","before":{"nw":160,"left":0,"cell":1},"after":{"nw":160,"left":0,"cell":1},"label":156,"atCentre":"C","want":"C","hover2":"","fit":160,"wantFit":260,"nameDrawn":false,"kept":{"nw":160,"chrom":"chrB"},"errors":[]}`
- PASS on the branch: `[PASS] (4254ms) name column: drag the edge 160 -> 220, letters and labels follow, double-click fits the long name, kept on switch`
- also passing: tests/regression/paf.js 10 of 10, tests/unit/paf-parser.test.js.

## 2. Coverage track height by mouse

Think: _COV_H (const 34) is read by _readsHeadH, the hit test (covTop/geneTop), _readsDraw (geneTop), _readsDrawCoverage and
genome-view.js (hatch, wide text). Make it a `let`, set through _readsSetCovH (20-200, resizes the spacer, redraws); the lower
edge (+-3 px, any x) drags with a row-resize cursor, double-click resets 34; reset on genome close. The PAF band cache key
holds `top`, so it follows. Test: drag 34 -> 94, head +60, a click on the B block at its new place fits chrA 1000-1500 (from
the hand-written PAF), drag up clamps at 20, double-click gives 34.

Done. Check `coverage height: drag the lower edge 34 -> 94, ...`.
- FAIL on 87da577: `[FAIL] coverage height: ... - {"hover":"","head0":109,"grown":{"cov":34,"head":109},"at":{"x":461.5,"y":77},"fitted":{"left":1000,"right":1500},"clamped":34,"reset":34,"errors":[]}`
- PASS on the branch: `[PASS] (2639ms) coverage height: drag the lower edge 34 -> 94, the B block below is still hit, clamps at 20, double-click resets 34`
- also passing: paf.js 10 of 10, cache-bust.

## 3. "+" at the closest zoom says so

Think: the "+" button (script.js, zb('readsZoomIn')) calls _readsZoomBy, which clamps at _READS_CELL (12) and redraws the same
view. readsGoTo (a jump to a position) sets the cell to 12. Fix: in the button's handler, at cell >= 12 call showMessage instead
(Ctrl+wheel and double-click left as they were). Test: jump, clear #statusMessage, "+" -> message, cell stays 12; "-" then "+"
-> back to 12 with no message.

Done. Check `zoom: "+" at the closest zoom ...`.
- FAIL on 87da577: `[FAIL] zoom: "+" at the closest zoom (after a jump) says so; ... - {"cell0":12,"cell1":12,"said":"","said2":"","cell2":12,"errors":[]}`
- PASS on the branch: `[PASS] (2555ms) zoom: "+" at the closest zoom (after a jump) says so; one step out, "+" zooms in again`

## 4. Sites list window

Think: files picked with the genome go through GenomeWindow.pickFiles (genome-window.js) and _genomeOpen; files dropped on an open
genome go through _routeReadsFile (script.js), as the .paf does. The window copies openPafRegionsPanel (var-window frame,
_initWindowFrame, .dot-region rows). Plan: pickFiles takes a .tsv/.bed as `sites`; GenomeWindow.parseSites reads contig:position
(1-based, or a range) or BED (0-based start, end), header line names the other columns, contigs matched to the .fai like a BAM
(case, chr, .version); a bad sites file never blocks the genome, it is said in the message. The window lists all contigs
(cap 5000 rows) as a table; a click: _genomeShow when the contig differs, _readsFit(from-5000, to+5000), a single position marked
(focusPos). A "Sites" button next to "B regions". Test: synthetic tsv in the review list's columns (jump, class, score,
hifiasm_at_site, view_10kb) + a BED dropped later through #fileInput. The real review34_bipes/sites.tsv was parsed locally only
(21 sites, header class/score/hifiasm_at_site/view_10kb, 0 bad); it is not in the repo.

Done. Check `sites: a .tsv opened with the genome lists 2 sites; ...`.
- FAIL on 87da577: `[FAIL] sites: ... - no Sites window after opening: {"shown":{"win":false,"btn":false,"rows":[],"head":[]},"errors":[]}`
- PASS on the branch: `[PASS] (3140ms) sites: a .tsv opened with the genome lists 2 sites; a click switches contig and shows +-5 kb; a .bed dropped later replaces it`

## Final runs (on d40dbff)
- node tests/unit/paf-parser.test.js: all hand-computed oracles pass (LF and CRLF)
- node tests/regression/paf.js: 10 of 10 passed
- node tests/meta/cache-bust.test.js: every ?v= is newer than its file
- node tests/regression/genome.js ("genome view in the page"): 44 of 44 passed
- node tests/regression/genome-ui.js (new): 4 of 4 passed
- CHECK_FILTER="reads" node tests/regression/run-all.js: 38/38 passed (the full 2-hour regression suite was not run)
