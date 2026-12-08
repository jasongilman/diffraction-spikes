#!/usr/bin/env node
// Browser smoke test for the demo page.
//
//   node scripts/smoke.mjs [--no-build] [--out DIR] [--url URL]
//
// Builds the demo (unless --no-build or --url), serves it with `vite preview`
// on port 4179, and loads it in headless Chromium (Playwright) with every
// non-localhost request blocked. Checks: no console/page errors, no blocked
// requests, spike badge, sensor canvas has non-black pixels with spikes,
// preset change to roman → 12, keyboard reaches the controls, the element
// pauses when scrolled offscreen and resumes when back. Saves screenshots
// (1280 light, 1280 dark, 420 narrow) to --out (default: $TMPDIR/spike-telescope-smoke).
import { spawn, execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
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

async function waitForServer(url, timeoutMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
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
try {
  let url = externalUrl;
  if (!url) {
    if (!args.includes('--no-build')) {
      console.log('building demo…');
      execSync('npx vite build --config vite.demo.config.ts', { cwd: root, stdio: 'inherit' });
    }
    server = spawn('npx', ['vite', 'preview', '--config', 'vite.demo.config.ts', '--port', String(PORT), '--strictPort'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    url = `http://localhost:${PORT}/`;
    await waitForServer(url);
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

  /** Fraction of sensor-canvas pixels that are not black, plus spike evidence. */
  const sensorStats = (page, index = 0) =>
    page.evaluate((i) => {
      const el = document.querySelectorAll('spike-telescope')[i];
      const c = el.shadowRoot.querySelector('canvas.sensor');
      const ctx = c.getContext('2d');
      const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
      let lit = 0;
      for (let p = 0; p < data.length; p += 4) if (data[p] + data[p + 1] + data[p + 2] > 30) lit++;
      // Spike evidence for the hubble cross: brightness along the horizontal
      // axis well outside the core vs along a diagonal at the same radius.
      const lum = (x, y) => {
        const o = (Math.round(y) * width + Math.round(x)) * 4;
        return data[o] + data[o + 1] + data[o + 2];
      };
      let axis = 0;
      let diag = 0;
      const cx = width / 2;
      const cy = height / 2;
      for (let r = Math.round(width * 0.1); r < width * 0.4; r++) {
        axis += lum(cx + r, cy) + lum(cx - r, cy) + lum(cx, cy + r) + lum(cx, cy - r);
        const d = r / Math.SQRT2;
        diag += lum(cx + d, cy + d) + lum(cx - d, cy - d) + lum(cx + d, cy - d) + lum(cx - d, cy + d);
      }
      return { lit: lit / (width * height), axis, diag, width };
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
    const s = await sensorStats(page);
    check(s.lit > 0.005, `sensor image is not empty (${(s.lit * 100).toFixed(1)}% lit)`);
    check(s.axis > 1.5 * s.diag, `spikes along the axes are brighter than diagonals (axis ${s.axis}, diag ${s.diag})`);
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
      const r = document.querySelector('#main-demo').shadowRoot.querySelector('input[type=radio][value=pairs]');
      return r.checked;
    });
    check(pairsChecked, 'roman switches the controls to pairs mode');
    await sleep(1500);
    await page.locator('#main-demo').screenshot({ path: join(outDir, 'wide-light-roman.png') });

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

    // Gallery.
    check((await badge(page, 2)) === '6', 'gallery tri instance shows 6');
    check((await badge(page, 3)) === '12', 'gallery roman instance shows 12');
    const galleryPanelHidden = await page.evaluate(() => document.querySelectorAll('spike-telescope')[1].shadowRoot.querySelector('details').hidden);
    check(galleryPanelHidden, 'controls="false" hides the panel');

    // Disconnect cleans up (no errors), reconnect works.
    await page.evaluate(() => {
      const el = document.querySelector('#main-demo');
      const parent = el.parentNode;
      el.remove();
      parent.append(el);
    });
    await sleep(1200);
    check((await badge(page)) === '6', 'element survives remove + re-append');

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
    await context.close();
  }
} catch (e) {
  failures.push(String(e?.stack ?? e));
  console.error(e);
} finally {
  await browser?.close();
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
