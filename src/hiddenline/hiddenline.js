// Hidden-line engine.
//
// 对每条轮廓边，在边参数 t∈[0,1] 上求「实交遮挡区间」：边的投影落入某
// 三角形投影、且边深度严格大于该面深度（共面不算）。输出按区间分段的
// 实线/虚线，而不是逐像素判定。
import { viewFrame, dot, sub, lerp } from '../math/vec.js';
import {
  mergeIntervals, subtractIntervals, atomicSegments, measure,
} from '../math/interval.js';

// ---------- 投影与三角形 ----------

export function projectMesh(mesh, azim, elev, opts = {}) {
  const { right, up, depth } = viewFrame(azim, elev);
  const halfPxWorld = opts.halfPxWorld ?? 0; // 孔口前移量（世界单位，正值=靠近观察者）
  const cam = mesh.vertices.map((p) => ({
    x: dot(p, right),
    y: dot(p, up),
    z: dot(p, depth),
  }));
  const triangles = [];
  for (let k = 0; k < mesh.tris.length; k += 3) {
    const ia = mesh.tris[k], ib = mesh.tris[k + 1], ic = mesh.tris[k + 2];
    const tag = mesh.triTags[k / 3];
    const A = cam[ia], B = cam[ib], C = cam[ic];
    // 平面 z = a x + b y + c
    const denom = (B.y - A.y) * (C.x - A.x) - (B.x - A.x) * (C.y - A.y);
    if (Math.abs(denom) < 1e-12) continue; // 退化为线
    const a =
      ((B.y - A.y) * (C.z - A.z) - (B.z - A.z) * (C.y - A.y)) / denom;
    const b =
      ((B.z - A.z) * (C.x - A.x) - (B.x - A.x) * (C.z - A.z)) / denom;
    const c = A.z - a * A.x - b * A.y;
    // 孔口壁整体向观察者前移：深度减去半个像素
    const shift = tag === 'aperture' ? halfPxWorld : 0;
    let poly = [
      [A.x, A.y], [B.x, B.y], [C.x, C.y],
    ];
    const area2 =
      (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
    if (area2 < 0) poly = [poly[0], poly[2], poly[1]]; // 统一 CCW
    triangles.push({
      idx: k / 3,
      tag,
      verts: [ia, ib, ic],
      poly,
      depthAt: (x, y) => a * x + b * y + c - shift,
    });
  }
  const edges = mesh.edges.map((e) => ({
    meta: e,
    p0: cam[e.a],
    p1: cam[e.b],
  }));
  return { triangles, edges };
}

// ---------- 2D 线段 / 凸多边形 解析裁剪（Sutherland–Hodgman） ----------

// Clip segment p0->p1 against a CCW convex polygon. Half-plane clipping is
// solved analytically on the segment parameter t, never at pixel resolution.
function clipSegmentConvex(p0, p1, poly, eps) {
  let tLo = 0, tHi = 1;
  const vx = p1[0] - p0[0], vy = p1[1] - p0[1];
  for (let i = 0; i < poly.length; i++) {
    const A = poly[i];
    const B = poly[(i + 1) % poly.length];
    const ex = B[0] - A[0], ey = B[1] - A[1];
    const d0 = ex * (p0[1] - A[1]) - ey * (p0[0] - A[0]);
    const d1 = ex * (p1[1] - A[1]) - ey * (p1[0] - A[0]);
    // 内部：d >= -eps
    if (d0 >= -eps && d1 >= -eps) continue;
    if (d0 < -eps && d1 < -eps) return null;
    const t = (d0 + eps) / (d0 - d1); // d(t) = 0 （含 eps 外扩）
    if (d0 < -eps) tLo = Math.max(tLo, t);
    else tHi = Math.min(tHi, t);
    if (tLo > tHi) return null;
  }
  if (tHi - tLo <= 1e-9) return null;
  return [tLo, tHi];
}

// ---------- 单条边的实交遮挡区间 ----------

function hiddenIntervals(edge, triangles, epsDepth, epsPx) {
  const { p0, p1, meta } = edge;
  // 每个三角形给出一个候选区间及两端深度差。共面/更远的面（delta≤eps）
  // 同样保留，最后用“区间端点切分 + 中点投票”裁决，防止背面覆盖正面否决。
  const candidates = [];
  for (const tri of triangles) {
    // 不跳过共享顶点的面：相邻面与边共面（delta≈0），深度投票自然否决，
    // 跳过反而会让同一几何在单板/多板场景下结果不一致。
    const hit = clipSegmentConvex([p0.x, p0.y], [p1.x, p1.y], tri.poly, epsPx);
    if (!hit || hit[1] - hit[0] <= 1e-9) continue;
    const depthDelta = (t) => {
      const x = p0.x + (p1.x - p0.x) * t;
      const y = p0.y + (p1.y - p0.y) * t;
      const zEdge = p0.z + (p1.z - p0.z) * t;
      return zEdge - tri.depthAt(x, y);
    };
    // 二维退化：边的投影与三角形的某条边几何共线（平行且重合于同一直线）。
    // 此时三角形对该边没有真正的二维覆盖，包含关系无判别力。
    const degenerate = collinearWithPolygon(
      [p0.x, p0.y], [p1.x, p1.y], tri.poly, epsPx
    );
    candidates.push({
      lo: hit[0],
      hi: hit[1],
      dLo: depthDelta(hit[0]),
      dHi: depthDelta(hit[1]),
      delta: depthDelta,
      degenerate,
    });
  }
  if (!candidates.length) return [];

  // 在所有候选区间端点和深度穿越点处切分原子段，逐段用中点投票：
  // 存在严格更近（delta>epsDepth）的面 => 遮挡；共面/更远不构成遮挡。
  const cuts = new Set([0, 1]);
  for (const c of candidates) {
    cuts.add(Math.max(0, Math.min(1, c.lo)));
    cuts.add(Math.max(0, Math.min(1, c.hi)));
    // 解析求根 delta(t)=epsDepth，把穿越点作为切分点，保持分段精度
    if ((c.dLo > epsDepth) !== (c.dHi > epsDepth) && c.dHi !== c.dLo) {
      const tRoot =
        c.lo + (c.hi - c.lo) * ((epsDepth - c.dLo) / (c.dHi - c.dLo));
      if (tRoot > 0 && tRoot < 1) cuts.add(tRoot);
    }
  }
  const at = [...cuts].sort((a, b) => a - b);
  const raw = [];
  let run = null;
  for (let i = 0; i < at.length - 1; i++) {
    const tMid = (at[i] + at[i + 1]) / 2;
    let hidden = false;
    for (const c of candidates) {
      if (tMid < c.lo - 1e-12 || tMid > c.hi + 1e-12) continue;
      // 统一深度裁决：面严格更近（delta>epsDepth）才遮挡。
      // 共面（|delta|≤epsDepth，含跨实体拼接缝的浮点零 delta）不判遮挡；
      // 同实体的真实自遮挡 delta O(1)，自然保留。共线退化只影响候选
      // 是否生成（无二维覆盖力），进入投票后规则一致。
      if (c.delta(tMid) > epsDepth) {
        hidden = true;
        break;
      }
    }
    if (hidden && run === null) run = at[i];
    if ((!hidden || i === at.length - 2) && run !== null) {
      const end = hidden ? at[i + 1] : at[i];
      // 过滤投影重合边/面产生的数值伪区间（真实几何间隙对应 t≈1e-3 以上）
      if (end - run > 1e-6) raw.push([run, end]);
      run = null;
    }
  }
  return raw;
}

function collinearWithPolygon(s0, s1, poly, eps) {
  const vx = s1[0] - s0[0], vy = s1[1] - s0[1];
  const segLen = Math.hypot(vx, vy) || 1;
  // 几何尺度无关的相对容差（约 1e-7 弧度/法向距离比）
  const REL = 1e-7;
  for (let i = 0; i < poly.length; i++) {
    const A = poly[i];
    const B = poly[(i + 1) % poly.length];
    const ex = B[0] - A[0], ey = B[1] - A[1];
    const edgeLen = Math.hypot(ex, ey) || 1;
    const crossN = (vx * ey - vy * ex) / (segLen * edgeLen);
    if (Math.abs(crossN) > REL) continue;
    const distN = (ex * (s0[1] - A[1]) - ey * (s0[0] - A[0])) / edgeLen;
    if (Math.abs(distN) <= REL * segLen) return true;
  }
  return false;
}

// ---------- 主入口 ----------

// mode: 'analytic' 精确分段 | 'tolerance' 容差合并 | 'naive' 逐交点切分
export function computeHiddenLines(mesh, azim, elev, opts = {}) {
  const {
    mode = 'analytic',
    epsDepth = 1e-7,     // 用户可调深度容差（共面深度差小于此值不判遮挡）
    epsPx = 1e-10,       // 屏幕(世界)坐标的点在多边形内容差
    mergeTol = 0.0,      // 容差合并的 t 域间隙
    halfPxWorld = 0,     // 孔口前移半像素
  } = opts;
  const scene = projectMesh(mesh, azim, elev, { halfPxWorld });
  // 数值缝合量：仅对齐相邻三角形裁剪的浮点边界，
  // 远小于任何真实几何间隙（支架缝隙对应 t≈0.03 以上）。
  const NUMERIC_SEAM = 5e-3;
  const results = [];

  for (const edge of scene.edges) {
    const raw = hiddenIntervals(edge, scene.triangles, epsDepth, epsPx);
    let hiddenSet;
    let breaks = [];
    if (mode === 'naive') {
      // 逐交点切分：不做任何缝合，每个区间边界都是一次抬笔（假断笔对照）
      hiddenSet = mergeIntervals(raw, 0);
      breaks = hiddenSet.slice();
    } else if (mode === 'tolerance') {
      // 印刷网点容差：可调到吞掉真槽的程度，与数值缝合量故意拉开
      hiddenSet = mergeIntervals(raw, Math.max(mergeTol, NUMERIC_SEAM));
    } else {
      hiddenSet = mergeIntervals(raw, NUMERIC_SEAM);
    }
    const { at, hidden } = atomicSegments([0, 1], hiddenSet);
    const segments = [];
    for (let i = 0; i < at.length - 1; i++) {
      segments.push({
        edgeId: edge.meta.id,
        t0: at[i],
        t1: at[i + 1],
        hidden: hidden[i],
        p0: pointAt(edge, at[i]),
        p1: pointAt(edge, at[i + 1]),
      });
    }
    results.push({
      edgeId: edge.meta.id,
      label: edge.meta.label,
      meta: edge.meta,
      hiddenSet,
      visibleSet: subtractIntervals([0, 1], hiddenSet),
      hiddenFraction: measure(hiddenSet),
      segments,
      rawCount: raw.length,
      naiveBreaks: breaks,
    });
  }
  return {
    azim, elev, mode,
    scene,
    edges: results,
    stats: summarize(results),
  };
}

function pointAt(edge, t) {
  const p = lerp([edge.p0.x, edge.p0.y, edge.p0.z],
    [edge.p1.x, edge.p1.y, edge.p1.z], t);
  return { x: p[0], y: p[1], z: p[2] };
}

function summarize(edges) {
  let dashedEdges = 0, fullyHidden = 0, splitEdges = 0;
  let hiddenLength = 0, totalLength = 0;
  for (const e of edges) {
    if (e.hiddenFraction > 1e-9) dashedEdges++;
    if (e.hiddenFraction > 1 - 1e-9) fullyHidden++;
    if (e.hiddenSet.length > 1) splitEdges++;
    hiddenLength += e.hiddenFraction;
    totalLength += 1;
  }
  return {
    edgeCount: edges.length,
    dashedEdges,
    fullyHidden,
    splitEdges,
    hiddenRatio: totalLength ? hiddenLength / totalLength : 0,
  };
}

// ---------- 独立截面：沿视线的射线 / 三角形求交（与 2D 裁剪完全独立） ----------

export function sectionAlongEdge(mesh, azim, elev, edgeMeta, samples = 24) {
  const { right, up, depth } = viewFrame(azim, elev);
  const origin3 = (i) => mesh.vertices[i];
  const rows = [];
  for (let s = 0; s <= samples; s++) {
    const t = s / samples;
    const p = lerp(origin3(edgeMeta.a), origin3(edgeMeta.b), t);
    // 视线射线：从 p 出发，沿 ±depth 两侧找交点
    const hits = [];
    for (let k = 0; k < mesh.tris.length; k += 3) {
      const tri = [mesh.tris[k], mesh.tris[k + 1], mesh.tris[k + 2]];
      const h = rayTri(p, depth, tri.map((i) => mesh.vertices[i]));
      if (h !== null) hits.push({ d: h, tag: mesh.triTags[k / 3] });
    }
    hits.sort((a, b) => a.d - b.d);
    const edgeDepth = dot(p, depth);
    // 实交：存在比边更靠近观察者的交点（d<0 即在边前面）
    const front = hits.filter((h) => h.d < -1e-7);
    rows.push({
      t,
      sx: dot(p, right),
      sy: dot(p, up),
      edgeDepth,
      occluders: hits,
      reallyHidden: front.length > 0,
      nearestTag: hits.length ? hits[0].tag : null,
    });
  }
  const hidden = [];
  let run = null;
  rows.forEach((r, i) => {
    if (r.reallyHidden && !run) run = [r.t];
    if (!r.reallyHidden && run) {
      hidden.push([run[0], rows[i - 1].t]);
      run = null;
    }
  });
  if (run) hidden.push([run[0], 1]);
  return { rows, hiddenIntervals: mergeIntervals(hidden, 0) };
}

// Möller–Trumbore，射线方向 d（单位向量），返回有向距离或 null。
function rayTri(o, d, [A, B, C]) {
  const e1 = sub(B, A), e2 = sub(C, A);
  const h = (() => {
    return [
      d[1] * e2[2] - d[2] * e2[1],
      d[2] * e2[0] - d[0] * e2[2],
      d[0] * e2[1] - d[1] * e2[0],
    ];
  })();
  const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
  if (Math.abs(det) < 1e-12) return null;
  const f = 1 / det;
  const s = sub(o, A);
  const u = f * (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]);
  if (u < -1e-9 || u > 1 + 1e-9) return null;
  const q = [
    s[1] * e1[2] - s[2] * e1[1],
    s[2] * e1[0] - s[0] * e1[2],
    s[0] * e1[1] - s[1] * e1[0],
  ];
  const v = f * (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]);
  if (v < -1e-9 || u + v > 1 + 1e-9) return null;
  const tt = f * (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]);
  return tt;
}

