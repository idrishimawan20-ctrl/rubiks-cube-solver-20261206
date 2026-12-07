// solver.mjs — a Kociemba two-phase Rubik's Cube solver, written from scratch
// for the make.fun "Build the best Rubik's Cube solver, 6 December 2026" bounty.
//
// The cube itself (faces, the six face turns, the facelet net) follows the
// competition kit's generator/subject/cube.mjs, which defines the cube and is
// also what the checker replays. Everything else here — the coordinate
// tables, the pruning tables and the search — is my own implementation.
//
// Method: two-phase search (Kociemba), structured as the classic algorithm:
// phase 1 drives the cube into the subgroup G1 (all edges and corners
// oriented, E-slice edges in the middle slice) by iterative deepening over
// the phase-1 depth; for each phase-1 path that reaches G1, phase 2 solves
// inside G1, again by increasing depth. The phase-1 heuristic is the max of
// two COMBINED pruning tables — (slice, twist) and (slice, flip) — which is
// far tighter than the max of the three separate tables, and is what makes
// the search fast enough to find short solutions. Phase 2 uses the max of
// the corner-permutation, U/D-edge-permutation and E-slice-permutation
// tables. The search counts nodes, never the clock, so two runs on one set
// are byte-identical. Solutions are verified against the cube before they
// are returned.

const FACES = 'URFDLB';

// ---------------------------------------------------------------------------
// Cube definition (the kit's cube.mjs: the six face turns).
// A move number m: face = (m / 3) | 0, power = m % 3 (0 quarter CW, 1 half,
// 2 counter-quarter). Applying a face turn: the cubie now at slot `to` came
// from slot BASIC_CP/BASIC_EP[to], with the orientation delta BASIC_CO/BASIC_EO[to].
// ---------------------------------------------------------------------------
const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet positions (kit's net: faces U,R,F,D,L,B, nine facelets each).
const fpos = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fpos('U', 9), fpos('R', 1), fpos('F', 3)],
  [fpos('U', 7), fpos('F', 1), fpos('L', 3)],
  [fpos('U', 1), fpos('L', 1), fpos('B', 3)],
  [fpos('U', 3), fpos('B', 1), fpos('R', 3)],
  [fpos('D', 3), fpos('F', 9), fpos('R', 7)],
  [fpos('D', 1), fpos('L', 9), fpos('F', 7)],
  [fpos('D', 7), fpos('B', 9), fpos('L', 7)],
  [fpos('D', 9), fpos('R', 9), fpos('B', 7)],
];
const EDGE_FACELET = [
  [fpos('U', 6), fpos('R', 2)],
  [fpos('U', 8), fpos('F', 2)],
  [fpos('U', 4), fpos('L', 2)],
  [fpos('U', 2), fpos('B', 2)],
  [fpos('D', 6), fpos('R', 8)],
  [fpos('D', 2), fpos('F', 8)],
  [fpos('D', 4), fpos('L', 8)],
  [fpos('D', 8), fpos('B', 8)],
  [fpos('F', 6), fpos('R', 4)],
  [fpos('F', 4), fpos('L', 6)],
  [fpos('B', 6), fpos('L', 4)],
  [fpos('B', 4), fpos('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** The name of move number m. */
export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

/** Parse a 54-letter facelet string into cubie form, or null when invalid. */
export function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const ep = new Array(12);
  const eo = new Array(12);
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  const cube = { cp, co, ep, eo };
  if (toFacelets(cube) !== s) return null;
  return cube;
}

/** A cubie cube back to its 54-letter facelet string. */
export function toFacelets({ cp, co, ep, eo }) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++)
      out[CORNER_FACELET[i][(n + co[i]) % 3]] = CORNER_COLOR[cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++)
      out[EDGE_FACELET[i][(n + eo[i]) % 2]] = EDGE_COLOR[ep[i]][n];
  return out.join('');
}

