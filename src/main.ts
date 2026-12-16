/**
 * The diffraction-spikes page, in seven tabs. Article (article/articleTab.ts):
 * a blog post with the simulations in line, two of them the Diffraction and
 * One strut tabs' own sections, moved in while it is open. Telescopes: a strut editor on
 * top, and below it the star as the sensor records it (the real PSF, sampled
 * photon by photon) beside a 3D model of the telescope. Camera: a camera's
 * iris (app/cameraTab.ts: the iPhone 18 Pro's, or a lens iris of 3 to 12
 * blades), the same sensor view, and a chart of the iris's edges. Diffraction
 * (app/diffractionTab.ts): a ripple tank of waves meeting obstructions, with
 * its own views. One strut (app/strutTab.ts): a 3D walkthrough of one strut
 * spreading starlight into a fan, with its own views. Roman model
 * (app/romanTab.ts): NASA's 3D model of the Roman Space Telescope, with parts
 * to hide and its struts compared with the Roman preset. Springs
 * (app/springsTab.ts): a net of bodies joined by springs, moving in the
 * plane, where a hit spreads as a ring and a grabbed body wobbles back, with
 * clamps for walls and slits. Every edit updates the
 * views of its tab.
 */
import type { ApertureId, CameraPreset, LightId, PsfOptions, PresetId, Strut, TelescopeConfig, ThemeMode } from './config/types';
import { LIMITS, sanitizeConfig } from './config/parse';
import { PRESETS, PRESET_IDS } from './config/presets';
import { CAMERA_WAVELENGTH_UM, DEFAULT_LIGHT, LIGHTS } from './config/light';
import { CameraTab } from './app/cameraTab';
import { DiffractionTab } from './app/diffractionTab';
import { StrutTab } from './app/strutTab';
import { RomanTab } from './app/romanTab';
import { SpringsTab } from './app/springsTab';
import { ArticleTab } from './article/articleTab';
import { APERTURES } from './physics/aperture';
import { spikeDirections } from './physics/spikes';
import { SensorView } from './view2d/sensor';
import { TelescopeScene } from './view3d/scene';
import { PsfClient, SupersededError } from './worker/client';
import { StrutEditor, angleForRim, rimPoint } from './app/strutEditor';
import { mediaMatches, watchMedia, watchSize, watchVisibility } from './app/lifecycle';
import { formatWidth, sliderToWidth, widthToSlider } from './app/widthScale';
import { setupHelp } from './app/help';

// ---------------------------------------------------------------- constants

/**
 * PSF sampling: 256 px pupil, ×2 zero padding (0.5 λ/D per pixel) and a
 * 256 px crop (±64 λ/D): wide enough to show the spikes of thin struts, and
 * big pixels collect enough photons for them to rise above the noise quickly.
 * The light's bandwidth is added per request (see psfOptions).
 */
const PSF_OPTIONS = { pupilSize: 256, pad: 2, cropSize: 256 };
/** Wavelengths summed across a band. */
const BAND_SAMPLES = 15;

// Exposure: photons arrive at a rate that grows with the exposure itself
// (×10 per second, capped), so the count climbs from ~1e3 to ~1e6 in 3 s.
const START_PHOTONS = 1_000;
const RAMP_PER_SECOND = Math.LN10;
const MAX_PHOTON_RATE = 4_000_000;
/** A new PSF replacing an exposure starts again this deep at most. */
const MAX_REEXPOSE = 200_000;
/** Exposure shown when a new PSF arrives while paused. */
const STATIC_EXPOSURE = 2_000_000;
/** Time budget for photon sampling per animation frame (ms). */
const FRAME_BUDGET_MS = 6;
const MAX_FRAME_DT = 0.1;
const MAX_PHOTONS = 2e9;

const DEFAULT_STRUT_WIDTH = 0.02;
const HIGHLIGHT_COLOR: Record<ThemeMode, string> = { dark: '#ff5c9d', light: '#e0307a' };

