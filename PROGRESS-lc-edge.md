# Progress: lc-edge

## Current phase
all phases done

## Log
- case01_tinyInputs: 0/1/2-row, 3-identical, length-0 and single-column inputs; no throw, called 0, no patterns.
- case02_identicalRows: 20 identical rows of 100 bases; items 0, called 0, no patterns.
- case03_caseAndU: planted 8-row group at 5 columns (seed 7); lower-case and T->U inputs give identical patterns.
- case04_missingData: 3 cells A->N vs A->- give identical results; 6 IUPAC codes (R,Y,S,W,K,M) behave like '-'.
- case05_raggedRows: 5 rows shortened by 10 chars give the same result as padding them with '-'.
- case06_plantedGroup: 8 rows planted at 6 columns (40x300, seed 11); one strong pattern with exactly those rows, columns include all 6.
- case07_nestedGroups: 16-row group plus 6-row subgroup (48x400, seed 13); both strong; 6-row parent/strongParent is the 16-row pattern; its columns are its own 5.
- case08_twoSeparateGroups: two disjoint 7-row groups of 4 columns (50x300, seed 17); two strong patterns, disjoint rows, no parent link.
- case09_pureNoise: 20 unplanted 30x300 inputs (seeds 1..20, noise 0.05); per-seed called/strongCount printed; strongCount 0 expected for >= 18 of 20 seeds.
- case10_rowPermutation: case07 input with a seeded row permutation (seed 101); the set of (sorted rows + sorted columns) of strong patterns is identical after mapping rows back; a difference is a FINDING.
- case11_columnPermutation: case07 input with a seeded column permutation (seed 103); strong patterns identical after mapping columns back; called-count difference reported, only strong patterns asserted.
- case12_ownShare: case07 input plus 3 extra rows carrying one 16-row column; called constant and strongCount never decreases as ownShare goes 1 -> 0.5; ownShare 1.5 and -1 do not throw.
- case13_otherOptions: case06 input under shuffles 1/5/10 x seeds 1/2/3 (planted group found strong each time) and strongCols 1/5 (strong flag follows the column count).
- case14_determinism: case07 input computed 3 times gives identical JSON; compute does not modify its input array or strings.
- case15_gapRichColumns: case06 input with 24/40 rows gapped at 50 columns (incl. two planted ones); no pattern column has < 50 % bases.
- case16_size: 1000x600 (seed 21) with a planted 30-row group at 5 columns; group found, run time printed, < 30000 ms.
