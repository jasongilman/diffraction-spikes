/** Small DOM helpers for the article's figures. */
import { watchVisibility, type Disposer } from '../app/lifecycle';

/**
 * Like watchVisibility, but only from the IntersectionObserver's first report:
 * a figure far below the fold, or in a hidden tab, is not on screen at first.
 */
export function watchOnScreen(target: Element, onChange: (onScreen: boolean) => void): Disposer {
  if (typeof IntersectionObserver === 'undefined') {
    onChange(true);
    return () => {};
  }
  let ready = false;
  const dispose = watchVisibility(target, (v) => {
    if (ready) onChange(v);
  });
  ready = true;
  return dispose;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

export function button(text: string, onClick: () => void, cls = 'btn'): HTMLButtonElement {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** A row of toggle buttons, one pressed at a time. */
export function toggleGroup<T extends string>(label: string, items: { id: T; text: string }[], onPick: (id: T) => void): {
  element: HTMLDivElement;
  set(id: T): void;
} {
  const group = el('div', 'btn-group');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  const buttons = items.map((it) => {
    const b = button(it.text, () => onPick(it.id));
    b.dataset.id = it.id;
    b.setAttribute('aria-pressed', 'false');
    group.append(b);
    return b;
  });
  return {
    element: group,
    set(id: T) {
      for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.id === id));
    },
  };
}
