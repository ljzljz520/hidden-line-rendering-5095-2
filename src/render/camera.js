// Orthographic camera fit: maps projected camera-space coords into a canvas.
export function makeCamera(projectedPoints, width, height, pad = 28) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of projectedPoints) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const spanX = maxX - minX || 1;
  const spanY = maxY - minY || 1;
  const scale = Math.min(
    (width - pad * 2) / spanX,
    (height - pad * 2) / spanY
  );
  const ox = (width - spanX * scale) / 2;
  const oy = (height - spanY * scale) / 2;
  return {
    scale,
    project: (p) => ({
      x: ox + (p.x - minX) * scale,
      y: height - (oy + (p.y - minY) * scale),
    }),
  };
}
