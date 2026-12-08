/** Colours for the inset: open aperture light, blocked (secondary, vanes, outside) dark. */
const OPEN_RGB = [232, 232, 236] as const;
const BLOCKED_RGB = [18, 18, 22] as const;

/**
 * Draw the pupil mask (size x size transmission 0..1, raster convention) into
 * `canvas`, scaled to the canvas dimensions with smoothing, plus a thin circle
 * marking the aperture edge. The mask grid spans exactly [-1, 1]², so the unit
 * aperture circle touches the canvas edges.
 */
export function drawPupilInset(canvas: HTMLCanvasElement, pupil: Float32Array, size: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx || size <= 0 || pupil.length < size * size) return;

  // Render at native mask resolution, then let drawImage scale it.
  const off = document.createElement('canvas');
  off.width = size;
  off.height = size;
  const offCtx = off.getContext('2d');
  if (!offCtx) return;
  const img = offCtx.createImageData(size, size);
  const px = img.data;
  for (let i = 0, n = size * size; i < n; i++) {
    const t = Math.min(1, Math.max(0, pupil[i]));
    const o = i * 4;
    px[o] = BLOCKED_RGB[0] + (OPEN_RGB[0] - BLOCKED_RGB[0]) * t;
    px[o + 1] = BLOCKED_RGB[1] + (OPEN_RGB[1] - BLOCKED_RGB[1]) * t;
    px[o + 2] = BLOCKED_RGB[2] + (OPEN_RGB[2] - BLOCKED_RGB[2]) * t;
    px[o + 3] = 255;
  }
  offCtx.putImageData(img, 0, 0);

  const w = canvas.width;
  const h = canvas.height;
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(off, 0, 0, w, h);

  // Thin aperture outline (the unit circle), drawn as an ellipse in case w != h.
  const lw = Math.max(1, Math.min(w, h) / 120);
  ctx.strokeStyle = 'rgba(150, 170, 200, 0.9)';
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.ellipse(w / 2, h / 2, Math.max(0, w / 2 - lw / 2), Math.max(0, h / 2 - lw / 2), 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}
