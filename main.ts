// rubiks-cube-solver-01-run-20261206 entry: a two-phase solver for the 3x3x3 cube (Herbert Kociemba's
// algorithm), written for this competition. It searches both the cube and its inverse, keeps the shortest
// solution it finds, and budgets the search by node counts only -- never the clock -- so two runs write
// byte-identical answers. Phase 1 is pruned by three tables -- (slice, twist), (slice, flip) and a
// (twist, flip) table that ignores positions -- whose maximum is a noticeably stronger bound than the
// classic pair alone.
//
// The cube notation is the competition's: cube.txt holds 54 facelets in Kociemba's order (faces U, R, F, D, L, B,
// nine each); an answer is a space-separated move string in the half-turn metric (U, U2, U' each count one move).
// Coordinates, move tables and pruning tables follow Kociemba's published two-phase scheme (the same scheme the
// public cubejs library implements, MIT; see NOTICE). Tables are built at startup; the search is IDA* over the
// phase-1 coordinates (twist, flip, slice) and then the phase-2 coordinates inside the subgroup
// <U, D, R2, F2, L2, B2>.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ cubie model
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const FACES = 'URFDLB';
const [URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB] = [0, 1, 2, 3, 4, 5, 6, 7];
const [UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

/** The six clockwise face turns as cubie permutations and orientation changes. */
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }

  cornerMultiply(m) {
    const { cp, co } = this;
    const ncp = new Array(8);
    const nco = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      ncp[to] = cp[from];
      nco[to] = (co[from] + m.co[to]) % 3;
    }
    this.cp = ncp;
    this.co = nco;
    return this;
  }

  edgeMultiply(m) {
    const { ep, eo } = this;
    const nep = new Array(12);
    const neo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      nep[to] = ep[from];
      neo[to] = (eo[from] + m.eo[to]) % 2;
    }
    this.ep = nep;
    this.eo = neo;
    return this;
  }

  /** Move number m: face x 3 + power (0 quarter, 1 half, 2 counter-quarter). */
  turn(m) {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }

  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }

  /** The inverse arrangement: solving it and inverting the answer solves this cube. */
  inverse() {
    const inv = new Cube();
    for (let i = 0; i < 8; i++) {
      inv.cp[this.cp[i]] = i;
      inv.co[this.cp[i]] = (3 - this.co[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      inv.ep[this.ep[i]] = i;
      inv.eo[this.ep[i]] = this.eo[i];
    }
    return inv;
  }
}

const f9 = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f9('U', 9), f9('R', 1), f9('F', 3)], [f9('U', 7), f9('F', 1), f9('L', 3)],
  [f9('U', 1), f9('L', 1), f9('B', 3)], [f9('U', 3), f9('B', 1), f9('R', 3)],
  [f9('D', 3), f9('F', 9), f9('R', 7)], [f9('D', 1), f9('L', 9), f9('F', 7)],
  [f9('D', 7), f9('B', 9), f9('L', 7)], [f9('D', 9), f9('R', 9), f9('B', 7)],
];
const EDGE_FACELET = [
  [f9('U', 6), f9('R', 2)], [f9('U', 8), f9('F', 2)], [f9('U', 4), f9('L', 2)], [f9('U', 2), f9('B', 2)],
  [f9('D', 6), f9('R', 8)], [f9('D', 2), f9('F', 8)], [f9('D', 4), f9('L', 8)], [f9('D', 8), f9('B', 8)],
  [f9('F', 6), f9('R', 4)], [f9('F', 4), f9('L', 6)], [f9('B', 6), f9('L', 4)], [f9('B', 4), f9('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** The cube a 54-letter facelet string names, or null when it names none. */
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = new Cube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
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
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
/** The inverse of a move sequence: reversed, each move turned the other way (a half turn is its own inverse). */
const invertMoves = (moves) => moves.slice().reverse().map((m) => ((m / 3) | 0) * 3 + [2, 1, 0][m % 3]);

// ------------------------------------------------------------------ whole-cube rotations
// A two-phase search is tied to the U/D axis, and a cube whose short phase 1 hides behind another axis is
// common. Rotating the cube (relabelled back into the standard frame) gives genuinely different searches:
// the subgroup changes, so phase-1 distances differ. A rotation is tracked as a permutation of the six axis
// directions (0:+x 1:-x 2:+y 3:-y 4:+z 5:-z); positions and cubies are identified by the axes their facelet
// slots point along, in the facelet tables' slot order (slot 0 of a corner or edge holds its primary colour).

const SA_C = [[2, 0, 4], [2, 4, 1], [2, 1, 5], [2, 5, 0], [3, 4, 0], [3, 1, 4], [3, 5, 1], [3, 0, 5]];
const SA_E = [[2, 0], [2, 4], [2, 1], [2, 5], [3, 0], [3, 4], [3, 1], [3, 5], [4, 0], [4, 1], [5, 1], [5, 0]];
const FACE_AXIS = [2, 0, 4, 3, 1, 5]; // faces U, R, F, D, L, B: the direction of the outward normal
const AXIS_FACE = [1, 4, 0, 3, 2, 5]; // a direction: the face whose normal it is

/** The three axis choices: identity, a quarter turn about the x axis, a quarter turn about the z axis. */
const ROTATIONS = [
  [0, 1, 2, 3, 4, 5],
  [0, 1, 4, 5, 3, 2],
  [2, 3, 1, 0, 4, 5],
];

function rotationData(M) {
  const key = (axes) => axes.slice().sort((a, b) => a - b).join(',');
  const cByKey = new Map(SA_C.map((axes, i) => [key(axes), i]));
  const eByKey = new Map(SA_E.map((axes, i) => [key(axes), i]));
  const cPos = SA_C.map((axes) => cByKey.get(key(axes.map((a) => M[a]))));
  const ePos = SA_E.map((axes) => eByKey.get(key(axes.map((a) => M[a]))));
  const inv = new Array(6);
  for (let d = 0; d < 6; d++) inv[M[d]] = d;
  return { M, cPos, ePos, inv };
}

/** The cube relabelled by rotation R: the image of `cube` under conjugation by R. Orientation is tracked
 *  through the sticker that is primary (the U/D colour) in the NEW frame: a rotation that moves the U/D axis
 *  makes a different sticker of each cubie primary, so the old primary is not the one to follow. */
function rotateCube(R, cube) {
  const out = new Cube();
  for (let p = 0; p < 8; p++) {
    const dest = R.cPos[p];
    const c = cube.cp[p];
    const image = R.cPos[c];
    out.cp[dest] = image;
    const n0 = SA_C[c].indexOf(R.inv[SA_C[image][0]]);
    out.co[dest] = SA_C[dest].indexOf(R.M[SA_C[p][(n0 + cube.co[p]) % 3]]);
  }
  for (let p = 0; p < 12; p++) {
    const dest = R.ePos[p];
    const e = cube.ep[p];
    const image = R.ePos[e];
    out.ep[dest] = image;
    const n0 = SA_E[e].indexOf(R.inv[SA_E[image][0]]);
    out.eo[dest] = SA_E[dest].indexOf(R.M[SA_E[p][(n0 + cube.eo[p]) % 2]]);
  }
  return out;
}

/** Move m as seen in the frame rotated by axis map M: the face whose normal is M's image of m's, same power
 *  (a proper rotation keeps clockwise clockwise). */
const rotateMove = (M, m) => AXIS_FACE[M[FACE_AXIS[(m / 3) | 0]]] * 3 + (m % 3);

// ------------------------------------------------------------------ coordinates
// Kociemba's coordinates. twist: corner orientation, 0..2186. flip: edge orientation, 0..2047.
// FRtoBR: positions and order of the four slice edges FR, FL, BL, BR among the twelve edges, 0..11879; its
// quotient by 24 is the phase-1 "slice" (which four positions the slice edges occupy, 0..494) and its remainder
// is their order inside the slice (0..23), all phase 2 needs of them. URFtoDLF: positions and order of the six
// corners URF..DLF, 0..20159. URtoDF: the same for the six U/D edges, built by merging URtoUL and UBtoDF; it is
// only ever read on subgroup states, where those six edges sit in the eight U/D positions and it stays < 20160.

const Cnk = (n, k) => {
  if (n < k || k < 0) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) {
    s *= i;
    s /= j;
  }
  return s;
};
const factorial = (n) => {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};
const rotateLeft = (a, l, r) => {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
};
const rotateRight = (a, l, r) => {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
};

/** Lehmer-style index of the cubies start..end of the corners or the edges: {get(cube), set(cube, index)}. */
function permutationIndex(corners, start, end, fromEnd = false) {
  const maxOur = end - start;
  const maxB = factorial(maxOur + 1);
  const maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array(maxOur + 1).fill(0);
  return {
    set(cube, index) {
      for (let i = 0; i <= maxOur; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = cube[name];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= maxOur; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) {
          rotateRight(our, 0, j);
          k--;
        }
      }
      let x = maxOur;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const c = Cnk(maxAll - j, x + 1);
          if (a - c >= 0) {
            perm[j] = our[maxOur - x];
            a -= c;
            x--;
          }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const c = Cnk(j, x + 1);
          if (a - c >= 0) {
            perm[j] = our[x];
            a -= c;
            x--;
          }
        }
      }
      return cube;
    },
    get(cube) {
      const perm = cube[name];
      for (let i = 0; i <= maxOur; i++) our[i] = -1;
      let a = 0;
      let b = 0;
      let x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) {
            a += Cnk(maxAll - j, x + 1);
            our[maxOur - x] = perm[j];
            x++;
          }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) {
            a += Cnk(j, x + 1);
            our[x] = perm[j];
            x++;
          }
        }
      }
      for (let j = maxOur; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) {
          rotateLeft(our, 0, j);
          k++;
        }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