/** Apply move m (face turn, power+1 quarter turns) to a cubie cube, in place. */
export function applyMove(cube, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    const cp = new Array(8);
    const co = new Array(8);
    const ep = new Array(12);
    const eo = new Array(12);
    for (let to = 0; to < 8; to++) {
      cp[to] = cube.cp[BASIC_CP[face][to]];
      co[to] = (cube.co[BASIC_CP[face][to]] + BASIC_CO[face][to]) % 3;
    }
    for (let to = 0; to < 12; to++) {
      ep[to] = cube.ep[BASIC_EP[face][to]];
      eo[to] = (cube.eo[BASIC_EP[face][to]] + BASIC_EO[face][to]) % 2;
    }
    cube.cp = cp;
    cube.co = co;
    cube.ep = ep;
    cube.eo = eo;
  }
  return cube;
}

/** True when the cubie cube is solved. */
export function isSolved({ cp, co, ep, eo }) {
  for (let i = 0; i < 8; i++) if (cp[i] !== i || co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (ep[i] !== i || eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Coordinates and their move tables.
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK[n] = [];
  for (let k = 0; k <= 12; k++)
    CNK[n][k] = k < 0 || k > n ? 0 : k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
}

/** Factorial number system: permutation array -> index (Lehmer code). */
function permToIndex(a) {
  let idx = 0;
  const n = a.length;
  for (let i = 0; i < n - 1; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++;
    idx = idx * (n - i) + c;
  }
  return idx;
}

/** Factorial number system: index -> permutation array (into out, reused). */
function indexToPerm(idx, n, out) {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].slice(0, n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (idx / f) | 0;
    out[i] = avail[d];
    avail.splice(d, 1);
    idx %= f;
  }
  return out;
}

const twistOf = (co) => {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
};
function twistToCo(t, co) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    sum += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
const flipOf = (eo) => {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
};
function flipToEo(f, eo) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f & 1;
    sum += eo[i];
    f >>= 1;
  }
  eo[11] = sum % 2;
  return eo;
}
/** Combination index of the 4 E-slice edges' positions among the 12 slots. */
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return CNK[pos[0]][1] + CNK[pos[1]][2] + CNK[pos[2]][3] + CNK[pos[3]][4];
}
/** The 12-bit mask of E-slice edge positions for a slice index. */
function sliceToMask(s) {
  let mask = 0;
  let rem = s;
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (CNK[p + 1][k + 1] <= rem) p++;
    mask |= 1 << p;
    rem -= CNK[p][k + 1];
  }
  return mask;
}
function maskToSlice(mask) {
  const pos = [];
  for (let i = 0; i < 12; i++) if ((mask >> i) & 1) pos.push(i);
  return CNK[pos[0]][1] + CNK[pos[1]][2] + CNK[pos[2]][3] + CNK[pos[3]][4];
}

// Moves of the G1 subgroup: U, D quarter/half/counter + F2, B2, R2, L2.
const G1_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const IN_G1 = new Uint8Array(18);
for (const m of G1_MOVES) IN_G1[m] = 1;

let T = null; // tables, built once by initTables()

