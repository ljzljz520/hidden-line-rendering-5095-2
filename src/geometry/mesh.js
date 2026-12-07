// Triangle meshes. Every edge carries a stable identity (id + label) so a
// segment's lineage can be traced frame to frame.
//
// mesh = {
//   vertices: [[x,y,z], ...],
//   tris:     [ia, ib, ic, ...],          CCW seen from outside
//   triNormalsHint: [[nx,ny,nz], ...],    one per tri
//   triTags:  ['face'|'wall'|'aperture'|'solid', ...],
//   edges:    [{ id, label, a, b, color }]
// }

let edgeSeq = 0;

// 由端点世界坐标生成内容指纹：同一条几何边在任意次构建中指纹不变，
// 用于跨模型/跨帧的线段身份回查。
export function edgeFingerprint(verts, a, b) {
  const pa = verts[a], pb = verts[b];
  const key = (p) => p.map((n) => n.toFixed(6)).join(',');
  return [key(pa), key(pb)].sort().join('|');
}

function edgeSet() {
  const map = new Map();
  return {
    get(a, b) {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (!map.has(key)) map.set(key, { id: `e${edgeSeq++}`, a, b });
      return map.get(key).id;
    },
    all() {
      return [...map.values()];
    },
  };
}

// Add a triangle with outward winding toward `hint`. `tag` marks the body
// part for the half-pixel aperture shift:
//   'face' 大面(顶/底)  'wall' 外侧壁  'aperture' 孔口壁  'solid' 一般实体面
function pushTri(verts, tris, hints, tags, idxs, hint, tag, store) {
  const p = idxs.map((i) => verts[i]);
  const u = [
    p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2],
  ];
  const w = [
    p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2],
  ];
  const n = [
    u[1] * w[2] - u[2] * w[1],
    u[2] * w[0] - u[0] * w[2],
    u[0] * w[1] - u[1] * w[0],
  ];
  const d = n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2];
  const ordered = d >= 0 ? idxs : [idxs[0], idxs[2], idxs[1]];
  ordered.forEach((i) => tris.push(i));
  hints.push(hint.slice());
  tags.push(tag);
  const pairs = [
    [ordered[0], ordered[1]],
    [ordered[1], ordered[2]],
    [ordered[2], ordered[0]],
  ];
  for (const [a, b] of pairs) store.get(a, b);
}

// Axis-aligned box [x0,x1]x[y0,y1]x[z0,z1].
export function buildBox(name, [x0, x1], [y0, y1], [z0, z1]) {
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const tris = [], hints = [], tags = [];
  const store = edgeSet();
  const quads = [
    { idxs: [0, 3, 2, 1], n: [0, 0, -1] },
    { idxs: [4, 5, 6, 7], n: [0, 0, 1] },
    { idxs: [0, 1, 5, 4], n: [0, -1, 0] },
    { idxs: [1, 2, 6, 5], n: [1, 0, 0] },
    { idxs: [2, 3, 7, 6], n: [0, 1, 0] },
    { idxs: [3, 0, 4, 7], n: [-1, 0, 0] },
  ];
  for (const q of quads) {
    pushTri(v, tris, hints, tags, [q.idxs[0], q.idxs[1], q.idxs[2]], q.n, 'solid', store);
    pushTri(v, tris, hints, tags, [q.idxs[0], q.idxs[2], q.idxs[3]], q.n, 'solid', store);
  }
  const edges = store.all().map((e) => ({ ...e, name, label: `${name}/棱边` }));
  return { name, vertices: v, tris, triNormalsHint: hints, triTags: tags, edges };
}

