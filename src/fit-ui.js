import {t, withLocale, formatNumber} from './i18n.js';
import {readPhysicalCalibration} from './physical-calibration.js';

const fmt = (value, digits = 1) => formatNumber(value, {
 minimumFractionDigits: digits, maximumFractionDigits: digits
});

function make(tag, parent, label = '', className = '') {
 const element = document.createElement(tag);
 if (className) element.className = className;
 element.textContent = label;
 parent.append(element);
 return element;
}

export function mountFitUI(host, {getDesign, getAudio, getMeasurements, getRecording, applyCalibration, audition, stop}) {
 if (!host || [getDesign, getAudio, getMeasurements, getRecording, applyCalibration, audition, stop].some(fn => typeof fn !== 'function')) {
  throw Error(t('Profile fitting requires a model, measurements, and sound and calibration handlers.'));
 }
 const controls = make('div', host, '', 'calibration-buttons');
 const label = make('label', controls, '', 'fit-pitch');
 const fitPitch = make('input', label);
 fitPitch.type = 'checkbox';
 make('span', label, t('Fit pitch too'));
 const calculate = make('button', controls, t('Fit profile'));
 const before = make('button', controls, t('▶ Before · all notes'));
 const after = make('button', controls, t('▶ After · all notes'));
 const accept = make('button', controls, t('Apply profile'));
 for (const button of [calculate, before, after, accept]) button.type = 'button';
 const status = make('p', host, t('Fits timbre from the recording.'), 'calibration-status');
 status.setAttribute('role', 'status');
 const results = make('div', host, '', 'fit-results');
 let fromRecording = true, epoch = 0, worker = null, proposal = null, baseDesign = null, baseAudio = null;

 const say = (message, error = false) => {
  status.textContent = message;
  status.dataset.error = String(error);
 };
 const stopPlayback = () => { try { stop(); } catch {} };
 const clear = (message, stopSound = true) => {
  epoch++;
  worker?.terminate();
  worker = null;
  proposal = baseDesign = baseAudio = null;
  results.replaceChildren();
  calculate.disabled = false;
  before.disabled = after.disabled = accept.disabled = true;
  if (stopSound) stopPlayback();
  say(message);
 };
 const invalidate = () => clear(fromRecording ?
  (fitPitch.checked ? t('Fits timbre and pitch from the recording.') : t('Fits timbre from the recording.')) :
  t('Fits pitch from the entered frequencies.'));
 const current = () => proposal && getDesign() === baseDesign && getAudio() === baseAudio;
 const fail = (id, message) => {
  if (id !== epoch) return;
  clear(message);
  status.dataset.error = 'true';
 };
 const metric = (label, value, unit) => {
  const digits = unit === 'dB' ? 2 : 1;
  return `${label}: ${fmt(value.before,digits)} → ${fmt(value.after,digits)} ${t(unit)}`;
 };

 fitPitch.onchange = invalidate;
 calculate.onclick = () => {
  clear(t('Checking measurements…'));
  let design, audio, measuredHz, spectra = null;
  const keepPitch = fromRecording && !fitPitch.checked;
  try {
   design = getDesign(); audio = getAudio();
   if (!design?.holes?.length || !audio) throw Error(t('Build the model and configure sound first.'));
   const count = design.fingerings.length;
   if (fromRecording) {
    const recording = getRecording();
    if (!recording) throw Error(t('Analyze the recording and check the table. The number of segments must match the number of fingerings ({count}). The allowed range is 20–2000 Hz.', {count}));
    measuredHz = recording.frequencies;
    spectra = recording.spectra;
   } else measuredHz = getMeasurements();
   if (!Array.isArray(measuredHz) || measuredHz.length !== count ||
       measuredHz.filter(n => n != null && Number.isFinite(n) && n > 0).length < 2 ||
       measuredHz.some(n => n != null && (!Number.isFinite(n) || n <= 0))) {
    throw Error(t('At least two measurements are required. Fill all {count} rows in fingering order and use a dash for any missing measurement.', {count}));
   }
   if (keepPitch && (!Array.isArray(spectra) || spectra.filter(levels => Array.isArray(levels) && levels.filter(Number.isFinite).length >= 6).length < 2))
    throw Error(t('Timbre fitting needs at least two segments with detected harmonics. Check the recording and the frequencies in the table.'));
  } catch (error) { say(error?.message || t('Could not read the measurements.'), true); return; }
  say(t('Fitting profile…'));
  const id = epoch;
  baseDesign = design;
  baseAudio = audio;
  calculate.disabled = true;
  try {
   const active = worker = new Worker(withLocale(new URL('./fit-worker.js', import.meta.url)), {type: 'module'});
   active.onmessage = ({data}) => {
    if (id !== epoch || active !== worker) return;
    if (getDesign() !== design || getAudio() !== audio) { invalidate(); return; }
    if (data?.error) { fail(id, data.error); return; }
    const result = data?.result;
    if (!result?.calibration || ![result.beforeCents, result.afterCents].every(Number.isFinite)) {
     fail(id, t('The calculation returned an incomplete proposal.')); return;
    }
    active.terminate(); worker = null;
    calculate.disabled = false;
    proposal = result;
    results.replaceChildren();
    make('p', results, keepPitch ? t('The predicted pitch is preserved.') :
     metric(t('Average tuning error'), {before: result.beforeCents, after: result.afterCents}, '¢'), 'foot');
    if (!keepPitch && Number.isFinite(result.worstAfterCents))
     make('p', results, metric(t('Maximum tuning error'), {before:result.worstBeforeCents, after:result.worstAfterCents}, '¢'), 'foot');
    if (Number.isFinite(result.heldOutCents)) {
     make('p', results, t('Pitch error on held-out notes is {error} ¢', {error: fmt(result.heldOutCents)}), 'foot');
    } else if (!keepPitch) {
     make('p', results, t('There are too few measurements to validate the fit on held-out notes.'), 'foot');
    }
    if (result.usedTimbre && Number.isFinite(result.beforeDb) && Number.isFinite(result.afterDb)) {
     make('p', results, metric(t('Harmonic level error at matched pitch'), {before: result.beforeDb, after: result.afterDb}, 'dB'), 'foot');
     if (result.notes?.length) {
      make('p', results, metric(t('At predicted pitch'), {before:result.predictedBeforeDb, after:result.predictedAfterDb}, 'dB'), 'foot');
      make('p', results, metric(t('Worst note'), {before:result.worstBeforeDb, after:result.worstAfterDb}, 'dB'), 'foot');
      const details = make('details',results);
      make('summary',details,t('Compare by note'));
      make('p',details,t('Timbre error at predicted pitch. Lower values are closer to the recording. The last column shows the pitch error after fitting.'),'foot');
      const table=make('table',details,'','fit-notes');
      const header=make('tr',make('thead',table));
      for(const title of [t('Open holes'),t('Before, dB'),t('After, dB'),t('Tuning, ¢')]) make('th',header,title);
      const body=make('tbody',table);
      for(const item of result.notes){
       const row=make('tr',body);
       make('th',row,String(item.open)).scope='row';
       make('td',row,fmt(item.before,2));
       make('td',row,fmt(item.after,2));
       make('td',row,(item.cents>0?'+':'')+fmt(item.cents));
      }
     }
     if (Number.isFinite(result.heldOutDb))
      make('p', results, t('On held-out notes the error is {matched} dB at matched pitch and {predicted} dB at predicted pitch.', {matched: fmt(result.heldOutDb), predicted: fmt(result.heldOutPredictionDb)}), 'foot');
    } else if (fromRecording) {
     make('p', results, t('Timbre fitting requires at least two segments with detected harmonics.'), 'foot');
    }
    make('p', results, t('This fit uses the current measurements. Listen to both versions and check the result against new measurements.'), 'foot');
    before.disabled = after.disabled = accept.disabled = false;
    say(t('Listen to both versions, then select Apply profile to use the settings.'));
   };
   active.onerror = event => fail(id, event.message || t('Background calculation failed.'));
   active.onmessageerror = () => fail(id, t('Could not retrieve the calculation results.'));
   active.postMessage({design, audio, measuredHz, spectra, keepPitch});
  } catch (error) { fail(id, error?.message || t('Could not start the calculation.')); }
 };
 const listen = calibration => {
  if (!current()) { invalidate(); return; }
  try { audition(calibration); }
  catch (error) { say(error?.message || t('Could not play audio.'), true); }
 };
 before.onclick = () => listen(readPhysicalCalibration(baseAudio?.calibration));
 after.onclick = () => listen(proposal?.calibration);
 accept.onclick = () => {
  if (!current()) { invalidate(); return; }
  const calibration = proposal.calibration;
  try {
   stopPlayback();
   applyCalibration(calibration);
   clear(t('Profile applied. Use the calibration panel to save it in this browser or export it as JSON.'), false);
  } catch (error) { say(error?.message || t('Could not apply the profile.'), true); }
 };
 before.disabled = after.disabled = accept.disabled = true;
 return {
  invalidate,
  setSource(useRecording) {
   fromRecording = useRecording;
   label.hidden = !fromRecording;
   invalidate();
  }
 };
}
