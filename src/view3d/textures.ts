import { CanvasTexture, SRGBColorSpace } from 'three';
import type { TelescopeConfig } from '../config/types';

/** Soft radial glow (white, alpha falloff) for the star and the focus spot. */
export function createGlowTexture(size = 128): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const h = size / 2;
    const g = ctx.createRadialGradient(h, h, 0, h, h, h);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.12, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.25)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/**
 * Draws a wavefront disc into `canvas`: the unit pupil, optionally with the
 * secondary obstruction and the spider vanes cut out (exactly the vane
 * half-strips of types.ts). White with alpha; the material supplies colour.
 *
 * Canvas pixel (px, py) ↔ pupil (x, y) = (2px/N − 1, 1 − 2py/N), so with
 * CanvasTexture's default flipY a CircleGeometry in the x-y plane shows the
 * mask in pupil coordinates. `holeRadius` (default config.obstruction) is the
 * radius of the central shadow, so it can match the secondary the 3D model
 * actually draws.
 */
export function drawWavefront(canvas: HTMLCanvasElement, config: TelescopeConfig | null, holeRadius?: number): void {
  const n = canvas.width;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const h = n / 2;
  const px = (x: number): number => (x + 1) * h;
  const py = (y: number): number => (1 - y) * h;
  const rim = Math.max(2, n / 128);

  ctx.clearRect(0, 0, n, n);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.beginPath();
  ctx.arc(h, h, h - rim / 2, 0, 2 * Math.PI);
  ctx.fill();

  if (config) {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(h, h, Math.max(0, holeRadius ?? config.obstruction) * h, 0, 2 * Math.PI);
    ctx.fill();
    for (const s of config.struts) {
      if (!(s.width > 0)) continue;
      const a = (s.angle * Math.PI) / 180;
      const ux = Math.cos(a);
      const uy = Math.sin(a);
      const nx = -uy;
      const ny = ux;
      const lo = s.offset - s.width / 2;
      const hi = s.offset + s.width / 2;
      const far = 2; // beyond the aperture edge; the outside is already clear
      ctx.beginPath();
      ctx.moveTo(px(lo * nx), py(lo * ny));
      ctx.lineTo(px(hi * nx), py(hi * ny));
      ctx.lineTo(px(hi * nx + far * ux), py(hi * ny + far * uy));
      ctx.lineTo(px(lo * nx + far * ux), py(lo * ny + far * uy));
      ctx.closePath();
      ctx.fill();
    }
  }

  // A crisp rim so the disc reads as a wavefront even when faint.
  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = 'rgba(255,255,255,1)';
  ctx.lineWidth = rim;
  ctx.beginPath();
  ctx.arc(h, h, h - rim / 2, 0, 2 * Math.PI);
  ctx.stroke();
}

export function createWavefrontTexture(config: TelescopeConfig | null, size = 512): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  drawWavefront(canvas, config);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
