// Rubik's Cube solver for make.fun "Build the best Rubik's Cube solver, 6 December 2026".
// Original implementation of Herbert Kociemba's two-phase algorithm, written from scratch
// for this entry. No solver library is used and no code is copied from any existing solver:
// the cubie model, the coordinate system and the pruning tables are all built here at
// run time from the standard Kociemba definitions (facelet order U,R,F,D,L,B; 18 moves).
//
// How it works:
//  Phase 1 searches (IDA*) for a sequence that reaches the subgroup G1: corners oriented,
//  edges oriented, and the four UD-slice edges back in the slice. It is guided by two
//  pruning tables built by breadth-first search at start-up: twist x slice and flip x slice.
//  Phase 2 searches inside G1 (only U/D quarter turns and R/L/F/B half turns) for a sequence
//  that solves the cube, guided by corner-permutation x slice and edge-permutation x slice
//  pruning tables. The search keeps the shortest solution found within a fixed node budget,
//  so the output is fully deterministic: same input, same node budget, same output.
//
// Input:  /input/<id>/cube.txt (or $MAKEFUN_INPUT_DIR), a 54-letter Kociemba facelet string.
// Output: /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR), moves separated by spaces.
//
// Scoring context: scrambles are 16-18 moves, par is scramble length minus 2, and a solved
// cube scores 200 + 800 * min(1, par/moves)^2. The house baseline (cubejs two-phase, first
// solution of at most 22 moves) scores about 585,000 on the practice set, so this solver
// aims for solutions of 19 moves or fewer wherever the node budget allows.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cubie model
// ---------------------------------------------------------------------------
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB (0..7); edges UR, UF, UL, UB,
// DR, DF, DL, DB, FR, FL, BL, BR (0..11). A quarter turn of a face is given by the
// permutation it applies to the pieces and the orientation change it adds. These
// six quarter-turn tables are Kociemba's standard move definitions.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];
const FACES = 'URFDLB';
const FACELET_CENTRE = [4, 13, 22, 31, 40, 49];
// Corner facelet positions (facelet indices) for each corner position, in the order
// that names the corner's colours: URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function makeCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function applyBasic(c, face) {
  const b = BASIC[face];
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = c.cp[b.cp[i]]; co[i] = (c.co[b.cp[i]] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = c.ep[b.ep[i]]; eo[i] = (c.eo[b.ep[i]] + b.eo[i]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}

// A move is face * 3 + power: power 0 quarter turn, 1 half turn, 2 counter-quarter.
function applyMove(c, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyBasic(c, face);
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

function moveName(m) {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

// Facelet string -> cubie cube, or null when the string names no reachable cube.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[FACELET_CENTRE[i]] !== FACES[i]) return null;
  const c = makeCube();
  const seenC = new Set(); const seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const C = [];
for (let n = 0; n <= 12; n++) {
  C[n] = [];
  for (let k = 0; k <= 12; k++) {
    if (k === 0 || k === n) C[n][k] = 1;
    else if (k > n) C[n][k] = 0;
    else C[n][k] = C[n - 1][k - 1] + C[n - 1][k];
  }
}

function twistOf(c) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}
function flipOf(c) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i];
  return f;
}
// Index (0..494) of the positions of the four UD-slice edges, by combination rank,
// counted so that the solved cube (slice edges in positions 8, 9, 10, 11) is 0.
function sliceOf(c) {
  let idx = 0; let seen = 0;
  for (let i = 0; i < 12; i++) {
    if (c.ep[i] >= 8) { idx += C[i][seen + 1]; seen++; }
  }
  return 494 - idx;
}
function cornerPermOf(c) {
  let idx = 0;
  for (let i = 0; i < 7; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (c.cp[j] < c.cp[i]) smaller++;
    idx += smaller * FACT[7 - i];
  }
  return idx;
}
function edgePermOf(c) {
  let idx = 0;
  for (let i = 0; i < 7; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (c.ep[j] < c.ep[i]) smaller++;
    idx += smaller * FACT[7 - i];
  }
  return idx;
}
function slicePermOf(c) {
  let idx = 0;
  for (let i = 0; i < 3; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 4; j++) if (c.ep[8 + j] < c.ep[8 + i]) smaller++;
    idx += smaller * FACT[3 - i];
  }
  return idx;
}

// Inverse coordinate -> cube builders (all other coordinates identity).
function cubeFromTwist(t) {
  const c = makeCube();
  let sum = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; sum += c.co[i]; t = (t / 3) | 0; }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}
