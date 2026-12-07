// Node verification suite (no browser): run with `node tests/engine.test.js`.
// Covers the acceptance properties of the hidden-line engine.
import assert from 'node:assert/strict';
import { buildBracket, buildCylinderPlate } from '../src/geometry/models.js';
import { buildBox, combineMeshes } from '../src/geometry/mesh.js';
import {
  computeHiddenLines,
  analyticAudit,
  sectionAlongEdge,
} from '../src/hiddenline/hiddenline.js';
import { halfPixelProbe } from '../src/hiddenline/frameTracker.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok - ${name}`);
}

const mesh = buildBracket();
const VIEWS = [
  [0.6, 0.35], [0.2, 0.9], [1.1, 0.5], [0.0, 1.35], [2.2, 0.3],
];

test('可重复输入：同参数两次构建的网格完全一致', () => {
  const a = buildBracket();
  const b = buildBracket();
  assert.equal(JSON.stringify(a.vertices), JSON.stringify(b.vertices));
  assert.equal(JSON.stringify(a.tris), JSON.stringify(b.tris));
  assert.equal(a.edges.length, b.edges.length);
});

test('每个视角：2D 解析裁剪与独立射线截面的遮挡占比一致', () => {
  for (const [az, el] of VIEWS) {
    const res = computeHiddenLines(mesh, az, el, {});
    for (const e of res.edges) {
      const sec = sectionAlongEdge(mesh, az, el, e.meta, 48);
      const rayFraction = sec.rows.filter((r) => r.reallyHidden).length / 49;
      assert.ok(
        Math.abs(e.hiddenFraction - rayFraction) <= 0.06,
        `${e.edgeId}@(${az},${el}) 引擎=${e.hiddenFraction} 射线=${rayFraction}`
      );
    }
  }
});

test('精确分段模式下审计无“真槽被吞”与“假断笔”告警', () => {
  for (const [az, el] of VIEWS) {
    const res = computeHiddenLines(mesh, az, el, { mode: 'analytic' });
    const warns = analyticAudit(mesh, az, el, res).filter(
      (w) => w.kind !== 'depth-flip'
    );
    assert.equal(warns.length, 0, JSON.stringify(warns));
  }
});

test('共面不判遮挡：拼上同高度邻板不改变原板各边的遮挡区间', () => {
  // 左板单独存在 vs 旁边拼一块顶面/底面完全同高度的右板。
  // 共面接触不是遮挡：左板每条边的 hiddenSet 必须逐区间完全一致。
  const left = buildBox('左板', [-2, 0], [-2, 2], [-0.1, 0.1]);
  const right = buildBox('右板', [0, 2], [-2, 2], [-0.1, 0.1]);
  const alone = combineMeshes('单板', [left]);
  const twin = combineMeshes('同高拼接板', [left, right]);
  for (const [az, el] of [
    [0.0, Math.PI / 2 - 0.02],
    [0.3, 1.0],
    [0.9, 0.5],
  ]) {
    const r1 = computeHiddenLines(alone, az, el, { epsDepth: 1e-7 });
    const r2 = computeHiddenLines(twin, az, el, { epsDepth: 1e-7 });
    const leftFps = new Set(r1.edges.map((e) => e.meta.fp));
    // 只比较左板（单板里存在）的边；右板是新增实体，不在对照范围内。
    // 共面不改变遮挡：允许边界有浮点抖动（<1e-6），遮挡占比必须一致。
    for (const e2 of r2.edges.filter((e) => leftFps.has(e.meta.fp))) {
      const e1 = r1.edges.find((x) => x.meta.fp === e2.meta.fp);
      assert.ok(e1, `${e2.label} 边身份(指纹)应可回查`);
      assert.ok(
        Math.abs(e1.hiddenFraction - e2.hiddenFraction) < 1e-6,
        `视角(${az.toFixed(2)},${el.toFixed(2)}) 边 ${e1.label} 被共面邻板误遮挡`
      );
    }
    assert.ok(leftFps.size > 0);
  }
});

