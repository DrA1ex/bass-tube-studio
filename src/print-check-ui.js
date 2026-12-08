import {t, locale} from './i18n.js';
import {comparePrintCheck, freezePrintForecast, matchPrintForecast, parsePrintCheck, printCheckJSON} from './print-check.js';
import {mountRecordingUI} from './recording-ui.js';
import {parseMeasuredHz} from './tuning-ui.js';

const storageKey = 'bass-tube-print-check-v1';
const sourceNames = {
 'physical-model': t('Physical model'),
 'tuning-proposal': t('Tone-hole tuning forecast'),
 'measurement-assisted-tuning': t('Tuning forecast from original measurements')
};
const formatter = (digits, signDisplay = 'auto') => Intl.NumberFormat(locale, {
 minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay
});
const hz = formatter(2).format;
const cents = formatter(1).format;
const signedCents = formatter(1, 'exceptZero').format;
const date = Intl.DateTimeFormat(locale, {dateStyle: 'medium', timeStyle: 'short'}).format;
const display = (value, format) => value == null ? '—' : format(value);

function append(parent, tag, text = '') {
 const node = document.createElement(tag);
 node.textContent = text;
 parent.append(node);
 return node;
}

function notice(node, message = '', error = false) {
 node.textContent = message;
 node.dataset.error = String(error);
 node.hidden = !message;
}

function addTable(parent, className, headings) {
 const table = append(parent, 'table');
 table.className = className;
 const header = table.createTHead().insertRow();
 headings.forEach(label => { append(header, 'th', label).scope = 'col'; });
 return table.createTBody();
}

function renderComparison(host, forecast, takes) {
 const {rows, summary} = comparePrintCheck(forecast, takes);
 host.replaceChildren();
 const intervals = rows.length > 1;
 if (takes.length) {
  const intro = append(host, 'p',
   t('The summary uses absolute errors from each measurement. Note rows show signed averages. A positive value means a higher note or a wider interval.'));
  intro.className = 'foot';
  const metrics = addTable(host, 'print-check-summary', [t('Metric, ¢'), t('Average'), t('Worst')]);
  const items = [
   [t('Pitch error'), summary.absolute],
   [t('Interval error from closed fingering'), summary.fromClosed],
   [t('Step interval error'), summary.step],
   [t('Measurement spread'), summary.spread]
  ];
  for (const [label, metric] of items) {
   if (!metric) continue;
   const row = metrics.insertRow();
   append(row, 'th', label).scope = 'row';
   append(row, 'td', cents(metric.mean));
   append(row, 'td', cents(metric.worst));
  }
 }

 const wrapper = append(host, 'div');
 wrapper.className = 'print-check-table-wrap';
 wrapper.setAttribute('role', 'region');
 wrapper.setAttribute('aria-label', t('Forecast and measurements by note'));
 wrapper.tabIndex = 0;
 const headings = [intervals ? t('Open holes') : t('Note'), t('Forecast, Hz')];
 if (takes.length) {
  headings.push(t('Measured, Hz'), t('Pitch difference, ¢'));
  if (intervals) headings.push(t('Interval from closed, ¢'), t('Step difference, ¢'));
  if (takes.length > 1) headings.push(t('Spread, ¢'));
 }
 const notes = addTable(wrapper, 'print-check-notes', headings);
 for (const note of rows) {
  const row = notes.insertRow();
  const label = intervals ? (note.open === 0 ? t('Closed') : String(note.open)) : forecast.geometry?.slider ? t('Slide') : t('Fundamental');
  append(row, 'th', label).scope = 'row';
  append(row, 'td', hz(note.predictedHz));
  if (!takes.length) continue;
  append(row, 'td', display(note.measuredHz, hz));
  append(row, 'td', display(note.absoluteCents, signedCents));
  if (intervals) {
   append(row, 'td', display(note.fromClosedCents, signedCents));
   append(row, 'td', display(note.stepCents, signedCents));
  }
  if (takes.length > 1) append(row, 'td', display(note.spreadCents, cents));
 }
}

function modelLabel(forecast) {
 const params = forecast.project.params;
 if (params.source === 'whistle') {
  const termination = params.termination === 'stopped' ? t('stopped end') : t('open end');
  return t('whistle · {termination} · window correction {correction} mm', {termination, correction: cents(params.whistleMouthCorrection)});
 }
 const profile = forecast.project.audio.calibration;
 const bend = forecast.bendSource === 'cad' ? t('CAD bends')
  : forecast.bendSource === 'geometry' ? t('3D bend correction from the generator')
   : t('1D bore');
 return t('{bend} · compliance {compliance} mL · offset {offset} ¢', {bend, compliance: cents(profile.complianceMl), offset: signedCents(profile.pitchCents)});
}

