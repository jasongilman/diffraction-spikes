#!/usr/bin/env node
// Browser smoke test for the demo page.
//
//   node scripts/smoke.mjs [--no-build] [--out DIR] [--url URL]
//
// Builds the demo (unless --no-build or --url) into a private temporary
// directory (so a concurrent `npm run build` cannot delete the files under
// test; with --no-build, dist-demo/ is served), serves it with `vite preview`
// on port 4179, and loads it in headless Chromium (Playwright) with every
// non-localhost request blocked. Checks: no console/page errors, no blocked
// requests, spike badge, the exposure ramps past a million photons within a
// few seconds, the spikes stand out from the halo and their number in the
// image matches the badge (main instance and gallery, photon and expected
// modes), preset change to roman → 12, keyboard order (transport and camera
// before the strut list), camera explanation, the element pauses when
// scrolled offscreen and resumes when back, reconnect keeps the user's state.
// Saves screenshots (1280 light, 1280 dark, 420 narrow) to --out
// (default: $TMPDIR/spike-telescope-smoke).
import { spawn, execSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const outDir = resolve(opt('--out') ?? join(tmpdir(), 'spike-telescope-smoke'));
const externalUrl = opt('--url');
const PORT = 4179;
mkdirSync(outDir, { recursive: true });

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    // Fall back to a globally installed copy.
    const globalRoot = execSync('npm root -g').toString().trim();
    const req = createRequire(pathToFileURL(join(globalRoot, 'noop.js')));
    return await import(pathToFileURL(req.resolve('playwright')).href);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer(url, timeoutMs = 20000, alive = () => true) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs && alive()) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  throw new Error(`server did not start at ${url}`);
}

