# Progress: lc-edge

## Current phase
phase 2 (case09 .. case16)

## Log
- case01_tinyInputs: 0/1/2-row, 3-identical, length-0 and single-column inputs; no throw, called 0, no patterns.
- case02_identicalRows: 20 identical rows of 100 bases; items 0, called 0, no patterns.
- case03_caseAndU: planted 8-row group at 5 columns (seed 7); lower-case and T->U inputs give identical patterns.
- case04_missingData: 3 cells A->N vs A->- give identical results; 6 IUPAC codes (R,Y,S,W,K,M) behave like '-'.
- case05_raggedRows: 5 rows shortened by 10 chars give the same result as padding them with '-'.
- case06_plantedGroup: 8 rows planted at 6 columns (40x300, seed 11); one strong pattern with exactly those rows, columns include all 6.
- case07_nestedGroups: 16-row group plus 6-row subgroup (48x400, seed 13); both strong; 6-row parent/strongParent is the 16-row pattern; its columns are its own 5.
- case08_twoSeparateGroups: two disjoint 7-row groups of 4 columns (50x300, seed 17); two strong patterns, disjoint rows, no parent link.

## BROWSER_CHECK_FAILED (run 1, 20261204-231539)
```
FAIL lc-edge: TODO-GLM markers left: 8 || case09_pureNoise: no assertion || case10_rowPermutation: no assertion || case11_columnPermutation: no assertion || case12_ownShare: no assertion || case13_otherOptions: no assertion || case14_determinism: no assertion || case15_gapRichColumns: no assertion || case16_size: no assertion
```
The wrapper script ran BROWSER_CHECK_CMD after this run's commit and it
failed (see output above). The commit was NOT reverted - fix it forward
in the next run, or a human can inspect and revert manually. Remove this
section once resolved.
