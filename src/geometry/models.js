// Reproducible sample inputs. Every parameter is literal so hidden-edge
// segmentation runs can be compared bit-for-bit.
import { buildBox, buildSlottedPlate, buildCylinder, combineMeshes } from './mesh.js';

// 支架：A 是水平的带槽薄板；B 是竖直薄板，中段穿过 A 的狭槽。
// 几何上同时制造两类等深度像素：
//   1) 斜看时 B 的上段穿过狭槽 -> 真槽（轮廓应被槽口轮廓遮挡）
//   2) B 两侧与 A 顶面接触的共面区 -> 共面（不算遮挡，不得出现假断笔）
export function buildBracket() {
  const plateA = buildSlottedPlate(
    '板A-带槽水平板',
    8, 6, 0.4,          // 宽 W, 深 D, 厚 T
    [-1.0, 1.0, -0.8, 0.8] // 狭槽 x0,x1,y0,y1
  );
  const plateB = buildBox(
    '板B-竖直交叠板',
    [-0.8, 0.8],        // x: 比槽窄 0.2（两侧各留 0.1 真缝隙）
    [-2.2, 2.2],        // y
    [-1.6, 2.6]         // z: 下段低于板A，中段穿槽，上段抬起
  );
  return combineMeshes('两片板交叠支架', [plateA, plateB]);
}

// 可手画遮挡次序：正方薄板被一根圆柱穿过（沿 +Z 的 32 棱柱）。
export function buildCylinderPlate() {
  const plate = buildSlottedPlate(
    '正方薄板',
    6, 6, 0.5,
    [-0.9, 0.9, -0.9, 0.9] // 与圆柱等宽的方孔
  );
  const cyl = buildCylinder('贯穿圆柱', 0.9, -2.2, 2.6, 32, true);
  return combineMeshes('圆柱穿正方板', [plate, cyl]);
}

export const SAMPLES = {
  bracket: {
    key: 'bracket',
    title: '由两片板交叠的支架',
    build: buildBracket,
    note: '板A带水平狭槽；板B竖直穿过，两侧为真缝隙，板面与A顶面共面接触。',
  },
  cylinder: {
    key: 'cylinder',
    title: '圆柱穿过正方板',
    build: buildCylinderPlate,
    note: '32 棱柱圆柱：下三段轮廓（实-虚-实）可手画核对遮挡次序。',
  },
};
