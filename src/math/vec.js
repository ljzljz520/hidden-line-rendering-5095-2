// Minimal 3D vector / matrix helpers (world = right-handed, camera looks down +Z).

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a) => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const lerp = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

// Rows: world point p -> camera c, c = R p + t
export function rotationMatrix(azim, elev) {
  const ca = Math.cos(azim), sa = Math.sin(azim);
  const ce = Math.cos(elev), se = Math.sin(elev);
  // Rz(-azim) then Rx(elev)
  const rz = [[ca, -sa, 0], [sa, ca, 0], [0, 0, 1]];
  const rx = [[1, 0, 0], [0, ce, -se], [0, se, ce]];
  return matMul(rx, rz);
}

export function matMul(A, B) {
  const out = Array.from({ length: 3 }, () => [0, 0, 0]);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++) out[i][j] += A[i][k] * B[k][j];
  return out;
}

export function matVec(R, p) {
  return [
    R[0][0] * p[0] + R[0][1] * p[1] + R[0][2] * p[2],
    R[1][0] * p[0] + R[1][1] * p[1] + R[1][2] * p[2],
    R[2][0] * p[0] + R[2][1] * p[1] + R[2][2] * p[2],
  ];
}

// View frame: x = screen right, y = screen up, z = depth (away from viewer).
export function viewFrame(azim, elev) {
  const R = rotationMatrix(azim, elev);
  return {
    right: [R[0][0], R[0][1], R[0][2]],
    up: [R[1][0], R[1][1], R[1][2]],
    depth: [R[2][0], R[2][1], R[2][2]],
  };
}
