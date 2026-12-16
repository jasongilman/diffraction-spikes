/**
 * Pointer and keyboard input over the Springs field. A transparent, focusable
 * layer over the canvas turns clicks into hits and drags into clamp strokes,
 * and draws the keyboard cursor; the tab owns the state.
 *
 * Coordinates: normalised (x right, y up, both 0..1 across the visible field)
 * and node indices (i, j) from the bottom-left, n per side.
 */
import type { Tool } from './clamps';

export interface LatticeViewCallbacks {
  /** Hit visible body (i, j). */
  onHit: (i: number, j: number) => void;
  /** A clamp or unclamp stroke starts, continues or ends, at normalised (x, y). */
  onStrokeStart: (x: number, y: number) => void;
  onStrokeMove: (x: number, y: number) => void;
  onStrokeEnd: () => void;
  /** Space on the field. */
  onTogglePlay: () => void;
  tool: () => Tool;
  /** Bodies per side. */
  n: () => number;
}

export class LatticeView {
  readonly element: HTMLDivElement;
  private readonly cursor: HTMLDivElement;
  /** Keyboard cursor, in node indices. */
  private ci = 0;
  private cj = 0;
  /** The pointer drawing the current stroke (other pointers are ignored until it lifts), or null. */
  private strokePointer: number | null = null;
  /** Focus came from a click: show the cursor only once a key is pressed. */
  private pointerFocus = false;
  private lastN = 0;

  constructor(private readonly cb: LatticeViewCallbacks) {
    const el = document.createElement('div');
    el.className = 'spring-overlay';
    el.tabIndex = 0;
    el.setAttribute('role', 'application');
    el.setAttribute('aria-roledescription', 'field of bodies');
    el.setAttribute(
      'aria-label',
      'Field of bodies joined by springs. Click a body to hit it, or drag with Clamp or Unclamp chosen. Arrow keys move the cursor, Enter uses the tool there, Space pauses or plays.',
    );
    this.cursor = document.createElement('div');
    this.cursor.className = 'spring-cursor';
    this.cursor.hidden = true;
    el.append(this.cursor);
    this.element = el;

    el.addEventListener('pointerdown', (e) => this.onDown(e));
    el.addEventListener('pointermove', (e) => this.onMove(e));
    el.addEventListener('pointerup', (e) => this.onUp(e));
    el.addEventListener('pointercancel', (e) => this.onUp(e));
    el.addEventListener('keydown', (e) => this.onKey(e));
    el.addEventListener('focus', () => this.showCursor(!this.pointerFocus));
    el.addEventListener('blur', () => this.showCursor(false));
  }

  /** Keep the cursor on the same spot of the field when the grid size changes. */
  refresh(): void {
    const n = this.cb.n();
    if (n !== this.lastN) {
      if (this.lastN === 0) {
        this.ci = this.cj = Math.floor(n / 2);
      } else {
        this.ci = Math.min(n - 1, Math.floor(((this.ci + 0.5) / this.lastN) * n));
        this.cj = Math.min(n - 1, Math.floor(((this.cj + 0.5) / this.lastN) * n));
      }
      this.lastN = n;
    }
    this.placeCursor();
  }

  private showCursor(on: boolean): void {
    this.cursor.hidden = !on;
    this.placeCursor();
  }

  private placeCursor(): void {
    const n = this.cb.n();
    const s = 100 / n;
    Object.assign(this.cursor.style, {
      left: `${this.ci * s}%`,
      bottom: `${this.cj * s}%`,
      width: `${s}%`,
      height: `${s}%`,
    });
  }

  private norm(e: PointerEvent): [number, number] {
    const r = this.element.getBoundingClientRect();
    const x = Math.min(Math.max((e.clientX - r.left) / r.width, 0), 0.99999);
    const y = Math.min(Math.max(1 - (e.clientY - r.top) / r.height, 0), 0.99999);
    return [x, y];
  }

  private node([x, y]: [number, number]): [number, number] {
    const n = this.cb.n();
    return [Math.floor(x * n), Math.floor(y * n)];
  }

  private onDown(e: PointerEvent): void {
    if (e.button !== 0 || this.strokePointer !== null) return;
    e.preventDefault();
    this.pointerFocus = true;
    this.element.focus({ preventScroll: true });
    this.pointerFocus = false;
    const p = this.norm(e);
    [this.ci, this.cj] = this.node(p);
    this.placeCursor();
    if (this.cb.tool() === 'hit') {
      this.cb.onHit(this.ci, this.cj);
      return;
    }
    this.strokePointer = e.pointerId;
    this.element.setPointerCapture(e.pointerId);
    this.cb.onStrokeStart(p[0], p[1]);
  }

  private onMove(e: PointerEvent): void {
    if (e.pointerId !== this.strokePointer) return;
    const p = this.norm(e);
    [this.ci, this.cj] = this.node(p);
    this.placeCursor();
    this.cb.onStrokeMove(p[0], p[1]);
  }

  private onUp(e: PointerEvent): void {
    if (e.pointerId !== this.strokePointer) return;
    this.strokePointer = null;
    if (this.element.hasPointerCapture(e.pointerId)) this.element.releasePointerCapture(e.pointerId);
    this.cb.onStrokeEnd();
  }

  private onKey(e: KeyboardEvent): void {
    const n = this.cb.n();
    const step = e.shiftKey ? Math.max(1, Math.round(n / 8)) : 1;
    let di = 0;
    let dj = 0;
    switch (e.key) {
      case 'ArrowLeft':
        di = -step;
        break;
      case 'ArrowRight':
        di = step;
        break;
      case 'ArrowUp':
        dj = step;
        break;
      case 'ArrowDown':
        dj = -step;
        break;
      case 'Enter': {
        e.preventDefault();
        this.showCursor(true);
        const x = (this.ci + 0.5) / n;
        const y = (this.cj + 0.5) / n;
        if (this.cb.tool() === 'hit') this.cb.onHit(this.ci, this.cj);
        else {
          this.cb.onStrokeStart(x, y);
          this.cb.onStrokeEnd();
        }
        return;
      }
      case ' ':
        e.preventDefault();
        this.cb.onTogglePlay();
        return;
      default:
        return;
    }
    e.preventDefault();
    this.ci = Math.min(Math.max(this.ci + di, 0), n - 1);
    this.cj = Math.min(Math.max(this.cj + dj, 0), n - 1);
    this.showCursor(true);
  }
}