export function mountPrintCheckUI(host, {getCurrent, getTuningHz, download, onSendToTuning = null}) {
 const $ = id => host.querySelector('#print-check-' + id);
 const freeze = $('freeze'), open = $('open'), file = $('file'), save = $('save'), undo = $('undo');
 const forecastConditions = $('forecast-conditions');
 const body = $('body'), source = $('source'), match = $('match'), status = $('status'), results = $('results');
 const nextWrap = $('next'), toTuning = $('to-tuning'), transferHelp = $('transfer-help');
 const measured = $('hz'), conditions = $('conditions'), add = $('add'), copy = $('copy'), inputStatus = $('input-status');
 const takesPanel = $('takes'), takesList = takesPanel.querySelector('ol');
 let check = null, previous, loadRevision = 0;
 let matchCache;
 try {
  const stored = localStorage.getItem(storageKey);
  if (stored) check = parsePrintCheck(stored);
 } catch {
  notice(status, t('The saved check could not be read. You can open it from a JSON file.'), true);
 }
 forecastConditions.value = check?.forecast.conditions || '';

 const recording = mountRecordingUI($('recording'), {
  getCount: () => check?.forecast.rows.length || 0,
  title: '',
  help: t('Record the scale with pauses between notes. The file stays on your device.'),
  usedMessage: t('Frequencies copied to the measurement fields. Check them and add the scale.'),
  onMeasurements: values => {
   measured.value = values.map(value => value.toFixed(2)).join('\n');
   notice(inputStatus);
   measured.focus();
  }
 });

 const hasTransferData = current => !!check?.takes.length &&
  typeof onSendToTuning === 'function' && !!current?.design.holes.length;
 const matchCurrent = current => {
  const {design, audio, travel} = current;
  if (!matchCache || matchCache.forecast !== check.forecast || matchCache.design !== design ||
      matchCache.calibration !== audio.calibration || matchCache.travel !== travel) {
   matchCache = {
    forecast: check.forecast, design, calibration: audio.calibration, travel,
    result: matchPrintForecast(check.forecast, current)
   };
  }
  return matchCache.result;
 };

 const sync = () => {
  const current = getCurrent();
  freeze.disabled = !current;
  if (!check || !host.open) return;
  const canOfferTransfer = hasTransferData(current);
  nextWrap.hidden = !canOfferTransfer;
  if (!current) {
   toTuning.disabled = true;
   copy.hidden = true;
   match.textContent = t('Build the model to compare it with the current project.');
   match.dataset.mismatch = 'false';
   return;
  }
  const {geometry, profile, travel: sameTravel} = matchCurrent(current);
  toTuning.disabled = !(canOfferTransfer && geometry && sameTravel);
  transferHelp.textContent = !geometry
   ? t('Open the project used for this forecast to transfer the measurements.')
   : !sameTravel
   ? t('Return the slide to its saved forecast position to transfer the measurements.')
   : t('Copies the measured frequencies to tone-hole tuning for the next print.');
  const differences = [!geometry && t('geometry'), !profile && t('profile'), !sameTravel && t('slide position')].filter(Boolean);
  copy.hidden = !geometry || !sameTravel || !getTuningHz().trim();
  match.textContent = differences.length
   ? t('Differences from the current project include {differences}. Measurements are compared with the saved forecast.', {differences: differences.join(', ')})
   : t('The geometry, profile, and slide position match the current project.');
  match.dataset.mismatch = String(differences.length > 0);
 };

 const render = () => {
  body.hidden = save.disabled = !check;
  undo.hidden = previous === undefined;
  freeze.textContent = check ? t('Replace with current forecast') : t('Save current forecast');
  if (check) {
   const {forecast, takes} = check;
   const model = modelLabel(forecast);
   source.textContent = [
    sourceNames[forecast.source], date(new Date(forecast.createdAt)), model,
    forecast.geometry?.slider ? t('travel {travel} mm', {travel: hz(forecast.travel)}) : '',
    forecast.conditions
   ].filter(Boolean).join(' · ');
   $('order').textContent = forecast.rows.length > 1
    ? t('Enter {count} frequencies, one per line. Start with all holes closed, then open them in order.', {count: forecast.rows.length})
    : forecast.geometry?.slider ? t('Enter the frequency for the saved slide position.') : t('Enter the measured fundamental frequency.');
   renderComparison(results, forecast, takes);
   takesPanel.hidden = !takes.length;
   takesPanel.querySelector('summary').textContent = t('Saved measurements ({count})', {count: takes.length});
   takesList.replaceChildren();
   takes.forEach((take, index) => {
    const item = append(takesList, 'li');
    const text = append(item, 'div');
    append(text, 'span', t('{frequencies} Hz', {frequencies: take.hz.map(hz).join(' · ')}));
    if (take.conditions) append(text, 'small', take.conditions);
    const remove = append(item, 'button', t('Delete'));
    remove.type = 'button';
    remove.setAttribute('aria-label', t('Delete measurement {number}', {number: index + 1}));
    remove.onclick = () => commit({...check, takes: takes.filter((_, i) => i !== index)}, t('Measurement {number} deleted.', {number: index + 1}));
   });
  }
  sync();
 };

 function commit(next, message, {node = status, undoing = false} = {}) {
  const json = next ? printCheckJSON(next.forecast, next.takes) : null;
  loadRevision++;
  if (check?.forecast !== next?.forecast) {
   forecastConditions.value = next?.forecast.conditions || '';
   measured.value = conditions.value = '';
   recording.clear();
   notice(inputStatus);
  }
  previous = undoing ? undefined : check;
  check = next;
  try {
   if (json) localStorage.setItem(storageKey, json);
   else localStorage.removeItem(storageKey);
  } catch {
   message += t(' Browser storage is unavailable. Download JSON to keep this check.');
  }
  if (node !== status) notice(status);
  notice(node, message);
  render();
 }

 freeze.onclick = () => {
  const current = getCurrent();
  if (!current) return;
  try {
   const forecast = freezePrintForecast({...current, conditions: forecastConditions.value});
   commit({forecast, takes: []}, t('Forecast saved to the current project. Download the JSON before printing, then add your actual measurements here after printing.'));
  } catch (error) { notice(status, error.message, true); }
 };
 open.onclick = () => file.click();
 file.onchange = async () => {
  const selected = file.files?.[0];
  if (!selected) return;
  const id = ++loadRevision;
  file.value = '';
  try {
   const next = parsePrintCheck(await selected.text());
   if (id === loadRevision) commit(next, t('Forecast opened from JSON.'));
  } catch (error) {
   if (id === loadRevision) notice(status, t('Could not open JSON. {message}', {message: error.message}), true);
  }
 };
 save.onclick = () => {
  if (check) download(printCheckJSON(check.forecast, check.takes), 'bass-tube-print-check.json', 'application/json');
 };
 undo.onclick = () => {
  if (previous !== undefined) commit(previous, t('Last change undone.'), {undoing: true});
 };
 add.onclick = () => {
  if (!check) return;
  try {
   const values = parseMeasuredHz(measured.value, check.forecast.rows.length);
   if (!values || values.some(value => value == null)) throw Error(t('Enter the frequency of every note in the scale.'));
   const take = {hz: values, conditions: conditions.value.trim()};
   commit({...check, takes: [...check.takes, take]}, t('Scale added.'), {node: inputStatus});
   measured.value = '';
  } catch (error) { notice(inputStatus, error.message, true); }
 };
 copy.onclick = () => {
  if (copy.hidden) return;
  measured.value = getTuningHz();
  notice(inputStatus, t('Frequencies copied. Check them and add the scale.'));
  measured.focus();
 };
 if (toTuning) {
  toTuning.onclick = () => {
   const current = getCurrent();
   if (!hasTransferData(current)) return;
   const {geometry, travel} = matchCurrent(current);
   if (!geometry || !travel) return;
   const lines = check.forecast.rows.map((_, rowIndex) => {
    const values = check.takes
     .map(take => Number(take.hz?.[rowIndex]))
     .filter(value => Number.isFinite(value) && value > 0);
    if (!values.length) return '—';
    const avg = values.reduce((sum, value) => sum + value, 0) / values.length;
    return avg.toFixed(2);
   });
   onSendToTuning(lines.join('\n'));
  };
 }
 host.addEventListener('toggle', sync);
 render();
 return {sync};
}
