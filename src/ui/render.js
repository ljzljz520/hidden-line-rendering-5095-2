// Canvas rendering for hidden-line results and independent section strips.
import { makeCamera } from '../render/camera.js';
import { drawEdgeSegments, pickEdge } from '../render/dash.js';

const COLORS = {
  solid: '#f2f6fb',
  hidden: '#ffb454',
  slot: '#c792ea',
  mesh: '#2c3949',
  ok: '#57d18a',
  warn: '#ff6b6b',
  grid: '#1a2330',
};

function baseDraw(canvas, result, opts = {}) {
  const ctx = canvas.getContext('2d');
  const dpr = opts.pixelRatio ?? 1;
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#0b1017';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const pts = result.scene.edges.flatMap((e) => [e.p0, e.p1]);
  const cam = makeCamera(pts, canvas.width / dpr, canvas.height / dpr);

  // 淡网格，帮助辨认两个出图比例下的分段位置
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  for (let g = 40; g < canvas.width / dpr; g += 40) {
    ctx.beginPath();
    ctx.moveTo(g, 0); ctx.lineTo(g, canvas.height / dpr); ctx.stroke();
  }

  ctx.lineWidth = opts.lineWidth ?? 1.6;
  ctx.lineCap = 'round';
  const naive = result.mode === 'naive';
  for (const er of result.edges) {
    const isSlot = er.label.includes('狭槽') || er.label.includes('端面圆');
    ctx.strokeStyle = isSlot ? COLORS.slot : COLORS.solid;
    drawEdgeSegments(ctx, er, cam.project, naive);
  }
  ctx.restore();
  return cam;
}

export function renderScene(canvas, result, opts = {}) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = canvas.clientWidth || canvas.width;
  const cssH = canvas.clientHeight || canvas.height;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  return baseDraw(canvas, result, { ...opts, pixelRatio: dpr });
}

// 固定逻辑尺寸的小画布（1×/2× 对照）
export function renderScale(canvas, result, scaleMul) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#0b1017';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const pts = result.scene.edges.flatMap((e) => [e.p0, e.p1]);
  const cam = makeCamera(pts, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(scaleMul, scaleMul);
  ctx.translate(-canvas.width / 2, -canvas.height / 2);
  ctx.lineWidth = 1.4 / scaleMul;
  ctx.lineCap = 'round';
  const naive = result.mode === 'naive';
  for (const er of result.edges) {
    ctx.strokeStyle = er.label.includes('狭槽') ? COLORS.slot : COLORS.solid;
    drawEdgeSegments(ctx, er, cam.project, naive);
  }
  ctx.restore();
  ctx.fillStyle = COLORS.muted;
  ctx.font = '12px monospace';
  ctx.fillText(`scale ${scaleMul}×`, 10, 18);
}

// 独立截面条带：每条边一行，绿色=射线实交（确实被挡），灰色=可见。
export function renderSectionStrip(canvas, sections) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#0b1017';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const rows = sections.slice(0, 24);
  const rowH = Math.max(4, Math.min(10, (canvas.height - 12) / Math.max(1, rows.length)));
  rows.forEach((sec, i) => {
    const y = 6 + i * rowH;
    ctx.fillStyle = '#22303f';
    ctx.fillRect(8, y, canvas.width - 16, rowH - 1);
    ctx.fillStyle = COLORS.ok;
    for (const [a, b] of sec.hiddenIntervals) {
      ctx.fillRect(8 + a * (canvas.width - 16), y,
        Math.max(2, (b - a) * (canvas.width - 16)), rowH - 1);
    }
  });
  ctx.fillStyle = COLORS.muted;
  ctx.font = '11px monospace';
  ctx.fillText(`独立射线截面（${sections.length} 条边，绿=实交遮挡）`, 8, canvas.height - 2);
}

export function pickAt(canvas, result, cam, mx, my) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  return pickEdge(result.edges, cam.project, mx * dpr, my * dpr, 9 * dpr);
}

export { COLORS };