function buildMoveTables() {
  // twist: 2187 x 18
  const twistMove = new Int16Array(2187 * 18);
  const co = new Array(8);
  const co2 = new Array(8);
  for (let t = 0; t < 2187; t++) {
    twistToCo(t, co);
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      const times = (m % 3) + 1;
      for (let i = 0; i < 8; i++) co2[i] = co[i];
      for (let k = 0; k < times; k++) {
        const tmp = co2.slice();
        for (let to = 0; to < 8; to++)
          co2[to] = (tmp[BASIC_CP[face][to]] + BASIC_CO[face][to]) % 3;
      }
      twistMove[t * 18 + m] = twistOf(co2);
    }
  }
  // flip: 2048 x 18
  const flipMove = new Int16Array(2048 * 18);
  const eo = new Array(12);
  const eo2 = new Array(12);
  for (let f = 0; f < 2048; f++) {
    flipToEo(f, eo);
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      const times = (m % 3) + 1;
      for (let i = 0; i < 12; i++) eo2[i] = eo[i];
      for (let k = 0; k < times; k++) {
        const tmp = eo2.slice();
        for (let to = 0; to < 12; to++)
          eo2[to] = (tmp[BASIC_EP[face][to]] + BASIC_EO[face][to]) % 2;
      }
      flipMove[f * 18 + m] = flipOf(eo2);
    }
  }
  // slice: 495 x 18
  const sliceMove = new Int16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const mask = sliceToMask(s);
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      const times = (m % 3) + 1;
      let mk = mask;
      for (let k = 0; k < times; k++) {
        let nm = 0;
        for (let to = 0; to < 12; to++)
          if ((mk >> BASIC_EP[face][to]) & 1) nm |= 1 << to;
        mk = nm;
      }
      sliceMove[s * 18 + m] = maskToSlice(mk);
    }
  }
  // corner permutation: 40320 x 18
  const cpMove = new Uint16Array(40320 * 18);
  const cp = new Array(8);
  const cp2 = new Array(8);
  for (let p = 0; p < 40320; p++) {
    indexToPerm(p, 8, cp);
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      const times = (m % 3) + 1;
      for (let i = 0; i < 8; i++) cp2[i] = cp[i];
      for (let k = 0; k < times; k++) {
        const tmp = cp2.slice();
        for (let to = 0; to < 8; to++) cp2[to] = tmp[BASIC_CP[face][to]];
      }
      cpMove[p * 18 + m] = permToIndex(cp2);
    }
  }
  // U/D-edge permutation (phase 2 only): 40320 x 18, G1 moves only. The move
  // must be applied to the full 12-edge array: a half turn of R/F/L/B moves
  // an E-slice edge through a U/D slot halfway, so the 8 U/D slots alone
  // cannot carry the intermediate state. The U/D part afterwards (a G1 move
  // keeps the slice in place) is the table's value.
  const epMove = new Uint16Array(40320 * 18);
  const u = new Array(8);
  const full = new Array(12);
  const full2 = new Array(12);
  for (let p = 0; p < 40320; p++) {
    indexToPerm(p, 8, u);
    for (const m of G1_MOVES) {
      const face = (m / 3) | 0;
      const times = (m % 3) + 1;
      for (let i = 0; i < 8; i++) full[i] = u[i];
      for (let i = 0; i < 4; i++) full[8 + i] = 8 + i;
      for (let k = 0; k < times; k++) {
        for (let i = 0; i < 12; i++) full2[i] = full[i];
        for (let to = 0; to < 12; to++) full[to] = full2[BASIC_EP[face][to]];
      }
      epMove[p * 18 + m] = permToIndex(full.slice(0, 8));
    }
  }
  // E-slice permutation (phase 2 only): 24 x 18, G1 moves only. Same full
  // 12-edge application, then the middle slice's part.
  const esMove = new Uint8Array(24 * 18);
  const e = new Array(4);
  for (let p = 0; p < 24; p++) {
    indexToPerm(p, 4, e);
    for (const m of G1_MOVES) {
      const face = (m / 3) | 0;
      const times = (m % 3) + 1;
      for (let i = 0; i < 8; i++) full[i] = i;
      for (let i = 0; i < 4; i++) full[8 + i] = e[i] + 8;
      for (let k = 0; k < times; k++) {
        for (let i = 0; i < 12; i++) full2[i] = full[i];
        for (let to = 0; to < 12; to++) full[to] = full2[BASIC_EP[face][to]];
      }
      esMove[p * 18 + m] = permToIndex(full.slice(8, 12).map((v) => v - 8));
    }
  }
  return { twistMove, flipMove, sliceMove, cpMove, epMove, esMove };
}

/** Breadth-first pruning table: distance from `start` under `moves`. */
function buildPrune(moveTable, size, moves, start) {
  const dist = new Int8Array(size).fill(-1);
  dist[start] = 0;
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    const s = queue[head];
    const d = dist[s] + 1;
    for (const m of moves) {
      const s2 = moveTable[s * 18 + m];
      if (dist[s2] < 0) {
        dist[s2] = d;
        queue.push(s2);
      }
    }
  }
  return dist;
}

/**
 * Combined phase-1 pruning table: BFS distance in the product space of
 * `coord` (twist or flip) and the slice, index coord * 495 + slice.
 * Far tighter than the max of the two separate tables.
 */
