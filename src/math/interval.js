// 1D interval sets on an edge parameter domain [0,1].

export function mergeIntervals(list, gapTol = 0) {
  if (!list.length) return [];
  const tol = Math.max(gapTol, 1e-9);
  const sorted = list
    .map(([a, b]) => [Math.min(a, b), Math.max(a, b)])
    .sort((p, q) => p[0] - q[0]);
  const out = [sorted[0].slice()];
  for (let i = 1; i < sorted.length; i++) {
    const last = out[out.length - 1];
    const [a, b] = sorted[i];
    if (a <= last[1] + tol) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

export function subtractIntervals(domain, holes) {
  let parts = [domain.slice()];
  for (const [ha, hb] of holes) {
    const next = [];
    for (const [a, b] of parts) {
      if (hb <= a || ha >= b) next.push([a, b]);
      else {
        if (ha > a) next.push([a, Math.min(ha, b)]);
        if (hb < b) next.push([Math.max(hb, a), b]);
      }
    }
    parts = next;
  }
  return parts.filter(([a, b]) => b - a > 1e-10);
}

// Split the domain at every interval boundary -> atomic segments carrying
// the union state. Returns {at, hidden:boolean[]} (state on [at[i], at[i+1]]).
export function atomicSegments(domain, hiddenSet) {
  const cuts = new Set([domain[0], domain[1]]);
  for (const [a, b] of hiddenSet) {
    if (a > domain[0] && a < domain[1]) cuts.add(a);
    if (b > domain[0] && b < domain[1]) cuts.add(b);
  }
  const at = [...cuts].sort((p, q) => p - q);
  const hidden = [];
  for (let i = 0; i < at.length - 1; i++) {
    const mid = (at[i] + at[i + 1]) / 2;
    hidden.push(hiddenSet.some(([a, b]) => mid > a && mid < b));
  }
  return { at, hidden };
}

export const measure = (list) =>
  list.reduce((s, [a, b]) => s + Math.max(0, b - a), 0);
