# Task lc-edge: write the test cases for the linked-columns module (plain Node.js, no packages)
Edit only tests/linked-columns/edge_cases.test.js. Fill the body of every function that starts with a TODO-GLM comment, following the
comment in it exactly, and delete the TODO-GLM marker of each body you fill. Read linked-columns.js to see what
compute returns; never edit it. Never change the helpers or the block from "THE ORACLE" to the dashed line.
Phases: phase 1 = case01 .. case08; phase 2 = case09 .. case16. Do one phase per run.
Rules:
- Every case calls checkInvariants(name, seqs, r, opts) on every result it computes, then its own ok(...) checks.
- Wrap each compute in try/catch; a throw is ok(name, false, message).
- Use only makeRandom/plant/rnd for inputs (seeded); no Math.random, no files.
- To plant a minority base at a column, pick the first base in 'ACGT' that differs from that column's majority
  in the unplanted input (majority = most common base of the column).
- If an expectation fails and the module seems wrong, keep the assertion and also call finding('...') with the
  input that shows it. Never loosen an expectation to make it pass.
The file always exits 0. After each phase: update the "## Current phase" section of PROGRESS-lc-edge.md
(phase 1 done -> "phase 2"; after phase 2 -> "all phases done") and add one line per case written.
The check runs the file; stop when the check prints PASS. Do not edit the check.