const CAMERA_EXPLANATIONS: Record<CameraPreset, string> = {
  default:
    'Overview: starlight passes the struts, reflects off the concave primary and the convex secondary, and focuses on the sensor.',
  along: 'Along the selected strut: its diffracted light fans out sideways, perpendicular to the strut.',
  across: "Across the selected strut: its diffracted light stays in a thin sheet; it doesn't spread along the strut's length.",
};

type Tab = 'article' | 'telescope' | 'camera' | 'diffraction' | 'strut' | 'roman' | 'springs';
/** URL hash of each tab. */
const TAB_HASH: Record<Tab, string> = { article: '', telescope: '#telescope', camera: '#camera', diffraction: '#diffraction', strut: '#strut', roman: '#roman', springs: '#springs' };
const TAB_TITLE: Record<Tab, string> = {
  article: 'How the iPhone 18 Pro camera is similar to the Roman Space Telescope',
  telescope: 'Diffraction spikes: why stars look like stars',
  camera: 'Diffraction spikes: the iris of a camera',
  diffraction: 'Diffraction: how an edge bends a wave',
  strut: 'Diffraction spikes: what one strut does',
  roman: 'Diffraction spikes: inside the Roman Space Telescope',
  springs: 'Springs: how a wave moves through a medium',
};

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const DARK_SCHEME = '(prefers-color-scheme: dark)';
const THEME_KEY = 'st-theme';

// ---------------------------------------------------------------- helpers

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
}

const configKey = (c: TelescopeConfig) => JSON.stringify(c);

function presetConfig(id: PresetId): TelescopeConfig {
  const c = PRESETS[id].config;
  return sanitizeConfig({ aperture: c.aperture, obstruction: c.obstruction, struts: c.struts.map((s) => ({ ...s })) });
}

/** The preset a config matches exactly, if any. */
function matchingPreset(c: TelescopeConfig): PresetId | null {
  const key = configKey(sanitizeConfig(c));
  return PRESET_IDS.find((id) => configKey(presetConfig(id)) === key) ?? null;
}

const apertureOf = (c: TelescopeConfig): ApertureId => c.aperture ?? 'circle';
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "= 2 × …" text explaining where the spike count comes from. */
function spikeExplanation(c: TelescopeConfig): string {
  const dirs = spikeDirections(c);
  const k = dirs.length;
  if (k === 0) return '(a round mirror and no struts, so only rings)';
  const mirror = dirs.filter((d) => d.mirror).length;
  const strutOnly = k - mirror;
  if (mirror === 0) return `= 2 × ${plural(k, 'distinct strut direction')}`;
  const shared = dirs.some((d) => d.mirror && d.struts.length > 0) ? '; struts along them add none' : '';
  if (strutOnly === 0) return `= 2 × ${plural(mirror, 'mirror edge direction')}${shared}`;
  return `= 2 × (${plural(mirror, 'mirror edge direction')} + ${plural(strutOnly, 'other strut direction')})`;
}

/** 1234567 → "1.2 M". */
function compact(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} G`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)} k`;
  return String(Math.round(n));
}

const fmtAngle = (a: number) => `${Math.round(a * 10) / 10}°`;

/** Rim angle in the middle of the widest gap between the struts' rim ends. */
function freeRimAngle(struts: Strut[]): number {
  if (struts.length === 0) return 90;
  const angles = struts.map((s) => rimPoint(s).angle).sort((a, b) => a - b);
  let best = 0;
  let at = angles[0] + 180;
  angles.forEach((a, i) => {
    const next = i + 1 < angles.length ? angles[i + 1] : angles[0] + 360;
    if (next - a > best) {
      best = next - a;
      at = a + best / 2;
    }
  });
  return at;
}

// ---------------------------------------------------------------- state

const startPreset: PresetId = 'hubble';
let cfg: TelescopeConfig = presetConfig(startPreset);
let selected = 0;
/** The preset the struts still match, or null once edited. */
let activePreset: PresetId | null = startPreset;
/**
 * Width of the selected strut the last time there was one. Add strut uses it,
 * and with no struts the width slider sets it.
 */
