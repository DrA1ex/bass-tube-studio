import {t, withLocale, locale} from './i18n.js';
const formatHz = Intl.NumberFormat(locale, {minimumFractionDigits: 2, maximumFractionDigits: 2}).format;
const formatDb = Intl.NumberFormat(locale, {maximumFractionDigits: 1, signDisplay: 'exceptZero'}).format;
const minimumDb = -60;

function node(tag, parent, text = '', className = '') {
 const item = document.createElement(tag);
 if (text) item.textContent = text;
 if (className) item.className = className;
 parent.append(item);
 return item;
}

function labelSource(source) {
 if (source.kind === 'membrane') return t('Membrane');
 if (source.kind === 'exit') return t('Outlet');
 return t('Tone hole {number}', {number: source.hole});
}

function variantLabel(request, result) {
 const {design, settings, note} = request;
 const position = design.slider ? t('travel {travel} mm', {travel: formatHz(settings.travel)})
  : design.holes.length ? t('{number} holes open', {number: settings.fingering}) : '';
 const bends = result.bendSource === 'cad' ? t('CAD bends')
  : result.bendSource === 'geometry' ? t('3D bends') : t('1D bore');
 return [t('{note} · {frequency} Hz', {note, frequency: formatHz(result.fundamentalHz)}), position, bends].filter(Boolean).join(' · ');
}

function sourceMap(result) {
 return new Map([
  ...result.sources.map(source => [source.id, {label: labelSource(source), rms: source.rms}]),
  ['total', {label: t('Combined'), rms: result.total.rms}]
 ]);
}

function renderChart(host, current, pinned) {
 host.replaceChildren();
 const live = sourceMap(current.result), fixed = pinned && sourceMap(pinned.result);
 const keys = new Map([...live, ...(fixed || [])]);
 keys.delete('total');
 const sources = [...keys].sort(([a], [b]) => {
  const order = id => id === 'membrane' ? 0 : id === 'exit' ? 1 : 1 + Number(id.slice('hole-'.length));
  return order(a) - order(b);
 });
 sources.push(['total', live.get('total')]);
 const peak = map => Math.max(...[...map.values()].map(({rms}) => rms));
 const reference = peak(fixed || live) || 1;
 const upperDb = Math.max(0, 15 * Math.ceil(20 * Math.log10(peak(live) / reference) / 15));
 const left = db => 100 * (Math.max(minimumDb, db) - minimumDb) / (upperDb - minimumDb);
 const scale = node('div', host, '', 'radiator-scale');
 scale.setAttribute('aria-hidden', 'true');
 const axis = node('div', scale, '', 'radiator-axis');
 for (let db = minimumDb; db <= upperDb; db += 15) {
  const tick = node('span', axis, formatDb(db));
  tick.style.left = left(db) + '%';
 }
 node('span', scale, t('dB'), 'radiator-unit');
 for (const [id, source] of sources) {
  const row = node('div', host, '', 'radiator-row');
  row.dataset.source = id;
  node('span', row, source.label, 'radiator-name');
  const signals = node('div', row, '', 'radiator-signals');
  for (const [variant, map] of [['live', live], ['fixed', fixed]]) {
   if (!map) continue;
   const line = node('div', signals, '', 'radiator-level');
   line.dataset.variant = variant;
   const track = node('span', line, '', 'radiator-track');
   track.setAttribute('aria-hidden', 'true');
   track.style.setProperty('--tick-step', `${100 * 15 / (upperDb - minimumDb)}%`);
   const level = map.get(id);
   const db = level ? 20 * Math.log10(level.rms / reference) : null;
   if (level && level.rms > 0) {
    const fill = node('span', track, '', 'radiator-fill');
    fill.style.width = left(db) + '%';
   }
   const value = db == null ? '—' : db < minimumDb ? '< −60' : formatDb(db);
   const readout = node('span', line, value, 'radiator-value');
   const label = variant === 'live' ? t('Live') : t('Pinned');
   const levelLabel = db == null ? t('source absent') : t('{level} dB', {level: value});
   readout.setAttribute('aria-label', `${label} · ${source.label} · ${levelLabel}`);
  }
 }
}

function sameRequest(previous, next) {
 return previous?.design === next.design && previous.note === next.note &&
  Object.keys(next.settings).every(key => previous.settings[key] === next.settings[key]);
}

export function mountRadiatorUI(host, {isActive, getRequest}) {
 const status = host.querySelector('#radiator-status');
 const chart = host.querySelector('#radiator-chart');
 const legend = host.querySelector('#radiator-legend');
 const pin = host.querySelector('#radiator-pin'), unpin = host.querySelector('#radiator-unpin');
 let worker = null, timer = null, request = null, flight = null, id = 0;
 let current = null, pinned = null;
 const say = (text, error = false) => {
  if (status.textContent !== text) status.textContent = text;
  status.dataset.error = String(error);
 };
 const render = () => {
  pin.disabled = !current || current.id !== id;
  pin.textContent = pinned ? t('Update pinned version') : t('Pin version');
  unpin.hidden = !pinned;
  chart.hidden = legend.hidden = !current;
  if (!current) return;
  legend.replaceChildren();
  node('span', legend, t('Live · {label}', {label: current.label}), 'radiator-live');
  if (pinned) node('span', legend, t('Pinned · {label}', {label: pinned.label}), 'radiator-fixed');
  node('small', legend, pinned
   ? t('0 dB is the peak level of the pinned version.')
   : t('0 dB is the peak level of the current version.'));
  renderChart(chart, current, pinned);
 };
 const stop = () => {
  clearTimeout(timer);
  timer = null;
  worker?.terminate();
  worker = flight = request = null;
 };

 function run() {
  timer = null;
  if (!request || flight) return;
  try {
   if (!worker) {
    worker = new Worker(withLocale(new URL('./radiator-worker.js', import.meta.url)), {type: 'module'});
    worker.onmessage = ({data}) => {
     const completed = flight;
     flight = null;
     if (data.id === id && completed) {
      if (data.error) say(data.error, true);
      else {
       current = {id, result: data.result, label: variantLabel(completed, data.result)};
       say(data.result.feedbackFallback ? t('This version was calculated with feedback disabled.') : '');
       render();
      }
     }
     if (data.id !== id && timer === null) run();
    };
    worker.onerror = event => {
     stop();
     say(event.message || t('Could not calculate source levels.'), true);
    };
    worker.onmessageerror = () => {
     stop();
     say(t('Could not retrieve the results.'), true);
    };
   }
   flight = request;
   worker.postMessage({id, ...request});
  } catch (error) {
   stop();
   say(error.message, true);
  }
 }

 function sync() {
  if (!host.open || !isActive()) { stop(); return; }
  const next = getRequest();
  if (next.message) {
   stop();
   current = null;
   say(next.message);
   render();
   return;
  }
  if (sameRequest(request, next)) return;
  request = next;
  id++;
  pin.disabled = true;
  say(t('Calculating source levels…'));
  clearTimeout(timer);
  timer = setTimeout(run, 90);
 }
 pin.onclick = () => {
  if (current?.id !== id) return;
  pinned = current;
  render();
 };
 unpin.onclick = () => {
  pinned = null;
  render();
 };
 host.addEventListener('toggle', sync);
 return {sync};
}
