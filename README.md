# Rubik's Cube solver — make.fun entry

Entry for make.fun bounty **"Build the best Rubik's Cube solver, 6 December 2026"**
(`rubiks-cube-solver-01-run-20261206`, $150, 50 paid places, entries close
2026-12-08T00:00:00Z).

## What it is

`main.ts` is a self-contained Rubik's Cube solver in plain JavaScript (in a `.ts`
file, so Node 22 runs it directly). It implements Herbert Kociemba's two-phase
algorithm, written from scratch for this entry: the cubie model, the coordinate
system, the move tables and the pruning tables are all built in this file at
run time. No solver library is used and no code is copied from any existing
solver (including the kit's house baseline).

- **Phase 1** (IDA*) reaches the subgroup G1 — corners oriented, edges
  oriented, UD-slice edges in the slice — guided by two pruning tables built
  by breadth-first search at start-up: twist x slice (2187 x 495) and
  flip x slice (2048 x 495).
- **Phase 2** (IDA*) solves inside G1 using only U/D quarter turns and R/L/F/B
  half turns, guided by corner-permutation x slice (40320 x 24) and
  edge-permutation x slice (40320 x 24) pruning tables.
- The search keeps the shortest solution found within a fixed node budget
  (2,000,000 nodes per cube, at most 60,000 nodes per phase-2 attempt), and
  stops early once a solution of 19 moves or fewer is found. The budget is
  counted in nodes, never in wall-clock time, so two runs produce
  byte-identical output. A fallback search (cap 30 moves, larger budget)
  guarantees every cube still gets a solving answer instead of failing the
  whole entry.

## Input / output

- Reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`), a 54-letter
  Kociemba facelet string (faces U, R, F, D, L, B).
- Writes `/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`), moves
  separated by spaces in the half-turn metric (`U`, `U2`, `U'`, ...).

## Run it locally (practice set)

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=../kit/rubiks-cube-solver-01-run-20261206-kit/practice/input \
MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Practice-set results (measured 2026-12-06, 1 CPU)

| Cube | Scramble | Par | Moves | Points (of 1000) |
|------|----------|-----|-------|------------------|
| i001 | 18 | 16 | 21 | 664.4 |
| i002 | 16 | 14 | 20 | 592.0 |
| i003 | 17 | 15 | 21 | 608.2 |
| i004 | 16 | 14 | 21 | 555.6 |
| i005 | 18 | 16 | 19 | 767.3 |
| i006 | 16 | 14 | 22 | 524.0 |
| i007 | 18 | 16 | 22 | 623.1 |
| i008 | 17 | 15 | 19 | 698.6 |
| i009 | 17 | 15 | 20 | 650.0 |
| i010 | 17 | 15 | 21 | 608.2 |

- **Score: 629,132 / 1,000,000** (kit scorer, `passed: 1`, all 10 answered).
- **House baseline (two-phase 1.0.0) on the same set: 585,405.** This entry
  beats it by 43,727 points, so it qualifies for a reward place.
- Every solution was independently verified to solve its cube by replaying
  it with the kit's own `cube.mjs`.
- Wall time: about 19-20 seconds for the whole set on 1 CPU (limit 60 s);
  peak memory about 126 MB (limit 512 MB). Tables build in about 1.2 s.
- Two runs on 1 CPU produced byte-identical output (deterministic).

## Tuning notes

Node budget per cube was swept on the practice set: 1.2M nodes scored
625,505 in ~20 s; 2M nodes scored 629,132 in ~20 s; 3M nodes scored
636,474 but took ~33 s, too close to the 60 s wall for a possibly slower
grader CPU. 2M nodes was chosen as the safe point. The three 22-move cubes
(i006, i007) are the remaining weak spot; a larger budget would help them
slightly but risks the wall budget.

## Files

- `main.ts` — the solver (single file, no dependencies, no network).
- `LICENSE` — MIT.
- `README.md` — this file.

Entry size: about 21 KB total (limit 1 MiB).
