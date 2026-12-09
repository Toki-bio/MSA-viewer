# qwen-paf-check: independent check of ViewAlign's assembly-B track

ViewAlign (MSA-viewer) can draw a second assembly **B** under a reference **A** in its genome view, from a PAF made with
`minimap2 -cx asm5 --cs A.fa B.fa > B_to_A.paf`, and jump to places on B (`contig:1,000`, `contig:1,000-2,000`).
Code under test: branch `feat/second-assembly`, commit `5412b1f`. This branch holds only the material to check it.

Every file here is under 30 KB. Raw base URL:
`https://raw.githubusercontent.com/Toki-bio/MSA-viewer/qwen-paf-check/qwen-paf-check/`

| file | what it is |
|---|---|
| `PROMPT.md` | the task for the reviewer |
| `paf-parser.js` | the parser and the B-to-A mapping, unchanged copy from 5412b1f (254 lines) |
| `ui_excerpts.js` | the UI functions that use it, with their real line numbers (jump box, fit, lanes, drawing, hit test) |
| `va-paf_fixes.patch` | proposed fixes for two bugs found (not merged) |
| `gen_syn.py` | builds the test genomes from a seed: A = 300 kb random; B = A with 30 SNPs, 8 insertions, 8 deletions (1-250 bp), a 5-kb deletion, a 20-kb inversion, and a contig taken from the reverse strand. Writes the edit log |
| `check_paf.py` | Python 3 only, no installs: rebuilds the genomes (md5-checked), ports `mapBtoA`, and runs 8 checks against the planted truth |
| `data/B_to_A.paf` | minimap2 2.30 output for those genomes (minimap2 is not needed to run the check) |
| `data/truth.tsv`, `data/anchors.tsv` | the planted edits; 268 anchor positions A <-> B |
| `data/js_results.json` | what the real `paf-parser.js` answered (node) at the anchors and on a 1-kb grid |

Run: `python check_paf.py` (all files in one folder, `data/` beside it). Expected: `8 of 8 checks passed`.
Negative control used when building it: an off-by-one planted in the port's reverse-strand walk makes checks 3, 4 and 6 fail.

## Findings so far (to be re-checked)
1. **Range jump on a reverse-strand block** (`contig:a-b` where B aligns as `-`): `_pafJump` calls `_readsFit(a.tPos, b.tPos)`
   with from > to; `_readsFit` gets a negative px/base and the view falls back to the whole chromosome. Forward blocks are fine.
2. **Contig names vanish from the B track after the first draw**: `v._pafNameEnd` (last name end per lane) is never reset,
   so later draws skip every name left of the stored end. Measured in Chrome: 0 names drawn where 13 should be.
3. A PAF without cs/cg places positions linearly inside a block with no warning (on real data: p90 7 bp, p99 326 bp, max 4 kb off).
4. Limits, not bugs: more than 6 overlapping blocks share the last lane (drawn on top of each other); every cs op is a JS
   object (a 269,078-block whole-genome PAF took 2.45 GB in a Chrome tab).

Measured on an unpublished 1.9-Gb reptile assembly pair (not included): 20,000 random positions mapped with 0 errors
(all context disagreements explained by indels or insertions); 60/60 jumps and 15/15 regions-window clicks correct in Chrome.
