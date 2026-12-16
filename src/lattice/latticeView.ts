/**
 * Pointer and keyboard input over the Springs field. A transparent, focusable
 * layer over the canvas turns clicks into hits, drags into grabs or clamp
 * strokes, and draws the keyboard cursor; the tab owns the state.
 *
 * Coordinates: normalised (x right, y up, both 0..1 across the visible field)
 * and node indices (i, j) from the bottom-left, n per side.
 */
import type { Tool } from './clamps';

export interface LatticeViewCallbacks {
  /** Hit visible body (i, j). */
  onHit: (i: number, j: number) => void;
  /** Grab visible body (i, j); then the pointer moves to normalised (x, y); then it lets go. */
  onGrabStart: (i: number, j: number) => void;
  onGrabMove: (x: number, y: number) => void;
  onGrabEnd: () => void;
  /** Enter with Grab: pluck visible body (i, j) (pull it aside and let go). */
  onPluck: (i: number, j: number) => void;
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
  /** The pointer drawing the current stroke or holding a body (other pointers are ignored until it lifts), or null. */
  private strokePointer: number | null = null;
  private grabbing = false;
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
      'Field of bodies joined by springs. Click a body to hit it, drag one with Grab chosen, or drag with Clamp or Unclamp chosen. Arrow keys move the cursor, Enter uses the tool there (with Grab, it plucks the body), Space pauses or plays.',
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

  /** The pointer in normalised coordinates, not clamped to the field (a grab can pull a body out past the edge). */
  private raw(e: PointerEvent): [number, number] {
    const r = this.element.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height];
  }

  /** The same, clamped to the field. */
  private norm(e: PointerEvent): [number, number] {
    const [x, y] = this.raw(e);
    return [Math.min(Math.max(x, 0), 0.99999), Math.min(Math.max(y, 0), 0.99999)];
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
    const tool = this.cb.tool();
    if (tool === 'hit') {
      this.cb.onHit(this.ci, this.cj);
      return;
    }
    this.strokePointer = e.pointerId;
    this.element.setPointerCapture(e.pointerId);
    this.grabbing = tool === 'grab';
    if (this.grabbing) {
      this.cb.onGrabStart(this.ci, this.cj);
      this.cb.onGrabMove(p[0], p[1]);
    } else this.cb.onStrokeStart(p[0], p[1]);
  }

  private onMove(e: PointerEvent): void {
    if (e.pointerId !== this.strokePointer) return;
    if (this.grabbing) {
      const [x, y] = this.raw(e);
      this.cb.onGrabMove(x, y);
      return;
    }
    const p = this.norm(e);
    [this.ci, this.cj] = this.node(p);
    this.placeCursor();
    this.cb.onStrokeMove(p[0], p[1]);
  }

  private onUp(e: PointerEvent): void {
    if (e.pointerId !== this.strokePointer) return;
    this.strokePointer = null;
    if (this.element.hasPointerCapture(e.pointerId)) this.element.releasePointerCapture(e.pointerId);
    if (this.grabbing) {
      this.grabbing = false;
      this.cb.onGrabEnd();
    } else this.cb.onStrokeEnd();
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
        const tool = this.cb.tool();
        if (tool === 'hit') this.cb.onHit(this.ci, this.cj);
        else if (tool === 'grab') this.cb.onPluck(this.ci, this.cj);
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
