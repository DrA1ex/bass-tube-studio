import {t, formatNumber} from './i18n.js';
import {analyzeRecording} from './recording-pitch.js';

const fmt = value => formatNumber(value, {minimumFractionDigits: 2, maximumFractionDigits: 2});

function make(tag, parent, text = '', className = '') {
 const node = document.createElement(tag);
 node.textContent = text;
 if (className) node.className = className;
 parent.append(node);
 return node;
}

export function mountRecordingUI(host, {
 getCount, onMeasurements, onChange, compare, automatic = false,
 title = t('Measure tuning from a recording'),
 help = t('Record the closed fingering and then each fingering in order, leaving a pause between notes. The file stays on your device.'),
 usedMessage = t('The measured frequencies were sent to tuning. Review the proposal before applying it.')
}) {
 if (!host || typeof getCount !== 'function' || (!automatic && typeof onMeasurements !== 'function')) {
  throw Error(t('Recording analysis requires a container, a note count, and a measurement handler.'));
 }
 if (title) make('h3', host, title, 'recording-title');
 make('p', host, help, 'recording-help');
 const controls = make('div', host, '', 'recording-controls');
 const label = make('label', controls, t('MP3 or WAV file'));
 const file = make('input', label);
 file.type = 'file'; file.accept = '.mp3,.wav,audio/mpeg,audio/wav,audio/x-wav';
 const analyze = make('button', controls, t('Analyze'));
 analyze.type = 'button';
 const status = make('p', host, t('Choose a recording with pauses between notes.'), 'recording-status');
 status.setAttribute('role', 'status');
 const review = make('div', host, '', 'recording-review');
 const footer = make('div', host, '', 'recording-actions');
 const add = make('button', footer, t('Add row')); add.type = 'button';
 const use = automatic ? null : make('button', footer, t('Use frequencies'), 'recording-use');
 if (use) use.type = 'button';
 let source = null;
 let rows = [], token = 0, transferredSpectra = null, transferredCount = 0;

 const say = (text, error = false) => {
  status.textContent = text;
  status.dataset.error = String(error);
 };
 const expected = () => {
  const count = Number(getCount());
  return Number.isInteger(count) && count > 0 && count <= 32 ? count : 0;
 };
 const ready = () => {
  const count = expected();
  return count > 0 && rows.length === count && rows.every(row => row.frequency >= 20 && row.frequency <= 2000);
 };
 const updateState = () => {
  if (use) use.disabled = !ready();
  footer.hidden = automatic && !rows.length;
 };
 const getMeasurements = () => ready() ? {
  frequencies: rows.map(row => Number(row.frequency.toFixed(2))),
  spectra: rows.map(row => row.spectrum ? [...row.spectrum] : null)
 } : null;
 const changed = () => {
  transferredSpectra = null;
  onChange?.();
 };
 const reportRows = (warnings = []) => {
  const count = expected();
  const mismatch = rows.length !== count;
  const advice = mismatch ? t('Check the pauses and correct the number of rows.') : !ready() ?
   t('Check the frequencies. The allowed range is 20–2000 Hz.') : t('Check the frequencies and order.');
  say([t('Recording segments ({found} in table, {count} required).', {found: rows.length, count}), ...warnings, advice].join(' '), !ready() || !!warnings.length);
 };
 const render = () => {
  review.replaceChildren();
  if (!rows.length) { updateState(); return; }
  if (compare && source) make('p',review,t('Select ▶ next to a note time to hear the recording and then the current profile at the same frequency. Both use matched levels.'), 'recording-help');
  const table = make('table', review, '', 'recording-table');
  const head = make('thead', table);
  const headings = make('tr', head);
  for (const text of [t('Order'), t('Time'), t('Frequency, Hz'), t('Quality'), t('Actions')]) make('th', headings, text);
  const body = make('tbody', table);
  rows.forEach((row, index) => {
   const tr = make('tr', body);
   make('td', tr, index === 0 ? t('0 · closed') : String(index));
   const time = make('td',tr);
   if (compare && source && row.start != null) {
    const listen = make('button',time,t('▶ {time} s', {time: fmt(row.start)}),'recording-compare');
    listen.type = 'button';
    listen.setAttribute('aria-label',t('Compare recording and model with {number} holes open', {number: index}));
    listen.onclick = async () => {
     if (!source || index>=expected() || !(row.frequency>=20 && row.frequency<=2000)) {
      say(t('Check the note order and frequency.'),true);
      return;
     }
     const {samples,rate}=source;
     try {
      await compare(index,row.frequency,samples.subarray(Math.round(row.start*rate),Math.round(Math.min(row.end,row.start+5)*rate)),rate);
     } catch (error) { say(error.message,true); }
    };
   } else time.textContent = row.start == null ? t('Manual entry') : t('{start}–{end} s', {start: fmt(row.start), end: fmt(row.end)});
   const frequency = make('td', tr);
   const input = make('input', frequency);
   input.type = 'number'; input.min = '20'; input.max = '2000'; input.step = '0.01';
   input.value = Number.isFinite(row.frequency) ? row.frequency.toFixed(2) : '';
   input.setAttribute('aria-label', index === 0 ? t('Closed note frequency, Hz') : t('Note frequency with {number} holes open, Hz', {number: index}));
   input.oninput = () => {
    const frequency = input.value ? Number(input.value) : null;
    if (frequency === row.frequency) return;
    row.spectrum = null;
    row.frequency = frequency;
    updateState();
    changed();
    reportRows();
   };
   const quality = row.warning || (row.confidence >= 0.7 ? t('Reliable') : t('Check'));
   make('td', tr, quality);
   const actions = make('td', tr, '', 'recording-row-actions');
   const move = (text, delta) => {
    const button = make('button', actions, text);
    button.type = 'button'; button.disabled = index + delta < 0 || index + delta >= rows.length;
    button.setAttribute('aria-label', t('Move note {number} {direction}', {number: index, direction: delta < 0 ? t('up') : t('down')}));
    button.onclick = () => {
     [rows[index], rows[index + delta]] = [rows[index + delta], rows[index]];
     render();
     changed();
     reportRows();
    };
   };
   move('↑', -1); move('↓', 1);
   const remove = make('button', actions, '×');
   remove.type = 'button'; remove.setAttribute('aria-label', t('Delete note {number}', {number: index}));
   remove.onclick = () => { rows.splice(index, 1); render(); changed(); reportRows(); };
  });
  updateState();
 };

 add.onclick = () => {
  if (rows.length >= 32) { say(t('You can review up to 32 segments.'), true); return; }
  rows.push({start: null, end: null, frequency: null, confidence: 0, warning: t('Enter the frequency manually.')});
  render();
  changed();
  reportRows();
 };
 if (use) use.onclick = () => {
  const count = expected();
  if (!count || rows.length !== count) {
   say(t('Found {found} segments, with {count} required. Correct the order or number of rows before using them.', {found: rows.length, count}), true);
   updateState();
   return;
  }
  const frequencies = rows.map(row => Number(row.frequency));
  if (frequencies.some(value => !Number.isFinite(value) || value < 20 || value > 2000)) {
   say(t('Check every frequency. The allowed range is 20–2000 Hz.'), true);
   updateState();
   return;
  }
  try {
   transferredSpectra = rows.map(row => row.spectrum ? [...row.spectrum] : null);
   transferredCount = count;
   onMeasurements(frequencies);
   say(usedMessage);
  } catch (error) { transferredSpectra = null; transferredCount = 0; say(t('Could not use the frequencies. {message}', {message: error.message}), true); }
 };

 analyze.onclick = async () => {
  const selected = file.files?.[0];
  if (!selected) { say(t('Choose an MP3 or WAV file.'), true); return; }
  if (!/\.(?:mp3|wav)$/i.test(selected.name) || selected.size > 50_000_000) {
   say(t('Choose an MP3 or WAV file up to 50 MB.'), true);
   return;
  }
  const current = ++token;
  source = null;
  rows = [];
  render();
  changed();
  analyze.disabled = true;
  say(t('Decoding and detecting notes…'));
  let context;
  try {
   const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
   if (!Context) throw Error(t('Your browser cannot decode audio.'));
   context = new Context();
   const decoded = await context.decodeAudioData(await selected.arrayBuffer());
   if (current !== token) return;
   if (decoded.duration > 120) throw Error(t('The recording must be shorter than two minutes.'));
   // Use the loudest channel rather than averaging potentially inverted stereo.
   let channel = decoded.getChannelData(0), energy = -1;
   for (let c = 0; c < decoded.numberOfChannels; c++) {
    const values = decoded.getChannelData(c);
    let sum = 0;
    for (let i = 0; i < values.length; i += Math.max(1, Math.floor(values.length / 3000))) sum += values[i] ** 2;
    if (sum > energy) { energy = sum; channel = values; }
   }
   const result = analyzeRecording(channel, decoded.sampleRate);
   source = compare ? {samples:channel,rate:decoded.sampleRate} : null;
   rows = result.notes.map(note => ({...note}));
   render();
   reportRows(result.warnings);
   changed();
  } catch (error) {
   if (current !== token) return;
   say(t('Could not analyze the recording. {message}', {message: error.message}), true);
  } finally {
   if (context?.close) try { await context.close(); } catch {}
   if (current === token) analyze.disabled = false;
  }
 };
 file.onchange = () => {
  token++;
  analyze.disabled = false;
  source = null; rows = []; render();
  changed();
  say(t('New recording selected. Select Analyze.'));
 };

 updateState();
 return {
  clear() {
   const hadRecording = !!(file.value || rows.length);
   token++;
   analyze.disabled = false;
   source = null;
   rows = [];
   file.value = '';
   render();
   if (hadRecording) changed();
   say(t('Choose a recording with pauses between notes.'));
  },
  sync() { if (transferredCount !== expected()) transferredSpectra = null; updateState(); },
  getMeasurements,
  getRows() { return rows.map(row => ({...row, spectrum: row.spectrum ? [...row.spectrum] : null})); },
  getSpectra() { return transferredSpectra ? transferredSpectra.map(levels => levels ? [...levels] : null) : null; }
 };
}
