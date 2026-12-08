// Focused browser check: node tests/print-check-browser.mjs
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {wav} from '../src/audio.js';

const port = process.env.TEST_PORT || '5198';
const url = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['scripts/serve.mjs', process.env.TEST_ROOT || '.'], {
 env: {...process.env, PORT: port}, stdio: ['ignore', 'pipe', 'inherit']
});
const frequencies = [60.93, 65.81, 71.69, 83.50, 90.47, 93.66];
const ready = (page, notes) => page.waitForFunction(count =>
 document.querySelector('#status').dataset.state === 'ready' &&
 (count == null || document.querySelectorAll('#fingerings button[data-note-id]').length === count),
 notes, {timeout: 90000});
const openCheck = async (page, step = 'sound') => {
 await page.locator(`.wizard-tab[data-stage="${step}"]`).click();
 if (step === 'sound') await page.locator('#sound-tab-postprint').click();
 const check = page.locator('#print-check');
 if (await check.getAttribute('open') === null) await check.locator(':scope > summary').click();
 return check;
};

const checkTransferDestination = async page => {
 assert.equal(await page.locator('#profile-fit-frequencies').isChecked(), true);
 assert.equal((await page.locator('#tuning-measured').inputValue()).split('\n').length, frequencies.length);
 const title = page.locator('#hole-tuning-title');
 assert.equal(await title.evaluate(node => document.activeElement === node), true);
 await title.evaluate(node => {
  const {left, top, width, height} = node.getBoundingClientRect();
  const center = document.elementFromPoint(left + width / 2, top + height / 2);
  if (!node.contains(center)) throw Error('A fixed panel covers the destination heading.');
 });
};

