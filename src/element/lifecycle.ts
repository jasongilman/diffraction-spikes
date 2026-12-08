/**
 * Small lifecycle helpers for the element: visibility tracking (on-screen and
 * tab visibility), a debouncer and a media-query watcher. Each returns a
 * disposer so the element can tear everything down in disconnectedCallback.
 */

export type Disposer = () => void;

/**
 * Calls `onChange(visible)` whenever the element's effective visibility
 * changes: visible = intersecting the viewport AND the document is not hidden.
 * Starts out assuming visible (until the first IntersectionObserver callback).
 */
export function watchVisibility(target: Element, onChange: (visible: boolean) => void): Disposer {
  let intersecting = true;
  let last: boolean | null = null;
  const emit = () => {
    const visible = intersecting && document.visibilityState !== 'hidden';
    if (visible !== last) {
      last = visible;
      onChange(visible);
    }
  };

  let io: IntersectionObserver | null = null;
  if (typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      intersecting = entry.isIntersecting;
      emit();
    });
    io.observe(target);
  }
  const onVis = () => emit();
  document.addEventListener('visibilitychange', onVis);
  emit();

  return () => {
    io?.disconnect();
    document.removeEventListener('visibilitychange', onVis);
  };
}

/** Observe content-box size changes of `target`. */
export function watchSize(target: Element, onResize: (width: number, height: number) => void): Disposer {
  if (typeof ResizeObserver === 'undefined') {
    const r = target.getBoundingClientRect();
    onResize(r.width, r.height);
    return () => {};
  }
  const ro = new ResizeObserver((entries) => {
    const entry = entries[entries.length - 1];
    if (!entry) return;
    const box = entry.contentRect;
    onResize(box.width, box.height);
  });
  ro.observe(target);
  return () => ro.disconnect();
}

/** Calls `onChange(matches)` on media query changes (not initially). */
export function watchMedia(query: string, onChange: (matches: boolean) => void): Disposer {
  if (typeof matchMedia === 'undefined') return () => {};
  const mq = matchMedia(query);
  const handler = (e: MediaQueryListEvent) => onChange(e.matches);
  mq.addEventListener('change', handler);
  return () => mq.removeEventListener('change', handler);
}

export function mediaMatches(query: string): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia(query).matches;
}

/** Trailing-edge debouncer with explicit cancel. */
export class Debouncer {
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(private readonly delayMs: number) {}

  run(fn: () => void): void {
    this.cancel();
    this.timer = setTimeout(() => {
      this.timer = null;
      fn();
    }, this.delayMs);
  }

  cancel(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