let lastStrutWidth = DEFAULT_STRUT_WIDTH;
let camera: CameraPreset = 'default';
/** The light's spectrum: one wavelength or a filter band. */
let light: LightId = DEFAULT_LIGHT;
let userPaused = mediaMatches(REDUCED_MOTION);
let tab: Tab = 'article';
let visible = true;

// ---------------------------------------------------------------- parts

const editor = new StrutEditor({
  onMove: (i, angle) => {
    const struts = cfg.struts.map((s, j) => (j === i ? { ...s, angle } : s));
    setConfig({ ...cfg, struts }, null);
  },
  onSelect: (i) => select(i),
  onRemove: (i) => removeStrut(i),
});
$('editor-host').append(editor.element);

const sensorCanvas = $<HTMLCanvasElement>('sensor');
const sensor = new SensorView(sensorCanvas);
const client = new PsfClient();
const sceneHost = $('scene-host');
const scene = new TelescopeScene(sceneHost, { theme: resolvedTheme(), reducedMotion: mediaMatches(REDUCED_MOTION) });
scene.onUnsupported = () => set3dAvailable(false);

const strutList = $<HTMLUListElement>('strut-list');
const addBtn = $<HTMLButtonElement>('add-strut');
const removeBtn = $<HTMLButtonElement>('remove-strut');
const clearBtn = $<HTMLButtonElement>('clear-struts');
const widthInput = $<HTMLInputElement>('strut-width');
const widthAllBtn = $<HTMLButtonElement>('width-all');
const playBtn = $<HTMLButtonElement>('play-toggle');

const diffractionTab = new DiffractionTab({ reducedMotion: mediaMatches(REDUCED_MOTION) });
const strutTab = new StrutTab({ theme: resolvedTheme(), reducedMotion: mediaMatches(REDUCED_MOTION) });
const romanTab = new RomanTab({
  theme: resolvedTheme(),
  reducedMotion: mediaMatches(REDUCED_MOTION),
  onUsePreset: () => {
    selected = 0;
    setConfig(presetConfig('roman'), 'roman');
    setTab('telescope');
    window.scrollTo({ top: 0 });
  },
});

const springsTab = new SpringsTab({ reducedMotion: mediaMatches(REDUCED_MOTION) });

const articleTab = new ArticleTab();

const cameraTab = new CameraTab(() => {
  if (tab !== 'camera') return;
  updateSensorScale();
  updateHighlightMarks();
  requestPsf();
});

// ---------------------------------------------------------------- geometry

function setConfig(next: TelescopeConfig, preset: PresetId | null): void {
  cfg = sanitizeConfig(next);
  if (preset && configKey(cfg) !== configKey(presetConfig(preset))) preset = null;
  activePreset = preset;
  if (selected >= cfg.struts.length) selected = cfg.struts.length - 1;
  if (selected < 0 && cfg.struts.length > 0) selected = 0;
  rememberWidth();
  renderControls();
  scheduleScene();
  updateHighlightMarks();
  requestPsf();
}

/** Keep lastStrutWidth in step with the selected strut. */
function rememberWidth(): void {
  const s = cfg.struts[selected];
  if (s) lastStrutWidth = s.width;
}

function select(i: number): void {
  if (i === selected) return;
  selected = i;
  rememberWidth();
  renderControls();
  scheduleScene();
  updateHighlightMarks();
}

function setAperture(id: ApertureId): void {
  const next = sanitizeConfig({ ...cfg, aperture: id });
  setConfig(next, matchingPreset(next));
}

function addStrut(): void {
  if (cfg.struts.length >= LIMITS.maxStruts) return;
  // Match the selected strut, or the last one after they have all been
  // removed: the width slider shows this value before the strut is added.
  const width = lastStrutWidth;
  const strut: Strut = { angle: 0, width, offset: 0 };
  strut.angle = Math.round(angleForRim(strut, freeRimAngle(cfg.struts)));
  selected = cfg.struts.length;
  setConfig({ ...cfg, struts: [...cfg.struts, strut] }, null);
  editor.focusHandle(selected);
}