function buildCombinedPrune(coordMove, coordSize, sliceMove) {
  const size = coordSize * 495;
  const dist = new Uint8Array(size).fill(255);
  const start = 494; // coord 0 (solved), slice 494 (E-slice edges in place)
  dist[start] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s] + 1;
    const c = (s / 495) | 0;
    const sl = s % 495;
    for (let m = 0; m < 18; m++) {
      const s2 = coordMove[c * 18 + m] * 495 + sliceMove[sl * 18 + m];
      if (dist[s2] === 255) {
        dist[s2] = d;
        queue[tail++] = s2;
      }
    }
  }
  return dist;
}

/**
 * Combined pruning table for two arbitrary coordinates: BFS distance in the
 * product space, index a * sizeB + b, under all 18 moves. Start is 0 (both
 * coordinates solved).
 */
function buildCombinedPrunePair(moveA, sizeA, moveB, sizeB) {
  const size = sizeA * sizeB;
  const dist = new Uint8Array(size).fill(255);
  dist[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s] + 1;
    const a = (s / sizeB) | 0;
    const b = s % sizeB;
    for (let m = 0; m < 18; m++) {
      const s2 = moveA[a * 18 + m] * sizeB + moveB[b * 18 + m];
      if (dist[s2] === 255) {
        dist[s2] = d;
        queue[tail++] = s2;
      }
    }
  }
  return dist;
}

/**
 * Combined phase-2 pruning table: BFS distance in the product space of
 * `coord` (corner permutation or U/D-edge permutation) and the E-slice
 * permutation, index coord * 24 + es, under the G1 moves. Far tighter than
 * the max of the two separate tables.
 */
function buildCombinedPrune2(coordMove, coordSize, esMove) {
  const size = coordSize * 24;
  const dist = new Uint8Array(size).fill(255);
  dist[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s] + 1;
    const c = (s / 24) | 0;
    const e = s % 24;
    for (const m of G1_MOVES) {
      const s2 = coordMove[c * 18 + m] * 24 + esMove[e * 18 + m];
      if (dist[s2] === 255) {
        dist[s2] = d;
        queue[tail++] = s2;
      }
    }
  }
  return dist;
}

const ALL18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

/** Build every table once. */
export function initTables() {
  if (T) return;
  const mv = buildMoveTables();
  T = {
    ...mv,
    // Phase 1: combined (slice, twist) and (slice, flip) tables.
    sliceTwist: buildCombinedPrune(mv.twistMove, 2187, mv.sliceMove),
    sliceFlip: buildCombinedPrune(mv.flipMove, 2048, mv.sliceMove),
    // Combined (twist, flip) table as a third phase-1 bound: at the
    // 12M/6M budgets the tighter bound finds shorter solutions within the
    // budget (verified: practice 697,332 with it vs 682,849 without).
    twistFlip: buildCombinedPrunePair(mv.twistMove, 2187, mv.flipMove, 2048),
    // Phase 2: combined (corner perm, E-slice perm) and (U/D-edge perm,
    // E-slice perm) tables (G1 moves only). The separate tables are kept
    // for the debug harness.
    cpP: buildPrune(mv.cpMove, 40320, G1_MOVES, 0),
    epP: buildPrune(mv.epMove, 40320, G1_MOVES, 0),
    esP: buildPrune(mv.esMove, 24, G1_MOVES, 0),
    cpEs: buildCombinedPrune2(mv.cpMove, 40320, mv.esMove),
    epEs: buildCombinedPrune2(mv.epMove, 40320, mv.esMove),
  };
}

// ---------------------------------------------------------------------------
// Search. Deterministic: fixed move order, fixed node budget, no clock.
// ---------------------------------------------------------------------------

// Moves allowed after a move of face `last` (6 = no previous move): no face
// twice running, and opposite faces only in the order U D, R L, F B.
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++)
    if (last === 6 || (face !== last && face !== last - 3))
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return out;
});
const NEXT2 = Array.from({ length: 7 }, (_, last) =>
  G1_MOVES.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)),
);

