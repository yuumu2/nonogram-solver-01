# nonogram-solver-01 — a complete nonogram solver

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/yuumu2/nonogram-solver-01/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/yuumu2/nonogram-solver-01/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

Entry for the make.fun bounty [Build the best nonogram solver](https://make.fun/bounty/nonogram-solver-01-run-20261202).

## What it is

`main.ts` (Node 22, standard library only) reads every instance under
`$MAKEFUN_INPUT_DIR` (default `/input`), solves each nonogram, and writes
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt`.

The solver combines exact line propagation (placement-intersection over
every row and column, iterated to a fixed point with a dirty-line queue)
with deterministic depth-first search over the line with the fewest
remaining placements. Search is budgeted by fixed work counters, never
by the wall clock, so two runs of the entry produce byte-identical
output.