const COORD = {
  twist: {
    set(cube, twist) {
      let parity = 0;
      for (let i = 6; i >= 0; i--) {
        const ori = twist % 3;
        twist = (twist / 3) | 0;
        cube.co[i] = ori;
        parity += ori;
      }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
    get(cube) {
      let v = 0;
      for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i];
      return v;
    },
  },
  flip: {
    set(cube, flip) {
      let parity = 0;
      for (let i = 10; i >= 0; i--) {
        const ori = flip % 2;
        flip = (flip / 2) | 0;
        cube.eo[i] = ori;
        parity += ori;
      }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
    get(cube) {
      let v = 0;
      for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i];
      return v;
    },
  },
  URFtoDLF: permutationIndex(true, 0, 5),
  URtoUL: permutationIndex(false, 0, 2),
  UBtoDF: permutationIndex(false, 3, 5),
  URtoDF: permutationIndex(false, 0, 5),
  FRtoBR: permutationIndex(false, 8, 11, true),
};

const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

// ------------------------------------------------------------------ tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE1 = 495;
const N_SLICE2 = 24;
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;
const N_URtoUL = 1320;
const N_UBtoDF = 1320;

const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

/** Moves allowed after a move of face `last` (6 = none yet): never the same face twice, and opposite faces
 *  only in the order U D, R L, F B. */
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return Int8Array.from(out);
});
const NEXT2 = Array.from({ length: 7 }, (_, last) => Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));