function sampleScale() {
 const rate = 16000, gap = 4000, length = 9600;
 const samples = new Float32Array(gap + frequencies.length * (length + gap));
 let seed = 1234567;
 frequencies.forEach((value, note) => {
  const start = gap + note * (length + gap);
  for (let i = 0; i < length; i++) {
   const phase = 2 * Math.PI * value * i / rate;
   const envelope = Math.min(1, i / 320, (length - i) / 320);
   seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
   const noise = 0.004 * (seed / 2147483648 - 1);
   samples[start + i] = 0.075 * envelope * (
    0.06 * Math.sin(phase) + Math.sin(2 * phase) + 0.55 * Math.sin(3 * phase) + 0.25 * Math.sin(4 * phase)
   ) + noise;
  }
 });
 return {name: 'controlled-scale.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav(samples, rate))};
}

let browser;
try {
 await Promise.race([once(server.stdout, 'data'), new Promise((_, reject) => setTimeout(() => reject(Error('Static server timeout')), 5000))]);
 browser = await chromium.launch({args: ['--enable-unsafe-swiftshader']});
 const page = await browser.newPage({locale: 'en-US', viewport: {width: 1440, height: 900}});
 const errors = [];
 page.on('pageerror', error => { console.error(error); errors.push(error.message); });
 await page.goto(url);
 await page.locator('#file').setInputFiles('examples/PE-acoustic-analogue.json');
 await ready(page, 6);
 const check = await openCheck(page);
 const warning = page.locator('#pitch-forecast-warning');
 await page.locator('#audio-model-simple').scrollIntoViewIfNeeded();
 assert.match(await warning.innerText(), /Check the pitches after printing/);
 const dimensions = await warning.boundingBox();
 await page.locator('#audio-model-simple').click();
 assert.deepEqual(await warning.boundingBox(), dimensions, 'The warning must not move when changing the sound model');
 await page.locator('#audio-model-physical').click();
 const forecastConditions = 'Body A · 100% scale · PE film';
 const firstTakeConditions = 'Body A · take 1';
 const secondTakeConditions = 'Body A · take 2';
 await check.locator('#print-check-forecast-conditions').fill(forecastConditions);
 await check.locator('#print-check-freeze').click();
 assert.match(await check.locator('#print-check-source').innerText(), /Physical model/);
 assert.ok((await check.locator('#print-check-source').innerText()).includes(forecastConditions));
 await page.waitForFunction(() => document.querySelector('#print-check-match').textContent.includes('match the current project'));
 const notes = check.locator('.print-check-notes tbody tr');
 assert.equal(await notes.count(), 6);
 assert.equal(await check.locator('#print-check-to-tuning').isVisible(), false);
 const forecast = await notes.locator('td:first-of-type').allTextContents();
 const manual = check.locator('#print-check-hz');
 const add = check.locator('#print-check-add');
 await check.locator('.print-check-input > summary').click();
 await manual.fill('63\n68');
 await add.click();
 assert.equal(await check.locator('#print-check-input-status').getAttribute('data-error'), 'true');
 await manual.fill(frequencies.join('\n').replaceAll('.', ','));
 await check.locator('#print-check-conditions').fill(firstTakeConditions);
 await add.click();
 assert.match(await check.locator('.print-check-summary').innerText(), /Interval error from closed fingering/);
 assert.doesNotMatch(await check.locator('.print-check-summary').innerText(), /spread/i);
 assert.match((await notes.locator('td:nth-of-type(3)').allTextContents()).join(' '), /[+−-]/);
 assert.equal(await check.locator('#print-check-to-tuning').isVisible(), true);

 await check.locator('.print-check-recording > summary').click();
 const recording = check.locator('#print-check-recording');
 await recording.locator('input[type=file]').setInputFiles(sampleScale());
 await recording.getByRole('button', {name: 'Analyze'}).click();
 await recording.getByRole('button', {name: 'Use frequencies'}).click();
 const analyzed = (await manual.inputValue()).split('\n').map(Number);
 assert.equal(analyzed.length, frequencies.length);
 analyzed.forEach((value, i) => assert.ok(Math.abs(value - frequencies[i]) < 0.3));
 await check.locator('#print-check-conditions').fill(secondTakeConditions);
 await add.click();
 await check.locator('.print-check-recording > summary').click();
 assert.match(await check.locator('.print-check-summary').innerText(), /Measurement spread/);
 await check.locator('#print-check-takes > summary').click();
 await check.getByRole('button', {name: 'Delete measurement 2'}).click();
 assert.equal(await check.locator('#print-check-takes li').count(), 1);
 await check.locator('#print-check-undo').click();
 assert.equal(await check.locator('#print-check-takes li').count(), 2);
 await check.locator('#print-check-to-tuning').click();
 await checkTransferDestination(page);
 const tuning = page.locator('#physical-tuning');
 await tuning.locator('summary').click();
 assert.equal(await tuning.evaluate(node => node.open), false);

 await page.locator('#sound-tab-lab').click();
 await page.locator('#acoustic-bend-3d').check();
 const sources = page.locator('#radiators');
 await sources.locator('summary').click();
 assert.equal(await sources.evaluate(node => node.open), false);
 await page.locator('#sound-tab-postprint').click();
 assert.equal(await tuning.evaluate(node => node.open), false);
 assert.match(await check.locator('#print-check-match').innerText(), /profile/);
 assert.equal(await check.locator('#print-check-to-tuning').isEnabled(), true);
 assert.deepEqual(await notes.locator('td:first-of-type').allTextContents(), forecast);
 await page.locator('#sound-tab-lab').click();
 assert.equal(await sources.evaluate(node => node.open), false);
 await openCheck(page, 'review');
 await check.locator('#print-check-to-tuning').click();
 await checkTransferDestination(page);
 assert.equal(await tuning.evaluate(node => node.open), true);
 await openCheck(page, 'review');
 assert.equal(await warning.isVisible(), true);
 assert.equal(await check.locator('#print-check-takes li').count(), 2);
 const [download] = await Promise.all([page.waitForEvent('download'), check.locator('#print-check-save').click()]);
 const buffer = await readFile(await download.path());
 const exported = JSON.parse(buffer);
 assert.equal(exported.forecast.rows.length, 6);
 assert.equal(exported.takes.length, 2);
 assert.equal(exported.forecast.conditions, forecastConditions);
 assert.deepEqual(exported.takes.map(take => take.conditions), [firstTakeConditions, secondTakeConditions]);

 await page.reload();
 await ready(page);
 await openCheck(page, 'review');
 assert.equal(await check.locator('#print-check-takes li').count(), 2);
 assert.equal(await check.locator('#print-check-forecast-conditions').inputValue(), forecastConditions);
 assert.deepEqual(await notes.locator('td:first-of-type').allTextContents(), forecast);
 await page.setViewportSize({width: 390, height: 844});
 assert.equal(await check.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
 assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
 if (process.env.PRINT_CHECK_SCREENSHOT) await check.screenshot({path: process.env.PRINT_CHECK_SCREENSHOT});

 const other = await browser.newPage({locale: 'en-US'});
 other.on('pageerror', error => errors.push(error.message));
 await other.goto(url);
 await ready(other);
 const otherCheck = await openCheck(other, 'review');
 await otherCheck.locator('#print-check-file').setInputFiles({name: 'print-check.json', mimeType: 'application/json', buffer});
 await other.waitForFunction(() => document.querySelector('#print-check-match').dataset.mismatch === 'true');
 assert.match(await otherCheck.locator('#print-check-match').innerText(), /geometry/);
 assert.deepEqual(await otherCheck.locator('.print-check-notes tbody td:first-of-type').allTextContents(), forecast);
 for (const [file, count] of [['C1-19-4.json', 5], ['PE-original-cad.json', 6]]) {
  await other.locator('#file').setInputFiles(`examples/${file}`);
  await ready(other, count);
  assert.match(await otherCheck.locator('#print-check-match').innerText(), /geometry/);
  assert.equal(await otherCheck.locator('#print-check-to-tuning').isVisible(), true);
  assert.equal(await otherCheck.locator('#print-check-to-tuning').isDisabled(), true);
  assert.match(await otherCheck.locator('#print-check-transfer-help').innerText(), /Open the project/);
 }
 await otherCheck.locator('#print-check-file').setInputFiles({name: 'wrong.json', mimeType: 'application/json', buffer: Buffer.from('{}')});
 await other.waitForFunction(() => document.querySelector('#print-check-status').dataset.error === 'true');
 assert.equal(await otherCheck.locator('#print-check-takes li').count(), 2);
 assert.deepEqual(errors, []);
 console.log('Print check browser workflow passed');
} finally {
 await browser?.close();
 server.kill();
}
