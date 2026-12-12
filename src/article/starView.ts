/**
 * A star as the sensor would record it after a long exposure: the expected
 * (noise-free) image of a PSF, drawn with the same colours and stretch as the
 * Telescopes tab's sensor once its exposure has converged.
 */
import type { PsfResult } from '../config/types';
import { SensorView } from '../view2d/sensor';

export interface StarViewOptions {
  /** Accessible description of the image. */
  label: string;
  /** Scale-bar unit and its size per λ/D (default λ/D). */
  unit?: string;
  perLambdaOverD?: number;
}

export class StarView {
  readonly element: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  private readonly sensor: SensorView;
  private readonly status: HTMLSpanElement;

  constructor(options: StarViewOptions) {
    this.element = document.createElement('div');
    this.element.className = 'af-star';
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = 256;
    this.canvas.className = 'af-star-canvas';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', options.label);
    this.status = document.createElement('span');
    this.status.className = 'af-star-status overlay-text';
    this.element.append(this.canvas, this.status);
    this.sensor = new SensorView(this.canvas);
    this.sensor.showExpected = true;
    if (options.unit) this.sensor.scaleUnit = options.unit;
    if (options.perLambdaOverD) this.sensor.scalePerLambdaOverD = options.perLambdaOverD;
    this.sensor.render();
  }

  set label(text: string) {
    this.canvas.setAttribute('aria-label', text);
  }

  set perLambdaOverD(v: number) {
    this.sensor.scalePerLambdaOverD = v;
  }

  /** Spike directions to tick at the image's edge, with their colours. */
  setMarkers(angles: number[], colors: string[]): void {
    this.sensor.markerAngles = angles;
    this.sensor.markerColors = colors;
    this.sensor.render();
  }

  show(psf: PsfResult): void {
    this.sensor.setPsf(psf);
    this.sensor.render();
  }

  /** A short note over the image, such as "Computing…"; empty to clear. */
  setStatus(text: string): void {
    this.status.textContent = text;
  }
}
