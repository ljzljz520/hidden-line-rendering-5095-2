// 序号字模的矢量笔画：工业冲印常用的七段码字形（0-9a-f 与连字符）。
// 所有笔画都是水平/竖直段，既可以建成 3D 字模棱边走隐线引擎，
// 也可以直接光栅化成纸印样张供肉眼复核。
//
// 坐标约定：每个字格是 1×1 的单位方格，x 向右、y 向上（与世界 XY 一致）。

export const SEGMENTS = {
  a: [[0.14, 1.0], [0.86, 1.0]], // 上横
  b: [[1.0, 0.86], [1.0, 0.58]], // 右上竖
  c: [[1.0, 0.42], [1.0, 0.14]], // 右下竖
  d: [[0.86, 0.0], [0.14, 0.0]], // 下横
  e: [[0.0, 0.42], [0.0, 0.14]], // 左下竖
  f: [[0.0, 0.86], [0.0, 0.58]], // 左上竖
  g: [[0.14, 0.5], [0.86, 0.5]], // 中横
};

// 段集合 -> 字符（hex 小写）。
export const GLYPH_SEGMENTS = {
  0: 'abcdef',
  1: 'bc',
  2: 'abged',
  3: 'abgcd',
  4: 'fgbc',
  5: 'afgcd',
  6: 'afgecd',
  7: 'abc',
  8: 'abcdefg',
  9: 'abcdfg',
  a: 'abcefg',
  b: 'cdefg',
  c: 'adef',
  d: 'bcdeg',
  e: 'adefg',
  f: 'aefg',
  '-': 'g',
};

const SEGMENT_BY_PATTERN = new Map(
  Object.entries(GLYPH_SEGMENTS).map(([ch, segs]) => [segs.split('').sort().join(''), ch])
);

// 水平镜像时的段身份互换（跨竖直轴翻转）。
const MIRROR_SEG = { a: 'a', d: 'd', g: 'g', b: 'f', f: 'b', c: 'e', e: 'c' };

export function isSupportedChar(ch) {
  return Object.hasOwn(GLYPH_SEGMENTS, ch);
}

// 排版一串序号。返回世界单位坐标的笔画列表与版面尺寸。
// opts.unit：字格边长（世界单位）；opts.advance：每字步进（相对 unit）；
// opts.strokeRatio：笔画粗细相对 unit；opts.mirror：整版水平镜像（模面用）。
export function layoutSerial(text, opts = {}) {
  const unit = opts.unit ?? 1;
  const advanceRatio = opts.advance ?? 1.32;
  const strokeRatio = opts.strokeRatio ?? 0.17;
  const mirror = opts.mirror ?? false;
  const chars = Array.from(text);
  const advance = unit * advanceRatio;
  const width = (chars.length - 1) * advance + unit;
  const height = unit;
  const strokes = [];
  const cells = [];

  chars.forEach((ch, i) => {
    if (!isSupportedChar(ch)) throw new Error(`字模不支持的字符：${ch}`);
    const cellX = i * advance;
    const cell = { char: ch, index: i, x0: cellX, x1: cellX + unit, y0: 0, y1: unit };
    cells.push(cell);
    for (const segName of GLYPH_SEGMENTS[ch]) {
      const [p0, p1] = SEGMENTS[segName];
      let a = [cellX + p0[0] * unit, p0[1] * unit];
      let b = [cellX + p1[0] * unit, p1[1] * unit];
      if (mirror) {
        a = [width - a[0], a[1]];
        b = [width - b[0], b[1]];
      }
      strokes.push({ char: ch, cell: i, seg: segName, a, b });
    }
  });

  return {
    text, unit, advance, width, height,
    strokeWidth: unit * strokeRatio,
    strokes, cells,
  };
}

// 对版面做一次整版水平镜像（坐标变换，不改变段身份标注）。
// 镜像后第 i 个原字格落到新的 n-1-i 号位，笔画的 cell 归属同步重映射。
export function mirrorLayout(layout) {
  const n = layout.cells.length;
  const strokes = layout.strokes.map((s) => ({
    ...s,
    cell: n - 1 - s.cell,
    a: [layout.width - s.a[0], s.a[1]],
    b: [layout.width - s.b[0], s.b[1]],
  }));
  const cells = layout.cells.map((c) => ({
    ...c,
    x0: layout.width - c.x1,
    x1: layout.width - c.x0,
  })).reverse().map((c, i) => ({ ...c, index: i }));
  return { ...layout, mirror: !layout.mirror, strokes, cells };
}

function pointKey(p) {
  return `${p[0].toFixed(4)},${p[1].toFixed(4)}`;
}

// 按字格解码版面：把每格中实际画出的段与标准七段坐标比对。
// unmirror=true 时先把镜像段身份翻回（用于直接读模面预览的尝试）。
export function decodeLayout(layout, { unmirror = false } = {}) {
  const byCell = new Map(layout.cells.map((c) => [c.index, c]));
  const found = new Map(layout.cells.map((c) => [c.index, new Set()]));
  for (const s of layout.strokes) {
    const cell = byCell.get(s.cell);
    if (!cell) continue;
    // 把笔画端点归一到该格的 0..1 坐标，再按端点匹配段。
    const norm = (p) => [
      (p[0] - cell.x0) / (cell.x1 - cell.x0),
      (p[1] - cell.y0) / (cell.y1 - cell.y0),
    ];
    const na = norm(s.a), nb = norm(s.b);
    for (const [name, [q0, q1]] of Object.entries(SEGMENTS)) {
      const matches = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.08;
      const hit = (matches(na, q0) && matches(nb, q1)) ||
        (matches(na, q1) && matches(nb, q0));
      if (hit) {
        const segName = unmirror ? MIRROR_SEG[name] : name;
        found.get(s.cell).add(segName);
        break;
      }
    }
  }
  return layout.cells.map((c) => {
    const pattern = [...(found.get(c.index) ?? [])].sort().join('');
    const ch = SEGMENT_BY_PATTERN.get(pattern);
    if (!ch) throw new Error(`第 ${c.index} 格无法解码（段集合 ${pattern || '空'}）`);
    return ch;
  }).join('');
}

// 版面 2D 签名：与坐标顺序无关的端点多重集，用于断言阴阳正面预览同形。
export function layoutSignature2D(layout) {
  const pairs = layout.strokes.map((s) => {
    const ka = pointKey(s.a), kb = pointKey(s.b);
    return [ka, kb].sort().join('~');
  });
  return [...pairs].sort().join('|');
}
