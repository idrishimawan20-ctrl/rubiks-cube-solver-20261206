// main.ts — entrypoint: read every instance under /input/<id>/cube.txt and
// write its answer as /output/<id>/solution.txt. Runs on Node 22 (erasable
// TypeScript only — this file is plain JavaScript). One wall budget of 60 s
// covers the whole set, so the node budget below is work-based, never the
// clock: two runs on one set write byte-identical answers.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initTables, moveName, solveCube } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
// Nodes of search per cube. Plain two-phase search first (12M); when the
// plain result is worse than 18 moves, the two other axes are tried at 6M
// each. Calibrated so the whole set runs in ~11 s on this VM, well inside
// the 60 s wall (the final set may be harder and the grader slower).
// All budgets are node counts, never the clock: two runs on one set write
// byte-identical answers.
const PLAIN_BUDGET = 12000000;
const AXIS_BUDGET = 6000000;

initTables();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const moves = solveCube(facelets, PLAIN_BUDGET, AXIS_BUDGET);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