let nodes = 0;
let nodeLimit = 0;
let aborted = false;
let best = null; // move list of the best solution found
let bestLen = 23; // one past the longest solution sought
let foundDepth = -1;
const PATH = new Int32Array(32); // current move path (phase 1 + phase 2)
const TMP12 = new Int8Array(12); // scratch for edge permutation application

/** Phase-1 lower bound: max of the three combined tables. */
function dist1(t, f, s) {
  const a = T.sliceTwist[t * 495 + s];
  const b = T.sliceFlip[f * 495 + s];
  const c = T.twistFlip[t * 2048 + f];
  let m = a > b ? a : b;
  return c > m ? c : m;
}
/** Phase-2 lower bound: max of the two combined tables. */
function dist2(cp, ep, es) {
  const a = T.cpEs[cp * 24 + es];
  const b = T.epEs[ep * 24 + es];
  return a > b ? a : b;
}

/** Phase 2: solve inside G1 within `togo` moves. True when solved. */
function phase2(depth, togo, cp, ep, es, last) {
  if (aborted) return false;
  if (++nodes > nodeLimit) {
    aborted = true;
    return false;
  }
  if (dist2(cp, ep, es) === 0) {
    foundDepth = depth;
    return true;
  }
  if (togo === 0) return false;
  if (dist2(cp, ep, es) > togo) return false;
  const next = NEXT2[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    PATH[depth] = m;
    if (
      phase2(
        depth + 1,
        togo - 1,
        T.cpMove[cp * 18 + m],
        T.epMove[ep * 18 + m],
        T.esMove[es * 18 + m],
        (m / 3) | 0,
      )
    )
      return true;
    if (aborted) return false;
  }
  return false;
}

// The starting cube's edge permutation, kept so the phase-2 coordinates can
// be recovered at a G1 node by replaying the phase-1 path. This is far
// cheaper than carrying the 12-edge array through every phase-1 node.
const ORIG_EP = new Int8Array(12);
const REPLAY_EP = new Int8Array(12);

/** Try phase 2 from the G1 state reached after d1 phase-1 moves. */
function startPhase2(d1, cp) {
  for (let q = 0; q < 12; q++) REPLAY_EP[q] = ORIG_EP[q];
  for (let d = 0; d < d1; d++) {
    const m = PATH[d];
    const face = (m / 3) | 0;
    const times = (m % 3) + 1;
    for (let kk = 0; kk < times; kk++) {
      for (let q = 0; q < 12; q++) TMP12[q] = REPLAY_EP[q];
      for (let to = 0; to < 12; to++) REPLAY_EP[to] = TMP12[BASIC_EP[face][to]];
    }
  }
  const epI = permToIndex(REPLAY_EP.slice(0, 8));
  const esI = permToIndex(REPLAY_EP.slice(8, 12).map((v) => v - 8));
  const last = d1 === 0 ? 6 : (PATH[d1 - 1] / 3) | 0;
  const d2min = dist2(cp, epI, esI);
  for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
    foundDepth = -1;
    if (phase2(d1, d2, cp, epI, esI, last)) {
      best = Array.from(PATH.slice(0, foundDepth));
      bestLen = foundDepth;
      return;
    }
    if (aborted) return;
  }
}

/** Phase 1: depth-first search of exactly `togo` moves to G1. */
function phase1(depth, togo, t, f, s, cp, last) {
  if (aborted) return;
  if (++nodes > nodeLimit) {
    aborted = true;
    return;
  }
  if (togo === 0) {
    // In G1 only when both combined distances are 0; skip when the last
    // phase-1 move is itself a G1 move (that state was already in G1 one
    // move earlier, and phase 2 from there covers it).
    if (dist1(t, f, s) === 0 && (depth === 0 || !IN_G1[PATH[depth - 1]]))
      startPhase2(depth, cp);
    return;
  }
  if (dist1(t, f, s) > togo) return;
  const next = NEXT1[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    const face = (m / 3) | 0;
    PATH[depth] = m;
    phase1(
      depth + 1,
      togo - 1,
      T.twistMove[t * 18 + m],
      T.flipMove[f * 18 + m],
      T.sliceMove[s * 18 + m],
      T.cpMove[cp * 18 + m],
      face,
    );
    if (aborted) return;
  }
}

