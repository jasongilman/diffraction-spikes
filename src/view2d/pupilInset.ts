import type { Strut } from '../config/types';

/** Colours for the inset: open aperture light, blocked (secondary, vanes, outside) dark. */
const OPEN_RGB = [232, 232, 236] as const;
const BLOCKED_RGB = [18, 18, 22] as const;

/**
 * Draw the pupil mask (size x size transmission 0..1, raster convention) into
 * `canvas`, scaled to the canvas dimensions with smoothing, plus a thin circle
 * marking the aperture edge. The mask grid spans exactly [-1, 1]², so the unit
 * aperture circle touches the canvas edges. If `highlight` is given, that vane
 * is outlined in `highlight.color` (the 3D view's colour for it).
 */
export function drawPupilInset(
  canvas: HTMLCanvasElement,
  pupil: Float32Array,
  size: number,
  highlight?: { strut: Strut; obstruction: number; color: string },
): void {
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

  if (highlight) {
    // The vane's half-strip, clipped to the aperture, in pupil → canvas coordinates.
    const s = highlight.strut;
    const a = (s.angle * Math.PI) / 180;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const nx = -uy;
    const ny = ux;
    const half = Math.max(s.width / 2, 0.012); // stay visible at inset scale
    const px = (x: number) => ((x + 1) / 2) * w;
    const py = (y: number) => ((1 - y) / 2) * h;
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.beginPath();
    // From where the vane leaves the obstruction's shadow out past the rim.
    const t0 = Math.sqrt(Math.max(0, highlight.obstruction ** 2 - s.offset ** 2));
    for (const [c, t] of [[-half, t0], [half, t0], [half, 1.5], [-half, 1.5]] as const) {
      const x = (s.offset + c) * nx + t * ux;
      const y = (s.offset + c) * ny + t * uy;
      ctx.lineTo(px(x), py(y));
    }
    ctx.closePath();
    ctx.fillStyle = highlight.color;
    ctx.fill();
  }
  ctx.restore();
}