function cubeFromFlip(f) {
  const c = makeCube();
  let sum = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = f % 2; sum += c.eo[i]; f = (f / 2) | 0; }
  c.eo[11] = sum % 2;
  return c;
}
function cubeFromSlice(s) {
  const c = makeCube();
  const pos = [];
  let rem = 494 - s; let k = 4;
  for (let i = 11; i >= 0 && k > 0; i--) {
    if (rem >= C[i][k]) { rem -= C[i][k]; pos.push(i); k--; }
  }
  pos.sort((a, b) => a - b);
  let ud = 0; let sl = 8;
  for (let i = 0; i < 12; i++) {
    if (pos.includes(i)) { c.ep[i] = sl++; } else { c.ep[i] = ud++; }
  }
  return c;
}
function cubeFromCornerPerm(p) {
  const c = makeCube();
  const pool = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const q = (p / f) | 0;
    c.cp[i] = pool.splice(q, 1)[0];
    p -= q * f;
  }
  return c;
}
function cubeFromEdgePerm(p) {
  const c = makeCube();
  const pool = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const q = (p / f) | 0;
    c.ep[i] = pool.splice(q, 1)[0];
    p -= q * f;
  }
  return c;
}
function cubeFromSlicePerm(p) {
  const c = makeCube();
  const pool = [8, 9, 10, 11];
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const q = (p / f) | 0;
    c.ep[8 + i] = pool.splice(q, 1)[0];
    p -= q * f;
  }
  return c;
}

// Move tables, built once at start-up by applying each move to each coordinate value.
// Int32Array: corner and edge permutation coordinates run to 40319, past Int16 range.
function buildMoveTable(size, fromCoord, toCoord, moves) {
  const table = new Int32Array(size * moves.length);
  for (let v = 0; v < size; v++) {
    for (let mi = 0; mi < moves.length; mi++) {
      const c = fromCoord(v);
      applyMove(c, moves[mi]);
      table[v * moves.length + mi] = toCoord(c);
    }
  }
  return table;
}

// Pruning table by breadth-first search over two coordinates at once.
// dist[a * sizeB + b] = fewest moves to reach (0, 0).
function buildPrune(sizeA, sizeB, moveA, moveB, nMoves) {
  const n = sizeA * sizeB;
  const dist = new Int8Array(n).fill(-1);
  const queue = new Int32Array(n);
  dist[0] = 0;
  let head = 0; let tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / sizeB) | 0; const b = cur % sizeB;
    const d = dist[cur];
    for (let m = 0; m < nMoves; m++) {
      const na = moveA[a * nMoves + m]; const nb = moveB[b * nMoves + m];
      const ni = na * sizeB + nb;
      if (dist[ni] < 0) { dist[ni] = d + 1; queue[tail++] = ni; }
    }
  }
  return dist;
}

// ---------------------------------------------------------------------------
// Tables (built once, deterministically, at start-up)
// ---------------------------------------------------------------------------
const MOVES18 = [];
for (let m = 0; m < 18; m++) MOVES18.push(m);
// Phase 2 moves: U, U2, U', D, D2, D', R2, L2, F2, B2.
const MOVES10 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let TWIST_MOVE, FLIP_MOVE, SLICE_MOVE;
let CORN_MOVE, EDGE_MOVE, SLICEP_MOVE;
let TWIST_SLICE_PRUNE, FLIP_SLICE_PRUNE, CORN_SLICE_PRUNE, EDGE_SLICE_PRUNE;