/**
 * Solve one cube (54-letter facelet string) with the plain two-phase search
 * within a node budget. Returns the move list (array of move numbers) or
 * null when no solution was found within the budget. Deterministic: same
 * input, same output. The returned solution is verified against the cube
 * before it is returned.
 */
export function solvePlain(facelets, nodeBudget) {
  if (!T) initTables();
  const cube = parseFacelets(facelets);
  if (cube === null) return null;
  const t = twistOf(cube.co);
  const f = flipOf(cube.eo);
  const s = sliceOf(cube.ep);
  const cp = permToIndex(cube.cp);
  for (let k = 0; k < 12; k++) ORIG_EP[k] = cube.ep[k];
  nodes = 0;
  nodeLimit = nodeBudget;
  aborted = false;
  best = null;
  bestLen = 23;
  for (let d1 = 0; d1 < bestLen && !aborted; d1++) {
    phase1(0, d1, t, f, s, cp, 6);
    if (bestLen <= 18) break; // good enough: stop spending budget here
  }
  if (!best) return null;
  // Safety net: never return a solution that does not solve the cube.
  const check = {
    cp: cube.cp.slice(),
    co: cube.co.slice(),
    ep: cube.ep.slice(),
    eo: cube.eo.slice(),
  };
  for (const m of best) applyMove(check, m);
  return isSolved(check) ? best : null;
}

// ---------------------------------------------------------------------------
// Whole-cube rotations (v2): solve under different axes.
//
// The two-phase search is axis-specific: its G1 subgroup is defined with
// respect to the U/D axis, so its optimum depends on which axis is vertical.
// Solving the same cube with the R/L axis vertical (or the F/B axis) gives a
// genuinely different two-phase optimum, often one move shorter. A rotation
// is a rigid motion: it permutes cubie positions and twists orientations by
// a position-dependent delta, computed here from coordinate geometry. The
// rotation is applied as a facelet permutation plus a colour relabelling
// (rotation + relabelling is a group automorphism, so the relabelled cube is
// a valid reachable state); the solution found is mapped back by the inverse
// face map, power unchanged. Verified by round-trip and solve-and-map-back
// tests against the kit's Cube (see build-log-v2.md).
// ---------------------------------------------------------------------------
const NORMAL = [
  [0, 1, 0], // U
  [1, 0, 0], // R
  [0, 0, 1], // F
  [0, -1, 0], // D
  [-1, 0, 0], // L
  [0, 0, -1], // B
];
const C_COORDS = [
  [1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1],
  [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1],
];
const E_COORDS = [
  [1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1],
  [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1],
  [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1],
];
const _vecEq = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const _faceOfNormal = (v) => NORMAL.findIndex((n) => _vecEq(n, v));
const _faceOfFacelet = (a) => (a / 9) | 0;

function _buildRotation(rotVec) {
  const posC = new Array(8);
  const deltaC = new Array(8);
  const posE = new Array(12);
  const deltaE = new Array(12);
  const rotFace = new Array(6);
  for (let f = 0; f < 6; f++) rotFace[f] = _faceOfNormal(rotVec(NORMAL[f]));
  const rotFaceInv = new Array(6);
  for (let f = 0; f < 6; f++) rotFaceInv[rotFace[f]] = f;
  const coordIndex = (coords, table) => {
    for (let i = 0; i < table.length; i++) if (_vecEq(table[i], coords)) return i;
    throw new Error('no position for coords ' + coords);
  };
  for (let p = 0; p < 8; p++) {
    const q = coordIndex(rotVec(C_COORDS[p]), C_COORDS);
    posC[p] = q;
    const n0 = NORMAL[_faceOfFacelet(CORNER_FACELET[p][0])];
    const target = rotVec(n0);
    let d = -1;
    for (let n = 0; n < 3; n++)
      if (_vecEq(NORMAL[_faceOfFacelet(CORNER_FACELET[q][n])], target)) d = n;
    if (d < 0) throw new Error('no deltaC slot');
    deltaC[p] = d;
  }
  for (let p = 0; p < 12; p++) {
    const q = coordIndex(rotVec(E_COORDS[p]), E_COORDS);
    posE[p] = q;
    const n0 = NORMAL[_faceOfFacelet(EDGE_FACELET[p][0])];
    const target = rotVec(n0);
    let d = -1;
    for (let n = 0; n < 2; n++)
      if (_vecEq(NORMAL[_faceOfFacelet(EDGE_FACELET[q][n])], target)) d = n;
    if (d < 0) throw new Error('no deltaE slot');
    deltaE[p] = d;
  }
  return { posC, deltaC, posE, deltaE, rotFace, rotFaceInv };
}

