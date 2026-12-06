# rubiks-cube solver

A two-phase solver for the 3x3x3 cube (Kociemba's algorithm) that answers each
scrambled cube with a short move sequence in the half-turn metric. It builds
its move and pruning tables at startup -- including a (twist, flip) table whose
distances strengthen the phase-1 bound beyond the classic (slice, twist) /
(slice, flip) pair -- runs a first-solution pass to guarantee an answer, then
improves it by searching six views of the cube -- three whole-cube axis
rotations, each also inverted -- under a fixed node budget, so repeated runs
write identical bytes. Node.js built-ins only.

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/ss-zxt/makefun-rubiks-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/ss-zxt/makefun-rubiks-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