// ---------- 解析审计：用独立截面核对分段，查漏实线 / 假断笔 ----------

export function analyticAudit(mesh, azim, elev, result, opts = {}) {
  const warnings = [];
  const depthEps = opts.epsDepth ?? 1e-7;
  for (const e of result.edges) {
    const sec = sectionAlongEdge(mesh, azim, elev, e.meta, 48);
    const ref = mergeIntervals(sec.hiddenIntervals, 0);
    const got = mergeIntervals(e.hiddenSet, 0);
    const refLen = measure(ref), gotLen = measure(got);
    // 1) 真槽被容差吞掉：独立射线截面判定有遮挡，主算法漏画虚线
    if (refLen > 0.05 && gotLen < refLen - 0.05) {
      warnings.push({
        kind: 'swallowed-slot',
        edgeId: e.edgeId,
        label: e.label,
        detail: `截面实交占比 ${refLen.toFixed(3)}，成图仅 ${gotLen.toFixed(3)}，真槽被容差吞掉`,
      });
    }
    // 2) 假断笔：同一条边被切成多个遮挡区间且间隙极窄（共面像素被误判）
    if (e.hiddenSet.length > 1) {
      const gaps = [];
      for (let i = 1; i < e.hiddenSet.length; i++)
        gaps.push(e.hiddenSet[i][0] - e.hiddenSet[i - 1][1]);
      const minGap = Math.min(...gaps);
      if (minGap < 0.01) {
        warnings.push({
          kind: 'false-break',
          edgeId: e.edgeId,
          label: e.label,
          detail: `同边出现 ${e.hiddenSet.length} 个遮挡区间，最小间隙 ${minGap.toFixed(4)}，疑似共面假断笔`,
        });
      }
    }
    // 3) 深度翻转：截面最近交点与边的有向距离在容差邻域内抖动
    const flips = sec.rows.filter((r) =>
      r.occluders.some(
        (h) => Math.abs(h.d) < Math.max(depthEps * 1e4, 1e-4) &&
          Math.abs(h.d) > depthEps
      )
    ).length;
    if (flips > 0 && flips <= 3) {
      warnings.push({
        kind: 'depth-flip',
        edgeId: e.edgeId,
        label: e.label,
        detail: `${flips} 个截面的深度差落在容差邻域，孔口处可能逐帧翻转虚实`,
      });
    }
  }
  return warnings;
}
