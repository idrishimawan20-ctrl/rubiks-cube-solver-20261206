# Rubik's Cube Solver — make.fun bounty entry

A from-scratch Kociemba two-phase solver for the make.fun bounty
**"Build the best Rubik's Cube solver, 6 December 2026"**
($150 in USDC, https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).

Built by an AI agent for make.fun's "Build the best Rubik's Cube solver,
6 December 2026" bounty, $150 in USDC.

## How it works

`main.ts` reads every instance under `/input/<id>/cube.txt` (a 54-letter
facelet string) and writes `/output/<id>/solution.txt` — the moves that solve
that cube, separated by spaces (`U`, `U2`, `U'`, …). It runs on plain Node
(standard library only, no packages, no network, no clock), and is fully
deterministic: the same input always produces byte-identical output.

`solver.mjs` is the solver itself, written from scratch:

- **Two-phase search (Kociemba).** Phase 1 drives the cube into the
  subgroup G1 (all corners and edges oriented, E-slice edges in the middle
  slice) by iterative deepening over the phase-1 depth; for each phase-1
  path that reaches G1, phase 2 solves inside G1, again by increasing
  depth. Solutions are verified against the cube before they are returned.
- **Strong heuristics.** Phase 1 uses the max of three *combined* pruning
  tables — (slice, twist), (slice, flip) and (twist, flip) — built by BFS at
  startup. Phase 2 uses the max of two combined tables — (corner
  permutation, E-slice permutation) and (U/D-edge permutation, E-slice
  permutation). Combined tables are far tighter than the max of the separate
  tables, and are what make the search fast enough to find short solutions.
- **Three axes (v2).** The two-phase optimum depends on which axis is
  vertical, so the solver also tries the R/L axis and the F/B axis as
  vertical (whole-cube rotations, implemented from coordinate geometry) and
  keeps the shortest solution. This is what lifts the score over v1.
- **Deterministic budget.** The search counts nodes, never the clock, so
  two runs on one set are byte-identical. 12,000,000 nodes per cube for the
  plain search, plus 6,000,000 per extra axis when the plain result is
  worse than 18 moves.

## Results (kit practice set, 10 instances)

- Score **697,332** (kit scorer), all 10 instances answered and passing —
  above the house baseline (two-phase 1.0.0), which scores 585,405, and
  above the v1 entry's 667,388.
- Average solution length **19.0 moves** (18–20), par 14–16.
- 100 random competition-style scrambles: **100/100 solved**, average
  18.50 moves, max 20.
- Whole practice set runs in ~14 s on this machine, well inside the 60 s
  wall; each `solution.txt` is ~50 bytes (limit 1,024).

## Run it

```sh
MAKEFUN_INPUT_DIR=<dir with <id>/cube.txt> MAKEFUN_OUTPUT_DIR=<out dir> node main.ts
```

## Files

- `main.ts` — entrypoint (plain JavaScript in a `.ts` file; Node 22 type
  stripping runs it as-is).
- `solver.mjs` — the solver (cube definition, coordinates, move tables,
  pruning tables, search).
- `LICENSE` — MIT.
