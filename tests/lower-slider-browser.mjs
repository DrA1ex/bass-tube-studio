// Run against the same static build and WebGL path as the main browser smoke test.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, mkdtemp, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium, devices} from 'playwright';

const port = process.env.TEST_PORT || '5190';
const url = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['scripts/serve.mjs', 'dist'], {
 env: {...process.env, PORT: port}, stdio: ['ignore', 'pipe', 'inherit']
});
const base = {note: 'C2', count: 7, layout: 'dense', sliderSteps: 1};
const project = params => JSON.stringify({version: 1, params});
const timeout = 90000;
let browser;

try {
 await Promise.race([
  once(server.stdout, 'data'),
  once(server, 'exit').then(code => { throw Error(`Static server exited (${code})`); }),
  new Promise((_, reject) => setTimeout(() => reject(Error('Static server timeout')), 5000))
 ]);
 browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {}),
  args: ['--enable-unsafe-swiftshader']
 });
 const errors = [];
 const page = await browser.newPage({acceptDownloads: true, viewport: {width: 1440, height: 1000}});
 page.on('pageerror', error => errors.push(error.message));
 page.setDefaultTimeout(timeout);
 const l = selector => page.locator(selector);
 const step = index => l(`.wizard-tab[data-stage="${index}"]`).click();
 const ready = async p => {
  const status = p.locator('#status:is([data-state="ready"], [data-state="error"])');
  await status.waitFor({state: 'attached'});
  assert.equal(await status.textContent(), 'Ready', (await p.locator('#error').textContent()) || 'WebGL 2 must render');
 };
 const openOptions = () => step('notes');
 const chooseRange = async value => {
  const field = l('#field-sliderSteps');
  await field.fill(String(value));
  await field.press('Tab');
 };
 const openAdjustment = async () => {
  await l('#adjust').click();
  await l('#adjust-status').filter({hasText: /Found \d+|No workable fit|No match/}).waitFor();
 };
 const reportMetric = name => l('#report .data-row').filter({hasText: name}).locator('b').textContent();
 const exported = async (target, suffix) => {
  const [file] = await Promise.all([page.waitForEvent('download', {timeout}), l(target).click()]);
  assert.ok(file.suggestedFilename().endsWith(suffix), file.suggestedFilename());
  assert.equal(await file.failure(), null);
  return readFile(await file.path());
 };
 const load = async (name, buffer) => {
  await l('#file').setInputFiles({name, mimeType: 'application/json', buffer: Buffer.from(buffer)});
  await page.getByText(`Project loaded: ${name}`, {exact: true}).waitFor();
  await ready(page);
 };
 const sliderFrequency = p => p.locator('#slide-frequency').textContent().then(value => Number(value.match(/([\d.]+) Hz/)[1]));
 const readSTL = bytes => {
  const faces = bytes.readUInt32LE(80);
  assert.ok(faces > 1000);
  assert.equal(bytes.length, 84 + 50 * faces);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < faces; i++) {
   for (let vertex = 0; vertex < 3; vertex++) {
    for (let axis = 0; axis < 3; axis++) {
     const value = bytes.readFloatLE(84 + 50 * i + 12 + 12 * vertex + 4 * axis);
     lo[axis] = Math.min(lo[axis], value);
     hi[axis] = Math.max(hi[axis], value);
    }
   }
  }
  assert.ok(Math.abs(lo[2]) < 0.4, `Print starts at Z=${lo[2]}`);
  return {faces, size: hi.map((value, axis) => value - lo[axis])};
 };

 await page.goto(url);
 await ready(page);
 await openOptions();
 await l('#instrument-mode').selectOption('slider');
 await ready(page);
 assert.equal(await l('#slider-kind').inputValue(), 'end');
 assert.match(await l('#slider-print-help').innerText(), /body and insert print separately/i);
 for (const [kind, label] of [['u', /U · 1 lower bend/], ['uu', /UU · 2 lower bends/]]) {
  await l('#slider-kind').selectOption(kind);
  await chooseRange(2);
  await ready(page);
  assert.match(await l('#view-slider-position').innerText(), label);
  assert.equal(await l('#field-sliderSteps').inputValue(), '2');
 }
 await l('#slider-kind').selectOption('end');
 await chooseRange(6);
 await l('#status[data-state="error"]').waitFor();
 assert.match(await l('#error').textContent(), /telescoping outlet.+U-auto/i);
 assert.ok(await l('#export-stl').isDisabled());
 await openAdjustment();
 assert.match(await l('#adjust-status').innerText(), /No workable fit within 150 × 150 × 250 mm/);
 assert.match(await l('#adjust-description').innerText(), /C2 · Extending end · 6 semitones/);
 assert.ok(await l('#adjust-apply').isDisabled());
 assert.equal(await l('#adjust-results .adjust-option').count(), 0);
 await l('#adjust-close').click();
 await l('#slider-kind').selectOption('uauto');
 await ready(page);
 assert.equal(await l('#field-sliderSteps').inputValue(), '6');
 assert.match(await l('#view-slider-position').innerText(), /U-auto · 3 lower bends/);
 assert.match(await l('#slider-print-help').innerText(), /body and lower-bend assembly print separately/i);
 assert.equal(await reportMetric('Printer build volume XYZ'), '150 × 150 × 250 mm');
 assert.ok(parseFloat(await reportMetric('Assembled height at full travel')) > 250);

 await chooseRange(2);
 await l('#slider-kind').selectOption('end');
 await ready(page);
 assert.equal(await l('#field-sliderSteps').inputValue(), '2');
 assert.equal(await reportMetric('Printer build volume XYZ'), '150 × 150 × 250 mm');
 assert.match(await reportMetric('Calculated insert dimensions XYZ'), /^19\.50 × 19\.50 × /);

 await load('locked-end.json', project({...base, sliderKind: 'end', symmetric: true}));
 await openOptions();
 await chooseRange(2);
 await l('#status[data-state="error"]').waitFor();
 await openAdjustment();
 const unlocked = l('#adjust-results .adjust-option').filter({hasText: /Symmetric bends · Yes → No/}).first();
 assert.match(await unlocked.innerText(), /Extending end · 2 semitones.*Body[\s\S]*insert/s);
 await unlocked.locator('input').check();
 await l('#adjust-apply').click();
 await ready(page);
 assert.equal(await l('#slider-kind').inputValue(), 'end');
 assert.equal(await l('#field-sliderSteps').inputValue(), '2');
 assert.equal(await reportMetric('Printer build volume XYZ'), '150 × 150 × 250 mm');

 await load('larger-bed-end.json', project({
  ...base, sliderKind: 'end', sliderSteps: 2, layout: 'square', count: 5, symmetric: true,
  width: 180, depth: 160, height: 310
 }));
 assert.equal(await reportMetric('Printer build volume XYZ'), '180 × 160 × 310 mm');

 await load('u.json', project({...base, sliderKind: 'u', sliderPairs: 1, sliderClearance: 0.4}));
 await openOptions();
 assert.equal(await l('#slider-kind').inputValue(), 'u');
 assert.equal(await l('#field-sliderPairs').inputValue(), '1');
 assert.match(await l('#view-slider-position').innerText(), /U · 1 lower bend/);
 assert.match(await l('#view-slider-position').innerText(), /0\.40 mm/);
 const range = l('#view-slider-position #slide-travel');
 const home = await l('#view').screenshot();
 const high = await sliderFrequency(page);
 const max = await range.getAttribute('max');
 assert.ok(Number(max) > 0);
 await range.fill(max);
 assert.ok(await sliderFrequency(page) < high);
 assert.notDeepEqual(await l('#view').screenshot(), home);
 await range.fill('0');
 assert.equal(await sliderFrequency(page), high);
 assert.deepEqual(await l('#view').screenshot(), home);
 await range.fill(max);

 await step('sound');
 await l('#sound-tab-postprint').click();
 await l('#print-check > summary').click();
 await l('#print-check-freeze').click();
 const forecast = JSON.parse((await exported('#print-check-save', '.json')).toString());
 assert.ok(Math.abs(forecast.forecast.travel - Number(max)) < 0.01);
 assert.equal(forecast.forecast.geometry.slider.kind, 'u');

 await l('#hold-note').click();
 await l('#playback-status').filter({hasText: 'Holding B1'}).waitFor();
 await range.fill('0');
 await l('#playback-status').filter({hasText: 'Holding C2'}).waitFor();
 await load('uu.json', project({...base, sliderKind: 'uu'}));
 assert.equal(await l('#hold-note').getAttribute('aria-pressed'), 'false');
 assert.match(await l('#view-slider-position').innerText(), /UU · 2 lower bends/);
 assert.equal(await range.inputValue(), '0');
 await openOptions();
 assert.ok(await l('#field-sliderPairs').isHidden());
 await l('#slider-kind').selectOption('uauto');
 await ready(page);
 assert.match(await l('#view-slider-position').innerText(), /U-auto · 3 lower bends/);
 await step('holes');
 assert.ok(await l('#field-holeCount').isHidden());
 assert.ok(await page.getByText('Slider mode is on', {exact: true}).isVisible());
 await page.getByRole('button', {name: 'Choose a mode'}).click();
 await l('#instrument-mode').selectOption('melody');
 await ready(page);
 await step('holes');
 assert.ok(await l('#field-holeCount').isVisible());
 await l('#field-holeCount').fill('1');
 await ready(page);
 await openOptions();
 await l('#instrument-mode').selectOption('slider');
 await ready(page);
 assert.match(await l('#view-slider-position').innerText(), /U-auto · 3 lower bends/);
 await l('#file').setInputFiles({
  name: 'unsupported.json', mimeType: 'application/json',
  buffer: Buffer.from(project({...base, holeCount: 1}))
 });
 await l('#error').filter({hasText: /tone holes|drone/i}).waitFor();
 assert.ok(await range.isEnabled());

 const saved = await exported('#save-project', '.json');
 assert.equal(JSON.parse(saved).params.sliderKind, 'uauto');
 await page.reload();
 await ready(page);
 await openOptions();
 assert.equal(await l('#slider-kind').inputValue(), 'uauto');
 assert.match(await l('#view-slider-position').innerText(), /U-auto · 3 lower bends/);
 const screenshots = process.env.SLIDER_SCREENSHOTS ?? await mkdtemp(join(tmpdir(), 'bass-tube-lower-slider-'));
 await mkdir(screenshots, {recursive: true});

 await step('review');
 await l('#review-tab-export').click();
 assert.match(await l('#slider-export-help').innerText(), /Download both STL files/);
 await l('#quality').selectOption('0.4');
 const body = readSTL(await exported('#export-stl', '-u-auto-body.stl'));
 const moving = readSTL(await exported('#export-slider', '-u-auto-slider.stl'));
 assert.ok(body.size[2] > moving.size[2]);
 assert.notEqual(body.faces, moving.faces);
 const passport = JSON.parse((await exported('#export-passport', '.json')).toString());
 assert.equal(passport.slider.pairs, 3);
 assert.ok(passport.slider.clearance > 0 && passport.slider.axialClearance > 0);

 await load('classic.json', project(base));
 assert.ok(await l('#view-slider-position').isHidden());
 await step('sound');
 assert.ok(await l('#slider-position #slide-travel').isVisible());
 const endHome = await l('#pitch .pitch-hz').textContent();
 await l('#slide-travel').fill(await l('#slide-travel').getAttribute('max'));
 assert.notEqual(await l('#pitch .pitch-hz').textContent(), endHome);
 await step('review');
 await l('#review-tab-export').click();
 assert.equal(await l('#export-slider').textContent(), 'Insert STL');
 assert.match(await l('#slider-export-help').innerText(), /both STL files.*insert flange-down/);
 readSTL(await exported('#export-slider', '-slider.stl'));
 await load('classic-resolved.json', project({note: 'C3', sliderSteps: 2, placementResolved: true, resolvedCount: 3}));
 await openOptions();
 await l('#slider-kind').selectOption('uu');
 await ready(page);
 assert.match(await l('#view-slider-position').innerText(), /UU · 2 lower bends/);
 assert.match(await l('#metrics').innerText(), /STRAIGHTS\s+5\s*pcs/i);

 await load('rectangular-bed.json', project({
  ...base, layout: 'hex', sliderKind: 'u', sliderSteps: 2, width: 62, depth: 68, height: 250
 }));
 assert.match(await reportMetric('Calculated body dimensions XYZ'), /^61\.1 × 67\.5 × /);
 assert.match(await reportMetric('Calculated assembly dimensions XYZ'), /^19\.60 × 43\.56 × /);
 await step('layout');
 const depth = l('#field-depth');
 await depth.fill('65');
 await depth.press('Tab');
 await l('#status[data-state="error"]').waitFor();
 assert.match(await l('#error').textContent(), /body.+(?:X|bed|dimensions)/i);
 await openAdjustment();
 const square = l('#adjust-results .adjust-option').filter({hasText: /Layout type.*→ Square/}).first();
 assert.match(await square.innerText(), /U · 2 semitones.*Body 61\.1 × 61\.1/s);
 await square.locator('input').check();
 await l('#adjust-apply').click();
 await ready(page);
 assert.equal(await l('#layout').inputValue(), 'square');
 assert.equal(await depth.inputValue(), '65');
 assert.equal(await reportMetric('Printer build volume XYZ'), '62 × 65 × 250 mm');

 await load('restored.json', saved);
 assert.match(await l('#view-slider-position').innerText(), /U-auto · 3 lower bends/);
 await l('#examples').selectOption('C2-U-auto-6.json');
 await page.getByText('Project loaded: C2 · U-auto (6 semitones)', {exact: true}).waitFor();
 await ready(page);
 assert.match(await l('#view-slider-position').innerText(), /U-auto · 3 lower bends/);
 await step('review');
 await l('#review-tab-export').click();
 assert.ok(parseFloat(await reportMetric('Assembled height at full travel')) > 250);
 for (const part of [await exported('#export-stl', '-u-auto-body.stl'), await exported('#export-slider', '-u-auto-slider.stl')]) {
  assert.ok(readSTL(part).size.every((value, axis) => value <= [150, 150, 250][axis]));
 }
 await openOptions();
 await l('#slider-kind').scrollIntoViewIfNeeded();
 await l('#grid').click();
 const closeToast = l('#toast .toast-close');
 if (await closeToast.isVisible()) await closeToast.click();
 await range.fill(await range.getAttribute('max'));
 await page.screenshot({path: join(screenshots, 'desktop.png')});

 const mobile = await browser.newPage({...devices['iPhone 13'], defaultBrowserType: 'chromium'});
 mobile.on('pageerror', error => errors.push(error.message));
 mobile.setDefaultTimeout(timeout);
 const example = await readFile('examples/C2-U-auto-6.json', 'utf8');
 await mobile.addInitScript(project => localStorage.setItem('bass-tube-studio-v1', project), example);
 await mobile.goto(url);
 await ready(mobile);
 await mobile.getByRole('tab', {name: '3D model'}).tap();
 await mobile.locator('#grid').tap();
 const mobileRange = mobile.locator('#view-slider-position #slide-travel');
 assert.ok(await mobileRange.isVisible());
 const touchHigh = await sliderFrequency(mobile);
 const box = await mobileRange.boundingBox();
 await mobileRange.tap({position: {x: box.width * 0.8, y: box.height / 2}});
 assert.ok(await sliderFrequency(mobile) < touchHigh);
 assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
 await mobile.screenshot({path: join(screenshots, 'mobile.png')});

 assert.deepEqual(errors, []);
 console.log(`U, UU, U-auto, legacy slider, motion, hold, forecast, separate STL, persistence, errors and mobile passed. Screenshots: ${screenshots}`);
} finally {
 await browser?.close();
 server.kill();
}
