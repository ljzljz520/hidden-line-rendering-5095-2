// Frame-to-frame lineage tracking. Segments keep the parent edge id; a dash
// jump is classified as a depth flip (occlusion state toggled at nearly the
// same depth) or a segmentation change (interval boundaries moved).

export class FrameTracker {
  constructor() {
    this.frames = []; // { azim, elev, halfPx, edges: Map(edgeId -> record) }
  }

  push(result, { halfPx = 0 } = {}) {
    const edges = new Map();
    for (const e of result.edges) {
      edges.set(e.edgeId, {
        edgeId: e.edgeId,
        label: e.label,
        hiddenSet: e.hiddenSet.map((iv) => iv.slice()),
        hiddenFraction: e.hiddenFraction,
      });
    }
    const frame = { azim: result.azim, elev: result.elev, halfPx, edges };
    this.frames.push(frame);
    if (this.frames.length > 40) this.frames.shift();
    return frame;
  }

  // Compare the two latest frames for one edge id.
  diff(edgeId) {
    const n = this.frames.length;
    if (n < 2) return null;
    const a = this.frames[n - 2].edges.get(edgeId);
    const b = this.frames[n - 1].edges.get(edgeId);
    if (!a || !b) return null;
    const moved =
      JSON.stringify(a.hiddenSet) !== JSON.stringify(b.hiddenSet);
    const fractionDelta = b.hiddenFraction - a.hiddenFraction;
    let reason = 'unchanged';
    if (moved) {
      // 孔口前移半像素是深度类扰动；边界整体平移且区间数不变 => 深度翻转
      const sameCount = a.hiddenSet.length === b.hiddenSet.length;
      reason = sameCount ? 'depth-flip' : 'segmentation';
    }
    return {
      edgeId,
      from: { azim: this.frames[n - 2].azim, elev: this.frames[n - 2].elev },
      to: { azim: this.frames[n - 1].azim, elev: this.frames[n - 1].elev },
      halfPx: this.frames[n - 1].halfPx,
      reason,
      fractionDelta,
      before: a.hiddenSet,
      after: b.hiddenSet,
    };
  }

  // Full per-edge change list between latest two frames.
  diffAll() {
    const last = this.frames[this.frames.length - 1];
    if (!last || this.frames.length < 2) return [];
    const out = [];
    for (const edgeId of last.edges.keys()) {
      const d = this.diff(edgeId);
      if (d && d.reason !== 'unchanged') out.push(d);
    }
    return out;
  }
}

// Re-run an edge with the aperture pulled half a pixel toward the viewer and
// report whether the visible/hidden partition flips.
export function halfPixelProbe(compute, mesh, azim, elev, baseOpts, halfPxWorld) {
  const before = compute(mesh, azim, elev, { ...baseOpts, halfPxWorld: 0 });
  const after = compute(mesh, azim, elev, { ...baseOpts, halfPxWorld });
  const changes = [];
  for (const eb of before.edges) {
    const ea = after.edges.find((x) => x.edgeId === eb.edgeId);
    if (!ea) continue;
    if (
      JSON.stringify(eb.hiddenSet) !== JSON.stringify(ea.hiddenSet)
    ) {
      changes.push({
        edgeId: eb.edgeId,
        label: eb.label,
        before: eb.hiddenSet,
        after: ea.hiddenSet,
        fractionDelta: ea.hiddenFraction - eb.hiddenFraction,
      });
    }
  }
  return { changes, before, after };
}
