import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chromium} from 'playwright';
import russianCore from '../src/locales/ru-core.js';
import russianMain from '../src/locales/ru-main.js';

const port = process.env.TEST_PORT ?? '5460';
const server = spawn(process.execPath, ['scripts/serve.mjs', 'dist'], {
 env: {...process.env, PORT: port}, stdio: ['ignore', 'pipe', 'inherit']
});
const stages = ['notes', 'holes', 'sound', 'body', 'layout', 'finishing', 'review'];
const widths = [320, 390, 721, 1024, 1440];
let browser;
const fitIssues = [];
const russian = {...russianCore, ...russianMain};
const message = (language, key) => {
 if (language === 'en') return key;
 assert.ok(Object.hasOwn(russian, key), `Missing Russian coverage for ${key}`);
 return russian[key];
};

async function checkFit(page, description) {
 const problems = await page.evaluate(() => {
  const errors = [];
  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth + 1) errors.push(`Document: ${root.scrollWidth} > ${root.clientWidth}`);
  for (const selector of ['header', '.wizard-nav', '#controls', '.sound-subtabs', '.review-tabs']) {
   const node = document.querySelector(selector);
   if (node?.getClientRects().length && node.scrollWidth > node.clientWidth + 1) {
    errors.push(`${selector}: ${node.scrollWidth} > ${node.clientWidth}`);
   }
  }
  const canvas = document.createElement('canvas').getContext('2d');
  for (const select of document.querySelectorAll('select')) {
   if (!select.getClientRects().length) continue;
   const option = select.selectedOptions[0];
   if (!option) continue;
   const style = getComputedStyle(select);
   canvas.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
   const available = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 13;
   const needed = canvas.measureText(option.textContent.trim()).width;
   if (needed > available + 2) errors.push(`#${select.id} '${option.textContent.trim()}' ${needed.toFixed(1)} > ${available}`);
  }
  return errors;
 });
 if (problems.length) fitIssues.push(`${description}: ${problems.join(', ')}`);
}

async function checkLocale(browser, browserLanguage, language) {
 const page = await browser.newPage({locale: browserLanguage, viewport: {width: 1440, height: 900}});
 const errors = [];
 page.on('pageerror', error => errors.push(error.message));
 const l = selector => page.locator(selector);
 const step = name => l(`.wizard-tab[data-stage="${name}"]`).click();
 const ready = (state = 'ready') => l(`#status[data-state="${state}"]`).waitFor({state: 'attached', timeout: 90000});
 await page.goto(`http://127.0.0.1:${port}`);
 await ready();
 assert.equal(await l('html').getAttribute('lang'), language);
 assert.equal(await l('#language').inputValue(), language);
 assert.equal(await l('#examples option[value=""]').innerText(), message(language, 'Examples…'));
 assert.equal(await l('#examples option[value="whistle-side-open.json"]').innerText(), message(language, 'Whistle · side head, open outlet'));
 for (const width of widths) {
  await page.setViewportSize({width, height: 900});
  for (const stage of stages) {
   await step(stage);
   await checkFit(page, `${language} ${width}px ${stage}`);
   if (language === 'en') assert.doesNotMatch(await l('.wizard-page:visible').innerText(), /\p{Script=Cyrillic}/u);
   if (stage === 'sound') {
    await l('#calibration-profile-select').selectOption('@built-in-balanced');
    if (!await l('#playback-settings').evaluate(node => node.open)) await l('#playback-settings > summary').click();
    await l('#excitation').selectOption('impulse');
    await checkFit(page, `${language} ${width}px expanded playback and profile`);
    await l('#excitation').selectOption('sustain');
   }
   const tabs = stage === 'sound' ? ['button[data-sound-tab="postprint"]', 'button[data-sound-tab="lab"]', 'button[data-sound-tab="sound"]']
    : stage === 'review' ? ['[data-review-tab="export"]', '[data-review-tab="passport"]', '[data-review-tab="sound"]'] : [];
   for (const tab of tabs) {
    await l(tab).click();
    await checkFit(page, `${language} ${width}px ${tab}`);
   }
  }
 }
 await l('#examples').selectOption('whistle-side-open.json');
 await page.getByText(`${message(language, 'Project loaded')}:`).waitFor();
 await ready();
 assert.equal(await l('#whistle-source').inputValue(), 'whistle');
 assert.equal(await l('#whistle-head').inputValue(), 'side');
 await step('finishing');
 await l('#whistle-cover').selectOption('integrated');
 await ready();
 for (const width of widths) {
  await page.setViewportSize({width, height: 900});
  await step('notes');
  await checkFit(page, `${language} ${width}px whistle selectors`);
  await step('finishing');
  await checkFit(page, `${language} ${width}px whistle finishing`);
 }
 await step('review');
 await l('[data-review-tab="export"]').click();
 const next = language === 'ru' ? 'en' : 'ru';
 await Promise.all([page.waitForNavigation(), l('#language').selectOption(next)]);
 await ready();
 assert.equal(await l('html').getAttribute('lang'), next);
 assert.equal(await l('#language').inputValue(), next);
 assert.equal(await l('.wizard-tab[aria-current="step"]').getAttribute('data-stage'), 'review');
 assert.equal(await l('[data-review-tab="export"]').getAttribute('aria-selected'), 'true');
 assert.equal(await l('#whistle-cover').inputValue(), 'integrated');
 assert.equal(await l('#export-mouthpiece').innerText(), message(next, 'Integrated side head STL'));
 await page.reload();
 await ready();
 assert.equal(await l('html').getAttribute('lang'), next);

 const project = {version: 1, params: {note: 'A3', count: 7, layout: 'dense', holeCount: 0}};
 await l('#file').setInputFiles({name: 'layout-example.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project))});
 await page.getByText(`${message(next, 'Project loaded')}: layout-example.json`, {exact: true}).waitFor();
 await ready();
 await step('holes');
 await l('#field-holeCount').fill('1');
 await ready('error');
 const holeError = message(next, 'Could not safely place tone hole {index} ({note}). {reason}')
  .replace('{index}', '1').replace('{note}', 'B3').split('{reason}')[0].trim();
 assert.ok((await l('#holes-layout-error').innerText()).startsWith(holeError));
 assert.deepEqual(errors, []);
 await page.close();
}

try {
 await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw Error('Static server stopped'); })]);
 browser = await chromium.launch({args: ['--enable-unsafe-swiftshader']});
 await checkLocale(browser, 'en-US', 'en');
 await checkLocale(browser, 'ru-RU', 'ru');
 assert.deepEqual(fitIssues, []);
 console.log('Both locales passed stage, control fit, example, worker, selection and persistence checks');
} finally {
 await browser?.close();
 server.kill();
}