/** Width slider moved: set the selected strut's width, or the next strut's if there are none. */
function setWidth(width: number): void {
  lastStrutWidth = width;
  if (selected < 0 || !cfg.struts[selected]) {
    renderControls();
    return;
  }
  const struts = cfg.struts.map((s, j) => (j === selected ? { ...s, width } : s));
  const next = { ...cfg, struts };
  setConfig(next, matchingPreset(next));
}

function applyWidthToAll(): void {
  const struts = cfg.struts.map((s) => ({ ...s, width: lastStrutWidth }));
  const next = { ...cfg, struts };
  setConfig(next, matchingPreset(next));
}

function setLight(id: LightId): void {
  if (id === light) return;
  light = id;
  renderControls();
  if (tab === 'telescope') requestPsf();
}

function removeStrut(i: number): void {
  if (i < 0 || i >= cfg.struts.length) return;
  const hadFocus = document.activeElement?.closest('.strut-editor') != null;
  if (selected >= i && selected > 0) selected--;
  setConfig({ ...cfg, struts: cfg.struts.filter((_, j) => j !== i) }, null);
  if (hadFocus) {
    if (cfg.struts.length > 0) editor.focusHandle(selected);
    else addBtn.focus();
  }
}

function renderControls(): void {
  const aperture = apertureOf(cfg);
  editor.render(cfg.struts, cfg.obstruction, selected, aperture);

  const k = spikeDirections(cfg).length;
  $('spike-count').textContent = String(2 * k);
  $('spike-explain').textContent = spikeExplanation(cfg);
  if (tab === 'telescope') sensorCanvas.setAttribute('aria-label', `Simulated sensor image of a star showing ${2 * k} diffraction spikes.`);

  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-preset]')) {
    b.setAttribute('aria-pressed', String(b.dataset.preset === activePreset));
  }
  $('preset-note').textContent = activePreset
    ? PRESETS[activePreset].description
    : 'Your own mirror and struts: they no longer match a preset. Each preset button loads a real telescope’s mirror shape and struts.';
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-aperture]')) {
    b.setAttribute('aria-pressed', String(b.dataset.aperture === aperture));
  }
  $('aperture-note').textContent = APERTURES[aperture].description;
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-light]')) {
    b.setAttribute('aria-pressed', String(b.dataset.light === light));
  }
  $('light-note').textContent = LIGHTS[light].description;
  $('scene-label').textContent =
    aperture === 'circle'
      ? 'Not to scale · diffraction angles exaggerated'
      : 'Not to scale · diffraction angles exaggerated · primary mirror drawn round';

  const n = cfg.struts.length;
  $('strut-tally').textContent = `${n} of ${LIMITS.maxStruts}`;
  addBtn.disabled = n >= LIMITS.maxStruts;
  removeBtn.disabled = selected < 0;
  clearBtn.disabled = n === 0;

  // Width slider: the selected strut's width, or the next strut's when there are none.
  const width = cfg.struts[selected]?.width ?? lastStrutWidth;
  const pos = String(widthToSlider(width));
  if (widthInput.value !== pos) widthInput.value = pos;
  $('strut-width-label').textContent = n > 0 ? `Width of strut ${selected + 1}` : 'Width of the next strut';
  $('strut-width-value').textContent = formatWidth(width);
  widthInput.setAttribute('aria-valuetext', formatWidth(width).replace(' R', ' of the mirror radius'));
  widthAllBtn.disabled = n < 2 || cfg.struts.every((s) => s.width === width);

  // Rebuild the chip list only when its length changes, so focus is kept.
  if (strutList.children.length !== n) {
    strutList.replaceChildren(
      ...cfg.struts.map((_, i) => {
        const li = document.createElement('li');
        const pick = document.createElement('button');
        pick.type = 'button';
        pick.className = 'chip';
        pick.addEventListener('click', () => select(i));
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'chip-remove';
        del.textContent = '×';
        del.setAttribute('aria-label', `Remove strut ${i + 1}`);
        del.addEventListener('click', () => removeStrut(i));
        li.append(pick, del);
        return li;
      }),
    );
  }
  cfg.struts.forEach((s, i) => {
    const li = strutList.children[i] as HTMLLIElement;
    const pick = li.firstElementChild as HTMLButtonElement;
    pick.textContent = `${i + 1} · ${fmtAngle(s.angle)}`;
    pick.setAttribute('aria-pressed', String(i === selected));
    pick.setAttribute('aria-label', `Select strut ${i + 1}, at ${fmtAngle(s.angle)}, ${formatWidth(s.width)} wide`);
    pick.title = `${formatWidth(s.width)} wide`;
    li.classList.toggle('selected', i === selected);
  });
}