const T = {};

function moveTable(corners, coord, size) {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = corners ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        cube[apply](BASIC[j]);
        table[i * 18 + j * 3 + k] = COORD[coord].get(cube);
      }
      cube[apply](BASIC[j]);
    }
  }
  return table;
}

/** Breadth-first distances from the solved state (index 0) over `moves`, with `step(index, move)` the
 *  transition. Every index is reached: these are the standard two-phase pruning tables. */
function pruningTable(size, moves, step) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let frontier = [0];
  let done = 1;
  for (let depth = 1; done < size; depth++) {
    const next = [];
    for (let f = 0; f < frontier.length; f++) {
      const i = frontier[f];
      for (let k = 0; k < moves.length; k++) {
        const j = step(i, moves[k]);
        if (table[j] === 255) {
          table[j] = depth;
          next.push(j);
          done++;
        }
      }
    }
    frontier = next;
  }
  return table;
}

function initTables() {
  if (T.ready) return;
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.FRtoBR = moveTable(false, 'FRtoBR', N_FRtoBR);
  T.URFtoDLF = moveTable(true, 'URFtoDLF', N_URFtoDLF);
  T.URtoDF = moveTable(false, 'URtoDF', N_URtoDF);
  T.URtoUL = moveTable(false, 'URtoUL', N_URtoUL);
  T.UBtoDF = moveTable(false, 'UBtoDF', N_UBtoDF);
  // URtoDF of a subgroup state, from its URtoUL and UBtoDF halves (each < 336 there).
  T.merge = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let clash = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) {
            clash = true;
            break;
          }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * 336 + y] = clash ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  T.sliceTwist = pruningTable(N_SLICE1 * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE1;
    const twist = (i / N_SLICE1) | 0;
    return T.twist[twist * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = pruningTable(N_SLICE1 * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE1;
    const flip = (i / N_SLICE1) | 0;
    return T.flip[flip * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  {
    // (twist, flip) distances, ignoring all positions: a third phase-1 bound. Built with a flat
    // typed-array BFS because the generic helper's array frontier is far too slow at 4.5M states.
    const t0 = Date.now();
    const size = N_TWIST * N_FLIP;
    const table = new Uint8Array(size).fill(255);
    table[0] = 0;
    let frontier = new Int32Array(size);
    let next = new Int32Array(size);
    frontier[0] = 0;
    let fLen = 1;
    let done = 1;
    for (let depth = 1; done < size; depth++) {
      let nLen = 0;
      for (let f = 0; f < fLen; f++) {
        const i = frontier[f];
        const twist = (i / N_FLIP) | 0;
        const flip = i % N_FLIP;
        const tBase = twist * 18;
        const fBase = flip * 18;
        for (let m = 0; m < 18; m++) {
          const j = T.twist[tBase + m] * N_FLIP + T.flip[fBase + m];
          if (table[j] === 255) {
            table[j] = depth;
            next[nLen++] = j;
            done++;
          }
        }
      }
      const tmp = frontier;
      frontier = next;
      next = tmp;
      fLen = nLen;
    }
    T.twistFlip = table;
    if (process.env.MAKEFUN_TRACE) console.error(`twistFlip table built in ${Date.now() - t0}ms`);
  }
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.ready = true;
}

// ------------------------------------------------------------------ the search
// IDA* over the phase-1 coordinates; at each phase-1 solution (a state of the subgroup, reached by a sequence
// whose last move is not itself a phase-2 move, so the split is canonical) an IDA* over the phase-2 coordinates
// finishes the cube. `first` stops at the first solution; otherwise the search keeps every shorter solution it
// meets until the node budget is spent or the tree under maxLength is exhausted.

function searchView(cube, maxLength, nodeBudget, first) {
  initTables();
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slice) =>
    Math.max(T.sliceFlip[N_SLICE1 * flip + slice], T.sliceTwist[N_SLICE1 * twist + slice], T.twistFlip[twist * N_FLIP + flip]);
  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(
      T.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity],
      T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity],
    );

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > nodeBudget) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m], T.FRtoBR[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    if (urtodf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodeBudget) {
      stop = true;
      return;
    }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], (T.FRtoBR[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  const lb = dist1(flip0, twist0, slice0);
  for (let d1 = lb; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodeBudget), exhausted: !stop };
}

