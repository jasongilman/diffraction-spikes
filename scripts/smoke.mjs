#!/usr/bin/env node
// Browser smoke test for the page.
//
//   npm run build && node scripts/smoke.mjs [--out DIR]
//
// Serves dist/ with `vite preview`, loads it in headless Chromium (Playwright)
// and checks: no console or page errors, the spike count for Hubble (4), the
// exposure passes a million photons, adding a strut and dragging it changes
// its angle and the count, the Roman preset gives 12, removing a strut works,
// JWST gives 8 (6 without struts), the strut-width slider and Apply to all
// work, a bare square mirror 4, a bare circle 0 and Keck 6, the Light buttons
// recompute the image, and the "?" help buttons open and close by keyboard and
// click and describe the current preset. Then the Camera tab: the URL hash,
// the iPhone iris's spike counts at the Camera app's stops (12, 6, 0), the
// f-number slider, dragging the iris, its lights and help, the chart in place
// of the 3D view; the lens iris (even and odd blade counts, curved blades:
// a glow at f/2.8, soft spikes at f/8) and back; the arrow keys between
// tabs; and that loading the page at #camera opens that tab. Then the
// Diffraction tab: the URL hash, the ripple tank running, Pause and Step, the
// default Strut preset (a round tube end-on), the single slit settling close to the shadow-only reference, preset
// sliders, dragging a circle, moving the screen, the log scale, pinning a curve, the lens (the screen moves
// to its focus, the strut made thin and the log scale on, the soft edges drawn, a bright dot on the axis near
// the calculated star-plus-spike, the split into the star and the spike on the graph, the camera image with a
// long spike at right angles to the strut, the spike far above the star's wings on the log scale, the Soft
// edges toggle, the exposure slider, and back off), and loading the page at #diffraction.
// Then the One strut tab: the URL hash, the 3D scene moving, the walkthrough, turning the strut (slider
// and drag) without a recompute, the width slider recomputing, the camera buttons, the turn and tilt
// sliders, Only the light the strut spreads, and loading #strut.
// Then the Roman model tab: the URL hash, NASA's model loading, hiding parts, Optics only and Show
// all, the view from the star and the overlay of the preset's struts, the comparison table, the
// button that opens the Roman preset on the Telescopes tab, and loading #roman.
// Then the Article tab (the default, with no hash): the Diffraction and One strut tabs' sections in
// line and back in their tabs when those open, the strut-by-strut figures (Roman 12, Hubble 4 with a
// parallel strut), the mirror shapes, the iPhone iris figure (12 spikes at f/1.8, 6 at f/4), the
// photos, and the links to other tabs.
// Saves a screenshot to --out (default: $TMPDIR/diffraction-spikes-smoke).
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { preview } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outDir = resolve(outIdx >= 0 ? args[outIdx + 1] : join(tmpdir(), 'diffraction-spikes-smoke'));
mkdirSync(outDir, { recursive: true });

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    // Fall back to a globally installed copy.
    const req = createRequire(join(process.execPath, '..', '..', 'lib', 'node_modules', 'x.js'));
    return await import(pathToFileURL(req.resolve('playwright')).href);
  }
}

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
};