// ---------------------------------------------------------------- 3D view

let scenePending = 0;
/** Coalesce scene rebuilds to one per animation frame (drags fire many moves per frame). */
function scheduleScene(): void {
  if (scenePending) return;
  scenePending = requestAnimationFrame(() => {
    scenePending = 0;
    scene.setConfig(cfg);
    scene.setHighlightedStrut(selected);
  });
}

let scene3dAvailable = scene.supported;
function set3dAvailable(available: boolean): void {
  scene3dAvailable = available;
  $('scene-hint').textContent = available
    ? 'Inside the telescope. Drag to orbit, scroll or pinch to zoom.'
    : 'Inside the telescope (3D view unavailable: WebGL is not supported here).';
  $('camera-explain').hidden = !available;
  $('scene-label').hidden = !available;
  $('camera-toolbar').hidden = !available;
  updateHighlightMarks();
}

function setCamera(p: CameraPreset): void {
  camera = p;
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-camera]')) {
    b.setAttribute('aria-pressed', String(b.dataset.camera === p));
  }
  $('camera-explain').textContent = CAMERA_EXPLANATIONS[p];
  scene.setCameraPreset(p);
}

// ---------------------------------------------------------------- PSF

let psfKey = '';
let psfInFlight = false;

/** The geometry and light of the tab on show. */
const activeConfig = (): TelescopeConfig => (tab === 'camera' ? cameraTab.config() : cfg);
const activeLight = (): LightId => (tab === 'camera' ? cameraTab.light : light);
/** PSF options for the current light. */
const psfOptions = (): PsfOptions => ({ ...PSF_OPTIONS, bandwidth: LIGHTS[activeLight()].bandwidth, bandSamples: BAND_SAMPLES });
/** Identifies the PSF the page needs: the geometry and the light. */
const psfRequestKey = () => `${configKey(activeConfig())}|${LIGHTS[activeLight()].bandwidth}`;

/**
 * Compute the PSF for the current struts and light. While one is computing,
 * further requests wait for it, then compute once for the latest state, so a
 * drag updates the image as fast as the worker can keep up.
 */
function requestPsf(): void {
  if (tab !== 'telescope' && tab !== 'camera') return;
  if (psfInFlight || psfKey === psfRequestKey()) return;
  psfInFlight = true;
  const key = psfRequestKey();
  $('psf-status').textContent = 'Computing…';
  const forTab = tab;
  client.compute(activeConfig(), psfOptions()).then(
    (psf) => {
      psfInFlight = false;
      // Computed for the other tab (switched, or loaded at #camera, while it
      // was computing): never show it; compute this tab's instead. (Within a
      // tab an out-of-date result is shown, so a drag updates as it goes.)
      if (forTab !== tab) {
        requestPsf();
        return;
      }
      const previous = sensor.photonCount;
      sensor.setPsf(psf);
      psfKey = key;
      photonCarry = 0;
      if (userPaused) sensor.addPhotons(previous > 0 ? Math.min(previous, STATIC_EXPOSURE) : STATIC_EXPOSURE);
      else addPhotonsTimed(previous > 0 ? Math.min(previous, MAX_REEXPOSE) : START_PHOTONS);
      renderSensor();
      showError('');
      if (psfKey !== psfRequestKey()) requestPsf();
      else $('psf-status').textContent = '';
    },
    (err: unknown) => {
      psfInFlight = false;
      if (err instanceof SupersededError) return;
      $('psf-status').textContent = '';
      showError(`Could not compute the sensor image: ${(err as Error)?.message ?? err}`);
    },
  );
}

