// 「序号冲印的阴阳模稿」几何构建。
//
// 沿用仓库既有零件投影作为输入语境：模稿本体是一块模坯 + 序号笔画，
// 阴模（凹）把笔画做成沉入工作面的字槽，阳模（凸）把笔画做成抬起的凸棱。
// 两者的笔画中心线来自同一份（已按冲印方向镜像的）模面排版，
// 因此在 azim=0/elev=0 的正面正投影里，2D 边签名完全相同——
// 这正是「正面预览里同形」；翻印时再做一次接触镜像才复原可读序号。
import { buildBox, combineMeshes } from '../geometry/mesh.js';
import { projectMesh } from '../hiddenline/hiddenline.js';
import { layoutSerial, mirrorLayout } from './glyphs.js';

function recenterLayout(layout) {
  const dx = layout.width / 2;
  const dy = layout.height / 2;
  return {
    ...layout,
    strokes: layout.strokes.map((s) => ({
      ...s,
      a: [s.a[0] - dx, s.a[1] - dy],
      b: [s.b[0] - dx, s.b[1] - dy],
    })),
    cells: layout.cells.map((c) => ({
      ...c,
      x0: c.x0 - dx, x1: c.x1 - dx, y0: c.y0 - dy, y1: c.y1 - dy,
    })),
  };
}

// 一条七段笔画都是水平/竖直段，用一根轴对齐扁盒表达（带少量端头搭接）。
function buildStrokeBar(name, stroke, strokeW, z0, z1) {
  const [ax, ay] = stroke.a;
  const [bx, by] = stroke.b;
  const half = strokeW / 2;
  const join = strokeW * 0.35;
  let x0, x1, y0, y1;
  if (Math.abs(ay - by) < 1e-9) {
    x0 = Math.min(ax, bx) - join;
    x1 = Math.max(ax, bx) + join;
    y0 = ay - half;
    y1 = ay + half;
  } else {
    y0 = Math.min(ay, by) - join;
    y1 = Math.max(ay, by) + join;
    x0 = ax - half;
    x1 = ax + half;
  }
  return buildBox(name, [x0, x1], [y0, y1], [z0, z1]);
}

// 构建一副模稿。mode='yin' 凹字槽 / 'yang' 凸字棱。
export function buildMoldDraft({ serial, mode = 'yin', unit = 0.5, stockThickness, reliefHeight } = {}) {
  if (mode !== 'yin' && mode !== 'yang') throw new Error(`未知模别：${mode}`);
  const canonical0 = layoutSerial(serial, { unit });
  // 模面（与纸接触的工作面）上的字必须是反的：先整版镜像。
  const die0 = mirrorLayout(canonical0);
  // 翻印 = 接触翻转，再镜像一次复原为纸上的正向序号。
  const paper0 = mirrorLayout(die0);

  const dieLayout = recenterLayout(die0);
  const paperLayout = recenterLayout(paper0);
  const canonicalLayout = recenterLayout(canonical0);

  const stockT = stockThickness ?? unit * 0.62;
  const featureH = reliefHeight ?? unit * 0.24;
  const marginX = unit * 0.6;
  const marginY = unit * 0.75;
  const stockW = die0.width + marginX * 2;
  const stockH = die0.height + marginY * 2;

  const parts = [];
  const stock = buildBox(
    `序号模稿-${mode === 'yin' ? '阴模坯' : '阳模坯'}`,
    [-stockW / 2, stockW / 2],
    [-stockH / 2, stockH / 2],
    [-stockT, 0], // 工作面位于 z=0，坯体向 -z 延伸
  );
  parts.push(stock);

  for (const stroke of dieLayout.strokes) {
    if (mode === 'yang') {
      // 凸模：笔画棱条从工作面 z=0 抬起。
      parts.push(buildStrokeBar(
        `阳模凸棱-${stroke.char}-${stroke.seg}`,
        stroke, dieLayout.strokeWidth, 0, featureH,
      ));
    } else {
      // 凹模：笔画槽道沉入工作面（槽体盒与坯体重叠，棱线即槽口/槽底轮廓）。
      parts.push(buildStrokeBar(
        `阴模字槽-${stroke.char}-${stroke.seg}`,
        stroke, dieLayout.strokeWidth, -featureH, 0,
      ));
    }
  }

  const mesh = combineMeshes(`序号冲印的阴阳模稿-${mode}`, parts);
  return {
    serial, mode, mesh,
    canonicalLayout, // 正向序号排版（设计原稿）
    dieLayout,       // 模面预览（镜像后的实际模面）
    paperLayout,     // 翻印到纸上的排版（镜像复原）
    stock: { width: stockW, height: stockH, thickness: stockT, featureHeight: featureH },
  };
}

// 翻印纸样排版（等价于对模面再做一次接触镜像）。
export function impressionLayout(draft) {
  return draft.paperLayout;
}

function r3(n) {
  return Math.round(n * 1000) / 1000;
}

// 正面正投影（azim=elev=0，视线沿 Z）下的 2D 边签名：
// 与边端点顺序无关，用于量化「阴阳正面预览同形」。
export function frontProjectionSignature(mesh, azim = 0, elev = 0) {
  const scene = projectMesh(mesh, azim, elev, {});
  const pairs = scene.edges.map((e) => {
    const a = [r3(e.p0.x), r3(e.p0.y)];
    const b = [r3(e.p1.x), r3(e.p1.y)];
    const [lo, hi] = [a, b].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    return `${lo[0]},${lo[1]}> ${hi[0]},${hi[1]}`;
  });
  return [...pairs].sort().join('\n');
}

// 阴阳两版在正面预览下的投影边是否同形（逐边多重集相等）。
export function yinYangFrontParity(yinDraft, yangDraft) {
  const sy = frontProjectionSignature(yinDraft.mesh);
  const syang = frontProjectionSignature(yangDraft.mesh);
  return { equal: sy === syang, yinEdges: yinDraft.mesh.edges.length, yangEdges: yangDraft.mesh.edges.length };
}
