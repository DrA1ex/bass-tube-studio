// Focused browser check: node tests/radiators-browser.mjs
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chromium} from 'playwright';

const port = process.env.TEST_PORT || '5199';
const server = spawn(process.execPath, ['scripts/serve.mjs', process.env.TEST_ROOT || '.'], {
 env: {...process.env, PORT: port}, stdio: ['ignore', 'pipe', 'inherit']
});
let browser;
try {
 await Promise.race([once(server.stdout, 'data'), new Promise((_, reject) => setTimeout(() => reject(Error('Static server timeout')), 5000))]);
 browser = await chromium.launch({args: ['--enable-unsafe-swiftshader']});
 const page = await browser.newPage({locale: 'en-US', viewport: {width: 1440, height: 900}});
 const errors = [], workers = [];
 page.on('pageerror', error => errors.push(error.message));
 page.on('worker', worker => { if (new URL(worker.url()).pathname.endsWith('/radiator-worker.js')) workers.push(worker); });
 await page.goto(`http://127.0.0.1:${port}`);
 await page.locator('#file').setInputFiles('examples/PE-original-cad.json');
 await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready'
  && document.querySelectorAll('#fingerings button[data-note-id]').length === 6, null, {timeout: 90000});
 await page.locator('.wizard-tab[data-stage="sound"]').click();
 const details = page.locator('#radiators');
 const summary = details.locator(':scope > summary');
 const chart = page.locator('#radiator-chart');
 const legend = page.locator('#radiator-legend');
 const pin = page.locator('#radiator-pin'), unpin = page.locator('#radiator-unpin');
 const live = legend.locator('.radiator-live'), pinned = legend.locator('.radiator-fixed');
 const ready = async () => { await page.locator('#radiator-pin:enabled').waitFor({state: 'visible'}); };
 assert.equal(workers.length, 0, 'No diagnostic worker before opening lab tab');
 assert.equal(await chart.isVisible(), false);
 await page.locator('#sound-tab-lab').click();
 assert.equal(await details.evaluate(node => node.open), true);
 await page.locator('#acoustic-bend-3d').uncheck();
 await ready();
 await page.waitForFunction(() => /1D bore/.test(document.querySelector('#radiator-legend .radiator-live')?.textContent || ''));
 assert.deepEqual(await chart.locator('.radiator-row').evaluateAll(rows => rows.map(row => row.dataset.source)),
  ['membrane', 'exit', 'total']);
 const closedVariant = (await live.innerText()).replace('Live', 'Pinned');
 assert.match(closedVariant, /1D bore/);
 await pin.click();
 assert.equal(await pinned.innerText(), closedVariant);

 await page.locator('#hold-note').click();
 await page.waitForFunction(() => document.querySelector('#hold-note').getAttribute('aria-pressed') === 'true');
 await page.locator('#fingerings button[data-note-id="2"]').click();
 await ready();
 assert.match(await live.innerText(), /2 holes open/);
 assert.equal(await pinned.innerText(), closedVariant);
 const hole = chart.locator('.radiator-row[data-source="hole-1"]');
 assert.equal(await hole.isVisible(), true);
 assert.equal(await hole.locator('[data-variant=fixed] .radiator-value').innerText(), '—');
 assert.equal(await chart.locator('.radiator-row[data-source=total] .radiator-fill').count(), 2);
 await page.locator('#acoustic-bend-3d').check();
 await ready();
 assert.match(await live.innerText(), /CAD bends/);
 assert.equal(await pinned.innerText(), closedVariant);
 if (process.env.RADIATORS_DESKTOP_SCREENSHOT) {
  await details.screenshot({path: process.env.RADIATORS_DESKTOP_SCREENSHOT});
 }
 await page.setViewportSize({width: 390, height: 844});
 assert.equal(await chart.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
 assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
 if (process.env.RADIATORS_MOBILE_SCREENSHOT) {
  await details.screenshot({path: process.env.RADIATORS_MOBILE_SCREENSHOT});
 }
 await page.locator('#stop').click();
 await page.locator('#audio-model-simple').click();
 assert.equal(await chart.isVisible(), false);
 assert.match(await page.locator('#radiator-status').innerText(), /Available with the geometry model/);
 await page.locator('#audio-model-physical').click();
 await ready();
 assert.equal(await pinned.innerText(), closedVariant);
 await page.locator('#sound-tab-sound').click();
 const playback = page.locator('#playback-settings');
 if (!await playback.evaluate(node => node.open)) await playback.locator(':scope > summary').click();
 await page.locator('#excitation').selectOption('impulse');
 await page.locator('#sound-tab-lab').click();
 assert.equal(await chart.isVisible(), false);
 assert.match(await page.locator('#radiator-status').innerText(), /Choose a supported excitation/);
 await page.locator('#sound-tab-sound').click();
 await page.locator('#excitation').selectOption('sustain');
 await page.locator('#sound-tab-lab').click();
 await ready();
 await unpin.click();
 assert.equal(await legend.locator('.radiator-fixed').count(), 0);

 const closed = once(workers.at(-1), 'close');
 await summary.click();
 await closed;
 await page.locator('.wizard-tab[data-stage="review"]').click();
 assert.equal(await details.isVisible(), false);
 assert.deepEqual(errors, []);
 console.log('Radiator source comparison browser workflow passed');
} finally {
 await browser?.close();
 server.kill();
}