// ------------------------------------------------------------------ per-cube driver
// Budgets are node counts, so the answers depend only on the cubes. A cheap first-solution pass guarantees an
// answer; then six views of the cube -- three axis rotations, each also inverted -- take turns in rounds of
// doubling node chunks, ordered by their phase-1 lower bound, each search capped at the best length so far
// minus one. A view that finishes its whole tree under the cap without a shorter solution sits out until the
// cap moves. The cube stops early once its best solution is at most STOP_LEN.

const FIRST_BUDGET = 2000000;
const TOTAL_NODES = 500000000;
const STOP_LEN = 15;

function phase1LB(cube) {
  const flip = COORD.flip.get(cube);
  const twist = COORD.twist.get(cube);
  const slice = (COORD.FRtoBR.get(cube) / 24) | 0;
  return Math.max(T.sliceFlip[N_SLICE1 * flip + slice], T.sliceTwist[N_SLICE1 * twist + slice], T.twistFlip[twist * N_FLIP + flip]);
}

function solveCube(cube, budget) {
  let spent = 0;
  const ins = searchView(cube, 22, Math.min(FIRST_BUDGET, budget), true);
  spent += ins.nodes;
  let best = ins.moves;
  if (!best) {
    const again = searchView(cube, 24, Math.min(20000000, budget - spent), true);
    spent += again.nodes;
    best = again.moves;
  }
  if (!best || best.length <= STOP_LEN) return { moves: best, nodes: spent };
  const views = [];
  for (const M of ROTATIONS) {
    const R = rotationData(M);
    const rc = rotateCube(R, cube);
    views.push({ cube: rc, back: (moves) => moves.map((m) => rotateMove(R.inv, m)) });
    views.push({ cube: rc.inverse(), back: (moves) => invertMoves(moves).map((m) => rotateMove(R.inv, m)) });
  }
  for (const v of views) v.lb = phase1LB(v.cube);
  views.sort((a, b) => a.lb - b.lb);
  const exhausted = new Set();
  let chunk = 4000000;
  while (spent < budget && best.length > STOP_LEN && exhausted.size < views.length) {
    for (let vi = 0; vi < views.length && spent < budget && best.length > STOP_LEN; vi++) {
      if (exhausted.has(vi)) continue;
      const r = searchView(views[vi].cube, best.length - 1, Math.min(chunk, budget - spent), false);
      spent += r.nodes;
      if (r.moves) {
        best = views[vi].back(r.moves);
        exhausted.clear();
      } else if (r.exhausted) {
        exhausted.add(vi);
      }
    }
    chunk *= 2;
  }
  return { moves: best, nodes: spent };
}

// ------------------------------------------------------------------ the run

initTables();
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const DEBUG = process.env.MAKEFUN_DEBUG === '1';
const ids = readdirSync(I).sort();
let pool = TOTAL_NODES;
ids.forEach((id, idx) => {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const share = Math.max(1000000, Math.floor(pool / (ids.length - idx)));
  const { moves, nodes } = solveCube(cube, share);
  pool -= nodes;
  if (DEBUG) console.error(`${id}: ${moves ? moves.length : 'NO'} moves, ${nodes} nodes, pool left ${pool}`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
});
