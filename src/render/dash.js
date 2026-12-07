// Dashed line phase handling. The dash phase is the accumulated arc length
// measured from the edge's t=0 endpoint, so splitting an edge at occlusion
// boundaries never restarts the dash pattern.

export const DASH_PATTERN = { on: 6, off: 4 }; // 屏幕像素

// Walk an edge's segments in t order; hidden segments are drawn dashed with
// continuous phase, visible segments solid. `project` maps a camera-space
// point to canvas pixels. In naive mode every segment restarts the dash
// phase, exposing the false pen-breaks caused by per-intersection splitting.
export function drawEdgeSegments(ctx, edgeResult, project, naive = false) {
  const segs = edgeResult.segments.slice().sort((a, b) => a.t0 - b.t0);
  let phase = 0;
  let prevPx = null;
  for (const s of segs) {
    const a = project(s.p0);
    const b = project(s.p1);
    if (prevPx && !naive) phase += Math.hypot(a.x - prevPx.x, a.y - prevPx.y);
    if (!s.hidden) {
      ctx.save();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.save();
      ctx.setLineDash([DASH_PATTERN.on, DASH_PATTERN.off]);
      // naive：每个切分点抬笔并把相位归零 -> 共面处布满假断笔
      ctx.lineDashOffset = naive ? 0 : -phase;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    }
    phase += Math.hypot(b.x - a.x, b.y - a.y);
    prevPx = b;
  }
}

// Hit test: nearest edge segment within radius px.
export function pickEdge(edgeResults, project, mx, my, radius = 8) {
  let best = null;
  for (const er of edgeResults) {
    for (const s of er.segments) {
      const a = project(s.p0);
      const b = project(s.p1);
      const d = pointSegDistance(mx, my, a.x, a.y, b.x, b.y);
      if (d < radius && (!best || d < best.dist)) {
        best = {
          dist: d,
          edgeId: er.edgeId,
          label: er.label,
          hidden: s.hidden,
          t0: s.t0,
          t1: s.t1,
          hiddenFraction: er.hiddenFraction,
          hiddenSet: er.hiddenSet,
        };
      }
    }
  }
  return best;
}

function pointSegDistance(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const L2 = vx * vx + vy * vy || 1;
  let t = ((px - ax) * vx + (py - ay) * vy) / L2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * vx, cy = ay + t * vy;
  return Math.hypot(px - cx, py - cy);
}