// Thin horizontal plate in z in [z0,z1] with a rectangular through slot.
// Slot: x in [sx0,sx1], y in [sy0,sy1]. Non-convex mesh.
export function buildSlottedPlate(name, W, D, T, slot) {
  const [sx0, sx1, sy0, sy1] = slot;
  const x0 = -W / 2, x1 = W / 2, y0 = -D / 2, y1 = D / 2;
  const z0 = -T / 2, z1 = T / 2;
  const v = [
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
    [sx0, sy0, z1], [sx1, sy0, z1], [sx1, sy1, z1], [sx0, sy1, z1],
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [sx0, sy0, z0], [sx1, sy0, z0], [sx1, sy1, z0], [sx0, sy1, z0],
  ];
  const tris = [], hints = [], tags = [];
  const store = edgeSet();
  const ZP = [0, 0, 1], ZN = [0, 0, -1];
  const topQuads = [
    [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7],
  ];
  for (const q of topQuads) {
    pushTri(v, tris, hints, tags, [q[0], q[1], q[2]], ZP, 'face', store);
    pushTri(v, tris, hints, tags, [q[0], q[2], q[3]], ZP, 'face', store);
  }
  for (const q of topQuads) {
    const r = q.map((i) => i + 8);
    pushTri(v, tris, hints, tags, [r[0], r[2], r[1]], ZN, 'face', store);
    pushTri(v, tris, hints, tags, [r[0], r[3], r[2]], ZN, 'face', store);
  }
  const walls = [
    { q: [0, 1, 9, 8], n: [0, -1, 0], tag: 'wall' },
    { q: [1, 2, 10, 9], n: [1, 0, 0], tag: 'wall' },
    { q: [2, 3, 11, 10], n: [0, 1, 0], tag: 'wall' },
    { q: [3, 0, 8, 11], n: [-1, 0, 0], tag: 'wall' },
    { q: [4, 12, 13, 5], n: [0, -1, 0], tag: 'aperture' },
    { q: [5, 13, 14, 6], n: [1, 0, 0], tag: 'aperture' },
    { q: [6, 14, 15, 7], n: [0, 1, 0], tag: 'aperture' },
    { q: [7, 15, 12, 4], n: [-1, 0, 0], tag: 'aperture' },
  ];
  for (const w of walls) {
    pushTri(v, tris, hints, tags, [w.q[0], w.q[1], w.q[2]], w.n, w.tag, store);
    pushTri(v, tris, hints, tags, [w.q[0], w.q[2], w.q[3]], w.n, w.tag, store);
  }
  const edges = store.all().map((e) => {
    const a = v[e.a], b = v[e.b];
    const onSlot = [e.a, e.b].every((i) => i % 8 >= 4);
    const vertical = Math.abs(a[2] - b[2]) > 1e-9;
    let label;
    if (onSlot && !vertical) label = `${name}/狭槽轮廓(真槽)`;
    else if (vertical) label = `${name}/厚度侧壁`;
    else label = `${name}/外轮廓`;
    return { ...e, name, label };
  });
  return { name, vertices: v, tris, triNormalsHint: hints, triTags: tags, edges };
}

// Cylinder along +Z: regular n-gon prism with optional caps.
export function buildCylinder(name, r, z0, z1, n = 32, caps = true) {
  const v = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    v.push([r * Math.cos(a), r * Math.sin(a), z0]);
  }
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    v.push([r * Math.cos(a), r * Math.sin(a), z1]);
  }
  const tris = [], hints = [], tags = [];
  const store = edgeSet();
  const c0 = v.length; v.push([0, 0, z0]);
  const c1 = v.length; v.push([0, 0, z1]);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = ((i + 0.5) / n) * Math.PI * 2;
    const mid = [Math.cos(a), Math.sin(a), 0];
    pushTri(v, tris, hints, tags, [i, j, j + n], mid, 'solid', store);
    pushTri(v, tris, hints, tags, [i, j + n, i + n], mid, 'solid', store);
    if (caps) {
      pushTri(v, tris, hints, tags, [c0, j, i], [0, 0, -1], 'face', store);
      pushTri(v, tris, hints, tags, [c1, i + n, j + n], [0, 0, 1], 'face', store);
    }
  }
  const edges = store.all().map((e) => {
    const a = v[e.a], b = v[e.b];
    const vertical = Math.abs(a[2] - b[2]) > 1e-9;
    return {
      ...e, name,
      label: vertical ? `${name}/母线` : `${name}/端面圆(截面)`,
    };
  });
  return { name, vertices: v, tris, triNormalsHint: hints, triTags: tags, edges };
}

export function combineMeshes(name, meshes) {
  let base = 0;
  const vertices = [], tris = [], hints = [], tags = [], edges = [];
  meshes.forEach((m) => {
    m.vertices.forEach((p) => vertices.push(p));
    m.tris.forEach((i) => tris.push(i + base));
    m.triNormalsHint.forEach((h) => hints.push(h));
    m.triTags.forEach((t) => tags.push(t));
    m.edges.forEach((e) =>
      edges.push({ ...e, a: e.a + base, b: e.b + base })
    );
    base += m.vertices.length;
  });
  for (const e of edges) e.fp = edgeFingerprint(vertices, e.a, e.b);
  return { name, vertices, tris, triNormalsHint: hints, triTags: tags, edges };
}
