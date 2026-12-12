/**
 * The Article tab: a blog post about why Roman's stars and an iPhone 18 Pro's
 * photo of the sun both have 12 spikes, with its figures in line.
 *
 * Each figure in src/article is self-contained: it builds its own DOM and can
 * be mounted into any element, so the post can move to another site. Two
 * figures are the Diffraction and One strut tabs' own interactive sections:
 * while the article is open they are moved into it, and moved back when their
 * tab opens, so one copy serves both (with the same state).
 *
 * Photos are <img data-photo="name.jpg"> elements, filled from
 * src/article/photos/ (bundled by Vite). Until a photo has been added there,
 * its slot shows a placeholder that names the file and what goes in it.
 */
import { StrutBuildFigure } from './strutBuild';
import { MirrorShapesFigure } from './mirrorShapes';
import { IrisFigure } from './irisFigure';
import { bladeDrawing } from './bladeDrawing';
import { el } from './dom';

/** The photos that have been added, by file name. */
const PHOTOS: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob<string>('./photos/*.{jpg,jpeg,png,webp,avif}', { eager: true, query: '?url', import: 'default' })).map(
    ([path, url]) => [path.slice('./photos/'.length), url],
  ),
);

export type EmbedName = 'strut' | 'diffraction';

/** The ids of each embedded tab section, in order. */
const EMBEDS: Record<EmbedName, string[]> = {
  strut: ['strut-walk', 'strut-views', 'strut-controls'],
  diffraction: ['wave-controls', 'wave-views'],
};

interface Embed {
  nodes: HTMLElement[];
  /** Marks the sections' place in their tab. */
  home: Comment;
  /** Their place in the article. */
  slot: HTMLElement;
}

export interface ArticleTabOptions {
  reducedMotion: boolean;
}

export class ArticleTab {
  private readonly embeds = new Map<EmbedName, Embed>();
  private inArticle = false;

  constructor(options: ArticleTabOptions) {
    const panel = document.getElementById('panel-article');
    if (!panel) throw new Error('missing #panel-article');

    const mounts: Record<string, () => Element> = {
      'build-roman': () => new StrutBuildFigure({ preset: 'roman', name: 'Roman', reducedMotion: options.reducedMotion }).element,
      'build-hubble': () => new StrutBuildFigure({ preset: 'hubble', name: 'Hubble', reducedMotion: options.reducedMotion }).element,
      circle: () =>
        new MirrorShapesFigure({ shapes: ['circle'], lights: ['mono', 'wide'], lightLabels: { mono: 'One wavelength', wide: 'Many wavelengths' } })
          .element,
      mirrors: () => new MirrorShapesFigure({ shapes: ['circle', 'square', 'hexagon', 'jwst'], lights: ['mono', 'filter', 'wide'], shape: 'jwst' }).element,
      iris: () => new IrisFigure().element,
      blade: () => bladeDrawing(),
    };
    for (const host of panel.querySelectorAll<HTMLElement>('[data-figure]')) {
      const make = mounts[host.dataset.figure ?? ''];
      if (make) host.append(make());
    }

    for (const img of panel.querySelectorAll<HTMLImageElement>('img[data-photo]')) fillPhoto(img);

    for (const [name, ids] of Object.entries(EMBEDS) as [EmbedName, string[]][]) {
      const slot = panel.querySelector<HTMLElement>(`[data-embed="${name}"]`);
      const nodes = ids.map((id) => document.getElementById(id)).filter((n): n is HTMLElement => n !== null);
      if (!slot || nodes.length === 0) continue;
      const home = document.createComment(`${name} sections: moved into the article while it is open`);
      nodes[0].before(home);
      this.embeds.set(name, { nodes, home, slot });
    }
  }

  /**
   * Put the embedded sections in the article (when it is the tab on show) or
   * back in their own tabs.
   */
  placeEmbeds(inArticle: boolean): void {
    if (inArticle === this.inArticle) return;
    this.inArticle = inArticle;
    for (const e of this.embeds.values()) {
      if (inArticle) e.slot.append(...e.nodes);
      else e.home.after(...e.nodes);
      // In the article, the sections' h2 and h3 headings sit under its own h2s.
      for (const n of e.nodes) {
        for (const h of n.querySelectorAll<HTMLElement>('h2, h3')) {
          if (inArticle) h.setAttribute('aria-level', String(Number(h.tagName[1]) + 1));
          else h.removeAttribute('aria-level');
        }
      }
    }
  }
}

/** Load a photo from src/article/photos/, or show a placeholder in its place until it has been added. */
function fillPhoto(img: HTMLImageElement): void {
  const name = img.dataset.photo ?? '';
  const url = PHOTOS[name];
  if (url) {
    img.src = url;
    return;
  }
  const box = el('div', 'af-placeholder');
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', img.alt);
  box.append(el('strong', '', 'Photo to add'), el('span', '', img.dataset.slot ?? ''), el('code', '', `src/article/photos/${name}`));
  img.hidden = true;
  img.after(box);
}
