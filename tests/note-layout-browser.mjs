import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const port = process.env.TEST_PORT || '5452';
const server = spawn(process.execPath, ['scripts/serve.mjs', 'dist'], {
 env: {...process.env, PORT: port}, stdio: ['ignore', 'pipe', 'inherit']
});
let browser;
try {
 await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw Error('Static server stopped'); })]);
 browser = await chromium.launch({args: ['--enable-unsafe-swiftshader']});
 const page = await browser.newPage({viewport: {width: 1024, height: 900}, acceptDownloads: true});
 const errors = [];
 page.on('pageerror', error => errors.push(error.message));
 await page.goto(`http://127.0.0.1:${port}`);
 const l = selector => page.locator(selector);
 const step = name => l(`.wizard-tab[data-stage="${name}"]`).click();
 const state = (name = 'ready') => l(`#status[data-state="${name}"]`).waitFor({state: 'attached', timeout: 90000});
 const save = async () => {
  const [file] = await Promise.all([page.waitForEvent('download'), l('#save-project').click()]);
  return JSON.parse(await readFile(await file.path(), 'utf8'));
 };
 const load = async (name, project) => {
  await l('#file').setInputFiles({name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project))});
  await page.getByText(`Project loaded: ${name}`, {exact: true}).waitFor();
  await state();
 };
 const count = l('#holes-count');
 const actual = l('#holes-count-actual');
 const minus = page.getByRole('button', {name: 'Remove a pair of straight sections'});
 const plus = page.getByRole('button', {name: 'Add a pair of straight sections'});
 const alt = l('#holes-auto-alternative');

 await state();
 await step('finishing');
 await l('#fold-editor > summary').click();
 const fold = page.getByLabel('Bend offset 1, mm');
 await fold.fill('5'); await fold.press('Tab'); await state();
 assert.equal((await save()).params.countFromFold, true);
 await step('layout');
 assert.equal(await l('#count').inputValue(), '0');
 await step('notes');
 await l('#instrument-mode').selectOption('slider'); await state();
 await l('#note').fill('A4'); await state();
 await l('#field-sliderSteps').fill('7'); await state();
 assert.equal(await l('#field-sliderSteps').inputValue(), '7');
 await l('#instrument-mode').selectOption('melody'); await state();
 await l('#note').fill('A3'); await state();
 await step('holes');
 assert.equal(await count.inputValue(), '0');
 assert.match(await actual.innerText(), /^3 straight sections/);
 assert.ok(await l('#empty-ergonomics').isVisible());
 await plus.click(); await state('draft');
 assert.match(await actual.innerText(), /^5 straight sections/);
 assert.equal(await count.inputValue(), '0');
 await minus.click(); await state('draft');
 assert.match(await actual.innerText(), /^3 straight sections/);
 await l('#apply-3d').click(); await state();
 await l('#field-holeCount').fill('1'); await state();
 assert.equal(await l('.target-keys button').last().innerText(), 'B3');
 assert.equal(await l('[data-side-hole]').count(), 1);

 await minus.click();
 await l('#holes-count-reason').waitFor({state: 'visible'});
 assert.match(await l('#holes-count-reason').innerText(), /420[.]1.*250/);
 assert.ok(await minus.isDisabled());
 assert.match(await actual.innerText(), /^3 straight sections/);
 await count.selectOption('1'); await state('error');
 assert.equal(await count.inputValue(), '1');
 assert.match(await l('#holes-layout-error').innerText(), /420[.]1.*250/);
 assert.match(await l('#mesh-info').innerText(), /last valid model/);
 assert.ok(await alt.isVisible());
 assert.ok(await plus.isEnabled());
 await plus.click(); await state();
 assert.equal(await count.inputValue(), '3');

 await count.selectOption('7'); await state('error');
 assert.match(await l('#holes-layout-error').innerText(), /B3/);
 assert.ok(await l('#hole-editor').isVisible());
 assert.ok(await l('#hole-graphic').isHidden());
 assert.ok(await page.getByText('Hole size and finger access', {exact: true}).isVisible());
 assert.equal(await l('#field-holeCount').inputValue(), '1');
 assert.match(await alt.innerText(), /3 straight sections/);
 for (const width of [320, 1024, 1440]) {
  const height = width === 320 ? 720 : 900;
  await page.setViewportSize({width, height});
  assert.ok(await count.isVisible());
  const box = await count.boundingBox();
  assert.ok(box.width >= 70 && box.x >= 0 && box.x + box.width <= width && box.y + box.height <= height);
  assert.ok(await alt.isVisible());
  if (process.env.LAYOUT_SCREENSHOTS) {
   await page.screenshot({path: `${process.env.LAYOUT_SCREENSHOTS}/A3-fixed-seven-${width}.png`, animations: 'disabled'});
  }
 }
 await count.selectOption('5');
 assert.ok(await alt.isHidden());
 await state();
 assert.equal(await count.inputValue(), '5');
 assert.match(await actual.innerText(), /^5 straight sections/);
 await count.selectOption('7'); await state('error');
 await alt.click(); await state();
 assert.equal(await count.inputValue(), '0');
 assert.match(await actual.innerText(), /^3 straight sections/);
 assert.equal(await l('[data-side-hole]').count(), 1);

 // Close to the reported D4 deviation. Changing the actual route is allowed in Auto only.
 const base = {note: 'A3', scale: 'custom', customSteps: [5], holeCount: 1, layout: 'hex', fdm: true,
  autoFitFolds: true, autoHoleDiameter: false};
 await load('A3-auto.json', {version: 1, params: base});
 await step('holes');
 assert.match(await actual.innerText(), /^3 straight sections/);
 await l('#zero-tune-all').click(); await state('draft');
 assert.match(await l('#placement-result').innerText(), /0[.,]45¢.*38[.,]74¢.*3 → 5/);
 assert.equal(await count.inputValue(), '0');
 await l('#apply-3d').click(); await state();
 const changed = await save();
 assert.equal(changed.params.count, 0);
 assert.equal(changed.params.resolvedCount, 5);
 assert.equal(changed.params.holeOverrides[0].diameter, 8);
 await l('#undo-placement').click(); await state();
 assert.match(await actual.innerText(), /^3 straight sections/);
 await load('A3-reopened.json', changed);
 assert.equal(await count.inputValue(), '0');
 assert.match(await actual.innerText(), /^5 straight sections/);
 await load('A3-fixed.json', {version: 1, params: {...base, count: 3}});
 await l('#zero-tune-all').click();
 await page.getByText(/Select Auto/).waitFor();
 await state();
 assert.equal(await count.inputValue(), '3');
 assert.match(await actual.innerText(), /^3 straight sections/);
 assert.deepEqual(errors, []);
 console.log('Notes, layout recovery and zero tuning passed');
} finally {
 await browser?.close();
 server.kill();
}