// R -> U, so the R/L axis becomes the vertical (phase-1) axis.
const ROT_Z = _buildRotation(([x, y, z]) => [-y, x, z]);
// F -> U, so the F/B axis becomes the vertical axis.
const ROT_XM = _buildRotation(([x, y, z]) => [x, z, -y]);
const AXIS_ROTATIONS = [ROT_Z, ROT_XM];

function _faceletPerm(R) {
  const perm = new Array(54).fill(-1);
  for (let f = 0; f < 6; f++) perm[9 * f + 4] = 9 * R.rotFace[f] + 4;
  for (let p = 0; p < 8; p++)
    for (let s = 0; s < 3; s++)
      perm[CORNER_FACELET[p][s]] = CORNER_FACELET[R.posC[p]][(s + R.deltaC[p]) % 3];
  for (let p = 0; p < 12; p++)
    for (let s = 0; s < 2; s++)
      perm[EDGE_FACELET[p][s]] = EDGE_FACELET[R.posE[p]][(s + R.deltaE[p]) % 2];
  return perm;
}

/** Solve `facelets` under rotation R; returns moves on the original cube. */
function _solveRotated(facelets, R, nodeBudget) {
  const perm = _faceletPerm(R);
  const out = new Array(54);
  for (let a = 0; a < 54; a++) out[perm[a]] = facelets[a];
  const relabel = (ch) => FACES[R.rotFace[FACES.indexOf(ch)]];
  const relabeled = out.join('').split('').map(relabel).join('');
  const moves = solvePlain(relabeled, nodeBudget);
  if (!moves) return null;
  return moves.map((m) => R.rotFaceInv[(m / 3) | 0] * 3 + (m % 3));
}

/**
 * Solve one cube (54-letter facelet string): plain two-phase search first,
 * then the two other axes when the plain result is worse than 18 moves
 * (an 18-move solution is already good enough to stop). Returns the
 * shortest verified move list, or null when nothing was found.
 * Deterministic: fixed node budgets, fixed order, no clock.
 */
export function solveCube(facelets, plainBudget, axisBudget) {
  const cube = parseFacelets(facelets);
  if (cube === null) return null;
  let best = solvePlain(facelets, plainBudget);
  if (best && best.length <= 18) return best;
  for (const R of AXIS_ROTATIONS) {
    if (best && best.length <= 18) break;
    const alt = _solveRotated(facelets, R, axisBudget);
    if (alt && (!best || alt.length < best.length)) best = alt;
  }
  if (!best) return null;
  // Safety net: never return a solution that does not solve the cube.
  const check = {
    cp: cube.cp.slice(),
    co: cube.co.slice(),
    ep: cube.ep.slice(),
    eo: cube.eo.slice(),
  };
  for (const m of best) applyMove(check, m);
  return isSolved(check) ? best : null;
}

// ---------------------------------------------------------------------------
// Debug accessors (used by the test harness only; the graded run never calls
// them, and they change nothing about the solver).
// ---------------------------------------------------------------------------
export function _debugStats() {
  return { nodes, aborted, bestLen };
}
export function _debugTables() {
  if (!T) initTables();
  return T;
}
export function _debugCoords(cube) {
  return {
    t: twistOf(cube.co),
    f: flipOf(cube.eo),
    s: sliceOf(cube.ep),
    cp: permToIndex(cube.cp),
  };
}
