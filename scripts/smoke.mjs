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
// sliders, dragging a circle, moving the screen, the log scale, pinning a curve, and loading the page at #diffraction.
// Then the One strut tab: the URL hash, the 3D scene moving, the walkthrough, turning the strut (slider
// and drag) without a recompute, the width slider recomputing, the camera buttons, the turn and tilt
// sliders, Only the light the strut spreads, and loading #strut.
// Then the Roman model tab: the URL hash, NASA's model loading, hiding parts, Optics only and Show
// all, the view from the star and the overlay of the preset's struts, the comparison table, the
// button that opens the Roman preset on the Telescopes tab, and loading #roman.
// Then the Springs tab (last): ArrowRight from the Roman tab, the URL hash, its own panel, Many (the
// default, 48 × 48), the bodies moving, Pause and Step, Calm putting every body back, a hit while
// paused moving the bodies (data-max-disp) and the picture, the steps freezing on another tab and
// resuming on return, a click hitting (the bodies move), Enter and Space on the field, Grab (a body
// follows the pointer, and lets go), a clamp stroke changing data-clamped, Unclamp all, the slit
// presets, the push and shake waves, wall absorption (keyboard), continuous waves (on, wavelength,
// shake from the keyboard, off and settling, Calm), the spring rest length, Edges: Fixed, Lots and
// Few, the help buttons, and loading #springs and #lattice.
// Then the Article tab (the default, with no hash): the Diffraction and One strut tabs' sections in
// line and back in their tabs when those open, the simpler One strut controls there (Rotate and Strut
// width from step 3), the strut-by-strut figure (Roman and Hubble, opening on one strut, Add strut:
// Roman 12, dragging a strut parallel to another and Reset; Hubble 4 with a parallel strut), the mirror shapes (opening on the circle), the iPhone iris figure (12 spikes at f/1.8, 6 at f/4), the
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

  // ---------------------------------------------------------------- Springs tab
  await page.focus('#tab-roman');
  await page.keyboard.press('ArrowRight');
  check((await page.locator('#tab-springs').getAttribute('aria-selected')) === 'true' && (await page.isVisible('#panel-springs')), 'ArrowRight from the Roman tab opens the Springs tab');
  check(/#springs$/.test(page.url()) && !(await page.isVisible('#views')) && (await page.isVisible('#spring-canvas')), 'the Springs tab sets the URL hash and shows its own view');
  const spring = (k) => page.evaluate((key) => document.getElementById('spring-stage').dataset[key], k);
  const disp = async () => Number(await spring('maxDisp'));
  await page.waitForTimeout(300);
  check((await spring('grid')) === '48x48' && (await page.getAttribute('[data-spring-level=many]', 'aria-pressed')) === 'true', 'Many (48 × 48) is the default');
  const springBox = page.locator('#spring-field-box');
  const centreField = () => page.evaluate(() => document.getElementById('spring-field-box').scrollIntoView({ block: 'center' }));
  await centreField();
  const q0 = Number(await spring('steps'));
  await page.waitForTimeout(1000);
  check(Number(await spring('steps')) > q0, 'the bodies are moving (steps advance)');
  check((await disp()) > 0.01, `the starting hit moves the bodies (data-max-disp ${await spring('maxDisp')})`);
  await page.click('#spring-play');
  const q1 = Number(await spring('steps'));
  await page.waitForTimeout(500);
  check(Number(await spring('steps')) === q1 && (await page.textContent('#spring-play')) === 'Play', 'Pause stops the bodies');
  await page.click('#spring-step');
  await page.waitForTimeout(100);
  check(Number(await spring('steps')) > q1, 'Step advances them while paused');
  await page.click('#spring-reset');
  await page.waitForTimeout(200);
  check((await disp()) === 0, 'Calm puts every body back on its grid point');
  const pausedCalm = await springBox.screenshot();
  const pb = await springBox.boundingBox();
  await page.mouse.click(pb.x + pb.width * 0.3, pb.y + pb.height * 0.6);
  await page.waitForTimeout(200);
  check((await disp()) > 0.005 && !pausedCalm.equals(await springBox.screenshot()), `a hit while paused moves the bodies (one Step) and shows (data-max-disp ${await spring('maxDisp')})`);
  await page.click('#spring-play');
  await page.click('#tab-roman');
  await page.waitForTimeout(200);
  const qh = Number(await spring('steps'));
  await page.waitForTimeout(500);
  check(Number(await spring('steps')) === qh, 'leaving the tab freezes the bodies');
  await page.click('#tab-springs');
  await centreField();
  await page.waitForTimeout(600);
  check(Number(await spring('steps')) > qh, 'coming back to the tab moves them again');
  await page.click('#spring-reset');
  await page.waitForTimeout(300);
  await centreField();
  const calmShot = await springBox.screenshot();
  const h0 = Number(await spring('hits'));
  const fb = await springBox.boundingBox();
  await page.mouse.click(fb.x + fb.width * 0.5, fb.y + fb.height * 0.5);
  await page.waitForTimeout(500);
  check(Number(await spring('hits')) === h0 + 1, 'a click hits a body');
  check((await disp()) > 0.05 && !calmShot.equals(await springBox.screenshot()), `the hit moves the bodies (data-max-disp ${await spring('maxDisp')}) and the picture changes`);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  check(Number(await spring('hits')) === h0 + 2, 'Enter on the field hits the body under the cursor');
  await page.keyboard.press('Space');
  check((await page.textContent('#spring-play')) === 'Play', 'Space on the field pauses');
  await page.keyboard.press('Space');
  check((await page.textContent('#spring-play')) === 'Pause', 'Space again plays');
  // Grab: press on a body, drag it two spacings, hold, let go.
  await page.click('#spring-reset');
  await page.click('[data-spring-tool=grab]');
  await centreField();
  const gb = await springBox.boundingBox();
  const gs = gb.width / 48;
  await page.mouse.move(gb.x + gb.width * 0.5, gb.y + gb.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(gb.x + gb.width * 0.5 + 2 * gs, gb.y + gb.height * 0.5 - gs, { steps: 6 });
  await page.waitForTimeout(800);
  check((await spring('grabbed')) === 'true' && Number(await spring('grabs')) >= 1, 'Grab holds a body');
  check((await disp()) > 1, `the grabbed body follows the pointer (data-max-disp ${await spring('maxDisp')})`);
  await page.mouse.up();
  await page.waitForTimeout(300);
  check((await spring('grabbed')) === 'false', 'letting go releases it');
  // Enter with Grab plucks the body under the cursor.
  await page.click('#spring-reset');
  await page.waitForTimeout(100);
  await page.focus('#spring-field-box .spring-overlay');
  const gk = Number(await spring('grabs'));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  check(Number(await spring('grabs')) === gk + 1 && (await disp()) > 0.2, `Enter with Grab plucks a body (data-max-disp ${await spring('maxDisp')})`);
  await page.click('[data-spring-tool=hit]');
  check((await spring('clamped')) === '0', 'the Empty preset has no clamps');
  await page.click('[data-spring-tool=clamp]');
  await page.click('[data-spring-brush="3"]');
  await centreField();
  const sbox = await springBox.boundingBox();
  await page.mouse.move(sbox.x + sbox.width * 0.6, sbox.y + sbox.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(sbox.x + sbox.width * 0.7, sbox.y + sbox.height * 0.8, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const clamped = Number(await spring('clamped'));
  check(clamped > 40, `a clamp stroke clamps bodies (data-clamped ${clamped})`);
  await page.click('#spring-unclamp-all');
  await page.waitForTimeout(300);
  check((await spring('clamped')) === '0', 'Unclamp all frees them');
  await page.click('[data-spring-tool=hit]');
  await page.click('[data-spring-preset=slit]');
  await page.waitForTimeout(300);
  check((await spring('clamped')) === '39' && (await page.getAttribute('[data-spring-preset=slit]', 'aria-pressed')) === 'true', 'Single slit: a wall of 48 bodies with a 9-body gap');
  await page.click('[data-spring-preset=double]');
  await page.waitForTimeout(300);
  check((await spring('clamped')) === '36', 'Double slit: two 6-body gaps');
  const hp = Number(await spring('hits'));
  await page.click('#spring-pulse');
  await page.click('#spring-shake');
  await page.waitForTimeout(200);
  check(Number(await spring('hits')) === hp + 2, 'Push wave and Shake wave each send a wave');
  await page.click('#spring-reset');
  await page.click('#spring-shake');
  await page.waitForTimeout(200);
  check((await disp()) > 0.1, `the shake wave moves the bodies (data-max-disp ${await spring('maxDisp')})`);
  await page.click('#spring-reset');
  await page.click('#spring-pulse');
  await page.waitForTimeout(200);
  check((await disp()) > 0.1, `the push wave moves the bodies (data-max-disp ${await spring('maxDisp')})`);
  // Wall absorption: soft walls by default; the slider works from the keyboard.
  check((await spring('absorb')) === '100' && (await page.textContent('#spring-absorb-value')) === '100%' && /soft/.test(await page.textContent('#spring-legend-clamp-text')), 'wall absorption starts at 100% (soft walls, and the legend says so)');
  await page.focus('#spring-absorb');
  await page.keyboard.press('Home');
  await page.waitForFunction(() => document.getElementById('spring-stage').dataset.absorb === '0', null, { timeout: 3000 }).catch(() => {});
  check((await spring('absorb')) === '0' && /hard/.test(await page.textContent('#spring-legend-clamp-text')) && /bounces back/.test(await page.textContent('#spring-absorb-note')), 'Home on the slider makes the walls hard (0%)');
  await page.keyboard.press('End');
  await page.waitForFunction(() => document.getElementById('spring-stage').dataset.absorb === '100', null, { timeout: 3000 }).catch(() => {});
  check((await spring('absorb')) === '100', 'End makes them soft again (100%)');
  await page.evaluate(() => {
    const r = document.getElementById('spring-absorb');
    r.value = '50';
    r.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForFunction(() => document.getElementById('spring-stage').dataset.absorb === '50', null, { timeout: 3000 }).catch(() => {});
  check(
    /about (4[5-9]|5[0-5])% of a straight wave/.test(await page.textContent('#spring-absorb-note')) && /part soft/.test(await page.textContent('#spring-legend-clamp-text')),
    `at 50% about half of a wave bounces back (${await page.textContent('#spring-absorb-note')})`,
  );
  await page.keyboard.press('End');
  await page.waitForFunction(() => document.getElementById('spring-stage').dataset.absorb === '100', null, { timeout: 3000 }).catch(() => {});
  // Continuous waves: stepped while paused (headless frames are slow).
  if ((await page.textContent('#spring-play')) === 'Pause') await page.click('#spring-play');
  // The stage's data-* are written when the next frame draws: wait for the one asked about (up to 3 s).
  const waitData = (key, value) =>
    page.waitForFunction(([k, v]) => document.getElementById('spring-stage').dataset[k] === v, [key, value], { timeout: 3000 }).catch(() => {});
  const stepMany = (k) => page.evaluate((k) => { const b = document.getElementById('spring-step'); for (let i = 0; i < k; i++) b.click(); }, k);
  await page.click('#spring-reset');
  check((await spring('wave')) === 'off' && (await page.getAttribute('[data-spring-cont=off]', 'aria-pressed')) === 'true', 'the continuous wave starts off');
  await page.click('[data-spring-cont=push]');
  await waitData('wave', 'push');
  check((await spring('wave')) === 'push' && (await spring('driving')) === 'true' && (await page.getAttribute('[data-spring-cont=push]', 'aria-pressed')) === 'true', 'Continuous: Push switches a steady push wave on');
  await stepMany(160);
  await page.waitForTimeout(200);
  check((await disp()) > 0.1, `the continuous push wave moves the bodies (data-max-disp ${await spring('maxDisp')})`);
  await page.focus('#spring-wavelength');
  await page.keyboard.press('ArrowRight');
  await waitData('wavelength', '13');
  check((await spring('wavelength')) === '13' && (await page.textContent('#spring-wavelength-value')) === '13 bodies' && /13 bodies apart/.test(await page.textContent('#spring-wave-note')), 'the Wavelength slider retunes it from the keyboard (13 bodies)');
  await page.keyboard.press('ArrowLeft');
  await page.focus('[data-spring-cont=shake]');
  await page.keyboard.press('Enter');
  await waitData('wave', 'shake');
  check((await spring('wave')) === 'shake' && (await page.getAttribute('[data-spring-cont=shake]', 'aria-pressed')) === 'true', 'Enter on Shake switches to a continuous shake wave');
  await page.click('[data-spring-cont=off]');
  await waitData('wave', 'off');
  check((await spring('wave')) === 'off' && (await spring('driving')) === 'true', 'Off ramps the wave down (still driving for a moment)');
  await stepMany(700);
  await page.waitForTimeout(200);
  check((await spring('driving')) === 'false' && (await disp()) < 0.02, `switched off, the bodies settle (data-max-disp ${await spring('maxDisp')})`);
  await page.click('[data-spring-cont=push]');
  await stepMany(20);
  await page.click('#spring-reset');
  await waitData('driving', 'false');
  check((await spring('wave')) === 'off' && (await spring('driving')) === 'false' && (await disp()) === 0, 'Calm stops the bodies and switches the continuous wave off');
  // With a continuous wave on, a preset or a level restarts it (no pulse), and a level sets its own wavelength.
  await page.click('[data-spring-cont=push]');
  const hc = await spring('hits');
  await page.click('[data-spring-preset=slit]');
  await page.click('[data-spring-preset=double]');
  await page.click('[data-spring-level=few]');
  await waitData('level', 'few');
  check(
    (await spring('wave')) === 'push' &&
      (await spring('driving')) === 'true' &&
      (await spring('hits')) === hc &&
      (await spring('wavelength')) === '8' &&
      (await page.getAttribute('#spring-wavelength', 'max')) === '16',
    'with a continuous wave on, a preset and a level change restart it (no pulse), at the level’s wavelength (Few: 8, of 8–16)',
  );
  await page.click('[data-spring-level=many]');
  await waitData('level', 'many');
  check((await spring('wave')) === 'push' && (await spring('wavelength')) === '12', 'and back on Many it is 12 bodies');
  await page.click('#spring-reset');
  await waitData('driving', 'false');
  await page.click('#spring-play');
  await page.evaluate(() => {
    const r = document.getElementById('spring-rest');
    r.value = '0';
    r.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await waitData('rest', '0.00');
  check((await spring('rest')) === '0.00' && /as fast/.test(await page.textContent('#spring-rest-note')), 'the rest length goes to 0 (one wave speed)');
  await page.evaluate(() => {
    const r = document.getElementById('spring-rest');
    r.value = '0.5';
    r.dispatchEvent(new Event('input', { bubbles: true }));
  });
  check((await spring('rest')) === '0.50' && /0\.71/.test(await page.textContent('#spring-rest-note')), 'and back to 0.5 (sideways waves at 0.71 of the speed)');
  check((await page.textContent('#spring-boost-value')) === '×4.0', 'the colour boost starts at ×4');
  await page.evaluate(() => {
    const r = document.getElementById('spring-boost');
    r.value = '200';
    r.dispatchEvent(new Event('input', { bubbles: true }));
  });
  check((await page.textContent('#spring-boost-value')) === '×30', 'the colour boost goes up to ×30');
  await page.click('[data-spring-edges=fixed]');
  await page.waitForTimeout(300);
  check(
    (await spring('edges')) === 'fixed' && (await page.getAttribute('[data-spring-edges=fixed]', 'aria-pressed')) === 'true' && /fixed frame/.test(await page.textContent('#spring-level-note')),
    'Edges: Fixed (and the level note says so)',
  );
  await page.click('[data-spring-edges=absorbing]');
  await page.click('[data-spring-level=lots]');
  await page.waitForTimeout(500);
  check((await spring('grid')) === '96x96' && (await spring('clamped')) === String(96 - 20), 'Lots keeps the preset on a 96 × 96 field');
  await page.click('#spring-reset');
  await centreField();
  const lb = await springBox.boundingBox();
  await page.mouse.click(lb.x + lb.width * 0.75, lb.y + lb.height * 0.5);
  await page.waitForTimeout(300);
  check((await disp()) > 0.15, `a hit on Lots moves its bodies (data-max-disp ${await spring('maxDisp')})`);
  await page.click('[data-spring-level=few]');
  await page.waitForTimeout(500);
  check((await spring('grid')) === '24x24' && (await spring('clamped')) === String(24 - 8), 'Few keeps the preset on a 24 × 24 field');
  const springHelp = page.locator('#panel-springs .help-btn');
  for (let i = 0; i < (await springHelp.count()); i++) {
    const b = springHelp.nth(i);
    await b.click();
    const id = await b.getAttribute('aria-controls');
    check((await page.isVisible(`#${id}`)) && (await page.textContent(`#${id}`)).trim().length > 40, `help ${id} opens with text`);
    await b.click();
  }
  await page.screenshot({ path: join(outDir, 'springs.png'), fullPage: true });
  for (const hash of ['#springs', '#lattice']) {
    const p6 = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    p6.on('pageerror', (e) => errors.push(e.message));
    p6.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await p6.goto(`http://localhost:4179/${hash}`);
    check((await p6.isVisible('#panel-springs')) && (await p6.isVisible('#spring-canvas')), `loading ${hash} opens the Springs tab`);
    await p6.close();
  }
  // Reduced motion: the tab opens paused, and a grab still moves the grabbed body.
  {
    const p7 = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    p7.on('pageerror', (e) => errors.push(e.message));
    p7.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await p7.goto('http://localhost:4179/#springs');
    await p7.waitForTimeout(400);
    const sp7 = (k) => p7.evaluate((key) => document.getElementById('spring-stage').dataset[key], k);
    check((await p7.textContent('#spring-play')) === 'Play', 'with reduced motion the Springs tab opens paused');
    check((await sp7('wave')) === 'off' && (await sp7('driving')) === 'false', 'with reduced motion no continuous wave runs until asked');
    await p7.click('#spring-reset');
    await p7.click('[data-spring-tool=grab]');
    await p7.evaluate(() => document.getElementById('spring-field-box').scrollIntoView({ block: 'center' }));
    const b7 = await p7.locator('#spring-field-box').boundingBox();
    const s7 = b7.width / 48;
    const steps7 = await sp7('steps');
    await p7.mouse.move(b7.x + b7.width * 0.5, b7.y + b7.height * 0.5);
    await p7.mouse.down();
    await p7.mouse.move(b7.x + b7.width * 0.5 + 2 * s7, b7.y + b7.height * 0.5, { steps: 4 });
    await p7.waitForTimeout(200);
    check(Number(await sp7('maxDisp')) > 1 && (await sp7('steps')) === steps7, `paused, a grabbed body still follows the pointer (data-max-disp ${await sp7('maxDisp')})`);
    await p7.mouse.up();
    await p7.close();
  }
  // A narrow screen opens on Few.
  {
    const p8 = await browser.newPage({ viewport: { width: 400, height: 800 } });
    p8.on('pageerror', (e) => errors.push(e.message));
    await p8.goto('http://localhost:4179/#springs');
    await p8.waitForTimeout(400);
    const g8 = await p8.evaluate(() => document.getElementById('spring-stage').dataset.grid);
    check(g8 === '24x24', `a narrow page opens the Springs tab on Few (data-grid ${g8})`);
    await p8.close();
  }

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
  const artScene = art.locator('#strut-scene-box');
  await artScene.scrollIntoViewIfNeeded();
  const artShot0 = await artScene.screenshot();
  await art.waitForTimeout(400);
  check(!artShot0.equals(await artScene.screenshot()), 'the One strut 3D scene runs in the article');
  const shown = (sel) => art.isVisible(sel);
  check(
    !(await shown('#strut-turn')) && !(await shown('#strut-tilt')) && !(await shown('[data-strut-camera]')) && !(await shown('[data-strut-show]')) &&
      !(await shown('#strut-opening')) && !(await shown('#strut-controls')) && (await shown('#strut-image')),
    'the article’s One strut shows only the walkthrough, the 3D view and the image',
  );
  check(!(await shown('#strut-rotate')) && !(await shown('#strut-width-edge')), 'no Rotate or Strut width slider before there is a strut');
  await art.click('#strut-pause-mini');
  const paused0 = await artScene.screenshot();
  await art.waitForTimeout(400);
  check((await art.locator('#strut-pause-mini').getAttribute('aria-label')) === 'Play motion' && paused0.equals(await artScene.screenshot()), 'the article’s small pause button stops the motion');
  await art.click('#strut-pause-mini');
  check((await art.locator('#strut-pause-mini').getAttribute('aria-label')) === 'Pause motion', 'and plays it again');
  await art.click('#strut-next');
  await art.click('#strut-next');
  check((await shown('#strut-rotate')) && (await shown('#strut-width-edge')), 'from step 3, Rotate and Strut width sliders on the 3D view');
  await art.waitForFunction(() => !document.getElementById('strut-status')?.textContent, null, { timeout: 30000 }).catch(() => {});
  const artImg0 = await art.locator('#strut-image').screenshot();
  const artComputes = await art.evaluate(() => document.getElementById('strut-views').dataset.computes);
  await art.locator('#strut-rotate').fill('-45');
  check(
    (await art.locator('#one-strut-angle').inputValue()) === '135' && !artImg0.equals(await art.locator('#strut-image').screenshot()) &&
      (await art.evaluate(() => document.getElementById('strut-views').dataset.computes)) === artComputes,
    'Rotate turns the strut and its spike, without a recompute',
  );
  await art.locator('#strut-width-edge').fill('20');
  check((await art.locator('#one-strut-width').inputValue()) === '20', 'the article’s Strut width slider sets the width');
  check((await art.locator('.af-placeholder').count()) === 0, 'every photo is in place (no placeholders)');
  await art.evaluate(() => Promise.all([...document.querySelectorAll('#panel-article img')].map((i) => { i.loading = 'eager'; return i.decode().catch(() => {}); })));
  check(
    await art.evaluate(() => [...document.querySelectorAll('#panel-article img')].every((i) => i.naturalWidth > 0)) && (await art.locator('#panel-article img').count()) === 7,
    'the article’s 7 photos load',
  );

  const build = art.locator('[data-figure=build-struts]');
  await build.scrollIntoViewIfNeeded();
  const buildReadout = () => build.locator('.af-readout').textContent();
  const addStrut = build.locator('button', { hasText: 'Add strut' });
  check(/^Roman: 1 of 6 struts · 2 spikes$/.test(await buildReadout()), 'the strut figure opens on Roman with one strut (no autoplay)');
  check(
    await art.evaluate(() => {
      const fig = document.querySelector('[data-figure=build-struts]').closest('figure');
      const title = fig.querySelector('.af-figure-title');
      return !!title && !!(title.compareDocumentPosition(fig.querySelector('.af-pair')) & Node.DOCUMENT_POSITION_FOLLOWING);
    }),
    'its title and controls are above the pictures',
  );
  for (let i = 0; i < 5; i++) await addStrut.click();
  check(/^Roman: 6 of 6 struts · 12 spikes$/.test(await buildReadout()) && (await addStrut.isDisabled()), 'Add strut five times: Roman’s six struts make 12 spikes, and Add is done');
  check(
    (await build.locator('.af-handle').count()) === 6 &&
      (await build.evaluate((r) => [...r.querySelectorAll('.af-grab')].map((g) => getComputedStyle(g).touchAction)).then((t) => t.length === 6 && t.every((v) => v === 'none'))),
    'each strut has a handle, with a grab target that stops a finger scrolling the page',
  );
  // Drag strut 1 round the centre until it is nearly parallel to strut 2: it snaps, and their spikes overlap.
  await build.locator('svg.af-pupil').scrollIntoViewIfNeeded();
  const pupilInfo = await build.evaluate((r) => {
    const svg = r.querySelector('svg.af-pupil');
    const b = svg.getBoundingClientRect();
    return { x: b.x, y: b.y, w: b.width, h: b.height, lines: [...svg.querySelectorAll('line.af-vane')].map((l) => ['x1', 'y1', 'x2', 'y2', 'data-angle'].map((a) => Number(l.getAttribute(a)))) };
  });
  const toPx = (x, y) => [pupilInfo.x + ((x + 1.12) / 2.24) * pupilInfo.w, pupilInfo.y + ((1.12 - y) / 2.24) * pupilInfo.h];
  const [x1, y1, x2, y2, a1] = pupilInfo.lines[0];
  const a2 = pupilInfo.lines[1][4];
  const mid = [(x1 + x2) / 2, (y1 + y2) / 2];
  const rad = Math.hypot(...mid);
  const from = Math.atan2(mid[1], mid[0]);
  let turnBy = (((a2 - a1) % 180) + 180) % 180;
  if (turnBy > 90) turnBy -= 180;
  turnBy += 1.5; // short of exact: the snap does the rest
  await art.mouse.move(...toPx(...mid));
  await art.mouse.down();
  for (let s = 1; s <= 10; s++) {
    const a = from + ((turnBy * s) / 10) * (Math.PI / 180);
    await art.mouse.move(...toPx(rad * Math.cos(a), rad * Math.sin(a)));
  }
  await art.mouse.up();
  const resetBtn = build.locator('button', { hasText: 'Reset positions' });
  check(
    /^Roman: 6 of 6 struts · 10 spikes$/.test(await buildReadout()) && /parallel to strut 2/.test(await build.locator('.af-note').textContent()) && (await resetBtn.isVisible()),
    'dragging a Roman strut parallel to another snaps it there: 10 spikes, and a Reset button',
  );
  await resetBtn.click();
  check(/^Roman: 6 of 6 struts · 12 spikes$/.test(await buildReadout()) && !(await resetBtn.isVisible()), 'Reset puts the struts back: 12 spikes');
  await art.waitForFunction(() => !document.querySelector('[data-figure=build-struts] .af-star-status')?.textContent, null, { timeout: 30000 }).catch(() => {});
  check((await build.locator('.af-star-status').textContent()) === '', 'the Roman star is computed');
  await build.locator('button', { hasText: 'Hubble' }).click();
  check(/^Hubble: 1 of 4 struts · 2 spikes$/.test(await buildReadout()), 'the Hubble button shows Hubble, from one strut');
  await addStrut.click();
  await addStrut.click();
  check(/^Hubble: 3 of 4 struts · 4 spikes$/.test(await buildReadout()) && /parallel to strut 1/.test(await build.locator('.af-note').textContent()), 'Hubble’s third strut is parallel to its first: still 4 spikes');
  await build.locator('button', { hasText: 'Roman' }).click();
  check(/^Roman: 6 of 6 struts · 12 spikes$/.test(await buildReadout()), 'back on Roman, its six struts are as they were');

  const mirrors = art.locator('[data-figure=mirrors]');
  await mirrors.scrollIntoViewIfNeeded();
  check((await mirrors.locator('.af-readout').textContent()) === 'No spikes', 'the mirror figure opens on the circle (no spikes)');
  check((await mirrors.locator('button').allTextContents()).join('|') === 'Circle|Square|Hexagon|JWST|One wavelength|Many wavelengths', 'it offers four shapes and two kinds of light');
  await mirrors.locator('button', { hasText: 'Square' }).click();
  check((await mirrors.locator('.af-readout').textContent()) === '4 spikes', 'a square mirror makes 4 spikes');
  await mirrors.locator('button', { hasText: 'JWST' }).click();
  check((await mirrors.locator('.af-readout').textContent()) === '6 spikes', 'JWST’s mirror makes 6');

  const irisFig = art.locator('[data-figure=iris]');
  await irisFig.scrollIntoViewIfNeeded();
  check(/f\/1\.80 · 12 spikes/.test(await irisFig.locator('.af-readout').textContent()), 'the iPhone iris figure opens at f/1.8 with 12 spikes');
  check((await irisFig.locator('.af-handle').count()) === 6, 'each of the iris’s six blades has a grab handle');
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

console.log(`screenshots: ${['page', 'camera', 'lens', 'diffraction', 'strut', 'roman', 'springs', 'article'].map((n) => join(outDir, `${n}.png`)).join(', ')}`);
if (failures.length) {
  console.error(`${failures.length} check(s) failed`);
  process.exit(1);
}