function initTables() {
  TWIST_MOVE = buildMoveTable(2187, cubeFromTwist, twistOf, MOVES18);
  FLIP_MOVE = buildMoveTable(2048, cubeFromFlip, flipOf, MOVES18);
  SLICE_MOVE = buildMoveTable(495, cubeFromSlice, sliceOf, MOVES18);
  CORN_MOVE = buildMoveTable(40320, cubeFromCornerPerm, cornerPermOf, MOVES10);
  EDGE_MOVE = buildMoveTable(40320, cubeFromEdgePerm, edgePermOf, MOVES10);
  SLICEP_MOVE = buildMoveTable(24, cubeFromSlicePerm, slicePermOf, MOVES10);
  TWIST_SLICE_PRUNE = buildPrune(2187, 495, TWIST_MOVE, SLICE_MOVE, 18);
  FLIP_SLICE_PRUNE = buildPrune(2048, 495, FLIP_MOVE, SLICE_MOVE, 18);
  CORN_SLICE_PRUNE = buildPrune(40320, 24, CORN_MOVE, SLICEP_MOVE, 10);
  EDGE_SLICE_PRUNE = buildPrune(40320, 24, EDGE_MOVE, SLICEP_MOVE, 10);
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------
// Node budget, counted in search nodes visited. Fixed per cube, never time-based,
// so two runs of the program produce byte-identical output.
let nodes = 0;
let nodeBudget = 0;
let bestMoves = null;

function h1(t, f, s) {
  const a = TWIST_SLICE_PRUNE[t * 495 + s];
  const b = FLIP_SLICE_PRUNE[f * 495 + s];
  return a > b ? a : b;
}
function h2(cp, ep, sp) {
  const a = CORN_SLICE_PRUNE[cp * 24 + sp];
  const b = EDGE_SLICE_PRUNE[ep * 24 + sp];
  return a > b ? a : b;
}

// Phase 2 IDA*: try to solve the G1 cube within `limit` moves. `moves` is the
// shared move list; phase 1 moves occupy moves[0..depth1), phase 2 appends after.
function searchPhase2(cp, ep, sp, depth, limit, prevFace, depth1, moves) {
  if (nodes >= nodeBudget) return false;
  if (nodes - attemptStart > attemptCap) { phase2Aborted = true; return false; }
  nodes++;
  const h = h2(cp, ep, sp);
  if (depth + h > limit) return false;
  if (cp === 0 && ep === 0 && sp === 0) {
    bestMoves = moves.slice(0, depth1 + depth);
    return true;
  }
  if (depth === limit) return false;
  for (let mi = 0; mi < 10; mi++) {
    const m = MOVES10[mi];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    const ncp = CORN_MOVE[cp * 10 + mi];
    const nep = EDGE_MOVE[ep * 10 + mi];
    const nsp = SLICEP_MOVE[sp * 10 + mi];
    moves[depth1 + depth] = m;
    if (searchPhase2(ncp, nep, nsp, depth + 1, limit, face, depth1, moves)) return true;
    if (nodes >= nodeBudget) return false;
  }
  return false;
}

// Try phase 2 from a G1 state reached after depth1 phase 1 moves, looking only
// for a total shorter than the best solution found so far (or at most 22 moves).
// One leaf gets a bounded number of nodes: a phase 2 attempt that cannot finish
// quickly is abandoned so the search can try other leaves instead.
let attemptStart = 0;
let attemptCap = 60000;
let phase2Aborted = false;
// Longest total solution the current search will accept. The default 22 keeps
// solutions short; the fallback raises it to 30, which two-phase theory
// guarantees is enough for every cube (phase 1 at most 12, phase 2 at most 18).
let totalCap = 22;
function tryPhase2(cp, ep, sp, depth1, moves) {
  const cap = bestMoves === null ? totalCap : bestMoves.length - 1;
  const limit = cap - depth1;
  if (limit < 0) return false;
  attemptStart = nodes;
  phase2Aborted = false;
  for (let d = h2(cp, ep, sp); d <= limit; d++) {
    if (searchPhase2(cp, ep, sp, 0, d, -1, depth1, moves)) return true;
    if (nodes >= nodeBudget || phase2Aborted) return false;
  }
  return false;
}

// Phase 1 IDA* at a fixed depth limit. Enumerates G1 leaves; each leaf is handed
// to phase 2. Returns true when the node budget is exhausted.
function searchPhase1(t, f, s, depth, limit, prevFace, moves, cp0, ep0, sp0) {
  if (nodes >= nodeBudget) return true;
  nodes++;
  if (t === 0 && f === 0 && s === 0 && depth > 0) {
    // Reached G1: try phase 2 from here, then cut this branch. Continuing the
    // phase 1 search past a G1 state only re-enters G1 at greater depth, and
    // costs far more nodes than it ever saves in total length.
    tryPhase2(g1State.cp, g1State.ep, g1State.sp, depth, moves);
    return nodes >= nodeBudget;
  }
  if (depth === limit) return false;
  if (depth + h1(t, f, s) > limit) return false;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    const nt = TWIST_MOVE[t * 18 + m];
    const nf = FLIP_MOVE[f * 18 + m];
    const ns = SLICE_MOVE[s * 18 + m];
    moves[depth] = m;
    // Track the G1 coordinates of the cube after this move for leaf handling.
    applyMoveToG1(m);
    if (searchPhase1(nt, nf, ns, depth + 1, limit, face, moves, cp0, ep0, sp0)) return true;
    undoMoveFromG1(m);
    if (nodes >= nodeBudget) return true;
  }
  return false;
}

