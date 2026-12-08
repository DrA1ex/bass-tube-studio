// Optional production-build browser workflow check: node tests/calibration-browser.mjs
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {referenceProfile} from '../src/reference-profile.js';
import russianPanels from '../src/locales/ru-panels.js';

const port = process.env.TEST_PORT || '5192';
const legacyName = russianPanels[referenceProfile.name];
const server = spawn(process.execPath, ['scripts/serve.mjs', 'dist'], {
 env: {...process.env, PORT: port}, stdio: ['ignore', 'pipe', 'inherit']
});
let browser;
try {
 await Promise.race([once(server.stdout, 'data'), new Promise((_, reject) => setTimeout(() => reject(Error('Static server timeout')), 5000))]);
 browser = await chromium.launch({args: ['--enable-unsafe-swiftshader']});
 const page = await browser.newPage({locale: 'en-US', acceptDownloads: true});
 const errors = [];
 page.on('pageerror', error => errors.push(error.message));
 await page.goto(`http://127.0.0.1:${port}`);
 await page.locator('.wizard-tab[data-stage="sound"]').click();
 const panel = page.locator('#physical-calibration');
 assert.equal(await panel.isVisible(), true);
 const bend = page.locator('#acoustic-bend-3d');
 const bendStatus = page.locator('#acoustic-bend-status');
 await page.locator('#sound-tab-lab').click();
 assert.equal(await bend.isChecked(), false);
 assert.match(await bendStatus.innerText(), /Standard one-dimensional bore model/);
 await bend.check();
 await page.waitForFunction(() => /generated bend geometry/.test(document.querySelector('#acoustic-bend-status').textContent));
 await page.locator('#sound-tab-sound').click();
 const tension = panel.locator('input[aria-label^="Film tension"]');
 await panel.locator('.calibration-advanced > summary').click();
 await panel.locator('.profile-management summary').click();
 const feedback=panel.locator('input[aria-label^="Film feedback"]');
 await feedback.fill('0.5'); await feedback.press('Tab');
 await tension.fill('1.3'); await tension.press('Tab');
 await panel.locator('input[aria-label="Calibration profile name"]').fill(legacyName);
 await panel.getByRole('button', {name: 'Save'}).click();
 assert.ok(await panel.locator(`select option[value="${legacyName}"]`).count());

 await page.reload();
 await page.locator('.wizard-tab[data-stage="sound"]').click();
 assert.equal(await tension.inputValue(), '1.3');
 await page.locator('#sound-tab-lab').click();
 assert.equal(await bend.isChecked(), true);
 await page.locator('#sound-tab-sound').click();
 await panel.locator('.calibration-advanced > summary').click();
 await panel.locator('.profile-management summary').click();
 await tension.fill('0.8'); await tension.press('Tab');
 await panel.locator('select').selectOption(legacyName);
 await panel.getByRole('button', {name: 'Load'}).click();
 assert.equal(await tension.inputValue(), '1.3');

 const [download] = await Promise.all([
  page.waitForEvent('download'), panel.getByRole('button', {name: 'Export JSON'}).click()
 ]);
 const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
 assert.equal(exported.name, legacyName);
 assert.equal(exported.calibration.filmTension, 1.3);
 assert.equal(exported.calibration.feedback,.5);
 await tension.fill('0.8'); await tension.press('Tab');
 await panel.locator('input.calibration-import').setInputFiles({
  name: 'profile.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported))
 });
 await page.waitForFunction(() => document.querySelector('#physical-calibration input[aria-label^="Film tension"]').value === '1.3');
 assert.equal(await tension.inputValue(), '1.3');

 const loss = panel.locator('input[aria-label^="Bore losses"]');
 await loss.fill('2'); await loss.press('Tab');
 assert.equal(await page.locator('#field-lossScale').inputValue(), '2');
 const [projectDownload] = await Promise.all([
  page.waitForEvent('download'), page.locator('#save-project').click()
 ]);
 const project = JSON.parse(await readFile(await projectDownload.path(), 'utf8'));
 assert.equal(project.audio.calibration.filmTension, 1.3);
 assert.equal(project.audio.calibration.lossScale, 2);
 assert.equal(project.audio.calibration.bend3d, 1);
 assert.equal(project.audio.lossScale, 2);

 await panel.getByRole('button', {name: 'Reset', exact: true}).click();
 assert.equal(await tension.inputValue(), '1');
 assert.equal(await loss.inputValue(), '1');
 assert.equal(await page.locator('#field-lossScale').inputValue(), '1');

 await panel.locator('select').selectOption(legacyName);
 await panel.getByRole('button', {name: 'Delete'}).click();
 assert.equal(await panel.locator(`select option[value="${legacyName}"]`).count(), 0);
 await panel.locator('select').selectOption('@built-in-balanced');
 assert.equal(await feedback.inputValue(),'0');
 assert.equal(await panel.locator('#calibration-sealBias').inputValue(),'0.22');
 await page.locator('#sound-tab-lab').click();
 assert.equal(await bend.isChecked(), true, 'Built-in membrane profile must preserve the bend option');
 await page.locator('#sound-tab-sound').click();
 await panel.locator('select').selectOption('@built-in-reference');
 await panel.getByRole('button', {name: 'Load'}).click();
 assert.equal(await panel.locator('input[aria-label^="Inlet compliance"]').inputValue(), String(referenceProfile.calibration.complianceMl));
 await panel.getByRole('button', {name: 'Delete'}).click();
 assert.equal(await panel.locator('select option[value="@built-in-reference"]').count(), 1);
 await page.locator('#audio-model-simple').click();
 assert.equal(await panel.isVisible(), false);
 await page.locator('#sound-tab-lab').click();
 assert.equal(await bend.isVisible(), false);
 await page.locator('#audio-model-physical').click();
 assert.equal(await bend.isVisible(), true);
 assert.equal(await bend.isChecked(), true);
 await bend.uncheck();
 assert.match(await bendStatus.innerText(), /Standard one-dimensional bore model/);
 await page.locator('#sound-tab-sound').click();
 assert.equal(await panel.isVisible(), true);
 const cadProject = JSON.parse(await readFile('examples/PE-original-cad.json', 'utf8'));
 const loadProject = async (message) => {
  await page.locator('#file').setInputFiles({
   name: 'project.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(cadProject))
  });
  await page.waitForFunction(expected => document.querySelector('#acoustic-bend-status').textContent.includes(expected),
   message, {timeout: 90000});
  await page.locator('.wizard-tab[data-stage="sound"]').click();
  await page.locator('#sound-tab-lab').click();
 };
 await loadProject('original CAD model');
 assert.equal(await bend.isChecked(), true);
 assert.match(await bendStatus.innerText(), /original CAD model/);
 cadProject.params.acousticReturns.boreD += 1;
 await loadProject('The CAD cross sections are incompatible');
 assert.match(await bendStatus.innerText(), /The CAD cross sections are incompatible.*generated bend geometry/);
 assert.deepEqual(errors, []);

 const denied = await browser.newPage({locale: 'en-US'});
 const deniedErrors = [];
 denied.on('pageerror', error => deniedErrors.push(error.message));
 await denied.addInitScript(() => Object.defineProperty(window, 'localStorage', {
  configurable: true, get() { throw Error('Storage denied'); }
 }));
 await denied.goto(`http://127.0.0.1:${port}`);
 await denied.locator('.wizard-tab[data-stage="sound"]').click();
 assert.equal(await denied.locator('#physical-calibration').isVisible(), true);
 assert.deepEqual(deniedErrors, []);

 const russian = await browser.newPage({locale: 'ru-RU'});
 await russian.goto(`http://127.0.0.1:${port}`);
 await russian.locator('.wizard-tab[data-stage="sound"]').click();
 const ruPanel = russian.locator('#physical-calibration');
 await ruPanel.locator('select').selectOption('@built-in-reference');
 assert.equal(await ruPanel.locator('select').getAttribute('title'), legacyName);
 assert.equal(await ruPanel.locator('.calibration-profiles label').textContent(), russianPanels['Membrane profile']);
 assert.equal(await russian.locator('html').getAttribute('lang'), 'ru');
 console.log('Calibration browser workflow passed');
} finally {
 await browser?.close();
 server.kill();
}
