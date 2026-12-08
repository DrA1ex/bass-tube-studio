// Real production build / WebGL integration, optional dev-only playwright.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {design} from '../src/design.js';
import {rotateHole} from '../src/ergonomics.js';
import {mesh as generateBodyMesh, stl} from '../src/mesh.js';
import {readProject} from '../src/project.js';
const port=process.env.TEST_PORT||'5189',url=`http://127.0.0.1:${port}`;
const server=spawn(process.execPath,['scripts/serve.mjs','dist'],{env:{...process.env,PORT:port},stdio:['ignore','pipe','inherit']});
let browser;
try {
 await Promise.race([once(server.stdout,'data'),new Promise((_,reject)=>setTimeout(()=>reject(Error('Static server timeout')),5000))]);
 browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--enable-unsafe-swiftshader']});
 const page=await browser.newPage({acceptDownloads:true,viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const l=s=>page.locator(s),step=async i=>{await l(`.wizard-tab[data-stage="${i}"]`).click();assert.equal(await l('.wizard-page:visible').count(),1);};
 const reviewTab=async key=>{await l(`[data-review-tab="${key}"]`).click();};
 const done=async()=>{await page.waitForFunction(()=>['Ready','Mesh ready','Invalid parameters'].includes(document.getElementById('status').textContent),{},{timeout:90000});assert.equal(await l('#status').innerText(),'Ready','Real WebGL 2 must be available');assert.deepEqual(errors,[]);};
 const fill=async(id,value)=>{await l(id).fill(String(value));await done();};
 const download = async (id, extension) => {
  const [file] = await Promise.all([page.waitForEvent('download', {timeout: 90000}), l(id).click()]);
  assert.ok(file.suggestedFilename().endsWith(extension));
  assert.equal(await file.failure(), null);
  return file;
 };
 const importExample = async filename => {
  await l('#file').setInputFiles(`examples/${filename}`);
  await page.getByText(`Project loaded: ${filename}`, {exact: true}).waitFor();
  await done();
 };
 const importParams = async (name, params) => {
  await l('#file').setInputFiles({name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({version: 1, params}))});
  await page.getByText(`Project loaded: ${name}`, {exact: true}).waitFor();
  await done();
 };
 const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
 const bodyHash = d => sha256(Buffer.from(stl(generateBodyMesh(d, 0.8).positions)));
 let releaseMain;
 const mainBlocked = new Promise(resolve => { releaseMain = resolve; });
 await page.route('**/src/main.js', async route => { await mainBlocked; await route.continue(); }, {times: 1});
 await page.goto(url, {waitUntil: 'commit'});
 await l('.wizard-tab').last().waitFor();
 assert.deepEqual(await l('.wizard-tab .step-name').allTextContents(), ['Notes', 'Holes', 'Sound', 'Body', 'Layout', 'Finishing', 'Acoustics & Export']);
 assert.ok((await l('.wizard-tab .step-meta').allTextContents()).every(Boolean));
 releaseMain();
 await done();assert.equal(await l('.tonic-keys button').count(),12);assert.equal(await l('#axis-gizmo .gizmo-axis').count(),3);await l('#axis-gizmo .gizmo-axis[data-axis="x"]').click();assert.ok(await l('#examples option').count()>=6);await l('#tonic-octave').selectOption('3');await l('.tonic-keys button').first().click();await done();assert.equal(await l('#note').inputValue(),'C3');await step('holes');await l('#play-target-scale').click();if((await l('#play-target-scale').innerText()).includes('Stop'))await l('#play-target-scale').click();await l('#reset').click();await done();const initialTheme=await l('html').getAttribute('data-theme');await l('#theme-toggle').click();const theme=await l('html').getAttribute('data-theme');assert.notEqual(theme,initialTheme);await page.reload();await done();assert.equal(await l('html').getAttribute('data-theme'),theme);
 await step('sound');
 assert.ok(await l('#sound-tab-sound').isVisible());
 assert.ok(await l('#physical-calibration').isVisible());
 assert.ok(await l('#playback-settings').isVisible());
 assert.ok(await l('#audio-model-physical').isVisible());
 await l('#sound-tab-postprint').click();
 assert.equal(await l('#physical-tuning').isVisible(),await l('#fingerings button').count()>1);
 await l('#sound-tab-sound').click();
 const canvas=await l('#view').elementHandle();await step('body');assert.equal(await l('#note').isVisible(),false);assert.equal(await l('#field-outer').isVisible(),true);assert.equal(await canvas.evaluate(e=>e===document.querySelector('#view')),true);
 await l('#fdm').check();await done();assert.equal(await l('#fdm-warning').isVisible(),true);await fill('#field-fdmAngle',60);await step('review');
 assert.equal(await l('[data-review-tab="sound"]').getAttribute('aria-selected'), 'true');
 assert.ok(await l('#review-panel-sound').isVisible());
 await l('[data-review-tab="sound"]').focus();await page.keyboard.press('ArrowRight');
 assert.equal(await l('[data-review-tab="export"]').getAttribute('aria-selected'), 'true');
 await step('finishing');await step('review');
 assert.equal(await l('[data-review-tab="export"]').getAttribute('aria-selected'), 'true');
 await reviewTab('passport');assert.match(await l('#report').innerText(),/60°/);await reviewTab('export');await download('#export-stl','.stl');await reviewTab('sound');await l('#play').click();await l('#stop').click();await reviewTab('export');
 const passport = await download('#export-passport', '.json');
 const {mesh, head} = JSON.parse(await readFile(await passport.path(), 'utf8'));
 for (const [part, suffix] of [['mouthpiece', 'mouthpiece'], ['cap', 'membrane-cap']]) {
  const file = await download(`#export-${part}`, `-${suffix}.stl`);
  const bytes = await readFile(await file.path());
  assert.ok(head[part].triangles > 0);
  assert.equal(bytes.readUInt32LE(80), head[part].triangles);
  assert.equal(bytes.length, 84 + head[part].triangles * 50);
 }

 await l('#section').click();
 await l('#cut-axis').selectOption('z');
 await l('#cut-position').fill('100');
 const maxZ = Math.max(mesh.bounds[5], head.mouthpiece.bounds[5], head.cap.bounds[5]);
 assert.equal(await l('#cut-value').innerText(), `Z ${maxZ.toFixed(1)} mm`);
 await l('#head-toggle').click();
 assert.equal(await l('#cut-value').innerText(), `Z ${mesh.bounds[5].toFixed(1)} mm`);
 await l('#head-toggle').click();
 await l('#section').click();

 await step('body');await l('#fdm').uncheck();await done();await step('holes');await l('#scale').selectOption('custom');await done();for(const i of [2,5,7])await l('.note-editor .note-grid button').nth(i-1).click();await done();await step('review');await reviewTab('sound');assert.deepEqual(await l('#fingerings button b').allTextContents(),['C2','D2','F2','G2']);await download('#download-wav','.wav');
 // Geometry-based physical sound is the default; verify impedance + playback + WAV.
 assert.equal(await l('#audio-model-physical').getAttribute('aria-pressed'), 'true');
 assert.ok(await l('#spectrum svg.impedance-svg').isVisible(), 'Physical impedance SVG should render');
 assert.match(await l('#loss-info').innerText(), /TMM/);
 assert.ok(await l('#field-tools').isVisible());
 assert.deepEqual(await l('#pressure-phase-speed option').evaluateAll(options=>options.map(option=>option.value)), ['real', '10', '100', '1000']);
 await l('#pressure-phase-speed').selectOption('100');
 await l('#field-probe').click();
 await page.waitForFunction(()=>document.querySelector('#field-state').textContent.includes('1/100'));
 await l('#field-cycle').click();
 const paused=Number(await l('#field-time').inputValue());
 await l('#field-next').click();
 assert.ok(Number(await l('#field-time').inputValue())>paused);
 await l('#fingerings button[data-note-id="1"]').click();
 await page.waitForFunction(()=>document.querySelector('#field-badge').dataset.state==='live');
 await l('#stop').click();
 assert.equal(await l('#field-badge').getAttribute('data-state'),'idle');
 assert.equal(Number(await l('#field-time').inputValue()),0);
 await l('#field-next').click();
 assert.equal(await l('#field-badge').getAttribute('data-state'),'inspect');
 await reviewTab('export');
 assert.ok(await l('#field-tools').isHidden());
 await reviewTab('sound');
 await l('#play').click();await l('#stop').click();
 await download('#download-wav','.wav');
 await l('#audio-model-simple').click();
 assert.equal(await l('#spectrum svg.impedance-svg').count(), 0);
 assert.ok(await l('#field-tools').isHidden());
 await reviewTab('export');
 const cancelledExport = await page.evaluate(() => {
  const cap = document.getElementById('export-cap');
  cap.click();
  const locked = ['export-stl', 'export-mouthpiece', 'export-cap'].every(id => document.getElementById(id).disabled);
  document.getElementById('reset').click();
  return {locked, label: cap.textContent};
 });
 assert.deepEqual(cancelledExport, {locked: true, label: 'Cap STL'});
 await done();
 assert.ok(await l('#export-cap').isEnabled());

 // A valid but mistuned project still exports its actual body geometry.
 const tunedParams = readProject({version: 1, params: {note: 'C3', layout: 'square', holeCount: 1,
  autoFitFolds: false, autoHoleDiameter: false}}).params;
 const tunedDesign = design(tunedParams);
 const {column, z, angle: apertureAngle, diameter} = tunedDesign.holes[0];
 const offTarget = {...tunedParams, placementResolved: true, resolvedCount: tunedDesign.n,
  foldOffsets: tunedDesign.foldOffsets, holeOverrides: [{column, z: z + 10, angle: apertureAngle, diameter}]};
 await importParams('off-target-export.json', offTarget);
 await step('review'); await reviewTab('export');
 assert.match(await l('#review-tuning').innerText(), /exceeds the 5¢ tolerance.*current geometry can still be exported as STL/);
 assert.ok(await l('#export-stl').isEnabled());
 await l('#quality').selectOption('0.8');
 const offTargetFile = await download('#export-stl', '.stl');
 assert.equal(sha256(await readFile(await offTargetFile.path())), bodyHash(design(offTarget)));

 // Export requested with an accepted 2D edit rebuilds before downloading.
 await importParams('draft-export.json', tunedParams);
 await step('holes');
 const angleControl = l('[aria-label="Selected hole angle"]');
 await angleControl.fill('180'); await angleControl.press('Tab');
 await l('#status[data-state="draft"]').waitFor();
 await step('review'); await reviewTab('export');
 assert.ok(await l('#export-draft-note').isVisible());
 const draftFile = await download('#export-stl', '.stl');
 await done();
 const rotated = rotateHole(tunedParams, tunedDesign, 0, 180).design;
 const rotatedHash = bodyHash(rotated);
 assert.notEqual(rotatedHash, bodyHash(tunedDesign));
 assert.equal(sha256(await readFile(await draftFile.path())), rotatedHash);
 assert.ok(await l('#export-draft-note').isHidden());

 await importExample('C1-19-4-ergonomic-2.0.json');
 await step('holes');
 assert.equal(await l('[data-side-hole]').count(), 4);
 await page.getByRole('button', {name: 'Unfolded view', exact: true}).click();
 assert.equal(await l('[data-placement-hole]').count(), 4);
 const marker=l('[data-placement-hole="0"] circle');await marker.scrollIntoViewIfNeeded();const box=await marker.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2,box.y+box.height/2-5,{steps:5});await page.mouse.up();await page.waitForFunction(()=>document.querySelector('#status').textContent==='2D ready'||document.querySelector('#placement-result').textContent.includes('No position'),{},{timeout:20000});if(await l('#apply-3d').isEnabled())await l('#apply-3d').click();await done();assert.match(await l('#placement-result').innerText(),/Position applied|Closest feasible|No position/);await step('review');await reviewTab('export');assert.match(await l('#review-tuning').innerText(),/Within tolerance/);await reviewTab('sound');assert.deepEqual(await l('#fingerings button b').allTextContents(),['C1','D1','E1','F1','G1']);

 // Independent angle change, direct height manipulation, and pair edits on the development.
 await importExample('C1-19-4-fdm.json');
 await step('holes');
 await page.getByRole('button', {name: 'Unfolded view', exact: true}).click();
 const coords=()=>l('[data-placement-hole] circle').evaluateAll(es=>es.map(e=>[e.getAttribute('cx'),e.getAttribute('cy')]));const tubeHeights=()=>l('[data-live-tube]').evaluateAll(es=>es.map(e=>[e.getAttribute('y'),e.getAttribute('height')]));
 const draftReady=()=>page.waitForFunction(()=>document.querySelector('#status').textContent==='2D ready'&&document.querySelector('#apply-3d').disabled===false,{},{timeout:30000});
 const beforeCoords=await coords(),beforeHeights=await tubeHeights(),angle=l('[aria-label="Selected hole angle"]');
 // Angle must be rounded to whole degrees (no decimal dot)
 assert.match(await angle.inputValue(), /^\d+$/);
 // Undo button must be visible with shortcut hint
 assert.ok(await l('#undo-placement .kbd-hint').isVisible());
 await angle.fill('255');await angle.press('Tab');await draftReady();assert.deepEqual(await coords(),beforeCoords);assert.deepEqual(await tubeHeights(),beforeHeights);assert.equal(await angle.inputValue(),'255');
 assert.ok(await l('#undo-placement').isEnabled(), 'Undo button should enable after angle edit');
 // Direct hole diameter editing on Stage 5 + Undo check
 const diamInput = l('#selected-hole-diameter');
 assert.ok(await diamInput.isVisible(), 'Hole diameter input must be visible on Stage 5');
 const prevDiam = Number(await diamInput.inputValue());
 const nextDiam = Math.abs(prevDiam - 7) < 0.05 ? 6.5 : 7;
 await diamInput.fill(String(nextDiam));await diamInput.press('Tab');await draftReady();
 assert.ok(Math.abs(Number(await diamInput.inputValue()) - nextDiam) < 0.02);
 await l('#undo-placement').click();await done();
 assert.ok(Math.abs(Number(await diamInput.inputValue()) - prevDiam) < 0.02);
 // One-click zero-tune buttons must be visible and responsive
 assert.ok(await l('#zero-tune-selected').isVisible());
 assert.ok(await l('#zero-tune-all').isVisible());
 await l('#zero-tune-all').click();
 await page.waitForFunction(() => ['Ready', '2D ready'].includes(document.querySelector('#status').textContent), {}, {timeout: 30000});
 const handle=l('[data-fold-handle="4"] rect');await handle.scrollIntoViewIfNeeded();const hb=await handle.boundingBox();await page.mouse.move(hb.x+hb.width/2,hb.y+hb.height/2);await page.mouse.down();await page.mouse.move(hb.x+hb.width/2,hb.y+hb.height/2-20,{steps:4});await page.waitForFunction(()=>document.querySelector('[data-fold-handle="4"]').hasAttribute('transform'),{},{timeout:20000});await page.mouse.up();await draftReady();assert.notDeepEqual(await tubeHeights(),beforeHeights);
 await page.getByRole('button',{name:'Remove a pair of straight sections'}).click();await draftReady();assert.equal(await l('[data-fold-handle]').count(),8);await page.getByRole('button',{name:'Add a pair of straight sections'}).click();await draftReady();assert.equal(await l('[data-fold-handle]').count(),9);await l('#apply-3d').click();await done();await step('review');
 await l('#section').click();await l('#cut-axis').selectOption('z');await l('#cut-position').fill('70');await l('#projection').click();await step('body');await fill('#field-outer',19.6);assert.equal(await l('#cut-position').inputValue(),'70');assert.equal(await l('#cut-axis').inputValue(),'z');assert.equal(await l('#projection').getAttribute('aria-pressed'),'true');

 await l('#file').setInputFiles('tests/fixtures/a3-three-tubes.json');
 await page.getByText('Project loaded: a3-three-tubes.json', {exact: true}).waitFor();
 await done();
 await step('holes');
 await page.getByRole('button', {name: 'Unfolded view', exact: true}).click();
 const d4 = l('[data-placement-hole="2"] circle');
 await d4.scrollIntoViewIfNeeded();
 const transfer = await d4.evaluate(marker => {
  const map = marker.ownerSVGElement, matrix = map.getScreenCTM();
  const lane = map.querySelector('[data-live-tube="2"]');
  const y = marker.cy.baseVal.value;
   const x = marker.cx.baseVal.value, tube2 = lane.x.baseVal.value + lane.width.baseVal.value / 2;
   return [[x, y], [tube2, y], [x, y + 12]].map(([px, py]) => {
    const pt = new DOMPoint(px, py).matrixTransform(matrix);
   return {x: pt.x, y: pt.y};
  });
 });
 await page.mouse.move(transfer[0].x, transfer[0].y);
 await page.mouse.down();
 await page.mouse.move(transfer[1].x, transfer[1].y);
 await page.waitForFunction(() => document.querySelector('.editor-hint[data-state="near"]')?.textContent.includes('tube 2'));
 await page.mouse.move(transfer[2].x, transfer[2].y);
 await page.waitForFunction(() => document.querySelector('.editor-hint[data-state="near"]')?.textContent.includes('tube 3'));
 assert.equal(await l('[data-placement-hole="2"]').getAttribute('transform'), 'translate(0 0)');
 await page.mouse.move(transfer[1].x, transfer[1].y);
 await page.waitForFunction(() => document.querySelector('.editor-hint[data-state="near"]')?.textContent.includes('tube 2'));
 const previewedZ = (await l('.editor-hint').innerText()).match(/Z [\d.]+ mm/)[0];
 await page.mouse.up();
 await draftReady();
 assert.ok((await l('.selected-note-title small').innerText()).startsWith(`Tube 2 · ${previewedZ}`));
 assert.ok((await l('#placement-result').innerText()).startsWith(`Closest feasible position: tube 2, ${previewedZ}`));

 const pair = l('[data-fold-handle="0"]');
 const initialPairHeight = Number(await pair.getAttribute('aria-valuenow'));
 assert.ok(initialPairHeight < 95);
 const grip = pair.locator('rect');
 await grip.scrollIntoViewIfNeeded();
 const resize = await grip.evaluate(rect => {
  const matrix = rect.ownerSVGElement.getScreenCTM();
  const x = rect.x.baseVal.value + rect.width.baseVal.value / 2;
  const y = rect.y.baseVal.value + rect.height.baseVal.value / 2;
  return [y, y + 12].map(z => {
   const pt = new DOMPoint(x, z).matrixTransform(matrix);
   return {x: pt.x, y: pt.y};
  });
 });
 await page.mouse.move(resize[0].x, resize[0].y);
 await page.mouse.down();
 await page.mouse.move(resize[1].x, resize[1].y);
 await page.waitForFunction(() => document.querySelector('[data-fold-handle="0"]').hasAttribute('transform'));
 const previewedHeight = Number(await pair.getAttribute('aria-valuenow'));
 await page.mouse.up();
 await draftReady();
 const loweredHeight = Number(await pair.getAttribute('aria-valuenow'));
 assert.equal(loweredHeight, previewedHeight);
 assert.ok(loweredHeight < initialPairHeight - 8);
 const loweredD4 = await l('.selected-note-title small').innerText();
 await l('#apply-3d').click();
 await done();
 const saved = await download('#save-project', '.json');
 const buffer = await readFile(await saved.path());
 const {params} = JSON.parse(buffer);
 assert.equal(params.holeOverrides[2].column, 2);
 const savedName = saved.suggestedFilename();
 await l('#file').setInputFiles({name: savedName, mimeType: 'application/json', buffer});
 await page.getByText(`Project loaded: ${savedName}`, {exact: true}).waitFor();
 await done();
 await step('holes');
 assert.equal(Number(await pair.getAttribute('aria-valuenow')), loweredHeight);
 await l('.placement-notes button').nth(2).click();
 assert.equal(await l('.selected-note-title small').innerText(), loweredD4);
 await step('review');
 await reviewTab('export');
 assert.match(await l('#review-tuning').innerText(), /Within tolerance/);
 await reviewTab('sound');
 assert.deepEqual(await l('#fingerings button b').allTextContents(), ['A3', 'B3', 'C#4', 'D4', 'E4']);

 await l('#reset').click();await done();await step('notes');await l('#note').fill('C');assert.equal(await l('#export-stl').isDisabled(),true);await fill('#note','G2');
 await l('#instrument-mode').selectOption('drone');await done();assert.equal(await l('#drone-note').inputValue(),'G2');
 await l('#instrument-mode').selectOption('slider');await done();
 await step('holes');assert.ok(await l('#field-holeCount').isHidden());assert.ok(await l('#instrument-mode').isHidden());
 await page.getByRole('button',{name:'Choose a mode'}).click();assert.equal(await l('#instrument-mode').inputValue(),'slider');
 await step('review');await reviewTab('export');await download('#export-slider','.stl');
 await l('#reset').click();await done();await step('notes');await l('#note').fill('C1');await step('layout');await l('#count').selectOption('1');await page.waitForFunction(()=>document.querySelector('#status').textContent==='Invalid parameters');assert.equal(await l('#export-stl').isDisabled(),true);assert.match(await l('#mesh-info').innerText(),/last valid/);
  await l('#file').setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({version:1,params:{count:2}}))});await page.waitForFunction(()=>document.querySelector('#error').textContent.includes('Could not open project'));

  const oldA4 = {
   note: 'A4', holeCount: 6, scale: 'melodic_minor', count: 1, layout: 'dense', outer: 15, module: 12,
   wall: 1.2, floor: 2, fingerClearance: 5.5, holeDiameter: 4, autoHoleDiameter: true, autoFitFolds: true
  };
  const oldProject = Buffer.from(JSON.stringify({version: 1, params: oldA4}));
  await l('#file').setInputFiles({name: 'old-a4.json', mimeType: 'application/json', buffer: oldProject});
  await page.getByText('Parameters loaded: old-a4.json', {exact: true}).waitFor();
  await page.waitForFunction(() => document.getElementById('error').textContent.includes('Lower the tonic'));
  await step('notes');
  assert.equal(await l('#note').inputValue(), 'A4');
  assert.equal(await l('#field-holeCount').inputValue(), '6');
  assert.equal(await l('#tonic-octave').inputValue(), '3');
  assert.ok(await l('#tonic-octave option[value="4"]').isDisabled());
  assert.ok(await l('#export-stl').isDisabled());
  await step('holes');
  await fill('#field-holeCount', 5);
  assert.equal(await l('#note').inputValue(), 'A4');
  assert.ok(await l('#tonic-octave option[value="4"]').isEnabled());
  assert.ok(await l('#export-stl').isEnabled());

  await l('#file').setInputFiles({name:'valid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({version:1,params:{mode:'length',length:60,count:1},audio:{volume:.2,bpm:120}}))});await page.waitForFunction(()=>document.querySelector('#field-length').value==='60');await done();await page.reload();await done();assert.equal(await l('#field-length').inputValue(),'60');assert.equal(await l('#tempo').inputValue(),'120');
 await step('body');
 const perimeters = page.getByLabel('Perimeters', {exact: true});
 await perimeters.fill('1');
 await perimeters.press('Tab');
 await done();
 for (const width of [0.4, 0.6, 0.8, 0.2]) {
  if (width !== 0.4) {
   await l(`#wall-builder button[data-width="${width}"]`).click();
   await done();
  }

  assert.equal(await perimeters.getAttribute('min'), '1');
  assert.equal(await perimeters.inputValue(), '1');
  assert.ok((await l('#wall-readout').innerText()).startsWith(`${width.toFixed(2)} mm · 1 ×`));
 }

 await step('review');
 await reviewTab('export');
 assert.equal(await l('#quality').inputValue(), '0.15');
 const thinSTL = await download('#export-stl', '.stl');
 const stlBytes = await readFile(await thinSTL.path());
 const triangles = stlBytes.readUInt32LE(80);
 assert.ok(triangles > 0);
 assert.equal(stlBytes.length, 84 + triangles * 50);
 const thinProject = await download('#save-project', '.json');
 const {params: thinParams} = JSON.parse(await readFile(await thinProject.path(), 'utf8'));
 assert.equal(thinParams.wall, 0.2);
 assert.equal(thinParams.extrusionWidth, 0.2);

 await page.setViewportSize({width: 800, height: 611});
 assert.ok(await page.evaluate(() => {
  const canvas = document.getElementById('view').getBoundingClientRect();
  const viewport = document.querySelector('.viewport').getBoundingClientRect();
  return canvas.height >= 180 && canvas.bottom <= viewport.bottom;
 }), 'The toolbar must leave room for the entire canvas');
 await step('sound');
 await l('#playback-settings summary').click();
 assert.deepEqual(await l('.metric-value, .print-cell, .audio-controls').evaluateAll(elements =>
  elements.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent)), []);

 await page.setViewportSize({width: 721, height: 720});
 await step('notes');
 const navigationLayout = () => l('.wizard-nav').evaluate(nav => {
  const box = el => {
   const {x, y, width, height} = el.getBoundingClientRect();
   return {x, y, width, height};
  };
  return {
   bar: box(nav),
   scrollLeft: nav.scrollLeft,
   overflow: nav.scrollWidth > nav.clientWidth || document.documentElement.scrollWidth > innerWidth,
   buttons: Array.from(nav.querySelectorAll('.wizard-tab'), box),
   clippedNames: Array.from(nav.querySelectorAll('.step-name')).filter(el => el.scrollWidth > el.clientWidth + 1).length,
  };
 });
 const initialNavigation = await navigationLayout();
 assert.equal(initialNavigation.scrollLeft, 0);
 assert.equal(initialNavigation.overflow, false);
 assert.equal(initialNavigation.clippedNames, 0);
 await step('sound');
 assert.deepEqual(await navigationLayout(), initialNavigation);
 assert.ok(await l('.workspace').evaluate(el => el.getBoundingClientRect().right <= innerWidth));
 await step('review');
 assert.deepEqual(await navigationLayout(), initialNavigation);

 await l('#reset').click();await done();
 await fill('#note','D3');
 await l('#whistle-source').selectOption('whistle');await done();
 assert.ok(await l('#instrument-mode option[value="slider"]').isDisabled());
 assert.ok(await l('#instrument-mode option[value="drone"]').isDisabled());
 const instrumentSelects = ['#whistle-source', '#whistle-termination', '#whistle-head', '#instrument-mode'];
 for (const selector of instrumentSelects) {
  assert.ok(await l(`.wizard-page[data-stage="notes"] ${selector}`).isVisible(), `${selector} must be visible on Notes`);
 }
 const selectorClipping = await l(instrumentSelects.join(', ')).evaluateAll(selects => {
  const context = document.createElement('canvas').getContext('2d');
  return selects.flatMap(select => {
   const style = getComputedStyle(select);
   context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
   const textWidth = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 15;
   return Array.from(select.options).filter(option => context.measureText(option.text).width > textWidth + 1).map(option => `${select.id}: ${option.text}`);
  });
 });
 assert.deepEqual(selectorClipping, []);
 await step('finishing');
 assert.equal(await l('#whistle-cover').inputValue(), 'separate');
 for (const termination of ['open', 'stopped']) {
  await step('notes');
  await l('#whistle-termination').selectOption(termination); await done();
  for (const cover of ['separate', 'integrated']) {
   const integrated = cover === 'integrated';
   await step('finishing');
   await l('#whistle-cover').selectOption(cover); await done();
   await step('review'); await reviewTab('export');
   assert.match(await l('#whistle-export-help').innerText(), integrated ? /two STL.*includes the windway cover/ : /three STL.*Fit the cover to play/);
   assert.equal(await l('#export-mouthpiece').innerText(), integrated ? 'Integrated side head STL' : 'Side head STL');
   assert.equal(await l('#export-cap').isVisible(), !integrated);
   const headPassport = await download('#export-passport', '.json');
   const {head: parts, project} = JSON.parse(await readFile(await headPassport.path(), 'utf8'));
   assert.deepEqual(Object.keys(parts).sort(), integrated ? ['mouthpiece'] : ['cap', 'mouthpiece']);
   assert.equal(project.params.whistleCover, cover);
   const headFile = await download('#export-mouthpiece', integrated ? '-whistle-side-head-integrated.stl' : '-whistle-side-head.stl');
   const bytes = await readFile(await headFile.path());
   assert.equal(bytes.readUInt32LE(80), parts.mouthpiece.triangles);
   assert.equal(bytes.length, 84 + 50 * parts.mouthpiece.triangles);
   if (!integrated) {
    assert.equal(await l('#export-cap').innerText(), 'Side head cover STL');
    const capFile = await download('#export-cap', '.stl');
    assert.equal((await readFile(await capFile.path())).readUInt32LE(80), parts.cap.triangles);
   }
  }
 }
 await l('#whistle-repair > summary').click();
 assert.equal(await l('#export-cap').innerText(), 'Replacement cover STL');
 await l('#whistle-lid-flue').selectOption('1');
 const repairLid = await download('#export-cap', '-whistle-lid-1mm.stl');
 assert.ok((await readFile(await repairLid.path())).readUInt32LE(80) > 0);
 const coverProject = await download('#save-project', '.json');
 await importParams('side-cover-roundtrip.json', JSON.parse(await readFile(await coverProject.path(), 'utf8')).params);
 await step('finishing');
 assert.equal(await l('#whistle-cover').inputValue(), 'integrated');
 await step('notes');
 await l('#whistle-head').selectOption('axial'); await done();
 await step('finishing');
 assert.ok(await l('#whistle-cover').isHidden());
 await step('review'); await reviewTab('export');
 assert.equal(await l('#export-mouthpiece').innerText(), 'Axial head STL');
 assert.ok(await l('#export-cap').isHidden());
 await step('notes');
 await l('#whistle-head').selectOption('side'); await done();
 await l('#whistle-termination').selectOption('open'); await done();
 await step('holes');
 await l('#scale').selectOption('custom');await done();
 await page.getByRole('button', {name: 'E3 · +2 semitones'}).click();await done();
 assert.equal(await l('[data-side-hole]').count(),1);
 await step('sound');
 assert.deepEqual(await l('#fingerings button b').allTextContents(),['D3','E3']);
 await step('notes');
 await l('#whistle-source').selectOption('membrane');await done();
 await l('#instrument-mode').selectOption('slider');await done();
 await page.reload();await done();
 assert.equal(await l('#instrument-mode').inputValue(),'slider');
 await l('#instrument-mode').selectOption('melody');await done();
 await step('holes');
 assert.equal(await l('#scale').inputValue(),'custom');
 assert.equal(await l('[data-side-hole]').count(),1);

 await page.setViewportSize({width: 320, height: 720});
 await step('review');
 await reviewTab('export');
 const exportLabel = l('.review-export .export label');
 assert.ok(await exportLabel.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'The mesh step must fit');
 assert.ok(await l('.mobile-switcher').isVisible(), 'Mobile switcher must be visible on narrow screens');
 await step('notes');
 assert.ok(await page.evaluate(() => {
  const nav = document.querySelector('.wizard-nav');
  const heading = document.querySelector('.wizard-page:not([hidden]) .step-title').getBoundingClientRect();
  return document.documentElement.scrollWidth <= innerWidth && nav.scrollWidth <= innerWidth
   && heading.top >= 0 && heading.bottom <= innerHeight;
 }));
 await l('.wizard-footer .primary').click();
 assert.equal(await l(':focus').innerText(), 'Holes');
 await l('.wizard-page:not([hidden]) .preview-link').click();
 await page.waitForFunction(() => {
  const {top, bottom} = document.querySelector('#model-preview h2').getBoundingClientRect();
  return top >= 0 && bottom <= innerHeight;
 });
 console.log('Wizard browser smoke passed');
} finally {await browser?.close();server.kill();}
