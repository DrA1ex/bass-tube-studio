import {t, withLocale, formatNumber} from './i18n.js';
// Explicit, disposable physical-model proposal. No geometry changes until apply.
import {projectJSON} from './project.js';
import {referenceHz} from './reference-profile.js';

export function parseMeasuredHz(text, count) {
 if (!text.trim()) return null;
 const lines = text.trim().split(/\r?\n/);
 const entries = lines.length === 1 ? lines[0].split(/[;\s]+/) : lines.map(line => line.trim());
 if (entries.length !== count) throw Error(t('Enter {count} values in fingering order, starting with the closed note. Use a dash for missing values.', {count}));
 return entries.map((entry, i) => {
  if (entry === '-' || entry === '—' || entry === '') return null;
  const cleaned = entry.replace(',', '.');
  if (!/^\d+(?:\.\d+)?$/.test(cleaned) || !(Number(cleaned) > 0)) throw Error(t('Invalid frequency on line {line}.', {line: i + 1}));
  return Number(cleaned);
 });
}

const fmt = (n, digits = 2) => formatNumber(n, {minimumFractionDigits: digits, maximumFractionDigits: digits});
const signed = n => `${n >= 0 ? '+' : ''}${fmt(n, 1)}¢`;

export function mountTuningUI(host, {getParams, getDesign, getAudio, getMeasurements, canApply, apply, audition, stopAudio}) {
 const relative = host.querySelector('#tuning-relative');
 const absolute = host.querySelector('#tuning-absolute');
 const move = host.querySelector('#tuning-move');
 const resize = host.querySelector('#tuning-resize');
 const tolerance = host.querySelector('#tuning-tolerance');
 const conditions = host.querySelector('#tuning-conditions');
 const measured = host.querySelector('#tuning-measured');
 const fillReference = host.querySelector('#tuning-reference');
 const preview = host.querySelector('#tuning-preview');
 const applyButton = host.querySelector('#tuning-apply');
 const status = host.querySelector('#tuning-status');
 const results = host.querySelector('#tuning-results');
 let epoch = 0, worker = null, proposal = null, base = null, count = 0;

 const say = (message, error = false) => {
  status.textContent = message;
  status.dataset.error = String(error);
 };
 const clear = (message = t('Run the calculation for the current geometry and sound.')) => {
  epoch++;
  worker?.terminate();
  worker = null;
  proposal = base = null;
  results.replaceChildren();
  applyButton.disabled = true;
  preview.disabled = !getDesign()?.holes?.length;
  stopAudio();
  say(message);
 };
 const sync = d => {
  if (base && d !== base) { measured.value = ''; clear(t('Geometry changed. Calculate the proposal again.')); }
  const n = d?.holes?.length || 0;
  host.hidden = !n;
  fillReference.hidden = n !== 5;
  if (n !== count) {
   count = n;
   measured.value = '';
   clear();
  }
  measured.placeholder = n ? Array.from({length: n + 1}, (_, i) => i ? `${i + 1}: ${fmt(60 * 2 ** (i / 12), 3)}` : t('Closed: {frequency}', {frequency: fmt(60, 3)})).join('\n') : '';
  preview.disabled = !n;
 };
 const invalidate = (clearMeasurements = false) => {
  if (clearMeasurements === true) measured.value = '';
  clear(t('Settings changed. Calculate the proposal again.'));
 };
 for (const input of [move,resize,tolerance]) input.addEventListener('input',invalidate);
 for (const input of [relative, absolute]) input.addEventListener('change', invalidate);
 fillReference.onclick = () => {
  if (getDesign()?.holes?.length !== 5) return;
  measured.value = referenceHz.map(n => fmt(n, 3)).join('\n');
  measured.dispatchEvent(new Event('input', {bubbles: true}));
  say(t('Inserted measurements for LöWa · 100% · polyethylene. These reference data apply to a specific print and measurement setup.'));
 };

 const makeButton = (parent, label, variant, open) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.onclick = () => {
   if (!proposal || !base || !canApply() || getDesign() !== base) {
    invalidate();
    return;
   }
   audition({base, proposal, variant, open});
  };
  parent.append(button);
 };
 const showResult = (result,options) => {
  results.replaceChildren();
  const rows = result.rows || [];
  const mean = key => rows.reduce((a, r) => a + Math.abs(r[key] || 0), 0) / Math.max(1, rows.length);
  const worst = key => Math.max(0, ...rows.map(r => Math.abs(r[key] || 0)));
  const lead = document.createElement('p');
  lead.className = 'foot';
  lead.textContent = t('Average error {before} → {after}¢. Largest error {worstBefore} → {worstAfter}¢. {summary}', {before: fmt(mean('beforeCents'), 1), after: fmt(mean('afterCents'), 1), worstBefore: fmt(worst('beforeCents'), 1), worstAfter: fmt(worst('afterCents'), 1), summary: result.improved ? t('The proposal improves tuning in the physical model.') : t('No improvement found.')});
  results.append(lead);
  const listen = document.createElement('div');
  listen.className = 'tuning-listen';
  results.append(listen);
  makeButton(listen, t('▶ Before · all notes'), 'before', null);
  makeButton(listen, t('▶ After · all notes'), 'after', null);
  const table = document.createElement('table');
  table.className = 'tuning-table';
  const headings = table.createTHead().insertRow();
  for (const label of [t('Open holes'), t('Target, Hz'), t('Before, Hz / ¢'), t('After, Hz / ¢'), t('Listen')]) {
   const heading = document.createElement('th');
   heading.scope = 'col';
   heading.textContent = label;
   headings.append(heading);
  }
  const body = document.createElement('tbody');
  for (const row of rows) {
   const tr = document.createElement('tr');
   const cells = [row.open === 0 ? t('0 · closed') : String(row.open), fmt(row.target, 2), `${fmt(row.before, 2)} / ${signed(row.beforeCents)}`, `${fmt(row.after, 2)} / ${signed(row.afterCents)}`];
   for (const value of cells) { const td = document.createElement('td'); td.textContent = value; tr.append(td); }
   const td = document.createElement('td');
   makeButton(td, t('Before'), 'before', row.open);
   makeButton(td, t('After'), 'after', row.open);
   tr.append(td);
   body.append(tr);
  }
  table.append(body);
  // A shared symmetric scale keeps the two predictions visually comparable.
  const span = 25 * Math.ceil(Math.max(25, ...rows.flatMap(r => [Math.abs(r.beforeCents), Math.abs(r.afterCents)])) / 25);
  const caption = table.createCaption();
  caption.textContent = t('Difference from target · flat ← 0 → sharp · range ±{span} ¢', {span});
  rows.forEach((row, i) => {
   [row.beforeCents, row.afterCents].forEach((error, j) => {
    const bar = document.createElement('span');
    bar.className = 'tuning-deviation';
    bar.setAttribute('aria-hidden', 'true');
    bar.style.setProperty('--offset', (50 + 50 * error / span) + '%');
    bar.style.setProperty('--ink', Math.abs(error) <= 5 ? 'var(--accent)' : 'var(--amber)');
    body.rows[i].cells[j + 2].append(bar);
   });
  });
  results.append(table);
  if (options.diameterToleranceMm) {
   const note = document.createElement('p');
   note.className = 'foot';
   note.textContent = t('The forecast includes the largest shift when changing one hole diameter by ±{tolerance} mm. Valid variations are tested one at a time.', {tolerance: options.diameterToleranceMm});
   results.append(note);
   rows.forEach((row,i)=>{
    const value = document.createElement('small');
    value.textContent = Number.isFinite(row.toleranceCents) ? t('Shift {shift} ¢', {shift: fmt(row.toleranceCents, 1)}) : t('Unavailable');
    body.rows[i].cells[3].append(value);
   });
  }
  const save = document.createElement('button');
  save.type = 'button';
  save.textContent = t('Download project with forecast');
  save.onclick = () => {
   if (proposal !== result || getDesign() !== base || !canApply()) return;
   const project = JSON.parse(projectJSON(result.params,getAudio()));
   project.forecast = {
    created:new Date().toISOString(), conditions:conditions.value.trim(),
    original:JSON.parse(projectJSON(getParams(),getAudio())), options, rows,
    limitations:result.limitations
   };
   const link = document.createElement('a');
   link.href = URL.createObjectURL(new Blob([JSON.stringify(project,null,2)],{type:'application/json'}));
   link.download = 'bass-tube-forecast.json';
   link.click();
   setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  };
  results.append(save);
  const changed = document.createElement('div');
  changed.className = 'tuning-changes';
  const proposed = result.design?.holes || [];
  const original = base?.holes || [];
  const diffs = proposed.map((hole, i) => ({hole, old: original[i], i})).filter(({hole, old}) => old && (Math.abs(hole.z - old.z) > .005 || Math.abs(hole.diameter - old.diameter) > .005));
  if (diffs.length) {
   const title = document.createElement('p'); title.textContent = t('Tone-hole geometry'); changed.append(title);
   for (const {hole, old, i} of diffs) {
    const line = document.createElement('p');
    line.textContent = t('{row}. Z {fromZ} → {toZ} mm · Ø {fromDiameter} → {toDiameter} mm', {row: i + 1, fromZ: fmt(old.z), toZ: fmt(hole.z), fromDiameter: fmt(old.diameter), toDiameter: fmt(hole.diameter)});
    changed.append(line);
   }
  } else {
   changed.textContent = t('The hole positions and diameters are unchanged.');
  }
  results.append(changed);
  const cautions = [...(result.limitations || [])];
  if (diffs.some(({hole, old}) => Math.abs(hole.z - old.z) > 10 || Math.abs(hole.diameter - old.diameter) > 1)) {
   cautions.push(t('Moving holes farther increases uncertainty in the measurement-based forecast. Check the tuning after printing.'));
  }
  for (const caution of cautions) {
   const note = document.createElement('p');
   note.className = 'foot';
   note.textContent = caution;
   results.append(note);
  }
  applyButton.disabled = !result.improved || !canApply();
  say(result.improved ? t('Proposal ready. Listen to the result, then apply it if you want to use it.') : t('The physical model found no improvement within the permitted geometry.'));
 };

 preview.onclick = () => {
  const d = getDesign();
  if (!d?.holes?.length || !canApply()) { say(t('Wait for the model to finish.'), true); return; }
  let measuredHz;
  try { measuredHz = getMeasurements(); }
  catch (error) { say(error.message, true); return; }
  if (!move.reportValidity() || !resize.reportValidity() || !tolerance.reportValidity()) return;
  const options = {relative:relative.checked, measuredHz,
   ...(move.value ? {maxMoveMm:move.valueAsNumber} : {}),
   ...(resize.value ? {maxDiameterChangeMm:resize.valueAsNumber} : {}),
   diameterToleranceMm:tolerance.valueAsNumber || 0};
  clear(t('Calculating proposal…'));
  const id = epoch;
  base = d;
  preview.disabled = true;
  const w = worker = new Worker(withLocale(new URL('./tuning-worker.js', import.meta.url)), {type: 'module'});
  const fail = message => {
   if (id !== epoch) return;
   worker?.terminate(); worker = null;
   base = null;
   preview.disabled = false;
   say(message, true);
  };
  w.onmessage = ({data}) => {
   if (id !== epoch || w !== worker || getDesign() !== d || !canApply()) return;
   w.terminate(); worker = null;
   preview.disabled = false;
   if (data.error) { fail(data.error); return; }
   proposal = data.result;
   showResult(proposal,options);
  };
  w.onerror = event => fail(event.message || t('Background calculation failed.'));
  w.onmessageerror = () => fail(t('Could not retrieve the calculation results.'));
  w.postMessage({design: d, audio: getAudio(), options});
 };
 applyButton.onclick = () => {
  if (!proposal || !base || !proposal.improved || getDesign() !== base || !canApply()) {
   invalidate(); return;
  }
  const next = proposal.params;
  clear(t('Proposal applied. Rebuilding the model.'));
  apply(next);
 };
 sync(getDesign());
 return {sync, invalidate};
}
