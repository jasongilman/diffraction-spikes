/**
 * Shadow-DOM stylesheet for <spike-telescope>. Theme colours are CSS custom
 * properties on :host so embedders can override them; light by default, dark
 * via theme="dark" or the OS preference when theme is "auto".
 */
export const STYLES = /* css */ `
:host {
  --st-bg: #ffffff;
  --st-fg: #1b1f27;
  --st-muted: #586172;
  --st-accent: #b4520c;
  --st-accent-fg: #ffffff;
  --st-border: #d5d9e0;
  --st-control-border: #7d8696;
  --st-error: #c03030;
  --st-panel-bg: #f5f6f8;
  --st-input-bg: #ffffff;
  --st-focus: #1f6feb;
  --st-badge-bg: #fff1e3;
  --st-badge-fg: #7a3608;
  --st-view-bg: #eef0f4;
  --st-radius: 10px;
  --st-font: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;

  display: block;
  width: 100%;
  box-sizing: border-box;
  color: var(--st-fg);
  background: var(--st-bg);
  font-family: var(--st-font);
  font-size: 14px;
  line-height: 1.4;
  border: 1px solid var(--st-border);
  border-radius: var(--st-radius);
  color-scheme: light;
}
:host([hidden]) { display: none; }

:host([theme="dark"]) {
  --st-bg: #12151b;
  --st-fg: #e6e9ef;
  --st-muted: #9aa3b2;
  --st-accent: #f0a050;
  --st-accent-fg: #1a1206;
  --st-border: #2d333d;
  --st-control-border: #6b7586;
  --st-error: #ff8a8a;
  --st-panel-bg: #181c23;
  --st-input-bg: #0f1217;
  --st-focus: #7ab4ff;
  --st-badge-bg: #3a2512;
  --st-badge-fg: #ffd2a6;
  --st-view-bg: #0c0e12;
  color-scheme: dark;
}
@media (prefers-color-scheme: dark) {
  :host(:not([theme="light"])) {
    --st-bg: #12151b;
    --st-fg: #e6e9ef;
    --st-muted: #9aa3b2;
    --st-accent: #f0a050;
    --st-accent-fg: #1a1206;
    --st-border: #2d333d;
    --st-control-border: #6b7586;
    --st-error: #ff8a8a;
    --st-panel-bg: #181c23;
    --st-input-bg: #0f1217;
    --st-focus: #7ab4ff;
    --st-badge-bg: #3a2512;
    --st-badge-fg: #ffd2a6;
    --st-view-bg: #0c0e12;
    color-scheme: dark;
  }
}

*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }

.vh {
  position: absolute !important;
  width: 1px; height: 1px;
  margin: -1px; padding: 0; border: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
}

.root { padding: 12px; display: flex; flex-direction: column; gap: 12px; }

/* ---- header */
.header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; min-height: 28px; }
.badge {
  display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 0 6px;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--st-badge-bg);
  color: var(--st-badge-fg);
}
.badge strong { font-size: 1.15em; }
.badge .explain { opacity: 0.85; font-size: 0.92em; }
.approx {
  font-size: 0.85em;
  color: var(--st-muted);
  border: 1px dashed var(--st-border);
  border-radius: 999px;
  padding: 2px 8px;
}
.status { margin-left: auto; font-size: 0.85em; color: var(--st-muted); min-height: 1em; }
.error { flex-basis: 100%; font-size: 0.85em; color: var(--st-error); }

/* ---- views */
.views { display: grid; grid-template-columns: 1fr; gap: 12px; }
:host([layout="wide"]) .views.both { grid-template-columns: 4fr 3fr; align-items: start; }
.view { margin: 0; min-width: 0; }
.view figcaption { font-size: 0.85em; color: var(--st-muted); margin-top: 4px; }
.camera-explain { color: var(--st-fg); }

/* ---- toolbar: transport and camera, before the panel in DOM order */
.toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; }
.camera-group { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.camera-group .label { font-size: 0.92em; color: var(--st-muted); }

.scene-box {
  position: relative;
  aspect-ratio: 4 / 3;
  border-radius: 8px;
  overflow: hidden;
  background: var(--st-view-bg);
  border: 1px solid var(--st-border);
}
.scene-host { position: absolute; inset: 0; }
/* Part labels placed over the 3D view by the scene (positions set inline). */
.part-label {
  position: absolute; left: 0; top: 0;
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
  line-height: 1.3;
  white-space: nowrap;
  color: var(--st-fg);
  background: color-mix(in srgb, var(--st-bg) 78%, transparent);
  border: 1px solid color-mix(in srgb, var(--st-fg) 18%, transparent);
}
.scene-label {
  position: absolute; left: 8px; bottom: 8px;
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 0.78em;
  color: var(--st-muted);
  background: color-mix(in srgb, var(--st-bg) 80%, transparent);
  pointer-events: none;
}

/* The sensor image is always dark, whatever the theme. */
.sensor-box {
  position: relative;
  aspect-ratio: 1;
  border-radius: 8px;
  overflow: hidden;
  background: #000;
  border: 1px solid #22262e;
  color: #e9ecf1;
}
.sensor-box canvas.sensor { display: block; width: 100%; height: 100%; }
.pupil-inset {
  position: absolute; right: 8px; top: 8px;
  width: 20%; max-width: 110px; min-width: 56px;
  display: flex; flex-direction: column; align-items: center; gap: 2px;
  pointer-events: none;
}
.pupil-inset canvas {
  display: block; width: 100%; aspect-ratio: 1;
  border-radius: 50%;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.25), 0 1px 6px rgba(0,0,0,0.6);
}
.overlay-text {
  font-size: 11px;
  text-shadow: 0 1px 2px #000, 0 0 4px #000;
  color: #e9ecf1;
}
.sensor-mode { position: absolute; left: 8px; top: 6px; pointer-events: none; }
.photon-counter {
  position: absolute; right: 6px; bottom: 6px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.72);
}

/* ---- control panel */
details.panel {
  border: 1px solid var(--st-border);
  border-radius: 8px;
  background: var(--st-panel-bg);
}
details.panel > summary {
  cursor: pointer;
  padding: 8px 12px;
  font-weight: 600;
  border-radius: 8px;
  user-select: none;
}
.panel-body {
  display: grid;
  grid-template-columns: 1fr;
  gap: 4px 20px;
  padding: 4px 12px 12px;
}
:host([layout="wide"]) .panel-body { grid-template-columns: 2fr 1fr 1fr; }
.section { min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.section h3 {
  margin: 8px 0 0;
  font-size: 0.8em;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--st-muted);
}
.field { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.field > label, .field > .label { font-size: 0.92em; }
.unit { color: var(--st-muted); }
.field-inputs { display: flex; align-items: center; gap: 8px; }
.field-inputs input[type="range"] { flex: 1 1 auto; min-width: 60px; accent-color: var(--st-accent); }
.field-inputs input[type="number"] { flex: 0 0 5.5em; width: 5.5em; }
.field-inputs input[type="number"].wide { flex-basis: 7.5em; width: 7.5em; }
.hint { margin: 0; font-size: 0.85em; color: var(--st-muted); }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.check, .radio { display: flex; align-items: center; gap: 6px; }
.check input, .radio input { accent-color: var(--st-accent); margin: 0; }
.radios { display: flex; flex-wrap: wrap; gap: 4px 16px; }

fieldset { margin: 0; padding: 6px 10px 10px; border: 1px solid var(--st-border); border-radius: 8px; min-width: 0; }
legend { padding: 0 4px; font-size: 0.92em; font-weight: 600; }
fieldset.mode { padding: 4px 10px 8px; }

.strut-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 8px;
}
.strut { position: relative; display: flex; flex-direction: column; gap: 4px; }
.strut .btn-small { position: absolute; right: 8px; top: -13px; background: var(--st-input-bg); }
.strut { padding-top: 10px; }
/* Compact one-line fields inside each strut: label, slider, number. */
.strut .field { flex-direction: row; align-items: center; gap: 6px; }
.strut .field > label { flex: 0 0 4.6em; white-space: nowrap; }
.strut .field-inputs { flex: 1 1 auto; min-width: 0; }
.strut .field-inputs input[type="number"] { flex-basis: 4.8em; width: 4.8em; }
.pairs-box { display: flex; flex-direction: column; gap: 6px; }

/* Form controls use a border with at least 3:1 contrast (WCAG 1.4.11). */
input[type="number"], select {
  font: inherit;
  color: var(--st-fg);
  background: var(--st-input-bg);
  border: 1px solid var(--st-control-border);
  border-radius: 6px;
  padding: 3px 6px;
  min-height: 28px;
}
select { max-width: 100%; }
.btn {
  font: inherit;
  color: var(--st-fg);
  background: var(--st-input-bg);
  border: 1px solid var(--st-control-border);
  border-radius: 6px;
  padding: 4px 12px;
  min-height: 30px;
  cursor: pointer;
}
.btn:hover:not(:disabled) { border-color: var(--st-fg); }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-small { padding: 1px 8px; min-height: 24px; font-size: 0.85em; }
.btn-primary { background: var(--st-accent); color: var(--st-accent-fg); border-color: var(--st-accent); min-width: 6em; font-weight: 600; }
.btn-group { display: flex; flex-wrap: wrap; gap: 4px; }
.btn[aria-pressed="true"] {
  background: var(--st-accent);
  border-color: var(--st-accent);
  color: var(--st-accent-fg);
}

:focus-visible { outline: 2px solid var(--st-focus); outline-offset: 2px; }
input[type="range"]:focus-visible { outline-offset: 1px; }

@media (prefers-reduced-motion: no-preference) {
  .btn, input, select, summary { transition: background-color 120ms, border-color 120ms, color 120ms; }
}
@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; animation: none !important; }
}
`;