const failures = [];
const check = (cond, msg) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${msg}`);
  if (!cond) failures.push(msg);
};

let server = null;
let browser = null;
let buildDir = null;
try {
  let url = externalUrl;
  if (!url) {
    let serveDir = 'dist-demo';
    if (!args.includes('--no-build')) {
      buildDir = mkdtempSync(join(tmpdir(), 'spike-telescope-smoke-build-'));
      serveDir = buildDir;
      console.log(`building demo into ${buildDir}…`);
      execSync(`npx vite build --config vite.demo.config.ts --outDir "${buildDir}" --emptyOutDir`, { cwd: root, stdio: 'inherit' });
    }
    // --bypass-lock: another `vite preview` for this project (e.g. a developer's)
    // must not stop the smoke test from serving its own copy.
    server = spawn(
      'npx',
      ['vite', 'preview', '--config', 'vite.demo.config.ts', '--outDir', serveDir, '--port', String(PORT), '--strictPort', '--bypass-lock'],
      { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], detached: true },
    );
    let serverLog = '';
    let exited = null;
    server.stdout.on('data', (d) => (serverLog += d));
    server.stderr.on('data', (d) => (serverLog += d));
    server.on('exit', (code) => (exited = code ?? 'signal'));
    url = `http://localhost:${PORT}/`;
    try {
      await waitForServer(url, 20000, () => exited === null);
    } catch (e) {
      console.error(`vite preview output:\n${serverLog || '(none)'}`);
      if (exited !== null) console.error(`vite preview exited early (${exited})`);
      throw e;
    }
  }

  const pw = await loadPlaywright();
  const chromium = pw.chromium ?? pw.default?.chromium;
  browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

  async function openPage({ width, height, colorScheme }) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, colorScheme });
    const page = await context.newPage();
    const errors = [];
    const blocked = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console: ${m.text()}`);
    });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    await page.route('**/*', (route) => {
      const u = new URL(route.request().url());
      const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
      if (local || u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
      blocked.push(route.request().url());
      return route.abort();
    });
    await page.goto(url, { waitUntil: 'load' });
    return { context, page, errors, blocked };
  }

  /**
   * Analyse an instance's sensor canvas: fraction of lit pixels; spike vs
   * diagonal brightness at r ≥ 25 λ/D (for the hubble cross); and the number
   * of spikes found in an annulus, by counting peaks of the azimuthal
   * brightness profile (the pink edge ticks lie outside the annulus).
   */
  const sensorStats = (page, index = 0) =>
    page.evaluate((i) => {
      const el = document.querySelectorAll('spike-telescope')[i];
      const c = el.shadowRoot.querySelector('canvas.sensor');
      const ctx = c.getContext('2d');
      const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
      let lit = 0;
      for (let p = 0; p < data.length; p += 4) if (data[p] + data[p + 1] + data[p + 2] > 30) lit++;
      const lum = (x, y) => {
        const o = (Math.round(y) * width + Math.round(x)) * 4;
        return data[o] + data[o + 1] + data[o + 2];
      };
      const cx = width / 2;
      const cy = height / 2;
      // Pixel scale: the sensor is 0.5 λ/D per pixel, so 25 λ/D = 50 px.
      const r0 = 50;
      const r1 = Math.floor(width * 0.42);
      // Spike (along the axes, 5 px wide) vs diagonal, summed over r0..r1.
      let axis = 0;
      let diag = 0;
      for (let r = r0; r < r1; r++) {
        for (let k = -2; k <= 2; k++) {
          axis += lum(cx + r, cy + k) + lum(cx - r, cy + k) + lum(cx + k, cy + r) + lum(cx + k, cy - r);
          const d = r / Math.SQRT2;
          diag += lum(cx + d + k, cy + d - k) + lum(cx - d + k, cy - d - k) + lum(cx + d + k, cy - d + k) + lum(cx - d + k, cy + d + k);
        }
      }
      // Azimuthal profile over the annulus, 0.5° bins, smoothed over 2°.
      const bins = 720;
      const prof = new Float64Array(bins);
      for (let b = 0; b < bins; b++) {
        const a = (b / bins) * 2 * Math.PI;
        let sum = 0;
        for (let r = r0; r < r1; r += 0.5) sum += lum(cx + r * Math.cos(a), cy - r * Math.sin(a));
        prof[b] = sum;
      }
      const sm = new Float64Array(bins);
      for (let b = 0; b < bins; b++) {
        let s = 0;
        for (let k = -2; k <= 2; k++) s += prof[(b + k + bins) % bins];
        sm[b] = s / 5;
      }
      const sorted = Array.from(sm).sort((x, y) => x - y);
      const median = sorted[bins >> 1];
      const max = sorted[bins - 1];
      const thr = median + 0.35 * (max - median);
      const peaks = [];
      for (let b = 0; b < bins; b++) {
        const v = sm[b];
        if (v < thr) continue;
        let isMax = true;
        for (let k = -8; k <= 8 && isMax; k++) if (k && sm[(b + k + bins) % bins] > v) isMax = false;
        if (isMax && !peaks.some((p) => Math.min(Math.abs(p - b), bins - Math.abs(p - b)) < 8)) peaks.push(b);
      }
      return { lit: lit / (width * height), axis, diag, spikes: peaks.length, peakAngles: peaks.map((b) => b / 2), width };
    }, index);

  const photons = (page, index = 0) =>
    page.evaluate((i) => {
      const t = document.querySelectorAll('spike-telescope')[i].shadowRoot.querySelector('.photon-counter').textContent;
      return Number((t.match(/[\d,]+/) ?? ['0'])[0].replace(/,/g, ''));
    }, index);

  const badge = (page, index = 0) =>
    page.evaluate((i) => {
      const el = document.querySelectorAll('spike-telescope')[i];
      return el.shadowRoot.querySelector('.badge strong').textContent;
    }, index);

  // ---------------------------------------------------------------- wide light
  {
    const { context, page, errors, blocked } = await openPage({ width: 1280, height: 900, colorScheme: 'light' });
    await sleep(3000);
    const n = await page.evaluate(() => document.querySelectorAll('spike-telescope').length);
    check(n === 4, `4 <spike-telescope> instances on the page (got ${n})`);
    check(await page.evaluate(() => customElements.get('spike-telescope') !== undefined), 'custom element defined');
    check((await badge(page)) === '4', 'hubble badge shows 4');
    const layout = await page.evaluate(() => document.querySelector('#main-demo').getAttribute('layout'));
    check(layout === 'wide', `main instance uses wide layout at 1280 px (got ${layout})`);
    const count = await page.evaluate(() => document.querySelector('#main-demo').shadowRoot.querySelector('.photon-counter').textContent);
    check(/[1-9]/.test(count), `photons are streaming (${count})`);
    await sleep(1000); // ~4 s after load
    const n4 = await photons(page);
    check(n4 > 1e6, `exposure ramps past 1e6 photons within ~4 s (${n4.toLocaleString('en-US')})`);
    const s = await sensorStats(page);
    check(s.lit > 0.005, `sensor image is not empty (${(s.lit * 100).toFixed(1)}% lit)`);
    check(s.axis > 5 * s.diag, `spikes at r ≥ 25 λ/D are > 5× brighter than the diagonals (axis ${s.axis}, diag ${s.diag})`);
    check(s.spikes === 4, `4 spikes counted in the hubble image (${s.spikes} at ${s.peakAngles.join(', ')}°)`);
    const order = await page.evaluate(() => {
      const r = document.querySelector('#main-demo').shadowRoot;
      const play = r.querySelector('.toolbar .btn-primary');
      const cam = r.querySelector('.toolbar [aria-pressed]');
      const struts = r.querySelector('.strut-list');
      const before = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      return before(play, struts) && before(cam, struts);
    });
    check(order, 'play/pause and camera presets come before the strut editor in DOM order');
    const webgl = await page.evaluate(() => !!document.querySelector('#main-demo').shadowRoot.querySelector('.scene-host canvas'));
    check(webgl, '3D canvas present');
    await page.screenshot({ path: join(outDir, 'wide-light.png') });
    await page.locator('#main-demo').screenshot({ path: join(outDir, 'wide-light-element.png') });

    // Preset → roman updates the badge to 12.
    await page.evaluate(() => {
      const sel = document.querySelector('#main-demo').shadowRoot.querySelector('select');
      sel.value = 'roman';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await sleep(800);
    check((await badge(page)) === '12', 'choosing the roman preset updates the badge to 12');
    const approxShown = await page.evaluate(() => !document.querySelector('#main-demo').shadowRoot.querySelector('.approx').hidden);
    check(approxShown, 'approximate-geometry note shown for roman');
    const pairsChecked = await page.evaluate(() => {
      const r = document.querySelector('#main-demo').shadowRoot.querySelector('input[type=radio][value=struts]');
      return r.checked;
    });
    check(pairsChecked, 'roman shows its six measured struts in individual-struts mode');
    await sleep(2500);
    await page.locator('#main-demo').screenshot({ path: join(outDir, 'wide-light-roman.png') });
    const sr = await sensorStats(page);
    check(sr.spikes === 12, `12 spikes counted in the roman image (${sr.spikes} at ${sr.peakAngles.join(', ')}°)`);
    // Expected (noise-free) mode shows all the spikes too.
    await page.evaluate(() => {
      const box = document.querySelector('#main-demo').shadowRoot.querySelector('.check input[type=checkbox]');
      box.click();
    });
    await sleep(300);
    const se = await sensorStats(page);
    check(se.spikes === 12, `expected-PSF mode shows 12 spikes for roman (${se.spikes})`);
    await page.locator('#main-demo').screenshot({ path: join(outDir, 'wide-light-roman-expected.png') });
    await page.evaluate(() => document.querySelector('#main-demo').shadowRoot.querySelector('.check input[type=checkbox]').click());

    // Camera presets update the one-line explanation.
    const explain = await page.evaluate(async () => {
      const r = document.querySelector('#main-demo').shadowRoot;
      [...r.querySelectorAll('.toolbar button')].find((b) => b.textContent === 'Across strut').click();
      const across = r.querySelector('.camera-explain').textContent;
      [...r.querySelectorAll('.toolbar button')].find((b) => b.textContent === 'Along strut').click();
      const along = r.querySelector('.camera-explain').textContent;
      [...r.querySelectorAll('.toolbar button')].find((b) => b.textContent === 'Overview').click();
      return { across, along };
    });
    check(/^Across the strut/.test(explain.across) && /^Along the strut/.test(explain.along), `camera explanation follows the preset (${explain.along} | ${explain.across})`);

    // Keyboard: Tab from the page start reaches controls inside the shadow root.
    await page.evaluate(() => document.activeElement?.blur());
    let reached = false;
    for (let i = 0; i < 40 && !reached; i++) {
      await page.keyboard.press('Tab');
      reached = await page.evaluate(() => {
        const host = document.querySelector('#main-demo');
        const a = host.shadowRoot.activeElement;
        return !!a && !!a.closest('.panel');
      });
    }
    check(reached, 'keyboard Tab reaches the control panel');

    // Offscreen → paused; back → running.
    const running = () => page.evaluate(() => document.querySelector('#main-demo').dataset.running);
    check((await running()) === 'true', 'main instance running when visible');
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await sleep(600);
    const offRunning = await running();
    const c1 = await page.evaluate(() => document.querySelector('#main-demo').shadowRoot.querySelector('.photon-counter').textContent);
    await sleep(500);
    const c2 = await page.evaluate(() => document.querySelector('#main-demo').shadowRoot.querySelector('.photon-counter').textContent);
    check(offRunning === 'false' && c1 === c2, `paused when scrolled offscreen (running=${offRunning}, ${c1} → ${c2})`);
    await page.evaluate(() => document.querySelector('#main-demo').scrollIntoView());
    await sleep(600);
    check((await running()) === 'true', 'resumes when scrolled back');

    // User pause survives visibility changes.
    await page.evaluate(() => document.querySelector('#main-demo').pause());
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await sleep(300);
    await page.evaluate(() => document.querySelector('#main-demo').scrollIntoView());
    await sleep(400);
    check((await running()) === 'false', 'stays paused after scrolling back when the user paused');
    await page.evaluate(() => document.querySelector('#main-demo').play());

    // config property + config-change event.
    const ev = await page.evaluate(
      () =>
        new Promise((res) => {
          const el = document.querySelector('#main-demo');
          el.addEventListener('config-change', (e) => res(e.detail.expectedSpikes), { once: true });
          el.config = { obstruction: 0.3, struts: [{ angle: 0, width: 0.02, offset: 0 }, { angle: 60, width: 0.02, offset: 0 }, { angle: 120, width: 0.02, offset: 0 }] };
        }),
    );
    check(ev === 6, `config setter emits config-change with expectedSpikes 6 (got ${ev})`);

    // Gallery: scroll it into view and let the exposures build.
    check((await badge(page, 2)) === '6', 'gallery tri instance shows 6');
    check((await badge(page, 3)) === '12', 'gallery roman instance shows 12');
    const galleryPanelHidden = await page.evaluate(() => document.querySelectorAll('spike-telescope')[1].shadowRoot.querySelector('details').hidden);
    check(galleryPanelHidden, 'controls="false" hides the panel');
    const galleryPause = await page.evaluate(() => {
      const b = document.querySelectorAll('spike-telescope')[1].shadowRoot.querySelector('.toolbar .btn-primary');
      return !!b && !b.closest('[hidden]') && /Pause|Play/.test(b.textContent);
    });
    check(galleryPause, 'controls="false" still offers a Play/Pause button');
    await page.evaluate(() => document.querySelector('.gallery').scrollIntoView());
    await sleep(4000);
    for (const [i, want] of [[1, 4], [2, 6], [3, 12]]) {
      const g = await sensorStats(page, i);
      const n = await photons(page, i);
      check(g.spikes === want, `gallery ${i}: ${want} spikes counted in the image after ~4 s (${g.spikes}; ${n.toLocaleString('en-US')} photons)`);
    }
    await page.locator('.gallery').screenshot({ path: join(outDir, 'gallery-light-4s.png') });
    await page.evaluate(() => document.querySelector('#main-demo').scrollIntoView());

    // Disconnect cleans up (no errors); reconnect keeps the user's geometry and pause state.
    await page.evaluate(() => document.querySelector('#main-demo').pause());
    await page.evaluate(() => {
      const el = document.querySelector('#main-demo');
      const parent = el.parentNode;
      el.remove();
      parent.append(el);
    });
    await sleep(1200);
    check((await badge(page)) === '6', 'element survives remove + re-append and keeps its geometry');
    check((await running()) === 'false', 'a paused element stays paused after remove + re-append');
    await page.evaluate(() => document.querySelector('#main-demo').play());

    // Geometry changed while the sensor is hidden is computed when it is shown again.
    await page.evaluate(() => document.querySelector('#main-demo').setAttribute('views', '3d'));
    await sleep(200);
    // (The element currently shows a 6-spike config set through the `config` property.)
    await page.evaluate(() => document.querySelector('#main-demo').setAttribute('struts', '[{"angle": 0}, {"angle": 90}]'));
    await sleep(200);
    await page.evaluate(() => document.querySelector('#main-demo').removeAttribute('views'));
    await sleep(3000);
    const sv = await sensorStats(page);
    check(sv.spikes === 4, `sensor recomputes after a change made while it was hidden (${sv.spikes} spikes, want 4)`);
    await page.evaluate(() => document.querySelector('#main-demo').removeAttribute('struts'));

    // `config` set before connection reads back.
    const early = await page.evaluate(() => {
      const e = document.createElement('spike-telescope');
      e.config = { obstruction: 0.2, struts: [{ angle: 10, width: 0.02, offset: 0 }] };
      return [e.config.struts.length, e.expectedSpikes];
    });
    check(early[0] === 1 && early[1] === 2, `config set before connection reads back (${early})`);

    check(errors.length === 0, `no console/page errors (${errors.join(' | ')})`);
    check(blocked.length === 0, `no external requests (${blocked.join(', ')})`);
    await context.close();
  }

  // ---------------------------------------------------------------- wide dark
  {
    const { context, page, errors } = await openPage({ width: 1280, height: 900, colorScheme: 'dark' });
    await sleep(3000);
    await page.screenshot({ path: join(outDir, 'wide-dark.png') });
    await page.locator('#main-demo').screenshot({ path: join(outDir, 'wide-dark-element.png') });
    await page.evaluate(() => document.querySelector('.gallery').scrollIntoView());
    await sleep(3000);
    await page.locator('.gallery').screenshot({ path: join(outDir, 'gallery-dark.png') });
    const bg = await page.evaluate(() => getComputedStyle(document.querySelector('#main-demo')).backgroundColor);
    check(bg !== 'rgb(255, 255, 255)', `element follows dark color scheme (bg ${bg})`);
    check(errors.length === 0, `dark: no console/page errors (${errors.join(' | ')})`);
    await context.close();
  }

  // ---------------------------------------------------------------- narrow
  {
    const { context, page, errors } = await openPage({ width: 420, height: 900, colorScheme: 'light' });
    await sleep(3000);
    const layout = await page.evaluate(() => document.querySelector('#main-demo').getAttribute('layout'));
    check(layout === 'narrow', `narrow layout at 420 px (got ${layout})`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(overflow <= 0, `no horizontal page overflow at 420 px (${overflow}px)`);
    await page.screenshot({ path: join(outDir, 'narrow.png') });
    await page.locator('#main-demo').screenshot({ path: join(outDir, 'narrow-element.png') });
    check(errors.length === 0, `narrow: no console/page errors (${errors.join(' | ')})`);
    await context.close();
  }

  // ---------------------------------------------------------------- reduced motion
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.goto(url);
    await sleep(2000);
    const st = await page.evaluate(() => {
      const el = document.querySelector('#main-demo');
      return { running: el.dataset.running, count: el.shadowRoot.querySelector('.photon-counter').textContent };
    });
    check(st.running === 'false', 'prefers-reduced-motion starts paused');
    check(/[1-9]/.test(st.count), `paused instance still shows a static exposure (${st.count})`);
    const sp = await sensorStats(page);
    check(sp.spikes === 4, `the static exposure shows the 4 hubble spikes (${sp.spikes})`);
    await context.close();
  }
} catch (e) {
  failures.push(String(e?.stack ?? e));
  console.error(e);
} finally {
  await browser?.close();
  if (buildDir) rmSync(buildDir, { recursive: true, force: true });
  if (server) {
    try {
      process.kill(-server.pid, 'SIGTERM');
    } catch {
      server.kill('SIGTERM');
    }
  }
}

console.log(`\nscreenshots: ${outDir}`);
if (failures.length) {
  console.log(`${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('smoke: all checks passed');
