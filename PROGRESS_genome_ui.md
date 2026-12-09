# PROGRESS: genome / reads view UI (branch feat/genome-ui, from main 87da577)

STATE
- done: 1 name column width
- in progress: 2 coverage height
- next: 3 "+" message, 4 Sites list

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
