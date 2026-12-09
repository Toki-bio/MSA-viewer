# Brief: ViewAlign genome / reads view UI (owner's requests, 2026-12-09)

Repo: Toki-bio/MSA-viewer. Worktree: C:\work\va-genome-ui, branch feat/genome-ui, started from main 87da577.
Work ONLY in this worktree. Commit to feat/genome-ui and push the branch. NEVER push to main, never force-push. The main session reviews and merges.

## Rules (from the owner; follow them)
- Think first: before each feature read the code paths involved and write 3-5 lines in PROGRESS_genome_ui.md (what, where, how to test).
- Every change comes with a browser check in tests/regression/ that FAILS on main 87da577 and PASSES with the change. Prove both (run the
  check with the change stashed, then applied) and write both outputs into PROGRESS_genome_ui.md.
- Browser tests need: NODE_PATH=C:\work\MSA-viewer\node_modules (this worktree has no node_modules); run single checks with CHECK_FILTER.
  Examples of the style: tests/regression/paf.js (genome view, PAF track, jump box, canvas pixel probes), tests/regression/run-all.js.
- index.html cache-busting: raise the ?v= number of every .js/.css file you change (tests/meta/cache-bust.test.js must pass).
- Before the final commit run: node tests/unit/paf-parser.test.js; node tests/regression/paf.js; node tests/meta/cache-bust.test.js; and the
  genome-view suite (find it in tests/run-all.js: "genome view in the page"). Report every failure; do not hide or skip checks.
- Save progress often: after each feature append to PROGRESS_genome_ui.md (STATE block at the top: done / in progress / next) and commit +
  push the branch. The laptop can hard-reset; messages can be cut.
- Text processing in shell: awk, not sed/grep (grep -F allowed for searching code). Python files: encoding="utf-8".
- Plain words in commit messages and UI text, no jargon; British-neutral simple English as in the existing UI.

## Features, in this order
1. **Name column width by mouse in the reads/genome view.** The alignment views already have it (script.js, search "name-resize-hover";
   commit c382965; it returns null when #modeReads is checked). The reads view uses a fixed _READS_NAME_W = 160 (script.js:12011, a const).
   Make the boundary between the name column and the plot draggable (col-resize cursor near it), double-click fits the longest name shown,
   keep the width while the genome view stays open. Everything that uses _READS_NAME_W (draw, hit tests, _readsFit, jump centring, PAF
   track names) must follow the new width.
2. **Coverage track height by mouse.** _COV_H = 34 (script.js:13517, const). Make the track's lower edge draggable (row-resize cursor),
   e.g. 20-200 px; double-click resets to 34. Head height (_readsHeadH) and every hit test below it must follow.
3. **"+" at the closest zoom says so.** After a jump the view is at the closest zoom (12 px/base) and "+" silently does nothing: show a short
   message (showMessage) instead.
4. **Sites list window.** A .tsv or .bed selected together with the genome files (or dropped later), first column "contig:position" or BED
   columns, other columns shown as text: a window like "B regions" (openPafRegionsPanel in script.js) listing the sites of all contigs;
   a click jumps (switching contig) and shows +-5 kb. Test with C:\work\Raks_COI\squamate_john\review34_bipes\sites.tsv format
   (columns: jump, class, score, hifiasm_at_site, view_10kb) but put only synthetic test data in the repo (the review package is unpublished).
5. Stop after 4 and report. (A later feature, aligned gapped FASTA as assembly B, is not part of this brief.)

## Report (final message)
For each feature: commit hash, the check name, its FAIL output on 87da577 and PASS output on the branch, and anything left open.