const server = await preview({ root, preview: { port: 4179, strictPort: true }, logLevel: 'warn' });
const pw = await loadPlaywright();
const chromium = pw.chromium ?? pw.default?.chromium;
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  // Count the PSFs the worker returns, to see that an edit computes a new one.
  await page.addInitScript(() => {
    window.__psfResults = 0;
    const W = window.Worker;
    window.Worker = class extends W {
      constructor(...a) {
        super(...a);
        this.addEventListener('message', (ev) => {
          if (ev.data?.type === 'result') window.__psfResults++;
        });
      }
    };
  });
  await page.goto('http://localhost:4179/#telescope');
  await page.evaluate(() => document.querySelector('.controls')?.scrollIntoView({ block: 'start' }));
  const count = () => page.textContent('#spike-count');

  check((await count()) === '4', 'Hubble preset shows 4 spikes');
  await page.waitForFunction(() => /Exposure: [\d,]{9,}/.test(document.querySelector('#photon-counter')?.textContent ?? ''), null, { timeout: 15000 }).catch(() => {});
  check(/Exposure: [\d,]{9,}/.test(await page.textContent('#photon-counter')), 'exposure passes a million photons');

  // Help: closed by default; Enter opens, Escape closes and returns focus.
  const help = page.locator('.help-btn[aria-controls=preset-help]');
  check((await help.getAttribute('aria-expanded')) === 'false' && !(await page.isVisible('#preset-help')), 'preset help starts closed');
  await help.focus();
  await page.keyboard.press('Enter');
  check((await help.getAttribute('aria-expanded')) === 'true' && (await page.isVisible('#preset-help')), 'Enter opens the preset help');
  check(/cross/.test(await page.textContent('#preset-help')), 'the help describes the Hubble preset');
  await page.click('[data-preset=roman]');
  check(/Roman/.test(await page.textContent('#preset-help')), 'the help follows the selected preset (Roman)');
  await page.keyboard.press('Escape');
  check(!(await page.isVisible('#preset-help')) && (await help.getAttribute('aria-expanded')) === 'false', 'Escape closes the help');
  check(await help.evaluate((b) => b === document.activeElement), 'Escape returns focus to the ? button');
  await page.keyboard.press('Space');
  check(await page.isVisible('#preset-help'), 'Space opens the help');
  await help.click();
  check(!(await page.isVisible('#preset-help')), 'a click closes the help');
  const helpBtns = page.locator('#panel-telescope .help-btn');
  for (let i = 0; i < (await helpBtns.count()); i++) {
    const b = helpBtns.nth(i);
    await b.click();
    const id = await b.getAttribute('aria-controls');
    const text = (await page.textContent(`#${id}`)).trim();
    check((await page.isVisible(`#${id}`)) && text.length > 40, `help ${id} opens with text`);
    await b.click();
  }

  // Light: the default is a 25% filter; each setting recomputes the image.
  const psfCount = () => page.evaluate(() => window.__psfResults);
  check((await page.getAttribute('[data-light=filter]', 'aria-pressed')) === 'true', 'the light defaults to a 25% filter');
  for (const light of ['mono', 'wide', 'filter']) {
    const before = await psfCount();
    await page.click(`[data-light=${light}]`);
    const done = await page
      .waitForFunction((n) => window.__psfResults > n && document.querySelector('#psf-status')?.textContent === '', before, { timeout: 10000 })
      .then(() => true, () => false);
    const pressed = await page.locator('[data-light][aria-pressed=true]').evaluateAll((bs) => bs.map((b) => b.dataset.light));
    check(pressed.length === 1 && pressed[0] === light, `Light: ${light} is selected`);
    check(done, `Light: ${light} computes a new image`);
  }
  const settled = await psfCount();
  await page.click('[data-light=filter]');
  await page.waitForTimeout(300);
  check((await psfCount()) === settled, 'choosing the same light again computes nothing');
  await page.click('[data-light=mono]');
  await page.click('.help-btn[aria-controls=light-help]');
  check(/one wavelength/i.test(await page.textContent('#light-help')), 'the light help describes the selected light');
  await page.click('.help-btn[aria-controls=light-help]');
  await page.click('[data-light=filter]');
  await page.click('[data-preset=hubble]');

  await page.click('#add-strut');
  check((await page.locator('.strut-editor .handle').count()) === 5, 'Add strut adds a handle');
  check((await count()) === '6', 'a 45° strut adds a direction (6 spikes)');

  const handle = page.locator('.strut-editor .handle').nth(4);
  const before = await page.locator('.strut-list .chip').nth(4).textContent();
  const hb = await handle.boundingBox();
  const sb = await page.locator('.strut-editor').boundingBox();
  const cx = sb.x + sb.width / 2;
  const cy = sb.y + sb.height / 2;
  const r = Math.hypot(hb.x + hb.width / 2 - cx, hb.y + hb.height / 2 - cy);
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  for (let a = 45; a <= 90; a += 5) {
    await page.mouse.move(cx + r * Math.cos((a * Math.PI) / 180), cy - r * Math.sin((a * Math.PI) / 180));
  }
  await page.mouse.up();
  const after = await page.locator('.strut-list .chip').nth(4).textContent();
  check(before !== after && /90°/.test(after), `dragging turns the strut (${before} → ${after})`);
  check((await count()) === '4', 'a strut dragged onto 90° shares a direction (4 spikes)');

  await page.click('[data-preset=roman]');
  check((await count()) === '12', 'Roman preset shows 12 spikes');
  await page.locator('.strut-list .chip-remove').first().click();
  check((await page.locator('.strut-editor .handle').count()) === 5, 'removing a strut removes its handle');

  await page.click('[data-preset=jwst]');
  check((await count()) === '8', 'JWST preset shows 8 spikes');
  check((await page.locator('.strut-editor polygon.aperture').count()) === 18, 'JWST mirror draws 18 segments');
  const presetWidth = await page.locator('.strut-list .chip').first().getAttribute('title');
  await page.click('#clear-struts');
  check((await count()) === '6', 'JWST mirror without struts shows 6 spikes');
  await page.click('#add-strut');
  const addedWidth = await page.locator('.strut-list .chip').first().getAttribute('title');
  check(addedWidth === presetWidth, `a strut added after Remove all keeps the preset's width (${presetWidth} → ${addedWidth})`);
  check((await count()) === '8', 'that strut (vertical) brings back the horizontal pair (8 spikes)');
  check(/next strut/.test(await page.textContent('#strut-width-label')) === false, 'width slider labels the selected strut');
  await page.click('[data-preset=jwst]');
  await page.locator('#strut-width').fill('200');
  const chips = page.locator('.strut-list .chip');
  check((await chips.first().getAttribute('title')) === '0.2 R wide', 'width slider sets the selected strut to 0.2 R');
  check((await chips.nth(1).getAttribute('title')) === '0.037 R wide', 'width slider leaves the other struts alone');
  check((await page.getAttribute('[data-preset=jwst]', 'aria-pressed')) === 'false', 'changing a width leaves the preset');
  await page.click('#width-all');
  check((await chips.nth(2).getAttribute('title')) === '0.2 R wide', 'Apply to all sets every strut');
  await page.focus('#strut-width');
  await page.keyboard.press('ArrowLeft');
  const stepped = await chips.first().getAttribute('title');
  check(stepped !== '0.2 R wide' && /R wide/.test(stepped), `an arrow key steps the width (0.2 R → ${stepped})`);
  await page.click('[data-preset=jwst]');
  check((await page.getAttribute('[data-preset=jwst]', 'aria-pressed')) === 'true', 'the preset restores its widths');
  await page.click('#clear-struts');
  await page.click('[data-aperture=square]');
  check((await count()) === '4', 'a bare square mirror shows 4 spikes');
  await page.click('[data-aperture=circle]');
  check((await count()) === '0', 'a bare round mirror shows no spikes');
  await page.click('[data-preset=keck]');
  check((await count()) === '6', 'Keck preset shows 6 spikes');

  await page.waitForTimeout(2000);
  await page.screenshot({ path: join(outDir, 'page.png') });

  // ---- Camera tab
  const camCount = () => page.textContent('#camera-spike-count');
  const fValue = () => page.textContent('#f-number-value');
  await page.click('#tab-camera');
  check(/#camera$/.test(page.url()), 'the camera tab sets the URL hash');
  check((await page.isVisible('#panel-camera')) && !(await page.isVisible('#panel-telescope')), 'the camera tab shows its panel only');
  check((await page.isVisible('#view-chart')) && !(await page.isVisible('#view-3d')), 'the chart replaces the 3D view');
  check((await page.locator('#tab-camera').getAttribute('aria-selected')) === 'true', 'the camera tab is selected');
  await page.waitForFunction(() => document.querySelector('#psf-status')?.textContent === '', null, { timeout: 10000 }).catch(() => {});
  check((await camCount()) === '12' && (await fValue()) === 'f/1.80', 'the iris opens at f/1.8 with 12 spikes');
  check((await page.locator('#chart-host .series').count()) === 4, 'the chart draws two series in each of its two panels');
  for (const [stop, n] of [['4', '6'], ['2.8', '6'], ['1.48', '0'], ['1.8', '12']]) {
    const before = await psfCount();
    await page.click(`[data-stop="${stop}"]`);
    const done = await page
      .waitForFunction((k) => window.__psfResults > k, before, { timeout: 10000 })
      .then(() => true, () => false);
    check((await camCount()) === n, `f/${stop} shows ${n} spikes`);
    check(done, `f/${stop} computes a new image`);
  }
  check((await page.locator('#iris-host .iris-editor .edge').count()) === 12, 'the iris draws 12 straight edges at f/1.8');
  check((await page.locator('#iris-host .iris-editor .ring-pin').count()) === 6 && (await page.locator('#iris-host .iris-editor .fixed-pin').count()) === 6, 'the iris draws its 6 ring pins and 6 fixed pins');
  const ringAt = () => page.getAttribute('#iris-host .iris-editor .ring', 'transform');
  const ring18 = await ringAt();
  await page.click('[data-stop="4"]');
  check((await ringAt()) !== ring18, `closing the iris turns the ring (${ring18} → ${await ringAt()})`);
  await page.click('[data-stop="1.8"]');
  await page.focus('#f-number');
  await page.keyboard.press('ArrowRight');
  check((await fValue()) !== 'f/1.80', `an arrow key steps the f-number (f/1.80 → ${await fValue()})`);
  await page.click('[data-stop="1.8"]');
  await page.locator('#iris-host .iris-editor').scrollIntoViewIfNeeded();
  const ib = await page.locator('#iris-host .iris-editor').boundingBox();
  const icx = ib.x + ib.width / 2;
  const icy = ib.y + ib.height / 2;
  await page.mouse.move(icx + ib.width * 0.3, icy);
  await page.mouse.down();
  for (let k = 1; k <= 8; k++) await page.mouse.move(icx + ib.width * (0.3 - 0.02 * k), icy);
  await page.mouse.up();
  const dragged = Number((await fValue()).slice(2));
  check(dragged > 2.2, `dragging the iris toward its centre closes it (f/1.80 → f/${dragged})`);
  for (const id of ['laser', 'green', 'white']) {
    const before = await psfCount();
    await page.click(`[data-camera-light=${id}]`);
    const done = await page
      .waitForFunction((k) => window.__psfResults > k, before, { timeout: 10000 })
      .then(() => true, () => false);
    check(done && (await page.getAttribute(`[data-camera-light=${id}]`, 'aria-pressed')) === 'true', `camera light ${id} is selected and computes a new image`);
  }
  const camHelp = page.locator('#panel-camera .help-btn');
  for (let i = 0; i < (await camHelp.count()); i++) {
    const b = camHelp.nth(i);
    await b.click();
    const id = await b.getAttribute('aria-controls');
    check((await page.isVisible(`#${id}`)) && (await page.textContent(`#${id}`)).trim().length > 40, `camera help ${id} opens with text`);
    await b.click();
  }
  // ---- The lens iris: blade count, straight and curved edges
  const recomputes = async (action) => {
    const before = await psfCount();
    await action();
    return page.waitForFunction((k) => window.__psfResults > k, before, { timeout: 10000 }).then(() => true, () => false);
  };
  check(await recomputes(() => page.click('[data-iris-model=lens]')), 'choosing the lens iris computes a new image');
  check((await page.isVisible('#lens-controls')) && (await fValue()) === 'f/4.00' && (await camCount()) === '6', 'the lens iris opens at f/4 with 6 blades and 6 spikes');
  check((await page.locator('#stops [data-stop]').count()) === 5, 'the lens iris has its own stops, f/2 to f/8');
  check((await page.isVisible('[data-iris=lens]')) && !(await page.isVisible('#panel-camera .intro [data-iris=iphone18]')), 'the intro explains the lens iris');
  for (const [n, spikes] of [['7', '14'], ['5', '10'], ['12', '12'], ['9', '18']]) {
    const done = await recomputes(() => page.locator('#blade-count').fill(n));
    check(done && (await camCount()) === spikes, `${n} straight blades make ${spikes} spikes`);
  }
  check((await page.locator('#iris-host .iris-editor .blade').count()) === 9 && (await page.locator('#iris-host .iris-editor .fixed-pin').count()) === 9, 'the iris draws 9 blades and their 9 pivots');
  check((await page.locator('#iris-host .iris-editor .edge').count()) === 9, 'the iris draws the opening’s 9 edges');
  check(await recomputes(() => page.click('[data-blade-edges=curved]')), 'curved blades compute a new image');
  await page.click('[data-stop="2.8"]');
  check((await camCount()) === '0', '9 curved blades at f/2.8 make a glow, not spikes');
  await page.click('[data-stop="8"]');
  check((await camCount()) === '18', '9 curved blades at f/8 make 18 soft spikes');
  check((await page.textContent('#chart-host .chart-legend')).includes('Curved'), 'the chart shows the curved edges');
  check((await page.locator('#chart-host .series').count()) === 2, 'the chart draws one series in each panel for the lens iris');
  await page.click('[data-blade-edges=straight]');
  await page.locator('#blade-count').fill('7');
  await page.click('[data-stop="4"]');
  await page.evaluate(() => document.querySelector('.views')?.scrollIntoView());
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(outDir, 'lens.png'), fullPage: true });
  check(await recomputes(() => page.click('[data-iris-model=iphone18]')), 'back to the iPhone computes a new image');
  check((await fValue()) === 'f/1.80' && (await camCount()) === '12' && !(await page.isVisible('#lens-controls')), 'the iPhone iris opens again at f/1.8 with 12 spikes');

  await page.evaluate(() => document.querySelector('.views')?.scrollIntoView());
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(outDir, 'camera.png'), fullPage: true });
  await page.focus('#tab-camera');
  await page.keyboard.press('ArrowLeft');
  check((await page.locator('#tab-telescope').getAttribute('aria-selected')) === 'true' && (await page.isVisible('#panel-telescope')), 'ArrowLeft moves to the telescope tab');
  check(/#telescope$/.test(page.url()), 'the telescope tab sets its hash');
  check((await count()) === '6' && (await page.isVisible('#view-3d')), 'the telescope tab keeps its state (Keck, 6) and the 3D view');
  const page2 = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page2.on('pageerror', (e) => errors.push(e.message));
  await page2.goto('http://localhost:4179/#camera');
  check((await page2.isVisible('#panel-camera')) && (await page2.textContent('#camera-spike-count')) === '12', 'loading #camera opens the camera tab');
  await page2.close();

  // ---- Diffraction tab
  await page.focus('#tab-camera');
  await page.keyboard.press('ArrowRight');
  check((await page.locator('#tab-diffraction').getAttribute('aria-selected')) === 'true' && (await page.isVisible('#panel-diffraction')), 'ArrowRight from the camera tab opens the diffraction tab');
  check(/#diffraction$/.test(page.url()), 'the diffraction tab sets the URL hash');
  check(!(await page.isVisible('#views')) && (await page.isVisible('#wave-canvas')), 'the diffraction tab shows its own views instead of the sensor');
  const wave = (k) => page.evaluate((key) => document.getElementById('wave-stage').dataset[key], k);
  // Software WebGL is slow: run at full speed.
  await page.$eval('#wave-speed', (el) => { el.value = el.max; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.evaluate(() => document.getElementById('wave-stage')?.scrollIntoView());
  const s0 = Number(await wave('steps'));
  await page.waitForTimeout(1500);
  check(Number(await wave('steps')) > s0, 'the ripple tank is running');
  check(
    (await page.getAttribute('[data-wave-preset=strut]', 'aria-pressed')) === 'true' && (await wave('shapes')) === '1' && (await page.isVisible('#wave-param-tube')),
    'the tank opens on the Strut preset: one round tube, with a tube-width slider',
  );
  await page.click('[data-wave-preset=slit]');
  await page.click('#wave-ref');
  await page.waitForFunction(() => document.getElementById('wave-stage').dataset.settled === 'true', null, { timeout: 240000 });
  const rms = Number(await wave('refRms'));
  check(rms > 0 && rms < 0.15, `the settled single slit matches the shadow-only reference (RMS difference ${rms})`);
  const peakRow = await page.evaluate(() => {
    const p = document.querySelector('.wave-graph-svg .measured').getAttribute('d').split(/[ML]/).filter(Boolean).map((t) => t.split(',').map(Number));
    let best = p[0];
    for (const q of p) if (q[0] > best[0]) best = q;
    return best[1] / document.querySelector('.wave-graph-svg').getBoundingClientRect().height;
  });
  check(Math.abs(peakRow - 0.5) < 0.03, 'the single slit is brightest on the axis');
  await page.click('#wave-play');
  const p0 = Number(await wave('steps'));
  await page.waitForTimeout(500);
  const p1 = Number(await wave('steps'));
  check(p0 === p1 && (await page.textContent('#wave-play')) === 'Play', 'Pause stops the waves');
  await page.click('#wave-step');
  await page.waitForTimeout(200);
  check(Number(await wave('steps')) > p1, 'Step advances them while paused');
  await page.click('#wave-play');
  await page.$eval('#wave-param-gap', (el) => { el.value = '40'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(300);
  check((await page.locator('.wave-graph-svg .measured.settling').count()) === 1 && (await wave('settled')) === 'false', 'a new slit width resets the measurement');
  await page.click('[data-wave-preset=strut]');
  check((await wave('shapes')) === '1' && (await page.isVisible('#wave-param-tube')), 'the Strut preset loads one circle with a tube-width slider');
  await page.locator('#wave-field-box').scrollIntoViewIfNeeded();
  const box = await page.locator('#wave-field-box').boundingBox();
  // The circle sits 30% across, on the centre line.
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4, { steps: 5 });
  await page.mouse.up();
  check((await page.isVisible('#wave-edited')) && (await page.locator('[data-wave-preset=strut]').getAttribute('aria-pressed')) === 'false', 'dragging the circle moves it and marks the preset edited');
  check((await page.textContent('#wave-selected')).includes('circle'), 'the dragged circle is selected');
  const label0 = await page.textContent('.screen-label');
  await page.focus('.screen-line');
  await page.keyboard.press('Shift+ArrowLeft');
  check((await page.textContent('.screen-label')) !== label0, 'the arrow keys move the screen');
  const d0 = await page.getAttribute('.wave-graph-svg .measured', 'd').catch(() => null);
  await page.click('#wave-log');
  const d1 = await page.getAttribute('.wave-graph-svg .measured', 'd').catch(() => null);
  check((await page.getAttribute('#wave-log', 'aria-pressed')) === 'true' && d0 !== d1, 'Log scale redraws the graph');
  await page.click('#wave-pin');
  check((await page.textContent('#wave-legend')).includes('Pinned: circle r ='), 'Pin curve keeps the curve, labelled with the radius');
  // The lens: the Strut preset (the dragged circle back on the axis), then focus it.
  await page.click('[data-wave-preset=strut]');
  const sx0 = Number(await wave('screenX'));
  const tube0 = Number(await wave('tube')) * Number(await wave('lambda'));
  // Log scale off before the lens (which turns it on), to check it comes back off with the lens.
  if ((await page.getAttribute('#wave-log', 'aria-pressed')) === 'true') await page.click('#wave-log');
  await page.click('#wave-lens');
  check(
    (await page.getAttribute('#wave-lens', 'aria-pressed')) === 'true' && (await wave('lens')) === 'on' && (await page.isVisible('#wave-focal')),
    'the Lens button puts the lens in, with a focal-length slider',
  );
  check(
    Math.abs(Number(await wave('screenX')) - Number(await wave('focusX'))) < 0.005 && /focus/.test(await page.textContent('.screen-label')),
    'the screen moves to the lens’s focus',
  );
  check(
    (await page.locator('.lens-glass').count()) === 1 && (await page.locator('.lens-stop').count()) === 2 && (await page.locator('.lens-soft').count()) === 2,
    'the lens, its two stops and their soft edges are drawn',
  );
  check(
    (await wave('tube')) === '1.00' && (await page.textContent('#wave-param-tube + output')) === '1.0 λ' && (await page.getAttribute('#wave-log', 'aria-pressed')) === 'true',
    'with the lens, the strut is made thin (1 λ) and the log scale comes on',
  );
  check(
    (await page.isVisible('#wave-soft')) && (await page.getAttribute('#wave-soft', 'aria-pressed')) === 'true' && (await wave('soft')) === 'on' && (await page.isVisible('#wave-exposure')),
    'Soft edges is offered, on, and the camera has an exposure slider',
  );
  check(
    (await page.isVisible('#wave-split')) && !(await page.isVisible('#wave-ref')) && (await page.getAttribute('#wave-split', 'aria-pressed')) === 'true',
    'with the lens, Star and spike (on) takes the reference’s place',
  );
  check(
    /the star: the lens with nothing in the way/i.test(await page.textContent('#wave-legend')) && /the spike: the light the strut spreads/i.test(await page.textContent('#wave-legend')),
    'the legend names the star and the spike',
  );
  check(
    (await page.isVisible('#wave-camera')) && (await page.isVisible('#wave-lens-explain')) && /along the strut/.test(await page.textContent('#wave-lens-explain')),
    'with the lens, the camera image and the plain account of what the lens shows appear',
  );
  const lensT0 = Date.now();
  await page.waitForFunction(() => document.getElementById('wave-stage').dataset.settled === 'true', null, { timeout: 240000 });
  const lensSettle = (Date.now() - lensT0) / 1000;
  const onAxis = Number(await wave('axis'));
  const lensRms = Number(await wave('refRms'));
  // The thin strut takes about a third of the soft-edged lens's dot away (it blocks the middle, where the opening is clearest).
  check(
    onAxis > 1 && onAxis > 0.4 * Number(await wave('starPeak')),
    `the lens focuses the waves to a bright dot on the axis (${onAxis}× the unobstructed light, the star alone ${await wave('starPeak')}×, settled in ${lensSettle.toFixed(0)} s)`,
  );
  const brightest = await page.evaluate(() => {
    const p = document.querySelector('.wave-graph-svg .measured').getAttribute('d').split(/[ML]/).filter(Boolean).map((t) => t.split(',').map(Number));
    let best = p[0];
    for (const q of p) if (q[0] > best[0]) best = q;
    return best[1] / document.querySelector('.wave-graph-svg').getBoundingClientRect().height;
  });
  check(Math.abs(brightest - 0.5) < 0.01, 'the focused dot is brightest at the centre of the screen');
  check(lensRms > 0 && lensRms < 0.3, `the focused strut matches the calculated star plus spike (RMS difference ${lensRms})`);
  check(
    (await page.locator('.wave-graph-svg .star').count()) === 1 &&
      (await page.locator('.wave-graph-svg .spike').count()) === 1 &&
      (await page.locator('.wave-graph-svg .spike-label').count()) === 1 &&
      (await page.locator('#wave-readout .c-spike').count()) > 0,
    'the graph draws the star and the spike, named, and the readout refers to them by colour',
  );
  // The camera image: the spike runs up and down (across the strut), far brighter than anything along it.
  const cameraArms = (id) =>
    page.evaluate((cid) => {
      const c = document.getElementById(cid);
      const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      const N = c.width;
      const at = (i, j) => data[4 * (j * N + i)];
      let up = 0;
      let side = 0;
      const m = N / 2;
      // From well outside the saturated dot out to near the image's edges.
      for (let t = Math.round(0.2 * N); t < Math.round(0.45 * N); t++) {
        up += at(m, m - t) + at(m, m + t);
        side += at(m - t, m) + at(m + t, m);
      }
      return { up, side, centre: at(m, m) };
    }, id);
  const arms = await cameraArms('wave-camera-canvas');
  check(
    (await page.isVisible('#wave-camera-reach')) && /spike ⟂ strut/.test(await page.textContent('#wave-camera-spike-tag')) && /long line runs through the dot at right angles to the strut/.test(await page.textContent('#wave-camera-caption')),
    'the camera marks the spike in pink beside the dot, and its caption says what the strut does',
  );
  check(arms.centre > 250 && arms.up > 5 * Math.max(arms.side, 1) && arms.up > 2000, `the overexposed camera image shows a saturated dot with a long spike across the strut (up ${arms.up}, along ${arms.side})`);
  const openArms = await cameraArms('wave-camera-open');
  check(openArms.centre > 250 && openArms.up < 0.2 * arms.up && openArms.side < 0.2 * arms.up, `the lens alone gives a clean dot (up ${openArms.up}, along ${openArms.side})`);
  await page.click('#wave-split');
  check(
    (await page.locator('.wave-graph-svg .spike').count()) === 0 && !/the spike:/i.test(await page.textContent('#wave-legend')) && (await wave('split')) === 'off',
    'Star and spike off takes the two curves away',
  );
  await page.click('#wave-split');
  check((await page.locator('.wave-graph-svg .spike').count()) === 1 && (await wave('split')) === 'on', 'and on brings them back');
  if ((await page.getAttribute('#wave-log', 'aria-pressed')) !== 'true') await page.click('#wave-log');
  // Read curves back off the log-scale graph: x runs over the graph's decades below its top (the measured peak).
  const logCurves = () =>
    page.evaluate(() => {
      const svg = document.querySelector('.wave-graph-svg');
      const W = Number(svg.getAttribute('width'));
      const H = Number(svg.getAttribute('height'));
      const dec = Number(svg.dataset.decades);
      const read = (cls) =>
        document
          .querySelector(`.wave-graph-svg .${cls}`)
          .getAttribute('d')
          .split(/[ML]/)
          .filter(Boolean)
          .map((t) => t.split(',').map(Number))
          .map(([x, y]) => ({ y: 0.5 - y / H, v: 10 ** (dec * ((x - 4) / (W - 44) - 1)) }));
      const measured = read('measured');
      const star = read('star');
      const top = Math.max(...measured.map((p) => p.v));
      const mean = (v, a, b, sign = 0) => {
        const sel = v.filter((p) => Math.abs(p.y) >= a && Math.abs(p.y) <= b && (sign === 0 || Math.sign(p.y) === sign));
        return sel.reduce((s, p) => s + p.v, 0) / sel.length / top;
      };
      return {
        near: mean(measured, 0.1, 0.2),
        far: mean(measured, 0.25, 0.42),
        up: mean(measured, 0.1, 0.42, 1),
        down: mean(measured, 0.1, 0.42, -1),
        starFar: mean(star, 0.25, 0.42),
        floor: 10 ** -dec,
      };
    });
  const wings = await logCurves();
  check(
    wings.far > 5e-4 && wings.far > 5 * wings.starFar && wings.near > wings.far && wings.up / wings.down > 0.5 && wings.up / wings.down < 2,
    `the thin strut’s spike runs out to the screen’s ends, far above the soft lens’s own wings (measured ${wings.near.toPrecision(2)} near, ${wings.far.toPrecision(2)} far; the star alone ${wings.starFar.toPrecision(2)} far, of the peak)`,
  );
  // Soft edges off: a hard-edged opening, whose own wings (the grey star curve, and a cross in the lens-alone image) come up.
  await page.click('#wave-soft');
  await page.waitForFunction(() => document.getElementById('wave-stage').dataset.soft === 'off', null, { timeout: 10000 });
  await page.waitForTimeout(300);
  const hardWings = await logCurves();
  const hardOpen = await cameraArms('wave-camera-open');
  check(
    (await page.getAttribute('#wave-soft', 'aria-pressed')) === 'false' && (await page.locator('.lens-soft').count()) === 0 && (await wave('settled')) === 'false',
    'Soft edges off takes the soft bands away and the measurement starts again',
  );
  check(
    hardWings.starFar > 10 * Math.max(wings.starFar, wings.floor) && hardOpen.side > 5 * Math.max(openArms.side, 1) && /hard edges/.test(await page.textContent('#wave-camera-caption')),
    `with hard edges the lens alone has wings of its own (star ${hardWings.starFar.toPrecision(2)} far, lens-alone image ${hardOpen.side} along)`,
  );
  await page.click('#wave-soft');
  check((await wave('soft')) === 'on' && (await page.locator('.lens-soft').count()) === 2, 'and Soft edges on brings them back');
  // The exposure: at ×1 the spike is too faint to see and only the dot's centre is white.
  const setExposure = (pos) =>
    page.$eval(
      '#wave-exposure',
      (el, v) => {
        el.value = String(v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      },
      pos,
    );
  const ex0 = await page.inputValue('#wave-exposure');
  await setExposure(0);
  await page.waitForTimeout(300);
  const dimArms = await cameraArms('wave-camera-canvas');
  check(
    (await wave('exposure')) === '1' && (await page.textContent('#wave-exposure-value')) === '×1' && dimArms.up < 0.2 * arms.up && /too faint to see/.test(await page.textContent('#wave-camera-caption')),
    `at exposure ×1 the spike fades from the camera image (up ${dimArms.up})`,
  );
  await setExposure(Number(ex0));
  check(Number(await wave('exposure')) >= 100, 'and the exposure goes back up');
  await page.locator('#wave-field-box').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(outDir, 'diffraction-lens.png'), fullPage: true });
  // A slit's barrier reaches past the lens's edge: no star to split off, so no spike.
  await page.click('[data-wave-preset=slit]');
  await page.waitForFunction(() => document.getElementById('wave-split').hidden, null, { timeout: 20000 });
  check(
    !/the spike/i.test(await page.textContent('#wave-legend')) &&
      (await page.locator('.wave-graph-svg .spike').count()) === 0 &&
      !(await page.isVisible('#wave-camera-reach')) &&
      /no separate spike/.test(await page.textContent('#wave-camera-caption')) &&
      /not a star with a spike/.test(await page.textContent('#wave-lens-explain')),
    'with the slit and the lens, Star and spike is not offered and nothing is called a spike',
  );
  // Open: the soft-edged dot has no side lobes, and its measured width is still found.
  await page.click('[data-wave-preset=open]');
  await page.waitForFunction(() => document.getElementById('wave-stage').dataset.settled === 'true', null, { timeout: 240000 });
  const openReadout = await page.textContent('#wave-readout');
  check(/Measured: [\d.]+× the unobstructed light on the lens axis, a dot [\d.]+ λ wide/.test(openReadout), `with nothing in the way the measured dot’s width is given in λ (${openReadout.match(/Measured:.*? wide/)?.[0]})`);
  await page.click('[data-wave-preset=strut]');
  await page.waitForFunction(() => !document.getElementById('wave-split').hidden, null, { timeout: 20000 });
  check((await wave('split')) === 'on', 'back on Strut, Star and spike returns');
  check((await page.locator('.lens-focus-tick').count()) === 2, 'the focus is marked at the field’s edges, clear of the screen’s knob');
  // The focal-length slider: the focus and the screen move together, and the dot comes back on the axis.
  const f0 = await wave('lensF');
  await page.focus('#wave-focal');
  for (let k = 0; k < 20; k++) await page.keyboard.press('ArrowRight');
  check(
    (await wave('lensF')) !== f0 && Math.abs(Number(await wave('screenX')) - Number(await wave('focusX'))) < 0.005 && (await wave('settled')) === 'false',
    'a longer focal length moves the focus, and the screen with it',
  );
  await page.waitForFunction(() => document.getElementById('wave-stage').dataset.settled === 'true', null, { timeout: 240000 });
  const onAxisF = Number(await wave('axis'));
  check(onAxisF > 1 && onAxisF > 0.4 * Number(await wave('starPeak')), `the longer lens focuses on the axis too (${onAxisF}× the unobstructed light)`);
  // A new wavelength with the lens on: the glass is redrawn for it, and the dot stays on the axis.
  await page.focus('#wave-lambda');
  for (let k = 0; k < 15; k++) await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.getElementById('wave-stage').dataset.settled === 'false', null, { timeout: 10000 });
  await page.waitForFunction(() => document.getElementById('wave-stage').dataset.settled === 'true', null, { timeout: 240000 });
  const onAxisL = Number(await wave('axis'));
  check(onAxisL > 1 && onAxisL > 0.4 * Number(await wave('starPeak')) && Math.abs(Number(await wave('screenX')) - Number(await wave('focusX'))) < 0.005, `after a new wavelength the lens still focuses on the axis (${onAxisL}× the unobstructed light)`);
  await page.click('#wave-lens');
  check(
    (await wave('lens')) === 'off' &&
      Math.abs(Number(await wave('screenX')) - sx0) < 1e-3 &&
      Math.abs(Number(await wave('tube')) * Number(await wave('lambda')) - tube0) < 1e-3 &&
      (await page.getAttribute('#wave-log', 'aria-pressed')) === 'false' &&
      (await page.locator('.lens-glass').count()) === 0 &&
      !(await page.isVisible('#wave-focal')) &&
      !(await page.isVisible('#wave-camera')) &&
      !(await page.isVisible('#wave-split')) &&
      !(await page.isVisible('#wave-lens-explain')),
    'turning the lens off takes it out (and the camera image and Star and spike with it) and puts the screen, the tube’s width and Log scale back',
  );
  check(/shadow-only reference/i.test(await page.textContent('#wave-legend')) && (await wave('settled')) === 'false', 'without the lens, the shadow-only reference returns and the curve settles again');
  for (const id of ['double', 'grating']) {
    await page.click(`[data-wave-preset=${id}]`);
    check(
      !(await page.isVisible('#wave-edited')) && (await page.locator(`[data-wave-preset=${id}]`).getAttribute('aria-pressed')) === 'true',
      `the ${id} preset loads unedited`,
    );
  }
  await page.screenshot({ path: join(outDir, 'diffraction.png'), fullPage: true });
  const page3 = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page3.on('pageerror', (e) => errors.push(e.message));
  await page3.goto('http://localhost:4179/#diffraction');
  check((await page3.isVisible('#panel-diffraction')) && (await page3.isVisible('#wave-canvas')), 'loading #diffraction opens the diffraction tab');
  await page3.close();

  // ---- One strut tab
  await page.focus('#tab-diffraction');
  await page.keyboard.press('ArrowRight');
  check((await page.locator('#tab-strut').getAttribute('aria-selected')) === 'true' && (await page.isVisible('#panel-strut')), 'ArrowRight from the diffraction tab opens the one-strut tab');
  check(/#strut$/.test(page.url()) && !(await page.isVisible('#views')), 'the one-strut tab sets the URL hash and shows its own views');
  const strut = (k) => page.evaluate((key) => document.getElementById('strut-views').dataset[key], k);
  const imageSum = () =>
    page.evaluate(() => {
      const c = document.getElementById('strut-image');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let s = 0;
      for (let i = 0; i < d.length; i += 4) s = (s * 31 + d[i] + 7 * d[i + 1] + 13 * d[i + 2]) % 1e9;
      return s;
    });
  check((await strut('step')) === '1' && (await page.isDisabled('#strut-back')), 'the walkthrough starts at step 1');
  await page.locator('#strut-scene-box').scrollIntoViewIfNeeded();
  const shot0 = await page.locator('#strut-scene-box').screenshot();
  await page.waitForTimeout(400);
  const shot1 = await page.locator('#strut-scene-box').screenshot();
  check(!shot0.equals(shot1), 'the 3D scene draws and its wavefronts move');
  for (let i = 0; i < 2; i++) await page.click('#strut-next');
  check((await strut('step')) === '3' && /A strut blocks a strip/.test(await page.textContent('#strut-step-title')), 'Next walks to step 3, the strut');
  check((await page.getAttribute('[data-strut-camera=along]', 'aria-pressed')) === 'true', 'step 3 looks along the strut');
  await page.waitForFunction(() => Number(document.getElementById('strut-views').dataset.computes) >= 2, null, { timeout: 30000 });
  const computes0 = await strut('computes');
  const sum0 = await imageSum();
  await page.$eval('#one-strut-angle', (el) => { el.value = '100'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(300);
  check((await page.textContent('#one-strut-angle-value')) === '100°' && (await imageSum()) !== sum0 && (await strut('computes')) === computes0, 'turning the strut turns the image without recomputing it');
  const ob = await page.locator('#strut-opening').boundingBox();
  await page.mouse.move(ob.x + ob.width / 2, ob.y + ob.height * 0.15);
  await page.mouse.down();
  await page.mouse.move(ob.x + ob.width * 0.85, ob.y + ob.height / 2, { steps: 4 });
  await page.mouse.up();
  check((await page.textContent('#one-strut-angle-value')) === '0°', 'dragging the strut in the opening turns it');
  await page.$eval('#one-strut-width', (el) => { el.value = '150'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForFunction((n) => Number(document.getElementById('strut-views').dataset.computes) > n, Number(computes0), { timeout: 30000 });
  check(/^0\.1\d* R$/.test(await page.textContent('#one-strut-width-value')), 'the width slider recomputes the image');
  await page.click('[data-strut-camera=across]');
  check((await page.getAttribute('[data-strut-camera=across]', 'aria-pressed')) === 'true', 'the camera buttons switch the 3D view');
  await page.waitForTimeout(1200);
  const viewA = await page.locator('#strut-scene-box').screenshot();
  await page.$eval('#strut-turn', (el) => { el.value = '70'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.$eval('#strut-tilt', (el) => { el.value = '40'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(300);
  check(
    (await page.inputValue('#strut-turn')) === '70' && (await page.inputValue('#strut-tilt')) === '40' && (await page.locator('[data-strut-camera][aria-pressed=true]').count()) === 0,
    'the turn and tilt sliders move the 3D view and release the camera button',
  );
  await page.click('[data-strut-camera=overview]');
  await page.waitForTimeout(1200);
  check((await page.inputValue('#strut-turn')) !== '70', 'the turn slider follows the camera');
  const sumAll = await imageSum();
  const computesAll = await strut('computes');
  await page.click('[data-strut-show=strut]');
  await page.waitForTimeout(300);
  check(
    (await page.getAttribute('[data-strut-show=strut]', 'aria-pressed')) === 'true' && (await imageSum()) !== sumAll && (await strut('computes')) === computesAll && /Babinet/.test(await page.textContent('#strut-show-note')),
    'Only the light the strut spreads shows the spike on its own',
  );
  check(!viewA.equals(await page.locator('#strut-scene-box').screenshot()), 'the 3D view changes with the view and the Show switch');
  await page.click('[data-strut-show=all]');
  for (let i = 0; i < 2; i++) await page.click('#strut-next');
  check((await strut('step')) === '5' && (await page.isDisabled('#strut-next')), 'Next stops at the last step');
  await page.click('#strut-back');
  check((await strut('step')) === '4', 'Back goes back a step');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: join(outDir, 'strut.png'), fullPage: true });
  const page4 = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page4.on('pageerror', (e) => errors.push(e.message));
  await page4.goto('http://localhost:4179/#strut');
  check((await page4.isVisible('#panel-strut')) && (await page4.isVisible('#strut-scene-box')), 'loading #strut opens the one-strut tab');
  await page4.close();

  // ---- Roman model tab
  await page.focus('#tab-strut');
  await page.keyboard.press('ArrowRight');
  check((await page.locator('#tab-roman').getAttribute('aria-selected')) === 'true' && (await page.isVisible('#panel-roman')), 'ArrowRight from the one-strut tab opens the Roman tab');
  check(/#roman$/.test(page.url()) && !(await page.isVisible('#views')), 'the Roman tab sets the URL hash and shows its own views');
  await page.waitForSelector('#roman-scene-box.loaded, #roman-scene-box.unsupported', { timeout: 60000 });
  check((await page.getAttribute('#roman-scene-box', 'class')).includes('loaded') && !(await page.isVisible('#roman-status')), "NASA's model loads (Draco decoder and all)");
  check((await page.locator('#roman-compare-body tr').count()) === 6 && /within 1\.\d°/.test(await page.textContent('#roman-compare-summary')), 'the table compares six struts, all within about 1°');
  const romanBox = page.locator('#roman-scene-box');
  await romanBox.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const romanAll = await romanBox.screenshot();
  await page.click('[data-roman-part=sunshade]');
  await page.waitForTimeout(200);
  const romanNoShade = await romanBox.screenshot();
  check(!(await page.isChecked('[data-roman-part=sunshade]')) && !romanAll.equals(romanNoShade), 'unticking the sunshade hides it');
  await page.click('#roman-optics-only');
  const ticked = () => page.$$eval('[data-roman-part]', (els) => els.filter((e) => e.checked).map((e) => e.dataset.romanPart).join(','));
  check((await ticked()) === 'baffles,primary,secondary,struts', 'Optics only keeps the baffles, mirrors and struts');
  await page.click('[data-roman-camera=star]');
  await page.waitForTimeout(1200);
  check((await page.getAttribute('[data-roman-camera=star]', 'aria-pressed')) === 'true' && /star sees it/.test(await page.textContent('#roman-camera-note')), 'From the star turns the view');
  const romanStar = await romanBox.screenshot();
  await page.click('#roman-overlay');
  await page.waitForTimeout(200);
  check(!romanStar.equals(await romanBox.screenshot()), "the overlay draws the preset's struts over the model");
  await page.screenshot({ path: join(outDir, 'roman.png'), fullPage: true });
  await page.click('#roman-show-all');
  check((await ticked()).split(',').length === 8, 'Show all ticks every part');
  await page.click('#roman-use-preset');
  await page.waitForTimeout(300);
  check(
    (await page.locator('#tab-telescope').getAttribute('aria-selected')) === 'true' && (await page.getAttribute('[data-preset=roman]', 'aria-pressed')) === 'true' && (await count()) === '12',
    'the button opens the Roman preset on the Telescopes tab (12 spikes)',
  );
  const page5 = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page5.on('pageerror', (e) => errors.push(e.message));
  await page5.goto('http://localhost:4179/#roman');
  check((await page5.isVisible('#panel-roman')) && (await page5.isVisible('#roman-scene-box')), 'loading #roman opens the Roman tab');
  await page5.close();

  // ---------------------------------------------------------------- Article tab
  const art = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  art.on('pageerror', (e) => errors.push(e.message));
  art.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await art.goto('http://localhost:4179/');
  check(
    (await art.locator('#tab-article').getAttribute('aria-selected')) === 'true' && (await art.isVisible('#panel-article')) && !(await art.isVisible('#views')),
    'no hash opens the Article tab, without the sensor views',
  );
  const inArticle = (id) => art.evaluate((i) => document.getElementById(i)?.closest('.tab-panel')?.id, id);
  check(
    (await inArticle('strut-views')) === 'panel-article' && (await inArticle('wave-views')) === 'panel-article' && (await inArticle('wave-controls')) === 'panel-article',
    'the One strut and Diffraction sections are in the article',
  );
  check(
    (await art.locator('#panel-article #wave-lens').count()) === 1 && (await art.locator('#panel-article #wave-camera').count()) === 1,
    'the article’s ripple tank has the Lens button and the camera image',
  );
  check((await art.locator('.af-placeholder').count()) === 0, 'every photo is in place (no placeholders)');
  await art.evaluate(() => Promise.all([...document.querySelectorAll('#panel-article img')].map((i) => { i.loading = 'eager'; return i.decode().catch(() => {}); })));
  check(
    await art.evaluate(() => [...document.querySelectorAll('#panel-article img')].every((i) => i.naturalWidth > 0)) && (await art.locator('#panel-article img').count()) === 7,
    'the article’s 7 photos load',
  );

  const roman = art.locator('[data-figure=build-roman]');
  await roman.scrollIntoViewIfNeeded();
  for (let i = 0; i < 6; i++) await roman.locator('button[aria-label="Add the next strut"]').click();
  check(/^6 of 6 struts · 12 spikes$/.test(await roman.locator('.af-readout').textContent()), 'Roman’s six struts make 12 spikes');
  check((await roman.locator('button.btn-primary').textContent()) === 'Play', 'stepping by hand pauses the playback');
  await art.waitForFunction(() => !document.querySelector('[data-figure=build-roman] .af-star-status')?.textContent, null, { timeout: 30000 }).catch(() => {});
  check((await roman.locator('.af-star-status').textContent()) === '', 'the Roman star is computed');
  const hubble = art.locator('[data-figure=build-hubble]');
  await hubble.scrollIntoViewIfNeeded();
  await hubble.locator('input[type=range]').fill('3');
  check(/^3 of 4 struts · 4 spikes$/.test(await hubble.locator('.af-readout').textContent()) && /parallel to strut 1/.test(await hubble.locator('.af-note').textContent()), 'Hubble’s third strut is parallel to its first: still 4 spikes');

  const mirrors = art.locator('[data-figure=mirrors]');
  await mirrors.scrollIntoViewIfNeeded();
  check((await mirrors.locator('.af-readout').textContent()) === '6 spikes', 'the mirror figure opens on JWST (6 spikes)');
  await mirrors.locator('button', { hasText: 'Square' }).click();
  check((await mirrors.locator('.af-readout').textContent()) === '4 spikes', 'a square mirror makes 4 spikes');
  await mirrors.locator('button', { hasText: 'Circle' }).click();
  check((await mirrors.locator('.af-readout').textContent()) === 'No spikes', 'a round mirror makes none');

  const irisFig = art.locator('[data-figure=iris]');
  await irisFig.scrollIntoViewIfNeeded();
  check(/f\/1\.80 · 12 spikes/.test(await irisFig.locator('.af-readout').textContent()), 'the iPhone iris figure opens at f/1.8 with 12 spikes');
  await irisFig.locator('button', { hasText: 'f/4' }).click();
  check(/f\/4\.00 · 6 spikes/.test(await irisFig.locator('.af-readout').textContent()), 'at f/4 it has 6');
  check((await art.locator('[data-figure=blade] svg .af-blade-edge').count()) === 2, 'the blade drawing marks its two straight segments');
  await art.waitForTimeout(2000);
  await art.screenshot({ path: join(outDir, 'article.png'), fullPage: true });

  await art.click('#panel-article a[data-goto-tab=diffraction]');
  check(
    (await art.isVisible('#panel-diffraction')) && (await inArticle('wave-views')) === 'panel-diffraction' && (await inArticle('strut-views')) === 'panel-strut',
    'opening another tab moves the sections back to their own tabs',
  );
  check(/#diffraction$/.test(art.url()), 'the article’s link opens the Diffraction tab');
  await art.click('#tab-article');
  check((await inArticle('wave-views')) === 'panel-article' && art.url().endsWith('/'), 'back on the article, the sections return and the hash clears');
  await art.close();

  check(errors.length === 0, `no console or page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}

console.log(`screenshots: ${['page', 'camera', 'lens', 'diffraction', 'diffraction-lens', 'strut', 'roman', 'article'].map((n) => join(outDir, `${n}.png`)).join(', ')}`);
if (failures.length) {
  console.error(`${failures.length} check(s) failed`);
  process.exit(1);
}
