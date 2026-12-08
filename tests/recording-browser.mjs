// Optional production-build check: node tests/recording-browser.mjs
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chromium} from 'playwright';
import {referenceHz} from '../src/reference-profile.js';

const port = process.env.TEST_PORT || '5194';
const recordingFile = process.env.TEST_RECORDING_FILE || 'out/acoustic-check/record.wav';
const server = spawn(process.execPath, ['scripts/serve.mjs', 'dist'], {
 env: {...process.env, PORT: port}, stdio: ['ignore', 'pipe', 'inherit']
});
let browser;
try {
 await Promise.race([once(server.stdout, 'data'), new Promise((_, reject) => setTimeout(() => reject(Error('Static server timeout')), 5000))]);
 browser = await chromium.launch({args: ['--enable-unsafe-swiftshader']});
 const page = await browser.newPage({locale: 'en-US'});
 const errors = [];
 page.on('pageerror', error => errors.push(error.message));
 await page.goto(`http://127.0.0.1:${port}`);
 await page.locator('#file').setInputFiles('examples/PE-acoustic-analogue.json');
 await page.waitForFunction(() => document.getElementById('status').dataset.state === 'ready', {}, {timeout: 90000});
 await page.locator('.wizard-tab[data-stage="sound"]').click();
 await page.locator('#sound-tab-postprint').click();
 assert.equal(await page.locator('#physical-tuning').isVisible(), true);
 assert.equal(await page.locator('#physical-tuning').evaluate(node => node.open), true);
 const recording = page.locator('#recording-import');
 const fit = page.locator('#profile-fit');
 const recordedSource = fit.locator('#profile-fit-recording');
 const manualSource = fit.locator('#profile-fit-frequencies');
 const fitPitch = fit.getByRole('checkbox', {name: 'Fit pitch too'});
 const calculate = fit.getByRole('button', {name: 'Fit profile'});
 const fitStatus = fit.getByRole('status').last();
 const measured = page.locator('#tuning-measured');
 assert.equal(await recordedSource.isChecked(), true);
 assert.equal(await recording.isVisible(), true);
 assert.equal(await measured.isVisible(), false);
 await calculate.click();
 assert.match(await fitStatus.innerText(), /Analyze the recording/);
 await recording.locator('input[type="file"]').setInputFiles(recordingFile);
 await recording.getByRole('button', {name: 'Analyze'}).click();
 await page.waitForFunction(() => document.querySelectorAll('#recording-import .recording-table tbody tr').length === 6);
 assert.equal(await recording.getByRole('button', {name:'Use frequencies'}).count(), 0);
 assert.equal(await measured.inputValue(), '', 'Recording analysis must preserve the separate manual draft');
 await page.setViewportSize({width: 390, height: 844});
 assert.equal(await fit.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
 assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
 await page.setViewportSize({width: 1280, height: 720});
 const inputs = recording.locator('.recording-table input[type="number"]');
 for (let i = 0; i < referenceHz.length; i++) {
  assert.ok(Math.abs(Number(await inputs.nth(i).inputValue()) - referenceHz[i]) < 0.3);
 }
 await recording.getByRole('button', {name: 'Compare recording and model with 0 holes open'}).click();
 await page.waitForFunction(()=>document.querySelector('#playback-status').textContent.includes('Model at the measured frequency'));
 await page.locator('#stop').click();
 const pitch = await page.locator('#sounding-pitch').innerText();
 assert.equal(await fitPitch.isChecked(), false);
 await calculate.click();
 const accept = fit.getByRole('button', {name:'Apply profile'});
 await page.waitForFunction(()=>document.querySelector('.fit-results').children.length>0,null,{timeout:90000});
 assert.match(await fit.innerText(),/held-out notes/);
 await fit.getByText('Compare by note').click();
 assert.equal(await fit.locator('.fit-notes tbody tr').count(),6);
 assert.match(await fit.innerText(),/Worst note/);
 await accept.click();
 assert.equal(await page.locator('#sounding-pitch').innerText(),pitch);

 await manualSource.check();
 assert.equal(await recording.isVisible(), false);
 assert.equal(await fitPitch.isVisible(), false);
 const draft = '60,93\n—\n71,69\n—\n—\n—';
 await measured.fill(draft);
 await calculate.click();
 await page.waitForFunction(() => document.querySelector('.fit-results').textContent.includes('Average tuning error'));
 assert.doesNotMatch(await fit.locator('.fit-results').innerText(), /harmonic/);
 await recordedSource.check();
 assert.equal(await accept.isDisabled(), true, 'Switching source invalidates the proposal');
 assert.equal(await recording.isVisible(), true);
 assert.equal(await inputs.count(), 6);
 await manualSource.check();
 assert.equal(await measured.inputValue(), draft);
 await recordedSource.check();

 await recording.getByRole('button', {name: 'Move note 1 up'}).click();
 assert.ok(Math.abs(Number(await inputs.first().inputValue()) - referenceHz[1]) < 0.3);
 await recording.getByRole('button', {name: 'Move note 0 down'}).click();
 assert.ok(Math.abs(Number(await inputs.first().inputValue()) - referenceHz[0]) < 0.3);
 await recording.getByRole('button', {name: 'Delete note 5'}).click();
 await calculate.click();
 assert.match(await fitStatus.innerText(), /The number of segments must match/);
 await recording.getByRole('button', {name: 'Add row'}).click();
 await recording.locator('.recording-table input[type="number"]').last().fill(String(referenceHz[5]));
 await calculate.click();
 await page.waitForFunction(() => document.querySelectorAll('.fit-notes tbody tr').length === 5);
 await recording.locator('input[type="file"]').setInputFiles([]);
 assert.equal(await accept.isDisabled(), true);
 await calculate.click();
 assert.match(await fitStatus.innerText(), /Analyze the recording/);
 assert.equal(await measured.inputValue(), draft);

 // Exercise the reusable API independently of the app's tuning integration.
 await page.evaluate(async () => {
  const {mountRecordingUI} = await import('/src/recording-ui.js');
  const host = document.createElement('div');
  host.id = 'recording-api-test';
  document.body.append(host);
  let api;
  api = mountRecordingUI(host, {
   getCount: () => 6,
   onMeasurements: frequencies => { window.__recordingTransfer = {frequencies, spectra: api.getSpectra()}; }
  });
  window.__recordingApi = api;
 });
 const apiHost = page.locator('#recording-api-test');
 await apiHost.locator('input[type="file"]').setInputFiles(recordingFile);
 await apiHost.getByRole('button', {name: 'Analyze'}).click();
 await page.waitForFunction(() => document.querySelectorAll('#recording-api-test .recording-table tbody tr').length === 6);
 const before = await page.evaluate(() => ({
  transferred: window.__recordingApi.getSpectra(), rows: window.__recordingApi.getRows()
 }));
 assert.equal(before.transferred, null);
 assert.equal(before.rows[0].spectrum.length, 48);
 await apiHost.getByRole('button', {name: 'Use frequencies'}).click();
 const transferred = await page.evaluate(() => window.__recordingTransfer);
 assert.equal(transferred.frequencies.length, 6);
 assert.equal(transferred.spectra.length, 6);
 assert.equal(transferred.spectra[0].length, 48);
 await apiHost.getByRole('button', {name: 'Move note 1 up'}).click();
 assert.equal(await page.evaluate(() => window.__recordingApi.getSpectra()), null);
 await apiHost.getByRole('button', {name: 'Use frequencies'}).click();
 const reordered = await page.evaluate(() => window.__recordingTransfer);
 assert.ok(Math.abs(reordered.frequencies[0] - referenceHz[1]) < 0.3);
 assert.deepEqual(reordered.spectra[0], before.rows[1].spectrum);
 await apiHost.locator('.recording-table input[type="number"]').first().fill('61.2');
 const changed = await page.evaluate(() => ({
  transferred: window.__recordingApi.getSpectra(), spectrum: window.__recordingApi.getRows()[0].spectrum
 }));
 assert.equal(changed.transferred, null);
 assert.equal(changed.spectrum, null);
 await page.evaluate(() => window.__recordingApi.clear());
 assert.equal(await page.evaluate(() => window.__recordingApi.getSpectra()), null);
 assert.deepEqual(errors, []);
 console.log('Recording browser workflow passed');
} finally {
 await browser?.close();
 server.kill();
}
