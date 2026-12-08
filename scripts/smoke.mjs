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
// work, a bare square mirror 4, a bare circle 0 and Keck 6.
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
  await page.goto('http://localhost:4179/');
  await page.evaluate(() => document.querySelector('.controls')?.scrollIntoView({ block: 'start' }));
  const count = () => page.textContent('#spike-count');

  check((await count()) === '4', 'Hubble preset shows 4 spikes');
  await page.waitForFunction(() => /Exposure: [\d,]{9,}/.test(document.querySelector('#photon-counter')?.textContent ?? ''), null, { timeout: 15000 }).catch(() => {});
  check(/Exposure: [\d,]{9,}/.test(await page.textContent('#photon-counter')), 'exposure passes a million photons');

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
  check(errors.length === 0, `no console or page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}

console.log(`screenshot: ${join(outDir, 'page.png')}`);
if (failures.length) {
  console.error(`${failures.length} check(s) failed`);
  process.exit(1);
}