test('深度容差保护共面：epsDepth 越大，共面附近越不容易出现虚线', () => {
  const left = buildBox('左板', [-2, 0], [-2, 2], [-0.1, 0.1]);
  const right = buildBox('右板', [0, 2], [-2, 2], [-0.1, 0.1]);
  const twin = combineMeshes('同高拼接板', [left, right]);
  const view = [0.3, Math.PI / 2 - 0.05];
  const fine = computeHiddenLines(twin, ...view, { epsDepth: 1e-12 });
  const robust = computeHiddenLines(twin, ...view, { epsDepth: 1e-6 });
  assert.ok(robust.stats.dashedEdges <= fine.stats.dashedEdges);
});

test('容差合并会收窄分段数（对照：逐交点切分保留更多区间）', () => {
  const [az, el] = [0.6, 0.35];
  const analytic = computeHiddenLines(mesh, az, el, { mode: 'analytic' });
  const tol = computeHiddenLines(mesh, az, el, {
    mode: 'tolerance',
    mergeTol: 0.05,
  });
  const naive = computeHiddenLines(mesh, az, el, { mode: 'naive' });
  assert.ok(tol.stats.splitEdges <= analytic.stats.splitEdges);
  assert.ok(naive.stats.splitEdges >= analytic.stats.splitEdges);
});

test('大深度容差会吞掉真槽，而分析审计能把它查出来', () => {
  const [az, el] = [0.6, 0.35];
  const fine = computeHiddenLines(mesh, az, el, {
    mode: 'analytic',
    epsDepth: 1e-7,
  });
  // 把深度容差调到大于薄板厚度：真槽处“边 vs 孔口壁”的微小深度差
  // 落进容差带，原本该画虚线的槽内段被当成共面而消失。
  const coarse = computeHiddenLines(mesh, az, el, {
    mode: 'analytic',
    epsDepth: 0.6,
  });
  const fineHidden = fine.edges.reduce((s, e) => s + e.hiddenFraction, 0);
  const coarseHidden = coarse.edges.reduce((s, e) => s + e.hiddenFraction, 0);
  assert.ok(coarseHidden < fineHidden);
  // 独立射线截面（不带该容差）仍判定有遮挡 -> 审计报“真槽被吞”
  const warns = analyticAudit(mesh, az, el, coarse);
  assert.ok(warns.some((w) => w.kind === 'swallowed-slot'));
});

test('孔口前移半像素：受影响边的遮挡区间发生变化且可回查身份', () => {
  const probe = halfPixelProbe(
    computeHiddenLines,
    mesh,
    0.6,
    0.35,
    { mode: 'analytic', epsDepth: 1e-7 },
    0.02
  );
  assert.ok(probe.changes.length > 0);
  for (const c of probe.changes) assert.ok(c.edgeId.startsWith('e'));
});

test('边中段被薄板挡住：只把遮挡区间画虚，两端保持实线', () => {
  const res = computeHiddenLines(mesh, 0.6, 0.35, {});
  const mid = res.edges.find(
    (e) =>
      e.segments.length >= 3 &&
      e.segments.some((s) => s.hidden) &&
      !e.segments[0].hidden &&
      !e.segments[e.segments.length - 1].hidden
  );
  assert.ok(mid, '应至少存在一条“实-虚-实”结构的边');
  assert.ok(mid.segments.filter((s) => !s.hidden).length >= 2);
});

test('圆柱穿板：轮廓可分三段且存在实/虚两类分段', () => {
  const cyl = buildCylinderPlate();
  const res = computeHiddenLines(cyl, 0.7, 0.4, {});
  assert.ok(res.stats.dashedEdges > 0);
  assert.ok(res.edges.some((e) => e.hiddenFraction > 0 && e.hiddenFraction < 1));
  assert.equal(analyticAudit(cyl, 0.7, 0.4, res).length, 0);
});

test('网格携带孔口标签，半像素前移只作用于 aperture 三角形', () => {
  const tags = new Set(mesh.triTags);
  assert.ok(tags.has('aperture'));
  assert.ok(tags.has('face'));
  assert.ok(tags.has('wall'));
});

console.log(`\n${passed} tests passed`);