function showError(text: string): void {
  const e = $('error');
  e.textContent = text;
  e.hidden = !text;
}

// ---------------------------------------------------------------- exposure

let photonCarry = 0;
let currentRate = 0;
let nsPerPhoton = 20;
let lastFrame = 0;
let raf = 0;

const active = () => visible && !userPaused;

function addPhotonsTimed(n: number): void {
  if (!(n > 0)) return;
  const t0 = performance.now();
  sensor.addPhotons(n);
  const ms = performance.now() - t0;
  if (n >= 20_000 && ms > 0) nsPerPhoton = 0.7 * nsPerPhoton + 0.3 * ((ms * 1e6) / n);
}

function frame(now: number): void {
  raf = 0;
  if (!active()) return;
  const dt = lastFrame ? Math.min((now - lastFrame) / 1000, MAX_FRAME_DT) : 1 / 60;
  lastFrame = now;
  if (sensor.hasPsf) {
    const N = sensor.photonCount;
    const rate = N >= MAX_PHOTONS ? 0 : Math.min(MAX_PHOTON_RATE, Math.max(START_PHOTONS, N * RAMP_PER_SECOND));
    const want = rate * dt + photonCarry;
    let n = Math.floor(want);
    const budget = Math.floor((FRAME_BUDGET_MS * 1e6) / nsPerPhoton);
    if (n > budget) {
      n = budget;
      photonCarry = 0;
    } else {
      photonCarry = want - n;
    }
    n = Math.min(n, MAX_PHOTONS - N);
    currentRate = dt > 0 ? n / dt : 0;
    if (n > 0) {
      addPhotonsTimed(n);
      renderSensor();
    }
  }
  raf = requestAnimationFrame(frame);
}

function updateRunning(): void {
  playBtn.textContent = userPaused ? 'Play' : 'Pause';
  playBtn.setAttribute('aria-pressed', String(userPaused));
  if (active()) {
    if (tab === 'telescope') scene.start();
    else scene.stop();
    if (!raf) {
      lastFrame = 0;
      raf = requestAnimationFrame(frame);
    }
  } else {
    scene.stop();
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    currentRate = 0;
    renderCounter();
  }
}

function renderSensor(): void {
  sensor.render();
  renderCounter();
}

function renderCounter(): void {
  const n = sensor.photonCount;
  const rate = active() && currentRate > 0 ? ` · +${compact(currentRate)}/s` : '';
  $('photon-counter').textContent = `Exposure: ${n.toLocaleString('en-US')} photon${n === 1 ? '' : 's'}${rate}`;
}

function resetPhotons(): void {
  photonCarry = 0;
  sensor.reset();
  if (!userPaused) addPhotonsTimed(START_PHOTONS);
  renderSensor();
}

// ---------------------------------------------------------------- linking & theme

/**
 * The camera's sensor reads in µm: λ/D at the full stop is λ·N there, with
 * N the f-number of the iris's full stop. The telescope's reads in λ/D.
 */
function updateSensorScale(): void {
  const isCamera = tab === 'camera';
  sensor.scaleUnit = isCamera ? 'µm' : 'λ/D';
  sensor.scalePerLambdaOverD = isCamera ? CAMERA_WAVELENGTH_UM * cameraTab.iris.camera.fullOpenF : 1;
}

