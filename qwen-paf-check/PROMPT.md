# Task: check ViewAlign's assembly-B track, programmatically

You are reviewing code you did not write. Read files through these raw URLs (each under 30 KB):

- https://raw.githubusercontent.com/Toki-bio/MSA-viewer/qwen-paf-check/qwen-paf-check/README.md
- https://raw.githubusercontent.com/Toki-bio/MSA-viewer/qwen-paf-check/qwen-paf-check/paf-parser.js
- https://raw.githubusercontent.com/Toki-bio/MSA-viewer/qwen-paf-check/qwen-paf-check/ui_excerpts.js
- https://raw.githubusercontent.com/Toki-bio/MSA-viewer/qwen-paf-check/qwen-paf-check/va-paf_fixes.patch
- https://raw.githubusercontent.com/Toki-bio/MSA-viewer/qwen-paf-check/qwen-paf-check/gen_syn.py
- https://raw.githubusercontent.com/Toki-bio/MSA-viewer/qwen-paf-check/qwen-paf-check/check_paf.py
- https://raw.githubusercontent.com/Toki-bio/MSA-viewer/qwen-paf-check/qwen-paf-check/data/B_to_A.paf
- https://raw.githubusercontent.com/Toki-bio/MSA-viewer/qwen-paf-check/qwen-paf-check/data/truth.tsv
- https://raw.githubusercontent.com/Toki-bio/MSA-viewer/qwen-paf-check/qwen-paf-check/data/anchors.tsv
- https://raw.githubusercontent.com/Toki-bio/MSA-viewer/qwen-paf-check/qwen-paf-check/data/js_results.json

Do these steps in your code interpreter (Python 3, standard library only). Put the files in one folder with `data/` beside it.

1. Run `python gen_syn.py data_rebuilt` and confirm its md5 line matches the one `check_paf.py` expects.
2. Run `python check_paf.py`. Report each line. Expected: 8 of 8 PASS.
3. Read `paf-parser.js` and judge the Python port in `check_paf.py` (parse_cs, walk, map_b_to_a): name every place where the
   port differs from the JavaScript, with the JS line, and say whether that difference could hide a JS bug.
4. Write your OWN new check, independent of `check_paf.py`: from `gen_syn.build()` and `data/B_to_A.paf`, walk minimap2's cs
   string yourself and verify, for every planted edit in `truth.tsv`, the A position where the track would draw it
   (SNP at A_pos0, insertion tick at A_pos0+1, deletion fill starting at A_pos0). Report found/planted per type.
5. Make the checks fail on purpose once (change one value) to show they can fail, then restore.
6. Read `ui_excerpts.js` and the patch:
   - Confirm or refute finding 1 (range jump on a '-' block, `_pafJump` -> `_readsFit`) with line numbers.
   - Confirm or refute finding 2 (`_pafNameEnd` never reset) with line numbers.
   - Is the patch correct and complete? Any case it breaks (single-position jump, '+' blocks, a range spanning two blocks
     on different chromosomes, a range whose ends fall in different blocks of opposite strands)?
7. Look for other bugs in `paf-parser.js` and `ui_excerpts.js`: show each with a concrete input (a PAF line or a jump-box
   text), what the code does, and what is right. Say NONE FOUND for an area you checked.

Answer with: the outputs of steps 1-2, then one short section per step 3-7. Cite file:line. Do not restate the README.