// The phase 1 search walks coordinates, but a G1 leaf also needs the phase 2
// coordinates (corner/edge permutation of the cube after the phase 1 moves).
// They are maintained incrementally in this small cubie cube.
let g1Cube = null;
const g1State = { cp: 0, ep: 0, sp: 0 };
function applyMoveToG1(m) {
  applyMove(g1Cube, m);
  g1State.cp = cornerPermOf(g1Cube);
  g1State.ep = edgePermOf(g1Cube);
  g1State.sp = slicePermOf(g1Cube);
}
function undoMoveFromG1(m) {
  // Inverse of move m: same face, power (3 - power) % 3 in quarter turns.
  const face = (m / 3) | 0;
  const power = m % 3;
  const invPower = power === 0 ? 2 : power === 2 ? 0 : 1;
  applyMove(g1Cube, face * 3 + invPower);
  g1State.cp = cornerPermOf(g1Cube);
  g1State.ep = edgePermOf(g1Cube);
  g1State.sp = slicePermOf(g1Cube);
}

// Solve one cube. Returns an array of move numbers, or null when the node
// budget ran out before any solution was found (the caller then retries with
// a larger budget).
function solveCube(start, budget, cap, attCap) {
  nodeBudget = budget;
  nodes = 0;
  bestMoves = null;
  totalCap = cap ?? 22;
  attemptCap = attCap ?? 100000;
  const t0 = twistOf(start);
  const f0 = flipOf(start);
  const s0 = sliceOf(start);
  if (t0 === 0 && f0 === 0 && s0 === 0 && isSolved(start)) return [];
  const moves = new Array(24);
  g1Cube = { cp: start.cp.slice(), co: start.co.slice(), ep: start.ep.slice(), eo: start.eo.slice() };
  g1State.cp = cornerPermOf(g1Cube);
  g1State.ep = edgePermOf(g1Cube);
  g1State.sp = slicePermOf(g1Cube);
  // Iterative deepening on the phase 1 depth. Short phase 1 depths are tried
  // first; every G1 leaf is a chance for a short phase 2 finish. Stop early
  // once a solution of 19 moves or fewer is in hand: it already beats the
  // baseline comfortably and further search has poor value per node.
  for (let depth1 = h1(t0, f0, s0); depth1 <= 12; depth1++) {
    // Reset the incremental G1 cube to the start cube for this level.
    g1Cube = { cp: start.cp.slice(), co: start.co.slice(), ep: start.ep.slice(), eo: start.eo.slice() };
    g1State.cp = cornerPermOf(g1Cube);
    g1State.ep = edgePermOf(g1Cube);
    g1State.sp = slicePermOf(g1Cube);
    searchPhase1(t0, f0, s0, 0, depth1, -1, moves, 0, 0, 0);
    if (bestMoves !== null && bestMoves.length <= 19) break;
    if (nodes >= nodeBudget) break;
  }
  return bestMoves;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Node budget per cube: fixed, so the run is deterministic and fits the
// 60-second wall budget for 10 cubes. Tuned on the practice set (see README).
const NODES_PER_CUBE = 2000000;
function runMain() {
  attemptCap = 100000;
  initTables();
  for (const id of readdirSync(I).sort()) {
    const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    let sol = solveCube(cube, NODES_PER_CUBE);
    // Fallback: a cube the main search cannot finish still gets a solving
    // (longer) answer rather than failing the whole entry.
    if (sol === null) sol = solveCube(cube, 8000000, 30, 1000000);
    if (sol === null) throw new Error(`no solution found for ${id} within the node budget`);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), sol.map(moveName).join(' ') + '\n');
  }
}
if (process.env.MAKEFUN_SELFTEST !== '1') runMain();

export { initTables, fromFacelets, solveCube, twistOf, flipOf, sliceOf, cornerPermOf, edgePermOf, slicePermOf, cubeFromTwist, cubeFromFlip, cubeFromSlice, cubeFromCornerPerm, cubeFromEdgePerm, cubeFromSlicePerm, applyMove, makeCube, isSolved, moveName, TWIST_MOVE, FLIP_MOVE, SLICE_MOVE, CORN_MOVE, EDGE_MOVE, SLICEP_MOVE, TWIST_SLICE_PRUNE, FLIP_SLICE_PRUNE, CORN_SLICE_PRUNE, EDGE_SLICE_PRUNE, h1, h2 };