/**
 * Tick spike directions at the edge of the sensor image: the selected strut's
 * in pink, or on the camera tab every spike, coloured by its kind of edge.
 */
function updateHighlightMarks(): void {
  if (tab === 'camera') {
    const { angles, colors } = cameraTab.markers();
    sensor.markerAngles = angles;
    sensor.markerColors = colors;
    const n = cameraTab.spikeCount();
    sensorCanvas.setAttribute('aria-label', `Simulated sensor image of a bright light through the camera's iris, showing ${n} diffraction spikes.`);
    $('sensor-legend').textContent = cameraTab.markerLegend();
    renderSensor();
    return;
  }
  sensor.markerColors = [];
  const strut = selected >= 0 ? cfg.struts[selected] : undefined;
  sensor.markerAngles = strut ? [strut.angle + 90, strut.angle + 270] : [];
  sensor.markerColor = HIGHLIGHT_COLOR[resolvedTheme()];
  $('sensor-legend').textContent = strut
    ? ` Pink ticks at the edge: the spike of strut ${selected + 1}${scene3dAvailable ? ', whose diffracted light is pink in the 3D view' : ''}.`
    : '';
  renderSensor();
}

type ThemeChoice = 'auto' | 'light' | 'dark';

function themeChoice(): ThemeChoice {
  const t = document.documentElement.dataset.theme;
  return t === 'light' || t === 'dark' ? t : 'auto';
}

function resolvedTheme(): ThemeMode {
  const t = themeChoice();
  if (t !== 'auto') return t;
  return mediaMatches(DARK_SCHEME) ? 'dark' : 'light';
}

function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === 'auto') delete root.dataset.theme;
  else root.dataset.theme = choice;
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]')) {
    b.setAttribute('aria-pressed', String(b.dataset.themeChoice === choice));
  }
  try {
    if (choice === 'auto') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {
    /* storage may be unavailable */
  }
  scene.setTheme(resolvedTheme());
  diffractionTab.readTheme();
  springsTab.readTheme();
  strutTab.setTheme(resolvedTheme());
  romanTab.setTheme(resolvedTheme());
  updateHighlightMarks();
}

// ---------------------------------------------------------------- tabs

const tabButtons = [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')];

function setTab(next: Tab, focus = false): void {
  const changed = next !== tab;
  tab = next;
  for (const b of tabButtons) {
    const on = b.id === `tab-${next}`;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    $(b.getAttribute('aria-controls')!).hidden = !on;
    if (on && focus) b.focus();
  }
  const isCamera = next === 'camera';
  const isWaves = next === 'diffraction';
  const isStrut = next === 'strut';
  const isRoman = next === 'roman';
  const isSprings = next === 'springs';
  const isArticle = next === 'article';
  // The article holds the diffraction and one-strut tabs' sections while it is open.
  articleTab.placeEmbeds(isArticle);
  strutTab.setInArticle(isArticle);
  // The sensor and 3D/chart views belong to the telescope and camera tabs; the
  // other tabs have their own, inside their panels.
  $('views').hidden = isWaves || isStrut || isRoman || isSprings || isArticle;
  $('view-3d').hidden = isCamera;
  $('view-chart').hidden = !isCamera;
  $('footer-camera').hidden = !isCamera;
  $('footer-telescope').hidden = next !== 'telescope';
  $('footer-diffraction').hidden = !isWaves;
  $('footer-strut').hidden = !isStrut;
  $('footer-roman').hidden = !isRoman;
  $('footer-springs').hidden = !isSprings;
  document.title = TAB_TITLE[next];
  diffractionTab.setShown(isWaves || isArticle);
  strutTab.setShown(isStrut || isArticle);
  romanTab.setShown(isRoman);
  springsTab.setShown(isSprings);
  updateSensorScale();
  cameraTab.setChartShown(isCamera);
  if (isCamera) cameraTab.render();
  else if (next === 'telescope') renderControls();
  if (changed) {
    updateHighlightMarks();
    updateRunning();
    requestPsf();
  }
  const hash = TAB_HASH[next];
  if (location.hash !== hash) {
    try {
      history.replaceState(null, '', hash || location.pathname + location.search);
    } catch {
      // A sandboxed frame (e.g. srcdoc, origin "null") may not change its URL; the tab still works.
    }
  }
}

/** Each tab's URL hashes; no hash (or an unknown one) opens the article. */
const HASH_TABS: [RegExp, Tab][] = [
  [/^#telescopes?$/, 'telescope'],
  [/^#cameras?$/, 'camera'],
  [/^#(diffraction|waves)$/, 'diffraction'],
  [/^#(one-)?strut$/, 'strut'],
  [/^#roman$/, 'roman'],
  [/^#(springs|lattice)$/, 'springs'],
];
const tabFromHash = (): Tab => HASH_TABS.find(([re]) => re.test(location.hash))?.[1] ?? 'article';
const tabOf = (b: HTMLElement): Tab => b.id.replace('tab-', '') as Tab;

for (const b of tabButtons) {
  b.addEventListener('click', () => setTab(tabOf(b)));
  b.addEventListener('keydown', (e) => {
    const i = tabButtons.indexOf(b);
    let j = -1;
    if (e.key === 'ArrowRight') j = (i + 1) % tabButtons.length;
    else if (e.key === 'ArrowLeft') j = (i - 1 + tabButtons.length) % tabButtons.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = tabButtons.length - 1;
    else return;
    e.preventDefault();
    setTab(tabOf(tabButtons[j]), true);
  });
}
window.addEventListener('hashchange', () => setTab(tabFromHash()));
// Links between tabs in the intros.
for (const a of document.querySelectorAll<HTMLAnchorElement>('[data-goto-tab]')) {
  a.addEventListener('click', (e) => {
    e.preventDefault();
    setTab(a.dataset.gotoTab as Tab);
    window.scrollTo({ top: 0 });
  });
}

// ---------------------------------------------------------------- wiring

for (const b of document.querySelectorAll<HTMLButtonElement>('[data-preset]')) {
  b.addEventListener('click', () => {
    const id = b.dataset.preset as PresetId;
    selected = 0;
    setConfig(presetConfig(id), id);
  });
}
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-aperture]')) {
  b.addEventListener('click', () => setAperture(b.dataset.aperture as ApertureId));
}
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-light]')) {
  b.textContent = LIGHTS[b.dataset.light as LightId].label;
  b.addEventListener('click', () => setLight(b.dataset.light as LightId));
}
setupHelp();
addBtn.addEventListener('click', addStrut);
widthInput.addEventListener('input', () => setWidth(sliderToWidth(Number(widthInput.value))));
widthAllBtn.addEventListener('click', applyWidthToAll);
removeBtn.addEventListener('click', () => removeStrut(selected));
clearBtn.addEventListener('click', () => {
  const next = { ...cfg, struts: [] };
  setConfig(next, matchingPreset(next));
  addBtn.focus();
});
playBtn.addEventListener('click', () => {
  userPaused = !userPaused;
  updateRunning();
});
$('reset-photons').addEventListener('click', resetPhotons);
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-camera]')) {
  b.addEventListener('click', () => setCamera(b.dataset.camera as CameraPreset));
}
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]')) {
  b.addEventListener('click', () => applyTheme(b.dataset.themeChoice as ThemeChoice));
}

watchSize(sceneHost, (w, h) => {
  // Hidden on the camera tab: keep the last size rather than shrinking to nothing.
  if (w > 0 && h > 0) scene.resize(w, h);
});
watchVisibility(document.querySelector('.views')!, (v) => {
  visible = v;
  updateRunning();
});
watchMedia(DARK_SCHEME, () => applyTheme(themeChoice()));

set3dAvailable(scene.supported);
setCamera(camera);
applyTheme(themeChoice());
setConfig(cfg, activePreset);
setTab(tabFromHash());
updateRunning();
