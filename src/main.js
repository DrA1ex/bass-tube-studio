import {formatNumber, locale, plural, saveLanguage, t, translatePage, withLocale} from './i18n.js';
import {resultParams} from './ergonomics.js';
import {createHeldPlayer} from './held-player.js';
import {mountWizard} from './wizard.js';
import {chosenStraightCount, instrumentMode, releaseResolvedLayout, setInstrumentMode} from './instrument-mode.js';
import {
 cloneParams,
 manualHoleOverride,
 manualOverrideCount,
 releaseHolePosition,
 resetHoleOverride,
 createPlacementSnapshot
} from './ui-state.js';
import {renderHoleEditor, renderSideEditor, renderAngleWheel} from './hole-editor.js';
import {retainedIndex, cameraDirection, cameraBasis} from './view-state.js';
import {defaults, limits, noteName, noteFrequency, foldOffsetLimit, tonicOctaveLimit} from './design.js';
import {audioDefaults, readProject, projectJSON, allowedQuality} from './project.js';
import {mountPhysicalCalibration} from './calibration-ui.js';
import {mountRecordingUI} from './recording-ui.js';
import {mountPrintCheckUI} from './print-check-ui.js';
import {mountRadiatorUI} from './radiator-ui.js';
import {listeningPair} from './listening-pair.js';
import {mountFitUI} from './fit-ui.js';
import {mountTuningUI, parseMeasuredHz} from './tuning-ui.js';
import {handErgonomics, holeSteps, holeIntervals, holeMouth, tuningError, tuningTolerance, remapNotePins} from './holes.js';
import {sliderModes, sliderMesh} from './slider.js';
import {mouthpieceSpec} from './mouthpiece.js';
import {whistleEnabled, whistleReport, whistleResumeKeys} from './whistle.js';
import {estimatePrint, formatDuration} from './print-estimate.js';
import {stl} from './mesh.js';
import {Viewer} from './viewer.js';
import {modalProperties, modeWeights} from './physics.js';
import {analyzePhysicalImpedance} from './physical-audio.js';
import {createFieldView} from './field-view.js';
import {wav, Player, synthesize} from './audio.js';
import {playableNotes, sliderNote, makeSequence, noteSound, SAMPLE_RATE} from './playback.js';

const $ = id => document.getElementById(id);
const storage = 'bass-tube-studio-v1';
const languageResumeKey = 'bass-tube-studio-language-resume';
translatePage();
const languageSelect = $('language');
languageSelect.value = locale;
const sliderNames = {end: t('Extending end'), u: 'U', uu: 'UU', uauto: 'U-auto'};
const sliderKindOf = d => d?.slider ? d.slider.kind || 'end' : null;
const lowerSlider = d => !!d?.slider && sliderKindOf(d) !== 'end';

let params = {...defaults, autoFitFolds: true, autoHoleDiameter: true, droneLayout: 'interleaved'};
let audio = {...audioDefaults};
let languageResume = null;
try {
 languageResume = JSON.parse(sessionStorage.getItem(languageResumeKey));
 sessionStorage.removeItem(languageResumeKey);
 const stored = JSON.parse(localStorage.getItem(storage));
 if (stored) ({params, audio} = readProject(stored, {legacy: true}));
 if (languageResume?.project) ({params, audio} = readProject(languageResume.project));
} catch {}

let savedParams = cloneParams(params);
let current = null, worker = null, exportJob = null, timer = null, revision = 0;
let viewer = null, previewDone = false, previewReady = false;
let lastCompletePreview = null, previewIntermediate = false;
let fingering = 0, slideFraction = 0, slideModes = null, noteList = [];
let playing = false, playingId = null, replay = null, playMode = null;
let importRevision = 0, importWorker = null;
let pending = false, failed = false;
let straightCountRejected = null, layoutAlternative = null;
let adjustWorker = null, adjustChoice = null, adjustRevision = 0;
let selectedHole = 0, placementTrial = null;
const undoStack = [];
const maxUndo = 25;
let lastUndoKey = '', lastUndoAt = 0;
let placementView = 'side', placementAzimuth = null, ergonomicWorker = null;
let draftDesign = null, draftWorker = null, draftQueue = null, draftBusy = null;
let draftTimer = null, draftCountdown = null, draftEpoch = 0, draftDragging = false, groupMove = true;
let draftSearchBase = null, draftSearchId = 0;
const draftDelay = 3000;
let wizard = null, reportVolumeNode = null;
let radiatorUI = null;
let postprintNoHoles = null;
let ergGeometry = null, emptyErgonomic = null, ergonomicDetails = null, fitLabel = null;
let asymInput = null, ergGroup = null;
let ergHeight = null, ergHeightRange = null, quickPlay = null, apply3d = null, ergonomicButton = null;

function persist() {
 try { localStorage.setItem(storage, projectJSON(savedParams, audio)); } catch {}
}

function setStatus(text, state = 'ready') {
 const elStatus = $('status');
 elStatus.textContent = text;
 elStatus.dataset.state = state;
}

function centSeverity(cents) {
 const a = Math.abs(cents);
 return a <= tuningTolerance ? 'ok' : a <= 15 ? 'warn' : 'bad';
}

function paintRange(input) {
 if (!input || input.type !== 'range') return;
 const min = Number(input.min) || 0;
 const max = Number(input.max) || 100;
 const val = Number(input.value);
 const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
 input.style.setProperty('--pct', `${pct.toFixed(1)}%`);
}

let toastTimer = null;
function hideToast() {
 clearTimeout(toastTimer);
 toastTimer = null;
 const box = $('toast');
 if (box) {
  box.hidden = true;
  box.replaceChildren();
 }
}

function showToast(message, actionLabel = '', onAction = null, duration = 9000) {
 const box = $('toast');
 if (!box) return;
 clearTimeout(toastTimer);
 box.replaceChildren();
 el('span', {text: message}, box);
 if (actionLabel && onAction) {
  const btn = el('button', {type: 'button', class: 'toast-action', text: actionLabel}, box);
  btn.onclick = () => { hideToast(); onAction(); };
 }
 const close = el('button', {type: 'button', class: 'toast-close', text: '×', 'aria-label': t('Dismiss notification')}, box);
 close.onclick = hideToast;
 box.hidden = false;
 toastTimer = setTimeout(hideToast, duration);
}

function audioChanged() {
 fitUI.invalidate();
 tuningUI?.invalidate();
 printCheckUI.sync();
 wizard?.setMeta('sound',audio.model==='physical'?t('geometry-based'):t('simplified'));
 if (holdRequested && current) {
  queueHeldUpdate();
  persist();
  renderSpectrum(current);
  return;
 }
 fieldView.clear();
 targetPlayer.stop();
 replay = null;
 stopHeld(); player.stop();
 transportState(false);
 persist();
 if (current) renderSpectrum(current);
}

const player = new Player();
const targetPlayer = new Player();
let holdRequested=false, holdTimer=0;
const holdButton=$('hold-note');
const heldPlayer=createHeldPlayer(player,{
 onState(active){
  if (!active) fieldView.stop();
  transportState(active);
  if (active) markHeld();
 },
 onTrace(traces){
  if (holdRequested && current) fieldView.held(current,traces,heldPlayer);
 },
 onError(error){stopHeld();setError(t('Could not hold the note. ')+error.message);}
});
function markHeld(){
 const n=selectedNote(current);
 playMode='held';
 playingId=n.id;
 $('playback-status').textContent=t('Holding ')+n.note+t(' · Esc to stop');
 refreshKeys();
}
function stopHeld(){
 clearTimeout(holdTimer);holdTimer=0;
 holdRequested=false;
 holdButton.setAttribute('aria-pressed','false');
 holdButton.textContent=t('Hold');
 heldPlayer.stop();
 syncMobileFieldBar();
}
function queueHeldUpdate(){
 if(holdTimer) return;
 if (heldPlayer.active) markHeld();
 holdTimer=setTimeout(()=>{
  holdTimer=0;
  if(holdRequested && current) void heldPlayer.update(current,selectedNote(current),audio);
 },32);
}
holdButton.onclick=()=>{
 if(holdRequested){stopHeld();return;}
 if(!current || pending || failed) return;
 targetPlayer.stop();player.stop();fieldView.clear();replay=null;
 holdRequested=true;
 holdButton.setAttribute('aria-pressed','true');
 holdButton.textContent=t('Release');
 syncMobileFieldBar();
 void heldPlayer.start(current,selectedNote(current),audio);
};
window.addEventListener('pagehide',stopHeld);
const fieldView = createFieldView(() => viewer, () => audio, player, capture => {
 if (!current || pending || failed || draftDesign) return null;
 targetPlayer.stop();
 stopHeld(); player.stop();
 const note = selectedNote(current);
 makeSequence(current, [note], {...audio, excitation:'impulse', bipolarProbe:true, duration:.3, volume:1, onField:capture});
 return current;
});

function el(tag, props = {}, parent) {
 const e = document.createElement(tag);
 for (const [k, v] of Object.entries(props)) {
  if (k === 'text') e.textContent = v;
  else if (k === 'class') e.className = v;
  else e.setAttribute(k, v);
 }
 parent?.append(e);
 return e;
}

const svgNS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs, parent) {
 const node = document.createElementNS(svgNS, tag);
 for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
 parent.append(node);
 return node;
}

let orbitRaf = 0;
function renderAxisGizmo(yaw, pitch) {
 const host = $('axis-gizmo');
 if (!host) return;
 const z = cameraDirection(yaw, pitch);
 const {right, up} = cameraBasis(z);
 const cx = 36, cy = 36, r = 21;
 const axes = [
  {label: 'X', vec: [1, 0, 0], color: '#ef6b6b', view: 'right', title: t('View along +X (0°)')},
  {label: 'Y', vec: [0, 1, 0], color: '#3dd68c', view: 'back', title: t('View along +Y (90°)')},
  {label: 'Z', vec: [0, 0, 1], color: '#4da8ff', view: 'top', title: t('Top view (+Z)')}
 ].map(a => {
  const sx = cx + (a.vec[0] * right[0] + a.vec[1] * right[1] + a.vec[2] * right[2]) * r;
  const sy = cy - (a.vec[0] * up[0] + a.vec[1] * up[1] + a.vec[2] * up[2]) * r;
  const depth = a.vec[0] * z[0] + a.vec[1] * z[1] + a.vec[2] * z[2];
  return {...a, sx, sy, depth};
 }).sort((a, b) => a.depth - b.depth);

 host.replaceChildren();
 const svg = svgEl('svg', {viewBox: '0 0 72 72', width: 72, height: 72}, host);
 svgEl('circle', {cx, cy, r: 32, class: 'gizmo-bg'}, svg);
 for (const a of axes) {
  const back = a.depth < -0.15;
  const g = svgEl('g', {
   class: 'gizmo-axis',
   'data-axis': a.label.toLowerCase(),
   role: 'button',
   tabindex: '0',
   'aria-label': a.title,
   opacity: back ? '0.52' : '1'
  }, svg);
  const titleEl = svgEl('title', {}, g);
  titleEl.textContent = a.title;
  svgEl('line', {
   x1: cx, y1: cy, x2: a.sx.toFixed(1), y2: a.sy.toFixed(1),
   stroke: a.color, 'stroke-width': back ? '1.6' : '2.2', 'stroke-linecap': 'round'
  }, g);
  svgEl('circle', {
   cx: a.sx.toFixed(1), cy: a.sy.toFixed(1), r: back ? '7.5' : '8.5',
   fill: a.color
  }, g);
  const txt = svgEl('text', {
   x: a.sx.toFixed(1), y: (a.sy + 3.1).toFixed(1),
   'text-anchor': 'middle', 'font-size': '9', 'font-weight': '800', fill: '#0c131a',
   'pointer-events': 'none'
  }, g);
  txt.textContent = a.label;
  const snap = () => {
   if (!viewer) return;
   viewer.setView(a.view);
   $('camera-view').value = a.view;
  };
  g.addEventListener('click', snap);
  g.addEventListener('keydown', ev => {
   if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); snap(); }
  });
 }
 svgEl('circle', {cx, cy, r: 2.2, class: 'gizmo-origin'}, svg);
}

try {
 viewer = new Viewer($('view'));
 renderAxisGizmo(viewer.yaw, viewer.pitch);
 $('view').addEventListener('viewer-camera', e => {
  renderAxisGizmo(e.detail.yaw, e.detail.pitch);
 });
 $('view').addEventListener('viewer-reset', () => { $('camera-view').value = 'iso'; });
 $('view').addEventListener('viewer-orbit', e => {
  const d = draftDesign || current;
  if (!d || !d.holes.length || placementView !== 'side' || draftDragging) return;
  if (wizard && wizard.step !== 'holes') return;
  const deg = ((Math.round(e.detail.yaw * 180 / Math.PI) % 360) + 360) % 360;
  const diff = Math.abs(((deg - (placementAzimuth ?? 0) + 540) % 360) - 180);
  if (diff < 2) return;
  placementAzimuth = deg;
  if (orbitRaf) return;
  orbitRaf = requestAnimationFrame(() => {
   orbitRaf = 0;
   const active = draftDesign || current;
   if (active && active.holes.length && placementView === 'side' && !draftDragging) {
    drawHoleGraphic(active);
   }
  });
 });
} catch (e) {
 $('mesh-info').textContent = e.message + t(' STL export is available.');
 $('view').removeAttribute('tabindex');
 for (const control of document.querySelectorAll('.view-actions button, .view-actions select')) control.disabled = true;
 el('div', {
  class: 'preview-unavailable',
  text: t('WebGL 2 is unavailable. Geometry and STL export still work. Enable hardware acceleration in your browser for the 3D preview.')
 }, $('view').parentElement);
}

const groups = [
 [t('Geometry'), [
  ['outer', t('Tube diameter, mm'), 0.1],
  ['wall', t('Wall thickness, mm'), 0.1],
  ['radius', t('Minimum bend radius, mm'), 0.1, {value: 0, label: t('Auto'), fallback: 10}],
  ['gap', t('Wall gap or overlap, mm'), 0.1],
  ['floor', t('Base floor thickness, mm'), 0.1]
 ]],
 [t('Membrane fitting'), [
  ['module', t('Module bore, mm'), 0.01],
  ['seat', t('End diameter, mm'), 0.01, {value: 0, label: t('Auto'), fallback: 15}],
  ['seatLength', t('Fitting length, mm'), 0.1],
  ['transition', t('Transition length, mm'), 0.1, {value: 0, label: t('Auto'), fallback: 12}]
 ]],
 [t('Mouthpiece and membrane holder'), [
  ['headSocketClearance', t('Clearance at the tube fitting, mm'), 0.05],
  ['headChamberGap', t('Air chamber gap, mm'), 0.1],
  ['headChamberHeight', t('Membrane chamber height, mm'), 0.5],
  ['headBlowLength', t('Air duct length, mm'), 1],
  ['headBlowAngle', t('Air duct angle, °'), 1],
  ['headMembraneClearance', t('Cap clearance for the membrane, mm'), 0.05],
  ['headCapHeight', t('Cap height, mm'), 0.5]
 ]],
 [t('Printer build volume'), [
  ['width', t('X, mm'), 1],
  ['depth', t('Y, mm'), 1],
  ['height', t('Z, mm'), 1],
  ['headReserve', t('Head clearance, mm'), 1]
 ]],
 [t('Acoustic corrections'), [
  ['headCorrection', t('Head correction, mm'), 0.1],
  ['bendCorrection', t('Per bend, mm'), 0.1],
  ['endCorrection', t('Open end × R'), 0.01],
  ['speed', t('Speed of sound, m/s'), 0.1],
  ['a4', t('A4, Hz'), 0.1]
 ]]
];

const controls = new Map();
const audioFields = new Map();

function field(parent, key, label, step, range, source, onchange, auto = null) {
 const row = el('div', {class: auto ? 'field has-auto' : 'field'}, parent);
 const id = 'field-' + key;
 let autoInput = null;
 let lastManual = auto ? (source()[key] !== auto.value ? source()[key] : auto.fallback) : 0;
 if (auto) {
  const wrap = el('div', {class: 'field-label-wrap'}, row);
  el('label', {for: id, text: label}, wrap);
  const autoWrap = el('label', {class: 'auto-pill'}, wrap);
  autoInput = el('input', {type: 'checkbox', 'aria-label': `${label}: ${auto.label}`}, autoWrap);
  el('span', {text: auto.label}, autoWrap);
 } else {
  el('label', {for: id, text: label}, row);
 }
 const n = el('input', {id, type: 'number', min: range[0], max: range[1], step, value: source()[key]}, row);
 const r = el('input', {type: 'range', 'aria-label': label, min: range[0], max: range[1], step, value: source()[key]}, row);
 const syncAuto = auto ? val => {
  const isAuto = Number(val) === auto.value;
  autoInput.checked = isAuto;
  row.classList.toggle('is-auto', isAuto);
  if (!isAuto && Number.isFinite(Number(val))) lastManual = Number(val);
 } : null;
 if (autoInput) {
  autoInput.addEventListener('change', () => {
   const nextVal = autoInput.checked ? auto.value : Math.max(range[0], Math.min(range[1], lastManual));
   n.value = r.value = nextVal;
   paintRange(r);
   syncAuto(nextVal);
   onchange(key, nextVal);
  });
  syncAuto(source()[key]);
 }
 n.addEventListener('input', () => {
  if (n.value !== '' && n.validity.valid) {
   const v = Number(n.value);
   r.value = n.value;
   paintRange(r);
   syncAuto?.(v);
   onchange(key, v, 360);
  }
 });
 n.addEventListener('change', () => {
  if (n.value === '' || !n.validity.valid) {
   n.value = source()[key];
   syncAuto?.(source()[key]);
  } else if (timer) {
   schedule(0);
  }
 });
 r.addEventListener('input', () => {
  const v = Number(r.value);
  n.value = r.value;
  paintRange(r);
  syncAuto?.(v);
  onchange(key, v, 100);
 });
 paintRange(r);
 return {n, r, row, range, syncAuto};
}

function clearResolvedPlacement({keepFolds = false} = {}) {
 if (!params.placementResolved) return;
 params.placementResolved = false;
 params.resolvedCount = 0;
 params.holeOverrides = [];
 if (!keepFolds) params.foldOffsets = [];
}

function clearTonicLayout() {
 if (params.countFromFold === true) params = releaseResolvedLayout(params);
 else clearResolvedPlacement();
}

function markWhistleHoleEdits() {
 if (!whistleEnabled(params) || !params.whistleResume) return;
 for (const key of ['holeCount', 'scale', 'customSteps', 'holeOverrides']) delete params.whistleResume[key];
}

function change(k, v, delay = 100) {
 const before = holeSteps(params);
 if (params[k] !== v) {
  pushUndoCoalesced(`param:${k}`);
  if (k === 'note' || k === 'length') clearTonicLayout();
  else if (!['whistlePressure', 'whistleCover'].includes(k) && (params.sliderSteps || !['sliderKind', 'sliderPairs'].includes(k))) {
   clearResolvedPlacement({
    keepFolds: ['fingerClearance', 'holeSide', 'handSpan', 'holeDiameter', 'autoHoleDiameter'].includes(k)
   });
  }
  if (k === 'holeCount') markWhistleHoleEdits();
 }
 params[k] = v;
 if (k === 'note') refreshTonicKeys(true);
 if (['note', 'a4', 'holeCount', 'scale'].includes(k)) targetPlayer.stop();
 if (k === 'holeCount') params.holeOverrides = remapNotePins(before, holeSteps(params), params.holeOverrides);
 if (['note', 'a4', 'holeCount', 'scale'].includes(k)) updateNoteEditor();
 updateWizardMeta();
 schedule(delay);
}

function setStraightCount(count) {
 pushUndo();
 params = {...releaseResolvedLayout(params), count};
 sync();
 schedule(0);
}

const root = $('controls');
function labeledSelect(parent, id, label, options) {
 const row = el('div', {class: 'field'}, parent);
 el('label', {for: id, text: label}, row);
 const select = el('select', {id}, row);
 for (const [value, text] of options) el('option', {value, text}, select);
 return select;
}

const sourceFields = el('fieldset', {}, root);
el('legend', {text: t('Instrument')}, sourceFields);
const whistleSource = labeledSelect(sourceFields, 'whistle-source', t('Sound source'), [['membrane', t('Membrane')], ['whistle', t('Whistle')]]);
const instrumentModeInput = labeledSelect(sourceFields, 'instrument-mode', t('Mode'), [
 ['melody', t('Melody')], ['drone', t('Melody with drone')], ['slider', t('Slider')]
]);
instrumentModeInput.setAttribute('aria-describedby', 'instrument-mode-help');
const instrumentHelp = el('p', {id: 'instrument-mode-help', class: 'foot'}, sourceFields);
const whistleTermination = labeledSelect(sourceFields, 'whistle-termination', t('Far end'), [['open', t('Open bore')], ['stopped', t('Stopped')]]);
const whistleHead = labeledSelect(sourceFields, 'whistle-head', t('Head'), [['side', t('Side')], ['axial', t('Axial')]]);
whistleSource.onchange = () => {
 const source = whistleSource.value;
 if (source === params.source) return;
 pushUndo(placementSnapshot());
 if (source === 'whistle') {
  if (params.sliderSteps) params = setInstrumentMode(params, 'melody');
  const whistleResume = Object.fromEntries(whistleResumeKeys.map(k => [k, params[k]]));
  const inactive = Object.fromEntries(whistleResumeKeys.map(k => [k, defaults[k]]));
  clearResolvedPlacement();
  params = {...params, ...inactive, source, termination: params.whistleTermination, whistleResume};
 } else {
  const resume = {...params.whistleResume};
  if (params.holeCount) {
   for (const key of ['holeCount', 'scale', 'customSteps', 'holeOverrides', 'placementResolved', 'resolvedCount', 'foldOffsets', 'sliderSteps']) {
    delete resume[key];
   }
   clearResolvedPlacement({keepFolds: true});
  }
  params = {...params, ...resume, source, whistleTermination: params.termination, termination: 'open'};
  delete params.whistleResume;
 }
 fingering = slideFraction = 0;
 sync();
 schedule(0);
};
instrumentModeInput.onchange = () => {
 const mode = instrumentModeInput.value;
 if (mode === instrumentMode(params) || whistleEnabled(params)) return;
 pushUndo(placementSnapshot());
 params = setInstrumentMode(params, mode, current?.note);
 fingering = slideFraction = 0;
 sync();
 schedule(0);
};
whistleTermination.onchange = () => {
 change('termination', whistleTermination.value, 0);
 syncWhistle();
};
whistleHead.onchange = () => {
 change('whistleHead', whistleHead.value, 0);
 syncWhistle();
};

const sideHeadPrint = el('fieldset');
el('legend', {text: t('Whistle head printing')}, sideHeadPrint);
const whistleCover = labeledSelect(sideHeadPrint, 'whistle-cover', t('Side whistle head'), [
 ['separate', t('Separate cover')], ['integrated', t('Integrated cover')]
]);
const whistleCoverHelp = el('p', {id: 'whistle-cover-help', class: 'foot'}, sideHeadPrint);
whistleCover.setAttribute('aria-describedby', whistleCoverHelp.id);
whistleCover.onchange = () => {
 change('whistleCover', whistleCover.value, 0);
 syncWhistle();
};

const whistleDetails = el('details', {class: 'stage-accordion'});
el('summary', {text: t('Whistle head')}, whistleDetails);
const whistleFields = el('fieldset', {}, whistleDetails);
el('legend', {text: t('Windway, window and labium')}, whistleFields);
for (const [key, label, step, fallback] of [
 ['whistlePressure', t('Simulated pressure, Pa'), 10],
 ['whistleFlue', t('Windway height, mm'), 0.1, 1],
 ['whistleWidth', t('Windway width, mm'), 0.1, 9],
 ['whistleWindway', t('Windway length, mm'), 0.1, 4],
 ['whistleWindow', t('Window length, mm'), 0.5, 12],
 ['whistleEdge', t('Edge thickness, mm'), 0.05],
 ['whistleOffset', t('Labium offset, mm'), 0.05],
 ['whistleAzimuth', t('Axial window rotation, °'), 1],
 ['whistleClearance', t('Diametral socket clearance, mm'), 0.01],
 ['whistleMouthCorrection', t('Window correction, mm'), 0.1]
]) {
 const auto = fallback === undefined ? null : {value: 0, label: t('Auto'), fallback};
 controls.set(key, field(whistleFields, key, label, step, limits[key], () => params, change, auto));
}
const whistleSummary = el('p', {id: 'whistle-flue-summary', class: 'foot'}, whistleFields);

const tonicFields = el('fieldset', {}, root);
el('legend', {text: t('Root note')}, tonicFields);
const lengthDetails = el('details', {class: 'stage-accordion'});
el('summary', {text: t('Tune by bore length')}, lengthDetails);
const lengthSettings = el('fieldset', {}, lengthDetails);
const modeRow = el('div', {class: 'presets segmented'}, lengthSettings);
const modes = ['note', 'length'].map((m, i) => {
 const b = el('button', {text: i ? t('Length') : t('Note'), 'aria-pressed': params.mode === m}, modeRow);
 b.onclick = () => {
  if (current && m === 'length' && params.mode !== m) params.length = Math.round(current.L);
  if (current && m === 'note' && params.mode !== m) params.note = current.note;
  if (params.mode !== m) clearTonicLayout();
  params.mode = m;
  sync();
  schedule();
 };
 return b;
});

const noteRow = el('div', {class: 'field'}, tonicFields);
el('label', {for: 'note', text: t('Note and octave')}, noteRow);
const noteInput = el('input', {id: 'note', type: 'text', value: params.note, spellcheck: 'false'}, noteRow);
noteInput.oninput = () => {
 if (params.mode !== 'note') {
  pushUndo(placementSnapshot());
  params.mode = 'note';
  clearTonicLayout();
  syncLengthSettings();
 }
 change('note', noteInput.value, 360);
};
noteInput.onchange = () => { if (timer) schedule(0); };

const presets = el('div', {class: 'tonic-picker'}, tonicFields);
const octaveRow = el('label', {class: 'octave-row'}, presets);
el('span', {text: t('Octave')}, octaveRow);
const octaveSelect = el('select', {id: 'tonic-octave', 'aria-label': t('Root note octave')}, octaveRow);
for (let i = 0; i <= 7; i++) el('option', {value: i, text: i}, octaveSelect);
const tonicRangeHint = el('p', {class: 'foot', hidden: ''}, tonicFields);

const tonicKeys = el('div', {class: 'note-grid tonic-keys'}, presets);
const tones = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const tonicButtons = [];
for (const name of tones) {
 const b = el('button', {type: 'button', ...(name.includes('#') ? {class: 'sharp'} : {})}, tonicKeys);
 tonicButtons.push(b);
 b.onclick = () => {
  const n = name + octaveSelect.value;
  if (params.note !== n || params.mode !== 'note') {
   pushUndoCoalesced('param:note');
   clearTonicLayout();
  }
  params.mode = 'note';
  params.note = n;
  sync();
  schedule();
  audition([noteFrequency(n, params.a4)]);
 };
}

function refreshTonicKeys(resetOctave = false) {
 const limit = tonicOctaveLimit(params.holeCount);
 const maxOctave = Math.min(7, limit);
 const selectedNote = params.mode === 'length' ? noteInput.value : params.note;
 for (const option of octaveSelect.options) option.disabled = Number(option.value) > maxOctave;
 tonicRangeHint.hidden = limit === Infinity;
 tonicRangeHint.textContent = limit === Infinity ? '' : t('With six or more holes, the highest root note is B{value1}.', {value1: limit});

 if (resetOctave) {
  const oct = Number(selectedNote.trim().match(/-?\d+$/)?.[0]);
  if (Number.isInteger(oct) && oct >= 0 && oct <= 7) octaveSelect.value = Math.min(oct, maxOctave);
 }

 if (Number(octaveSelect.value) > maxOctave) octaveSelect.value = maxOctave;
 for (const [i, b] of tonicButtons.entries()) {
  const n = tones[i] + octaveSelect.value;
  b.textContent = n;
  b.setAttribute('aria-pressed', String(n === selectedNote));
  try {
   noteFrequency(n, params.a4);
   b.disabled = false;
  } catch {
   b.disabled = true;
  }
 }
}
octaveSelect.onchange = () => refreshTonicKeys();

controls.set('length', field(lengthSettings, 'length', t('Bore length, mm'), 1, limits.length, () => params, change));

function syncLengthSettings() {
 lengthDetails.hidden = !!params.sliderSteps;
 controls.get('length').row.hidden = params.mode !== 'length';
 modes.forEach((b, i) => b.setAttribute('aria-pressed', params.mode === ['note', 'length'][i]));
}

for (const [title, fields] of groups) {
 let parent = root;
 if (title === t('Acoustic corrections')) {
  parent = el('details', {class: 'calibration'}, root);
  el('summary', {text: t('Tuning calibration (advanced)')}, parent);
  el('p', {
   class: 'foot',
   text: t('These settings affect the length and geometry of the instrument.')
  }, parent);
 }
 const g = el('fieldset', {}, parent);
 el('legend', {text: title}, g);
 for (const [key, label, step, auto] of fields) {
  controls.set(key, field(g, key, label, step, limits[key], () => params, change, auto || null));
 }
 if (title === t('Printer build volume')) {
  addStraightCountSelect(g, 'count');
 }
 if (title === t('Mouthpiece and membrane holder')) {
  el('p', {
   id: 'head-spec-summary',
   class: 'foot',
   text: t('The mouthpiece and retaining cap export separately. The cap is oriented grille-down.')
  }, g);
 }
}

function addStraightCountSelect(parent, id) {
 const sizes = Array.from({length: 19}, (_, i) => {
  const count = i * 2 + 1;
  return [String(count), count === 1 ? t('1 straight section') : String(count)];
 });
 const select = labeledSelect(parent, id, t('Straight sections'), [['0', t('Auto')], ...sizes]);
 select.onchange = () => setStraightCount(Number(select.value));
 return select;
}

// Wall thickness is the extrusion width times the number of perimeters.
const extrusionChoices = [0.2, 0.4, 0.6, 0.8];
const wallRow = controls.get('wall').row;
wallRow.hidden = true;
const wallBox = el('div', {class: 'wall-builder', id: 'wall-builder'});
wallRow.after(wallBox);
const wallHead = el('div', {class: 'wall-builder-head'}, wallBox);
el('span', {class: 'wall-builder-title', text: t('Print wall thickness')}, wallHead);
const wallReadout = el('b', {id: 'wall-readout', class: 'wall-readout'}, wallHead);

const nozzleRow = el('div', {class: 'wall-subrow'}, wallBox);
el('span', {text: t('Extrusion width')}, nozzleRow);
const nozzleButtonsWrap = el('div', {class: 'presets segmented nozzle-choices', role: 'group', 'aria-label': t('Extrusion width')}, nozzleRow);
const nozzleButtons = extrusionChoices.map(w => {
 const b = el('button', {type: 'button', text: t('{value1} mm', {value1: w.toFixed(1)}), 'data-width': String(w)}, nozzleButtonsWrap);
 b.onclick = () => {
  const prevWidth = params.extrusionWidth || 0.4;
  const count = Math.round(params.wall / prevWidth);
  params.extrusionWidth = w;
  applyWallPerimeters(count);
 };
 return b;
});

const perimetersRow = el('div', {class: 'wall-subrow'}, wallBox);
el('label', {for: 'wall-perimeters', text: t('Perimeters')}, perimetersRow);
const stepper = el('div', {class: 'perimeter-stepper'}, perimetersRow);
const perimeterDec = el('button', {type: 'button', text: '−', 'aria-label': t('Decrease perimeter count')}, stepper);
const perimeterInput = el('input', {id: 'wall-perimeters', type: 'number', min: 1, max: 40, step: 1, value: 5}, stepper);
const perimeterInc = el('button', {type: 'button', text: '+', 'aria-label': t('Increase perimeter count')}, stepper);
const perimeterRange = el('input', {type: 'range', min: 1, max: 20, step: 1, value: 5, 'aria-label': t('Wall perimeter count')}, wallBox);

function wallPerimeterBounds(width) {
 return [Math.ceil(limits.wall[0] / width - 1e-9), Math.floor(limits.wall[1] / width + 1e-9)];
}

function applyWallPerimeters(count) {
 const w = params.extrusionWidth || 0.4;
 const [min, max] = wallPerimeterBounds(w);
 const clamped = Math.max(min, Math.min(max, Math.round(count)));
 params.wall = Math.round(clamped * w * 100) / 100;
 clearResolvedPlacement();
 sync();
 schedule();
}

perimeterDec.onclick = () => applyWallPerimeters(Number(perimeterInput.value) - 1);
perimeterInc.onclick = () => applyWallPerimeters(Number(perimeterInput.value) + 1);
perimeterInput.onchange = () => {
 if (perimeterInput.validity.valid && perimeterInput.value !== '') applyWallPerimeters(Number(perimeterInput.value));
 else syncWallControls();
};
perimeterRange.oninput = () => {
 applyWallPerimeters(Number(perimeterRange.value));
};

function syncWallControls() {
 const w = params.extrusionWidth || 0.4;
 const [min, max] = wallPerimeterBounds(w);
 const exactCount = params.wall / w;
 const count = Math.max(min, Math.min(max, Math.round(exactCount)));
 const isExact = Math.abs(exactCount - count) < 0.05;
 nozzleButtons.forEach((b, idx) => {
  b.setAttribute('aria-pressed', String(Math.abs(extrusionChoices[idx] - w) < 1e-4));
 });
 perimeterInput.min = String(min);
 perimeterInput.max = String(max);
 perimeterInput.value = String(count);
 perimeterRange.min = String(min);
 perimeterRange.max = String(Math.min(max, 20));
 perimeterRange.value = String(Math.min(count, 20));
 paintRange(perimeterRange);
 perimeterDec.disabled = count <= min;
 perimeterInc.disabled = count >= max;
 wallReadout.textContent = t('{value1} mm · {value2}{value3} × {value4} mm', {value1: params.wall.toFixed(2), value2: isExact ? '' : '≈ ', value3: count, value4: w.toFixed(2)});
}

el('p', {
 class: 'foot floor-note',
 text: t('Base floor thickness sets the solid floor under the lower bends. The bend radius determines the height of the raised base.')
}, controls.get('floor').row.parentElement);

const layoutGroup = el('fieldset', {}, root);
controls.get('floor').row.parentElement.after(layoutGroup);
el('legend', {text: t('Tube arrangement')}, layoutGroup);
const layoutRow = el('div', {class: 'field scale-field'}, layoutGroup);
el('label', {for: 'layout', text: t('Layout pattern')}, layoutRow);
const layoutSelect = el('select', {id: 'layout'}, layoutRow);
for (const [value, text] of [
 ['dense', t('Dense triangular')],
 ['square', t('Square')],
 ['hex', t('Hexagonal · round bends')],
 ['legacy', t('Classic · separate walls')]
]) {
 el('option', {value, text}, layoutSelect);
}
layoutSelect.onchange = () => change('layout', layoutSelect.value);

const fillLabel = el('label', {class: 'fdm-toggle', for: 'fill-gaps'}, layoutGroup);
const fillInput = el('input', {id: 'fill-gaps', type: 'checkbox'}, fillLabel);
el('span', {text: t('Fill enclosed gaps')}, fillLabel);
fillInput.onchange = () => change('fillGaps', fillInput.checked);

const packingInfo = el('p', {
 class: 'foot',
 id: 'packing-info',
 text: t('A negative gap joins adjacent outer walls. The bores remain separate.')
}, layoutGroup);

const fdmGroup = el('fieldset', {}, root);
layoutGroup.after(fdmGroup);
el('legend', {text: t('FDM optimization')}, fdmGroup);
const fdmLabel = el('label', {class: 'fdm-toggle', for: 'fdm'}, fdmGroup);
const fdmInput = el('input', {id: 'fdm', type: 'checkbox', 'aria-describedby': 'fdm-warning'}, fdmLabel);
el('span', {text: t('Optimize bends for FDM')}, fdmLabel);
controls.set('fdmAngle', field(fdmGroup, 'fdmAngle', t('Bore roof angle at the apex, °'), 1, limits.fdmAngle, () => params, change));
const fdmWarning = el('p', {id: 'fdm-warning', class: 'fdm-warning', hidden: ''}, fdmGroup);
fdmWarning.textContent = t('Bend shape affects sound and print dimensions. Listen to the current model in Acoustics. Check the overhangs in your slicer.');
function syncFdm() {
 fdmInput.checked = params.fdm;
 controls.get('fdmAngle').row.hidden = !params.fdm;
 fdmWarning.hidden = !params.fdm;
}
fdmInput.onchange = () => {
 clearResolvedPlacement();
 params.fdm = fdmInput.checked;
 syncFdm();
 syncBodyPresets();
 schedule();
};

const musical = el('fieldset', {}, root);
el('legend', {text: t('Tone holes')}, musical);
controls.set('holeCount', field(musical, 'holeCount', t('Tone hole count'), 1, limits.holeCount, () => params, change));

const scaleRow = el('div', {class: 'field scale-field'}, musical);
el('label', {for: 'scale', text: t('Scale or note set')}, scaleRow);
const scaleInput = el('select', {id: 'scale'}, scaleRow);
const scaleLabels = {
 major: t('Major'),
 natural_minor: t('Natural minor'),
 melodic_minor: t('Melodic minor'),
 harmonic_minor: t('Harmonic minor'),
 pentatonic: t('Minor pentatonic'),
 major_pentatonic: t('Major pentatonic'),
 dorian: t('Dorian'),
 phrygian: t('Phrygian'),
 lydian: t('Lydian'),
 mixolydian: t('Mixolydian'),
 blues: t('Blues'),
 chromatic: t('Chromatic'),
 custom: t('Custom notes')
};
for (const [id, label] of Object.entries(scaleLabels)) el('option', {value: id, text: label}, scaleInput);

const noteSummary = el('p', {class: 'foot note-summary', 'aria-live': 'polite'}, musical);
const targetKeys = el('div', {class: 'target-keys', role: 'group', 'aria-label': t('Play individual target notes')}, musical);
const targetTransport = el('div', {class: 'target-transport'}, musical);
const scalePlay = el('button', {id: 'play-target-scale', type: 'button', text: t('▶ Play target notes')}, targetTransport);
el('small', {text: t('Pure target tones independent of the model geometry')}, targetTransport);
let targetPlaying = false;

function audition(frequencies, sequence = false) {
 if (!frequencies.length) return;
 stopHeld(); player.stop();
 replay = null;
 transportState(false);
 const rate = 44100;
 const duration = sequence ? 0.48 : 0.45;
 const gap = sequence ? 0.09 : 0;
 const stride = Math.round((duration + gap) * rate);
 const data = new Float32Array(stride * frequencies.length);
 for (const [i, f] of frequencies.entries()) {
  data.set(synthesize([f, 3 * f, 5 * f, 7 * f], {...audio, duration, sampleRate: rate, breath: 0}), i * stride);
 }
 void targetPlayer.play(data, rate, {
  onState: active => {
   targetPlaying = active;
   scalePlay.textContent = active ? t('■ Stop') : t('▶ Play target notes');
   scalePlay.setAttribute('aria-pressed', String(active));
  }
 }).catch(e => setError(t('Could not play the note: ') + e.message));
}

scalePlay.onclick = () => {
 if (targetPlaying) {
  targetPlayer.stop();
  return;
 }
 try {
  const base = noteFrequency(params.mode === 'note' ? params.note : current?.note || params.note, params.a4);
  audition([0, ...holeSteps(params)].map(step => base * 2 ** (step / 12)), true);
 } catch (e) {
  setError(e.message);
 }
};

const noteEditor = el('div', {class: 'note-editor', hidden: ''}, musical);
el('p', {
 class: 'foot',
 text: t('Choose up to eight notes above the root. Each adds one tone hole. Intervals stay the same when you change the root note.')
}, noteEditor);

const noteGrid = el('div', {class: 'note-grid', role: 'group', 'aria-label': t('Intervals above the root')}, noteEditor);
const noteButtons = [];
for (let i = 1; i <= 24; i++) {
 const b = el('button', {type: 'button', 'aria-pressed': false}, noteGrid);
 noteButtons.push(b);
 b.onclick = () => {
  pushUndo(placementSnapshot());
  const set = new Set(params.customSteps);
  if (set.has(i)) set.delete(i);
  else if (set.size < 8) set.add(i);
  const before = holeSteps(params);
  markWhistleHoleEdits();
  clearResolvedPlacement({keepFolds: true});
  params.customSteps = [...set].sort((a, b) => a - b);
  params.holeCount = set.size;
  params.holeOverrides = remapNotePins(before, params.customSteps, params.holeOverrides);
  sync();
  schedule();
  try {
   audition([noteFrequency(params.mode === 'note' ? params.note : current?.note || params.note, params.a4) * 2 ** (i / 12)]);
  } catch {}
 };
}

function updateNoteEditor(derivedNote) {
 refreshTonicKeys();
 const custom = params.scale === 'custom';
 noteEditor.hidden = !custom;
 controls.get('holeCount').row.hidden = custom;
 holePlacementDetails.hidden = !params.holeCount;
 const tonic = params.mode === 'note' ? params.note : derivedNote || current?.note || params.note;
 let base;
 try { base = noteFrequency(tonic, params.a4); } catch {}
 const name = i => base ? noteName(base * 2 ** (i / 12), params.a4).note : `+${i}`;
 const steps = holeSteps(params);
 scalePlay.disabled = !base;
 targetKeys.replaceChildren();
 if (base) {
  for (const step of [0, ...steps]) {
   const b = el('button', {
    type: 'button',
    text: name(step),
    title: t('{value1} · {value2} Hz', {value1: name(step), value2: (base * 2 ** (step / 12)).toFixed(2)})
   }, targetKeys);
   b.onclick = () => audition([base * 2 ** (step / 12)]);
  }
 }
 noteSummary.textContent = t('{value1} (all closed){value2} · {value3}/8 {value4}', {value1: base ? name(0) : t('Tonic'), value2: steps.length ? ' → ' + steps.map(name).join(' → ') : t(' · no tone holes'), value3: steps.length, value4: plural(steps.length, 'hole', 'holes')});
 for (let i = 1; i <= 24; i++) {
  const b = noteButtons[i - 1], on = params.customSteps.includes(i);
  const label = name(i);
  b.textContent = label;
  b.classList.toggle('sharp', label.includes('#'));
  b.title = `${label} · +${i} ${plural(i, 'semitone', 'semitones')}`;
  b.setAttribute('aria-label', b.title);
  b.setAttribute('aria-pressed', on);
  b.disabled = !on && params.customSteps.length >= 8;
 }
}

function setScale(value) {
 const before = holeSteps(params);
 targetPlayer.stop();
 if (value !== params.scale) {
  pushUndo(placementSnapshot());
  clearResolvedPlacement({keepFolds: true});
  markWhistleHoleEdits();
 }
 if (value === 'custom') {
  if (params.scale !== 'custom') params.customSteps = [...holeSteps(params)];
  params.holeCount = params.customSteps.length;
 } else if (params.scale === 'custom') {
  params.holeCount = params.customSteps.length;
 }
 params.scale = value;
 params.holeOverrides = remapNotePins(before, holeSteps(params), params.holeOverrides);
 sync();
 schedule();
}
scaleInput.onchange = () => setScale(scaleInput.value);

const holePlacementDetails = el('details', {class: 'stage-accordion'}, musical);
el('summary', {text: t('Hole size and finger access')}, holePlacementDetails);
const holePlacementFields = el('fieldset', {}, holePlacementDetails);
controls.set('holeDiameter', field(holePlacementFields, 'holeDiameter', t('Hole diameter, mm'), 0.1, limits.holeDiameter, () => params, change));
controls.set('fingerClearance', field(holePlacementFields, 'fingerClearance', t('Finger access radius, mm'), 0.5, limits.fingerClearance, () => params, change));
controls.set('holeSide', field(holePlacementFields, 'holeSide', t('Preferred side, °'), 1, limits.holeSide, () => params, change, {value: -1, label: t('Auto'), fallback: 0}));
controls.set('handSpan', field(holePlacementFields, 'handSpan', t('Target hand span, mm'), 5, limits.handSpan, () => params, change));
const autoDiameterLabel = el('label', {class: 'fdm-toggle', for: 'auto-hole-diameter'}, holePlacementFields);
const autoDiameterInput = el('input', {id: 'auto-hole-diameter', type: 'checkbox'}, autoDiameterLabel);
el('span', {text: t('Fit diameters for easier playing')}, autoDiameterLabel);

el('p', {
 class: 'foot',
 text: t('Tone holes are placed only on safe straight sections. If the requested tuning is out of reach, change the geometry, hole diameter or note set.')
}, musical);

const droneGroup = el('fieldset', {}, root);
el('legend', {text: t('Drone (second voice)')}, droneGroup);
const droneRow = el('div', {class: 'field'}, droneGroup);
el('label', {for: 'drone-note', text: t('Drone note')}, droneRow);
const droneInput = el('input', {id: 'drone-note', type: 'text', placeholder: 'G2', value: params.droneNote, spellcheck: 'false'}, droneRow);
droneInput.oninput = () => { if (droneInput.value.trim()) change('droneNote', droneInput.value.trim(), 360); };
droneInput.onchange = () => {
 droneInput.value = params.droneNote;
 if (timer) schedule(0);
};
const droneLayoutRow = el('div', {class: 'field'}, droneGroup);
el('label', {for: 'drone-layout', text: t('Drone layout')}, droneLayoutRow);
const droneLayoutInput = el('select', {id: 'drone-layout'}, droneLayoutRow);
el('option', {value: 'interleaved', text: t('Interleaved · 48 mm')}, droneLayoutInput);
el('option', {value: 'side', text: t('Side-by-side blocks')}, droneLayoutInput);
droneLayoutInput.onchange = () => change('droneLayout', droneLayoutInput.value);

const slideGroup = el('fieldset', {}, root);
el('legend', {text: t('Tuning slider')}, slideGroup);
const sliderKindRow = el('div', {class: 'field slider-kind-field'}, slideGroup);
el('label', {for: 'slider-kind', text: t('Mechanism')}, sliderKindRow);
const sliderKindInput = el('select', {id: 'slider-kind', 'aria-describedby': 'slider-kind-help slider-print-help'}, sliderKindRow);
for (const [value, label] of Object.entries(sliderNames)) {
 el('option', {value, text: label}, sliderKindInput);
}
sliderKindInput.onchange = () => {
 change('sliderKind', sliderKindInput.value);
 syncSliderControls();
};
const sliderPrintHelp = el('p', {class: 'foot', id: 'slider-print-help'}, slideGroup);
controls.set('sliderSteps', field(slideGroup, 'sliderSteps', t('Slider range, semitones'), 1, [1, limits.sliderSteps[1]], () => params, change));
controls.set('sliderPairs', field(slideGroup, 'sliderPairs', t('Moving U-bends'), 1, limits.sliderPairs, () => params, change, {value: 0, label: t('Default'), fallback: 1}));
controls.set('sliderClearance', field(slideGroup, 'sliderClearance', t('Radial clearance, mm'), 0.05, limits.sliderClearance, () => params, change));
const sliderKindHelp = el('p', {class: 'foot', id: 'slider-kind-help'}, slideGroup);

function syncSliderControls() {
 const kind = params.sliderKind;
 sliderKindInput.value = kind;
 controls.get('sliderPairs').row.hidden = kind !== 'u';
 const motion = {
  end: t('The insert extends the bore at the outlet. The last straight section limits its travel. Try U-auto for a wider range.'),
  u: t('The last lower bend slides by default. You can increase the number of moving bends.'),
  uu: t('The last two lower bends slide together. They share the added bore length.'),
  uauto: t('The app finds a layout and uses all lower bends. The standard C2 model can slide down six semitones.')
 }[kind];
 sliderKindHelp.textContent = motion;
 const part = kind === 'end' ? t('insert') : t('lower-bend assembly');
 sliderPrintHelp.textContent = t('The body and {value1} print separately. Each part is checked against the printer build volume.', {value1: part});
}

for (const [key, label, step, range] of [
 ['duration', t('Duration, s'), 0.1, [0.3, 5]],
 ['brightness', t('Brightness'), 0.01, [0, 1]],
 ['breath', t('Breath noise'), 0.01, [0, 1]],
 ['volume', t('Volume'), 0.01, [0, 0.7]],
 ['droneLevel', t('Drone level'), 0.01, [0, 1]],
 ['lossScale', t('Overall bore losses'), 0.05, [0.25, 4]]
]) {
 audioFields.set(key, field($('audio-controls'), key, label, step, range, () => audio, (k, v) => {
  audio[k] = v;
  if (k === 'lossScale') {
   audio.calibration = {...audio.calibration, lossScale: v};
   calibrationUI.sync();
  }
  audioChanged();
 }));
}

const excRow = el('div', {class: 'field excitation-field'}, $('audio-controls'));
el('label', {for: 'excitation', text: t('Excitation')}, excRow);
const exc = el('select', {id: 'excitation'}, excRow);
el('option', {value: 'sustain', text: t('Sustained breath')}, exc);
el('option', {value: 'impulse', text: t('Short pulse (decay test)')}, exc);
el('p', {
 class: 'excitation-hint',
 text: t('Use sustained breath for normal playing and Hold for a continuous note. Use a short pulse to inspect decay and the 3D wave.')
}, $('audio-controls'));
exc.onchange = () => {
 audio.excitation = exc.value;
 audioChanged();
};
const audioModelBtns = [
 ['simple', $('audio-model-simple')],
 ['physical', $('audio-model-physical')]
];
const bendSetting = el('div', {class: 'bend-setting'});
const bendLabel = el('label', {}, bendSetting);
const bendToggle = el('input', {id: 'acoustic-bend-3d', type: 'checkbox', 'aria-describedby': 'acoustic-bend-status'}, bendLabel);
el('span', {text: t('3D bend correction (experimental)')}, bendLabel);
const bendStatus = el('p', {id: 'acoustic-bend-status', class: 'foot', role: 'status'}, bendSetting);
let bendSource = null;
bendToggle.onchange = () => {
 audio.calibration = {...audio.calibration, bend3d: Number(bendToggle.checked)};
 audioChanged();
};

function showBendSource(d, source) {
 const enabled = audio.calibration.bend3d === 1;
 bendToggle.checked = enabled;
 const cad = d?.p.acousticReturns;
 const modelText = !enabled ? t('Standard one-dimensional bore model.')
 : failed ? t('Geometry is unavailable for acoustic analysis.')
 : pending || !d ? t('Waiting for bore geometry.')
 : source === 'cad' ? t('Acoustics uses bend cross sections from the original CAD model. The Studio preview and STL use approximate geometry.')
  : source === 'geometry' ? (cad
   ? t('The CAD cross sections are incompatible. Using the generated bend geometry.')
   : t('Correction from generated bend geometry.'))
  : t('No compatible bends for correction. Using the standard one-dimensional model.');
 const message = enabled && source
  ? t('{value1} After switching models, use measurements to refine inlet compliance.', {value1: modelText})
  : modelText;
 if (bendStatus.textContent !== message) bendStatus.textContent = message;
}

function syncAudioModel() {
 fieldView.sync();
 const soundPanel = document.querySelector('.sound-panel');
 if (soundPanel) soundPanel.dataset.audioModel = audio.model;
 const whistle = whistleEnabled(params);
 const phys = audio.model === 'physical';
 const calibrationPanel = $('physical-calibration');
 if (calibrationPanel) calibrationPanel.hidden = !phys || whistle;
 bendSetting.hidden = !phys || whistle;
 $('radiators').hidden = whistle;
 $('profile-fit-actions').hidden = whistle;
 for (const [node, membrane, jet] of sourceSoundCopy) node.textContent = whistle ? jet : membrane;
 $('tuning-conditions').placeholder = whistle ? t('Head, pressure, windway, print') : t('Film, tension, print, breath');
 if (!current) showBendSource(null);
 else bendToggle.checked = audio.calibration.bend3d === 1;
 for (const [id, btn] of audioModelBtns) {
  btn?.setAttribute('aria-pressed', String(audio.model === id));
 }
 const title = $('spectrum-title');
 const unit = $('spectrum-unit');
 const note = $('sound-model-note');
 if (title) title.textContent = phys ? (whistle ? t('Window conductance Re(Y) from geometry') : t('Input impedance |Z(f)| from geometry')) : t('Resonances of the selected note');
 if (unit) unit.textContent = phys ? t('dB · Hz') : t('Hz');
 if (note) {
  note.textContent = whistle
   ? (phys ? t('Windway and labium dimensions, pressure and bore shape affect the sound. Playback pitch comes from the passive response or tuning calculation. Test jet onset and register on the printed instrument.')
    : t('The labium jet drives an approximate resonance model. Playback uses the fundamental from the tuning calculation.'))
   : phys
   ? t('A one-dimensional transfer-matrix model uses the actual bore and mouthpiece geometry and accounts for the outlet, open tone holes and losses. Sound comes from a one-way film valve model and its direct radiation. Film tension, properties and breath pressure are approximate.')
   : t('Simplified synthesis uses air-column modes and estimates viscothermal and radiation losses. Timbre is approximate. Very low notes may be barely audible on small speakers.');
 }
}
for (const [id, btn] of audioModelBtns) {
 if (!btn) continue;
 btn.onclick = () => {
  if (audio.model === id) return;
  audio.model = id;
  syncAudioModel();
  audioChanged();
 };
}
$('reset-audio').onclick = () => {
 audio = {...audioDefaults};
 sync();
 audioChanged();
};
const calibrationUI = mountPhysicalCalibration($('physical-calibration'), {
 getCalibration: () => audio.calibration,
 setCalibration: calibration => {
  audio.calibration = calibration;
  audio.lossScale = calibration.lossScale;
  const lossField = audioFields.get('lossScale');
  if (lossField) {
   lossField.n.value = lossField.r.value = calibration.lossScale;
   paintRange(lossField.r);
  }
  audioChanged();
 }
});

const bodyPresetDefs = [
 [t('Compact'), t('Dense layout with shared walls'), {layout: 'dense', gap: -2, radius: 0, fillGaps: true, fdm: false}],
 [t('Separate walls'), t('Individual outer walls'), {layout: 'square', gap: 1, radius: 0, fillGaps: false, fdm: false}],
 ['FDM', t('Compact body with a printable profile'), {layout: 'dense', gap: -2, radius: 0, fillGaps: true, fdm: true, fdmAngle: 45}]
];
const bodyPresetButtons = [];
function syncBodyPresets() {
 bodyPresetButtons.forEach((b, idx) => {
  const patch = bodyPresetDefs[idx][2];
  const match = params.layout === patch.layout
   && params.fdm === patch.fdm
   && params.fillGaps === patch.fillGaps
   && ((patch.gap < 0) === (params.gap < 0));
  b.setAttribute('aria-pressed', String(match));
 });
}

function syncWhistle() {
 const active = whistleEnabled(params);
 whistleSource.value = params.source;
 whistleTermination.value = params.termination;
 whistleHead.value = params.whistleHead;
 whistleTermination.parentElement.hidden = whistleHead.parentElement.hidden = !active;
 sideHeadPrint.hidden = !active || params.whistleHead !== 'side';
 whistleCover.value = params.whistleCover;
 whistleCoverHelp.textContent = params.whistleCover === 'integrated'
  ? t('The head and windway cover print as one part.')
  : t('The head and cover print separately. Fit the cover before playing.');
 whistleDetails.hidden = !active;
 headDetails.hidden = active;
 controls.get('headCorrection').row.hidden = controls.get('bendCorrection').row.hidden = active;
 controls.get('endCorrection').row.hidden = active && params.termination === 'stopped';
 controls.get('whistleAzimuth').row.hidden = params.whistleHead !== 'axial';
 seatDetails.querySelector('summary').textContent = active ? t('Head fitting') : t('Membrane fitting');
 seatFields.querySelector('legend').textContent = active ? t('Head fitting') : t('Membrane fitting');
 $('print-check-forecast-conditions').placeholder = active ? t('Body, scale, windway height, pressure') : t('Body, scale, film');
}

function syncInstrumentMode() {
 const mode = instrumentMode(params);
 const whistle = whistleEnabled(params);
 instrumentModeInput.value = mode;
 for (const option of instrumentModeInput.options) option.disabled = whistle && option.value !== 'melody';
 instrumentHelp.textContent = whistle
  ? t('A whistle can have tone holes. Select Membrane to use a drone or slider.')
  : t('Slider mode is used without tone holes or a drone.');
 droneGroup.hidden = mode !== 'drone';
 slideGroup.hidden = mode !== 'slider';
 musical.hidden = mode === 'slider';
 sliderHoleNotice.hidden = mode !== 'slider';
 holesLayoutControls.hidden = mode === 'slider';
 placement.hidden = mode === 'slider';
 ergonomicDetails.hidden = !params.holeCount;
}

function sync() {
 syncWhistle();
 syncInstrumentMode();
 syncFdm();
 syncBodyPresets();
 syncSliderControls();
 syncWallControls();
 $('fit-folds').checked = params.autoFitFolds;
 layoutSelect.value = params.layout;
 fillInput.checked = params.fillGaps;
 autoDiameterInput.checked = params.autoHoleDiameter;
 exc.value = audio.excitation;
 syncAudioModel();
 $('tempo').value = audio.bpm;
 for (const [k, {n, r, syncAuto}] of controls) {
  n.value = r.value = params[k];
  paintRange(r);
  syncAuto?.(params[k]);
 }
 for (const [k, {n, r}] of audioFields) {
  n.value = r.value = audio[k];
  paintRange(r);
 }
 calibrationUI.sync();
 noteInput.value = params.note;
 refreshTonicKeys(true);
 scaleInput.value = params.scale;
 droneInput.value = params.droneNote;
 droneLayoutInput.value = params.droneLayout;
 syncStraightControls();
 syncLengthSettings();
 updateNoteEditor();
 updateWizardMeta();
}

const fixedFormatters = new Map();
const fmt = (value, digits = 1) => {
 let formatter = fixedFormatters.get(digits);
 if (!formatter) {
  formatter = new Intl.NumberFormat(locale, {minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false});
  fixedFormatters.set(digits, formatter);
 }
 return formatter.format(value);
};
const dataRow = (label, value) => {
 const r = el('div', {class: 'data-row'}, $('report'));
 el('span', {text: label}, r);
 return el('b', {text: value}, r);
};

function activeModes(d) {
 return d.slider && slideModes ? slideModes : d.fingerings?.[fingering]?.modes || d.modes;
}

function physical(d) {
 return modalProperties(d, activeModes(d), {fingering, travel: (d.slider?.travel || 0) * slideFraction, lossScale: audio.lossScale});
}

function selectedNote(d) {
 return d.slider ? sliderNote(d, d.slider.travel * slideFraction) : noteList.find(n => n.id === fingering) || noteList[0];
}

let mobileFieldNote, mobileFieldPrev, mobileFieldNext, mobileFieldHold;

function syncMobileFieldBar() {
 if (!mobileFieldNote) return;
 const n = current && noteList.length ? selectedNote(current) : null;
 mobileFieldNote.textContent = n ? n.note : '—';
 const locked = !current || pending || failed;
 mobileFieldPrev.disabled = mobileFieldNext.disabled = locked || noteList.length <= 1;
 mobileFieldHold.disabled = locked;
 mobileFieldHold.setAttribute('aria-pressed', String(holdRequested));
 mobileFieldHold.textContent = holdRequested ? t('Release') : t('Hold');
}

function refreshKeys() {
 for (const key of $('fingerings').querySelectorAll('button[data-note-id]')) {
  const id = Number(key.dataset.noteId);
  const n = noteList.find(item => item.id === id);
  const selected = current?.slider ? Math.abs(n.travel - current.slider.travel * slideFraction) < 0.01 : id === fingering;
  key.setAttribute('aria-pressed', String(selected));
  key.classList.toggle('sounding', playing && playingId === id);
 }
 syncMobileFieldBar();
}

function selectNote(d, n) {
 if (d.slider) {
  slideFraction = n.travel / d.slider.travel;
  updateSlide(d);
 } else {
  fingering = n.fingering ?? 0;
  updateFingering(d);
  renderSpectrum(d);
 }
 refreshKeys();
}

function transportState(active) {
 playing = active;
 const waiting = !active && pending && !!replay;
 $('play').hidden = active || waiting;
 $('stop').hidden = !(active || waiting);
 if (quickPlay) {
  quickPlay.textContent = active ? t('■ Stop') : t('▶ Sound');
  quickPlay.setAttribute('aria-pressed', String(active));
  quickPlay.classList.toggle('is-playing', active);
 }
 $('playback-status').textContent = active
  ? t('Preparing audio…')
  : waiting ? t('Waiting for the new model to play the selected note…') : t('Select a note or play the full set');
 if (!active) {
  playingId = null;
  playMode = null;
 }
 refreshKeys();
}

async function playNotes(d, notes, sequence = false, settings = audio) {
 if (current !== d || pending || failed || draftDesign) return;
 targetPlayer.stop();
 stopHeld(); player.stop();
 if (!notes.length) return;
 playMode = sequence ? 'sequence' : 'single';
 try {
  const traces = [];
  const onField = trace => {
   if (!trace.drone) traces.push([]);
   traces.at(-1).push(trace);
  };
  const clip = makeSequence(d, notes, {...settings, onField}, {sequence, bpm: audio.bpm});
  await player.play(clip.data, clip.sampleRate, {
   cues: clip.cues,
   prepare: traces.length ? () => fieldView.prepare(d, traces) : undefined,
   onState: active => {
    if (!active) fieldView.stop();
    transportState(active);
   },
   onCue: (cue, index) => {
    fieldView.cue(cue, index);
    playingId = cue?.id ?? null;
    if (cue && current === d) {
     const n = notes[index];
     selectNote(d, n);
     $('playback-status').textContent = t('{value1} · {value2} Hz{value3}', {value1: n.note, value2: fmt(traces[index]?.[0]?.f0 ?? n.frequency, 2), value3: sequence ? ` · ${index + 1}/${notes.length}` : ''});
    } else if (playing) {
     $('playback-status').textContent = t('Pause between notes');
    }
    refreshKeys();
   }
  });
 } catch (e) {
  setError(t('Could not play audio: ') + e.message);
 }
}

function renderSpectrum(d) {
 radiatorUI?.sync();
 const s = $('spectrum');
 s.replaceChildren();
 const modes = activeModes(d);
 const impedanceLabel = d.p.whistle ? 'Re(Y)/Y₀' : '|Z|/Z₀';
 const sounding = $('sounding-pitch');
 sounding.hidden = audio.model !== 'physical';
 syncAudioModel();
 if (audio.model === 'physical') {
  s.classList.add('is-physical');
  const phys = analyzePhysicalImpedance(d, modes, {
   fingering,
   travel: (d.slider?.travel || 0) * slideFraction,
   lossScale: audio.lossScale,
   calibration: audio.calibration,
   points: 220
  });
  bendSource = phys.model.bend3dSource;
  showBendSource(d, bendSource);
  const f0 = phys.fundamental;
  const whistlePitch = !f0 ? t('Fundamental from the tuning calculation')
   : f0.Q === null ? t('Weak mode with losses') : t('Passive mode with losses');
  sounding.textContent = t('{value1} ≈ {value2} Hz', {value1: d.p.whistle ? whistlePitch : t('Predicted membrane pitch'), value2: fmt(phys.soundingFrequency, 2)});
  sounding.title = d.p.whistle
   ? (f0 ? t('Local peak in the active conductance of the window. Jet stability is outside this model.') : t('No local conductance peak near the fundamental.'))
   : t('The tuning calculation appears above. This estimate uses bore geometry and the selected profile. Measurements from hole tuning apply only to comparisons.');
  const W = 360, H = 122;
  const padL = 28, padR = 10, padT = 14, padB = 20;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const dbs = phys.curve.map(pt => pt.db);
  const minDb = Math.max(-24, Math.min(-6, Math.floor(Math.min(...dbs) / 6) * 6));
  const maxDb = Math.max(18, Math.ceil(Math.max(...dbs) / 6) * 6 + 4);
  const xOf = f => padL + ((f - phys.fMin) / Math.max(1, phys.fMax - phys.fMin)) * plotW;
  const yOf = db => padT + (1 - (Math.max(minDb, Math.min(maxDb, db)) - minDb) / Math.max(1, maxDb - minDb)) * plotH;

  const svg = svgEl('svg', {
   class: 'impedance-svg',
   viewBox: `0 0 ${W} ${H}`,
   role: 'img',
   'aria-label': d.p.whistle ? t('Window conductance chart') : t('Input acoustic impedance chart')
  }, s);

  const defs = svgEl('defs', {}, svg);
  const grad = svgEl('linearGradient', {id: 'imp-fill', x1: '0', y1: '0', x2: '0', y2: '1'}, defs);
  svgEl('stop', {offset: '0%', 'stop-color': 'var(--accent)', 'stop-opacity': '0.32'}, grad);
  svgEl('stop', {offset: '100%', 'stop-color': 'var(--accent)', 'stop-opacity': '0.02'}, grad);

  // Horizontal dB grid lines
  const dbStep = maxDb - minDb > 42 ? 18 : 12;
  for (let db = Math.ceil(minDb / dbStep) * dbStep; db <= maxDb; db += dbStep) {
   const y = yOf(db);
   svgEl('line', {x1: padL, y1: y, x2: W - padR, y2: y, stroke: 'var(--border)', 'stroke-width': db === 0 ? 1 : 0.7, 'stroke-dasharray': db === 0 ? '' : '2 3'}, svg);
   const lbl = svgEl('text', {x: padL - 4, y: y + 3, 'text-anchor': 'end', fill: 'var(--muted)', 'font-size': 8.5}, svg);
   lbl.textContent = `${db}`;
  }

  // Open-hole cutoff marker if inside plotted range
  if (phys.cutoff && phys.cutoff >= phys.fMin && phys.cutoff <= phys.fMax) {
   const cx = xOf(phys.cutoff);
   const nearRight = cx > W - padR - 46;
   svgEl('line', {x1: cx, y1: padT, x2: cx, y2: padT + plotH, stroke: 'var(--amber)', 'stroke-width': 1.2, 'stroke-dasharray': '3 3'}, svg);
   const cl = svgEl('text', {
    x: nearRight ? cx - 3 : cx + 3,
    y: padT + 9,
    'text-anchor': nearRight ? 'end' : 'start',
    fill: 'var(--amber)',
    'font-size': 8.5,
    'font-weight': 600
   }, svg);
   cl.textContent = `fc ${Math.round(phys.cutoff)}`;
  }

  // Impedance curve & fill
  const pts = phys.curve.map(pt => `${xOf(pt.f).toFixed(1)},${yOf(pt.db).toFixed(1)}`).join(' ');
  const baseY = (padT + plotH).toFixed(1);
  if (phys.curve.length > 1) {
   const firstX = xOf(phys.curve[0].f).toFixed(1);
   const lastX = xOf(phys.curve.at(-1).f).toFixed(1);
   svgEl('polygon', {points: `${firstX},${baseY} ${pts} ${lastX},${baseY}`, fill: 'url(#imp-fill)'}, svg);
   svgEl('polyline', {points: pts, fill: 'none', stroke: 'var(--accent)', 'stroke-width': 1.7, 'stroke-linejoin': 'round'}, svg);
  }

  const levelText = pk => fmt(pk.ratio, d.p.whistle ? 3 : 1);
  const widthText = pk => pk.Q === null ? t('−3 dB bandwidth unavailable') : `Q ≈ ${fmt(pk.Q, 1)}`;
  // Peak markers & frequency labels
  let lastLabelX = -100;
  phys.peaks.slice(0, 6).forEach(pk => {
   if (pk.frequency < phys.fMin || pk.frequency > phys.fMax) return;
   const px = xOf(pk.frequency);
   const py = yOf(pk.db);
   const g = svgEl('g', {}, svg);
   const title = svgEl('title', {}, g);
   const first = pk === phys.fundamental;
   title.textContent = t('Resonance {value1}: {value2} Hz (nominal {value3} Hz, {value4}{value5}¢) · {value6} = {value7} · {value8}', {value1: modes.indexOf(pk.nominal) + 1, value2: fmt(pk.frequency, 1), value3: fmt(pk.nominal, 1), value4: pk.centsShift >= 0 ? '+' : '', value5: fmt(pk.centsShift, 1), value6: impedanceLabel, value7: levelText(pk), value8: widthText(pk)});
   svgEl('circle', {cx: px, cy: py, r: first ? 3.4 : 2.5, fill: first ? 'var(--accent-strong)' : 'var(--accent)', stroke: 'var(--panel)', 'stroke-width': 1.1}, g);
   if (px - lastLabelX >= 34) {
    const fl = svgEl('text', {x: px, y: H - 5, 'text-anchor': 'middle', fill: first ? 'var(--text)' : 'var(--muted)', 'font-size': 8.5, 'font-weight': first ? 700 : 500}, g);
    fl.textContent = `${Math.round(pk.frequency)}`;
    lastLabelX = px;
   }
  });

  if (f0) {
   const shiftSign = f0.centsShift >= 0 ? '+' : '';
   const cutoffText = phys.cutoff ? t(' · hole cutoff fc ≈ {value1} Hz', {value1: Math.round(phys.cutoff)}) : '';
   $('loss-info').textContent = t('Geometry forecast (TMM): f₁ ≈ {value1} Hz ({value2}{value3}¢ from the tuning calculation) · {value4} ≈ {value5} · {value6}{value7}', {value1: fmt(f0.frequency, 1), value2: shiftSign, value3: fmt(f0.centsShift, 1), value4: impedanceLabel, value5: levelText(f0), value6: widthText(f0), value7: cutoffText});
  } else {
   $('loss-info').textContent = d.p.whistle ? t('No conductance peak near the fundamental. Playback uses the pitch from the tuning calculation.') : '';
  }
  return;
 }

 s.classList.remove('is-physical');
 const properties = physical(d);
 const weights = modeWeights(modes, audio.brightness, properties);
 const max = Math.max(...weights);
 modes.forEach((f, i) => {
  const q = properties[i];
  const b = el('div', {class: 'bar', title: t('Mode {value1}: {value2} Hz · Q {value3} · bandwidth {value4} Hz', {value1: i + 1, value2: fmt(f, 2), value3: fmt(q.Q, 1), value4: fmt(q.bandwidth, 2)})}, s);
  const bar = el('i', {}, b);
  bar.style.height = `${Math.max(3, 90 * weights[i] / max)}%`;
  el('span', {text: fmt(f, 0)}, b);
 });
 $('loss-info').textContent = properties.length
  ? t('Fundamental mode estimate: Q ≈ {value1} · bandwidth ≈ {value2} Hz · amplitude decay time ≈ {value3} s', {value1: fmt(properties[0].Q, 1), value2: fmt(properties[0].bandwidth, 2), value3: fmt(1 / properties[0].decay, 3)})
  : '';
}

function setPitchReadout(note, frequency) {
 const host = $('pitch');
 host.replaceChildren();
 el('span', {class: 'pitch-note', text: note}, host);
 el('span', {class: 'pitch-hz', text: t('{value1} Hz', {value1: fmt(frequency, 2)})}, host);
}

function updateFingering(d) {
 const n = noteList[fingering] || noteList[0];
 setPitchReadout(n.note, n.frequency);
 $('tuning').textContent = t('{value1}{value2} cents{value3}', {value1: n.cents >= 0 ? '+' : '', value2: fmt(n.cents, 2), value3: d.holes.length ? t(' · {value1}/{value2} open', {value1: fingering, value2: d.holes.length}) : ` · ${d.n - 1} ${plural(d.n - 1, 'bend', 'bends')}`});
 for (const [i, dot] of [...$('fingerings').querySelectorAll('.hole-dots span')].entries()) {
  dot.className = i < fingering ? 'open' : 'closed';
  dot.title = i < fingering ? t('Hole open') : t('Hole closed');
 }
 refreshKeys();
}

function renderFingering(d) {
 if (postprintNoHoles) postprintNoHoles.hidden = (d?.holes?.length ?? 0) > 0;
 $('drone-status')?.remove();
 const container = $('fingerings');
 container.replaceChildren();
 container.hidden = false;
 noteList = playableNotes(d);
 fingering = retainedIndex(fingering, noteList.length);
 const heading = el('div', {class: 'instrument-head'}, container);
 el('b', {text: d.slider ? t('Slider positions') : t('Instrument notes')}, heading);
 el('small', {text: `${noteList.length} ${plural(noteList.length, 'note', 'notes')}`}, heading);
 const keys = el('div', {class: 'finger-keys instrument-keys', role: 'group', 'aria-label': t('Play a note')}, container);
 for (const n of noteList) {
  const sev = centSeverity(n.cents);
  const key = el('button', {
   'data-note-id': n.id,
   'aria-pressed': false,
   title: t('Target {value1} Hz · calculated {value2} Hz · {value3} cents', {value1: fmt(n.target, 2), value2: fmt(n.frequency, 2), value3: fmt(n.cents, 1)})
  }, keys);
  const top = el('span', {class: 'note-top'}, key);
  const number=noteList.indexOf(n);
  if(number<10){
   const digit=String((number+1)%10);
   key.setAttribute('aria-keyshortcuts',digit);
   el('kbd',{text:digit},top);
  }
  el('b', {text: n.note}, top);
  el('span', {class: 'note-play', 'aria-hidden': 'true', text: '▶'}, top);
  el('small', {text: t('{value1} Hz', {value1: fmt(n.frequency, 2)})}, key);
  const meter = el('span', {class: 'cent-meter', 'data-severity': sev, 'aria-hidden': 'true'}, key);
  const marker = el('i', {}, meter);
  marker.style.left = `${50 + Math.max(-50, Math.min(50, n.cents)) / 2}%`;
  el('small', {
   class: 'note-cents',
   'data-severity': sev,
   title: t('Difference between calculated and target tuning'),
   text: `${n.cents >= 0 ? '+' : ''}${fmt(n.cents, 1)}¢`
  }, key);
  key.onclick = () => {
   if (current !== d || pending || failed) return;
   selectNote(d, n);
   if(holdRequested) queueHeldUpdate();
   else void playNotes(d, [n]);
  };
 }
 if (d.holes.length) {
  const line = el('div', {class: 'fingering-detail'}, container);
  el('small', {text: t('From the outlet →')}, line);
  const dots = el('div', {class: 'hole-dots', 'aria-label': t('Open and closed tone holes')}, line);
  for (let i = 0; i < d.holes.length; i++) el('span', {text: String(i + 1)}, dots);
  el('small', {text: t('○ open · ● closed')}, line);
 }
 if (!d.slider) updateFingering(d);
 if (d.drone) el('p', {id: 'drone-status', class: 'foot', text: t('Drone: {value1} · {value2} Hz', {value1: d.drone.note, value2: fmt(d.drone.frequency, 2)})}, container);
 $('tempo').disabled = noteList.length <= 1;
 $('play').textContent = noteList.length > 1 ? t('▶ All notes') : t('▶ Listen');
 syncMobileFieldBar();
}

function updateSlide(d, draw = true) {
 if (!d.slider) return;
 const s = d.slider, x = s.travel * slideFraction;
 slideModes = sliderModes(d, x);
 const f = slideModes[0], n = noteName(f, d.p.a4);
 setPitchReadout(n.note, f);
 $('tuning').textContent = t('{value1}{value2} cents · travel {value3} / {value4} mm', {value1: n.cents >= 0 ? '+' : '', value2: fmt(n.cents, 2), value3: fmt(x, 1), value4: fmt(s.travel, 1)});
 $('slide-value').textContent = t('{value1} mm', {value1: fmt(x, 1)});
 const readout = $('slide-frequency');
 if (readout) readout.textContent = t('{value1} · {value2} Hz', {value1: n.note, value2: fmt(f, 2)});
 const range = $('slide-travel');
 range.value = x;
 range.setAttribute('aria-valuetext', t('{value1} of {value2} mm, {value3}', {value1: fmt(x, 1), value2: fmt(s.travel, 1), value3: n.note}));
 paintRange(range);
 if (draw && viewer && previewReady) viewer.setSliderTravel(x);
 renderSpectrum(d);
 printCheckUI.sync();
 refreshKeys();
}

function renderSlide(d) {
 const lower = lowerSlider(d);
 const sound = $('slider-position'), preview = $('view-slider-position');
 for (const host of [sound, preview]) host.replaceChildren();
 sound.hidden = !d.slider || lower;
 preview.hidden = !lower;
 const button = $('export-slider');
 button.hidden = !d.slider;
 button.textContent = lower ? t('Moving bend STL') : t('Insert STL');
 const exportHelp = $('slider-export-help');
 exportHelp.hidden = !d.slider;
 exportHelp.textContent = lower
  ? t('Download both STL files. Print the body base-down and the moving assembly with the lower bends down. Insert the moving tubes into the lower sockets and check the fit and seal. Limit the travel by hand when playing.')
  : d.slider ? t('Download both STL files. Print the insert flange-down. Fit the insert into the outlet and check the fit.') : '';
 slideModes = null;
 if (!d.slider) {
  slideFraction = 0;
  return;
 }
 const s = d.slider;
 const container = lower ? preview : sound;
 if (lower) {
  const heading = el('div', {class: 'slide-position-row'}, container);
  el('b', {text: `${sliderNames[s.kind]} · ${s.pairs} ${plural(s.pairs, 'lower bend', 'lower bends')}`}, heading);
  el('span', {id: 'slide-frequency'}, heading);
 } else {
  el('p', {class: 'foot', text: t('Insert position changes the pitch and the preview. The body and insert export separately.')}, container);
 }
 const row = el('div', {class: 'slide-position-row'}, container);
 el('label', {for: 'slide-travel', text: lower ? t('Moving bend travel') : t('Extension')}, row);
 el('output', {id: 'slide-value', for: 'slide-travel'}, row);
 const range = el('input', {id: 'slide-travel', type: 'range', min: 0, max: s.travel, step: 'any', 'aria-label': t('Slider travel')}, container);
 range.oninput = () => {
  if (current !== d || pending || failed) return;
  replay = null;
  player.stop();
  fieldView.clear();
  slideFraction = Number(range.value) / s.travel;
  updateSlide(d);
  if(holdRequested) queueHeldUpdate();
 };
 if (lower) {
  el('p', {class: 'foot slide-fit', text: t('Travel up to {value1} mm · radial clearance {value2} mm · overlap at least {value3} mm. Limit travel by hand.', {value1: fmt(s.travel, 2), value2: fmt(s.clearance, 2), value3: fmt(s.overlap, 1)})}, container);
 }
 updateSlide(d, false);
}

// The map and manual controls refer to the real segment and aperture geometry.

// 2D plan and complete mesh have independent lifetimes. One coalescing worker
// calculates valid acoustic drafts; a new pointer move replaces queued work.

function stopDraftWorker() {
 draftEpoch++;
 draftWorker?.terminate();
 draftWorker = null;
 draftQueue = draftBusy = null;
 draftDragging = false;
 draftSearchBase = null;
}

function clearDraftTimers() {
 clearTimeout(draftTimer);
 draftTimer = null;
 clearInterval(draftCountdown);
 draftCountdown = null;
 if (apply3d) apply3d.textContent = t('Update 3D');
}

function cancelDraft() {
 stopDraftWorker();
 clearDraftTimers();
 draftDesign = null;
 document.body.classList.remove('draft-active');
}

function deferMesh() {
 clearDraftTimers();
 if (!draftDesign || draftDragging || draftBusy || draftQueue) return;
 let left = Math.ceil(draftDelay / 1000);
 if (apply3d) apply3d.textContent = t('Update 3D ({value1} s)', {value1: left});
 draftCountdown = setInterval(() => {
  left--;
  if (left > 0 && apply3d) apply3d.textContent = t('Update 3D ({value1} s)', {value1: left});
  else { clearInterval(draftCountdown); draftCountdown = null; }
 }, 1000);
 draftTimer = setTimeout(applyDraftMesh, draftDelay);
}

function applyDraftMesh({exportAfter} = {}) {
 if (!draftDesign || draftDragging || draftBusy || draftQueue) return;
 clearDraftTimers();
 clearTimeout(timer);
 timer = null;
 revision++;
 worker?.terminate();
 worker = null;
 cancelExport();
 pending = true;
 failed = false;
 apply3d.disabled = true;
 lockDesign(true);
 setStatus(t('Building mesh…'), 'busy');
 $('mesh-info').textContent = exportAfter ? t('Building the current layout mesh for export…') : t('Updating the 3D mesh with the calculated 2D layout…');
 update(draftDesign, exportAfter);
}

function beginDraft() {
 stopHeld();
 fitUI.invalidate();
 tuningUI?.invalidate(true);
 clearDraftTimers();
 if (pending && draftDesign) {
  revision++;
  worker?.terminate();
  worker = null;
  pending = false;
  endPreviewUpdate(true);
 }
 if (pending || failed || ergonomicWorker) return false;
 cancelExport();
 draftDragging = true;
 document.body.classList.add('draft-active');
 lockDesign(true);
 return true;
}

function restoreDraftView() {
 if (draftDesign) {
  renderPlacement(draftDesign);
  renderExportTuning(draftDesign);
  lockDesign(true);
  setStatus(t('2D ready'), 'draft');
  deferMesh();
 } else if (current) {
  document.body.classList.remove('draft-active');
  renderPlacement(current);
  if (!pending && !failed) {
   lockDesign(false);
   setStatus(viewer && previewReady ? t('Ready') : t('Mesh ready'), 'ready');
  }
 }
}

function abortDraft() {
 stopDraftWorker();
 restoreDraftView();
}

function commitDraft(result, job) {
 if (result?.blocked && job.key === 'diameter') {
  const reason = result.blocked === 'access'
   ? t('A diameter of {value1} mm lacks clearance on tube {value2} at this angle.', {value1: fmt(result.diameter, 1), value2: result.column})
   : result.blocked === 'clearance'
    ? t('A diameter of {value1} mm overlaps the adjacent hole.', {value1: fmt(result.diameter, 1)})
    : t('A diameter of {value1} mm does not fit the playable area on tube {value2}.', {value1: fmt(result.diameter, 1), value2: result.column});
  $('placement-result').textContent = t('{value1} The previous layout was kept.', {value1: reason});
  restoreDraftView();
  return;
 }

 if (result?.unchanged && job.key === 'zero-tune') {
  const errText = `${fmt(result.prevError ?? 0, 2)}¢`;
  const help = params.count && !params.placementResolved && !params.foldOffsets?.length
   && !params.holeOverrides?.some(pin => Object.keys(pin).length)
   ? t(' Select Auto to search with a different number of straight sections.')
   : t(' Check any locked hole positions and diameters.');
  $('placement-result').textContent = result.blocked === 'tolerance'
   ? t('The {value1} deviation exceeds the 5¢ tolerance.{value2}', {value1: errText, value2: help})
   : (result.prevError ?? 0) < 0.1
   ? t('Tuning is already close to the target (deviation {value1}).', {value1: errText})
   : t('Tuning on the current tube could not be improved (deviation {value1}). Try automatic hole diameters or move a bend.', {value1: errText});
  restoreDraftView();
  return;
 }

 if (result?.unchanged && job.key === 'placement') {
  $('placement-result').textContent = t('The note stayed at its original position.');
  restoreDraftView();
  return;
 }

 if (!result || result.unchanged) {
  const move = job.data?.placement;
  const retryCount = job.data?.countDraft?.count;
  if (job.key === 'geometry' && retryCount && job.data.countDraft.raw.symmetric === params.symmetric) {
   straightCountRejected = {count: retryCount, reason: result?.reason};
  }
  $('placement-result').textContent = (
   job.key === 'angle'
    ? t('This angle requires moving the hole.')
    : job.key === 'diameter'
     ? t('Could not apply the selected diameter.')
     : job.key === 'zero-tune'
      ? t('Automatic tuning failed.')
      : job.key === 'geometry'
       ? t('No layout meets the tuning tolerance for this straight count or height.')
       : job.key === 'fold'
        ? t('No other height for this pair meets the tuning tolerance.')
        : t('No position on tube {value1} meets the tuning tolerance.', {value1: move.patch.column})
  ) + (!params.autoHoleDiameter ? t(' Try automatic hole diameters.') : '') + t(' The previous layout was kept.');
  restoreDraftView();
  return;
 }
 recordingUI.clear();
 pushUndo(placementSnapshot());
 straightCountRejected = null;
 params = cloneParams(result.params);
 if (job.index !== undefined && job.index !== null) selectedHole = job.index;
 draftDesign = result.design;
 draftDesign.p = {
  ...draftDesign.p,
  count: params.count,
  resolvedCount: params.resolvedCount,
  symmetric: params.symmetric,
  autoFitFolds: params.autoFitFolds,
  autoHoleDiameter: params.autoHoleDiameter,
  placementResolved: params.placementResolved,
  holeOverrides: params.holeOverrides,
  foldOffsets: params.foldOffsets
 };
 sync();
 renderPlacement(draftDesign);
 renderExportTuning(draftDesign);
 lockDesign(true);
 setStatus(t('2D ready'), 'draft');
 $('mesh-info').textContent = t('3D shows the previous mesh. It updates in three seconds or when you select Update 3D.');
 let message = t('Position applied.');
 if (job.key === 'zero-tune') {
  const label = result.replanned ? t('Found a layout within tolerance')
   : result.scope === 'single' ? t('Tuned hole {value1}', {value1: (result.index ?? selectedHole) + 1}) : t('Tuning adjusted');
  const countChange = result.replanned && result.previousCount !== draftDesign.n
   ? t(' Straight sections {value1} → {value2}.', {value1: result.previousCount, value2: draftDesign.n}) : '';
  message = t('{value1}: {value2}¢ (was {value3}¢).{value4}', {value1: label, value2: fmt(result.nextError, 2), value3: fmt(result.prevError, 2), value4: countChange});
 } else if (job.key === 'diameter') {
  const h = draftDesign.holes[job.index];
  message = t('Hole {value1}: Ø {value2} mm, Z {value3} mm.', {value1: job.index + 1, value2: fmt(h.diameter, 2), value3: fmt(h.z, 1)});
 } else if (result.requestedHeight !== undefined) {
  const actual = fmt(result.actualHeight ?? draftDesign.inlet, 1), requested = fmt(result.requestedHeight, 1);
  message = result.snapped ? t('Closest feasible height: {value1} mm (requested {value2}).', {value1: actual, value2: requested}) : t('Height: {value1} mm.', {value1: actual});
 } else if (result.requested) {
  const h = draftDesign.holes[job.index];
  const label = result.snapped ? t('Closest feasible position') : t('Position applied');
  message = t('{value1}: tube {value2}, Z {value3} mm.', {value1: label, value2: h.column, value3: fmt(h.z, 1)});
 }

 $('placement-result').textContent = t('{value1} Tuning ≤ {value2}¢. 3D update pending.', {value1: message, value2: fmt(tuningError(draftDesign), 2)});
 deferMesh();
}

function runDraftQueue() {
 if (draftBusy || !draftQueue) return;
 const job = draftBusy = draftQueue;
 draftQueue = null;
 const epoch = draftEpoch;
 const finish = result => {
  if (epoch !== draftEpoch) return;
  draftBusy = null;
  if (job.final) {
   if (!draftQueue) commitDraft(result, job);
  } else if (draftDragging) {
   const next = result?.design;
   if (job.paint?.(next, result?.snapped) && next) {
    viewer?.setHoles(next.holes, next.p.outer * 0.5, job.index ?? selectedHole);
   }
  }
  runDraftQueue();
 };

 try {
  const w = draftWorker ??= new Worker(withLocale(new URL('./worker.js', import.meta.url)), {type: 'module'});
  w.onmessage = ({data}) => finish(data.error ? null : data.result);
  w.onerror = () => {
   w.terminate();
   if (draftWorker === w) draftWorker = null;
   finish(null);
  };
  w.onmessageerror = w.onerror;
  w.postMessage(job.data);
 } catch {
  finish(null);
 }
}

function enqueueDraft(job) {
 clearDraftTimers();
 const base = job.data.placement?.base ?? job.data.foldDraft?.base;
 if (base !== draftSearchBase) {
  draftSearchBase = base;
  draftSearchId++;
 }

 job.data.searchId = draftSearchId;
 draftQueue = job;
 runDraftQueue();
}

function queuePlacement(d, i, patch, final, paint) {
 if (!beginDraft()) return;
 draftDragging = !final;
 const raw = {...params, autoFitFolds: !params.symmetric};
 setStatus(t('Fitting 2D layout…'), 'busy');
 // The result message is above the map. Changing its height during a drag shifts the drop target.
 if (final) $('placement-result').textContent = t('Finding the closest feasible position…');
 enqueueDraft({
  key: 'placement',
  index: i,
  final,
  paint,
  data: {
   placement: {
    raw,
    base: d,
    index: i,
    patch,
    group: groupMove,
    preview: !final
   }
  }
 });
}

function queueGeometry(raw, {count = 0, target = null, keepAuto = false} = {}) {
 if (!beginDraft()) return;
 stopDraftWorker();
 draftDragging = false;
 setStatus(t('Fitting 2D layout…'), 'busy');
 $('placement-result').textContent = t('Fitting geometry and notes…');
 enqueueDraft({
  key: 'geometry',
  final: true,
  data: target === null ? {countDraft: {raw, count, keepAuto}} : {heightDraft: {raw, target, count, keepAuto}}
 });
}

function queueAngle(d, index, angle) {
 if (!beginDraft()) return;
 stopDraftWorker();
 setStatus(t('2D: setting angle…'), 'busy');
 enqueueDraft({
  key: 'angle',
  index,
  final: true,
  data: {angleDraft: {raw: params, base: d, index, angle}}
 });
}

function queueDiameter(d, index, diameter) {
 if (!beginDraft()) return;
 stopDraftWorker();
 setStatus(t('2D: setting diameter…'), 'busy');
 $('placement-result').textContent = t('Refitting the position for the new diameter…');
 enqueueDraft({
  key: 'diameter',
  index,
  final: true,
  data: {diameterDraft: {raw: params, base: d, index, diameter, group: groupMove}}
 });
}

function queueZeroTune(d, index = null) {
 if (!d?.holes?.length || !beginDraft()) return;
 stopDraftWorker();
 setStatus(t('2D: tuning to 0¢…'), 'busy');
 $('placement-result').textContent = index === null
  ? t('Fine-tuning all holes to 0 cents…')
  : t('Fine-tuning hole {value1} to 0 cents…', {value1: index + 1});
 enqueueDraft({
  key: 'zero-tune',
  index,
  final: true,
  data: {zeroTuneDraft: {raw: params, base: d, index}}
 });
}

function queueFold(d, index, target, final, paint) {
 if (!beginDraft()) return;
 draftDragging = !final;
 setStatus(t('2D: setting tube heights…'), 'busy');
 enqueueDraft({
  key: 'fold',
  final,
  paint,
  data: {foldDraft: {raw: params, base: d, index, target, preview: !final}}
 });
}

function changeHole(index, key, value) {
 if (key === 'angle' && value !== null && (draftDesign || current)) {
  queueAngle(draftDesign || current, index, value);
  return;
 }
 pushUndo(placementSnapshot());
 clearResolvedPlacement({keepFolds: true});
 const next = Array.from({length: params.holeCount}, (_, i) => ({...params.holeOverrides[i]}));
 if (value === null) delete next[index][key];
 else next[index][key] = value;
 params.holeOverrides = next;
 sync();
 schedule();
}

function showHole(h, index = selectedHole) {
 if (!viewer || !previewReady) return;
 viewer.section = false;
 $('section').setAttribute('aria-pressed', 'false');
 $('section-tools').hidden = true;
 $('camera-view').value = 'iso';
 const d = draftDesign || current;
 if (d) viewer.setHoles(d.holes, d.p.outer * 0.5, index, false);
 viewer.focusHole(h);
}

$('reset-holes').onclick = () => {
 if (pending) return;
 if (!failed) startPlacement();
 else pushUndo();
 params = releaseResolvedLayout(params);
 params.holeOverrides = [];
 params.autoFitFolds = !params.symmetric;
 params.autoHoleDiameter = true;
 sync();
 schedule();
};

$('fit-folds').onchange = () => {
 clearResolvedPlacement({keepFolds: true});
 params.autoFitFolds = $('fit-folds').checked;
 if (params.autoFitFolds) params.symmetric = false;
 schedule();
};

function placementSnapshot() {
 return createPlacementSnapshot(params, selectedHole, placementAzimuth, draftDesign);
}

const isApple = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
const undoShortcut = isApple ? '⌘Z' : 'Ctrl+Z';

function syncUndoButton() {
 const btn = $('undo-placement');
 if (!btn) return;
 btn.disabled = !undoStack.length;
 const label = btn.querySelector('.undo-label');
 if (label) label.textContent = undoStack.length ? t('Undo ({value1})', {value1: undoStack.length}) : t('Undo');
 const kbd = btn.querySelector('.kbd-hint');
 if (kbd) kbd.textContent = undoShortcut;
 btn.title = undoStack.length
  ? t('Undo last change ({value1}) · {value2}', {value1: undoStack.length, value2: undoShortcut})
  : t('No changes to undo ({value1})', {value1: undoShortcut});
}

function pushUndo(snap = placementSnapshot()) {
 const serialized = JSON.stringify(snap.params);
 if (undoStack.length && undoStack.at(-1)._key === serialized) return;
 undoStack.push({...snap, _key: serialized});
 if (undoStack.length > maxUndo) undoStack.shift();
 syncUndoButton();
}

function pushUndoCoalesced(key) {
 const now = Date.now();
 if (key === lastUndoKey && now - lastUndoAt < 1200) {
  lastUndoAt = now;
  return;
 }
 lastUndoKey = key;
 lastUndoAt = now;
 pushUndo(placementSnapshot());
}

function performUndo() {
 if (!undoStack.length || pending) return;
 clearDraftTimers();
 stopDraftWorker();
 const snap = undoStack.pop();
 params = cloneParams(snap.params);
 selectedHole = snap.selectedHole;
 placementAzimuth = snap.azimuth;
 placementTrial = null;
 lastUndoKey = '';
 syncUndoButton();
 sync();
 schedule(0);
 showToast(undoStack.length ? t('Change undone ({value1} in history)', {value1: undoStack.length}) : t('Change undone'), '', null, 2800);
}

function startPlacement() {
 placementTrial = placementSnapshot();
 root.inert = true;
}

$('undo-placement').onclick = performUndo;

document.addEventListener('keydown', e => {
 if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
 if (e.key.toLowerCase() !== 'z') return;
 const active = document.activeElement;
 if (active && (['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) || active.isContentEditable)) return;
 if (undoStack.length && !pending) {
  e.preventDefault();
  performUndo();
 }
});

function placeNote(d, i, patch) {
 queuePlacement(d, i, patch, true);
}

function changeTargetNote(d, step) {
 if (pending || failed || ergonomicWorker) return;
 const old = holeSteps(params), i = selectedHole, h = d.holes[i];
 if (step === old[i] || old.includes(step)) return;
 pushUndo(placementSnapshot());
 clearResolvedPlacement({keepFolds: true});
 const steps = old.map((s, j) => ({
  step: j === i ? step : s,
  pin: j === i ? {...params.holeOverrides[j], column: h.column, z: h.z, angle: h.angle} : {...params.holeOverrides[j]}
 })).sort((a, b) => a.step - b.step);
 params.scale = 'custom';
 params.customSteps = steps.map(s => s.step);
 params.holeCount = steps.length;
 params.holeOverrides = steps.map(s => s.pin);
 params.autoFitFolds = !params.symmetric;
 selectedHole = params.customSteps.indexOf(step);
 sync();
 $('placement-result').textContent = t('Rebuilding for the new note set…');
 schedule();
}

function drawHoleGraphic(d) {
 selectedHole = Math.min(selectedHole, Math.max(0, d.holes.length - 1));
 $('fit-folds').checked = params.autoFitFolds;
 $('fit-folds').disabled = d.n === 1 || params.symmetric;
 syncUndoButton();

 const host = $('hole-graphic');
 asymInput.checked = !params.symmetric;
 ergHeight.value = Math.round(d.inlet);
 ergHeight.max = params.height - params.headReserve;
 ergHeightRange.max = ergHeight.max;
 ergHeightRange.value = ergHeight.value;
 paintRange(ergHeightRange);
 ergHeightRow.hidden = !params.symmetric;
 apply3d.disabled = !draftDesign;
 apply3d.hidden = !draftDesign;
 ergGroup.checked = groupMove;

 const holeRingsBtn = $('hole-rings');
 if (holeRingsBtn) {
  holeRingsBtn.disabled = !viewer || !d.holes.length;
  holeRingsBtn.title = d.holes.length
   ? t('Highlight the tone holes in 3D')
   : t('No tone holes to highlight');
 }

 if (!d.holes.length) {
  host.replaceChildren();
  viewer?.setHoles([], d.p.outer * 0.5, -1);
  return;
 }

 viewer?.setHoles(d.holes, d.p.outer * 0.5, selectedHole);

 const h = d.holes[selectedHole];
 if (placementAzimuth === null) placementAzimuth = (Math.round(h.angle / 45) * 45) % 360;

 const select = i => {
  selectedHole = i;
  placementAzimuth = (Math.round(d.holes[i].angle / 45) * 45) % 360;
  drawHoleGraphic(d);
  drawLayout(d);
  showHole(d.holes[i], i);
 };

 const options = {
  fit: !params.symmetric,
  showNoteButtons: false,
  showAngleWheel: false,
  onSelect: select,
  onPlace: (i, patch) => placeNote(d, i, patch),
  onStart: () => { stopDraftWorker(); beginDraft(); },
  onCancel: abortDraft,
  onPreview: (i, patch, paint) => queuePlacement(d, i, patch, false, paint),
  onAngle: (i, angle) => queueAngle(d, i, angle),
  onFold: (i, z) => queueFold(d, i, z, true),
  onFoldPreview: (i, z, paint) => queueFold(d, i, z, false, paint)
 };

 const scroll = host.querySelector('.placement-scroll')?.scrollLeft ?? 0;
 host.replaceChildren();

 // Ergonomic & tuning status bar.
 const err = tuningError(d);
 const spanOk = d.handSpan <= params.handSpan + 0.5;
 const tuneOk = err <= tuningTolerance;
 const meter = el('div', {class: 'span-meter'}, host);
 const spanPill = el('div', {class: 'meter-pill', 'data-ok': String(spanOk)}, meter);
 el('span', {text: t('Hand span')}, spanPill);
 el('b', {text: t('{value1} / {value2} mm', {value1: fmt(d.handSpan, 1), value2: params.handSpan})}, spanPill);
 const tunePill = el('div', {class: 'meter-pill', 'data-ok': String(tuneOk)}, meter);
 el('span', {text: t('Tuning')}, tunePill);
 el('b', {text: `≤ ${fmt(err, 2)}¢`}, tunePill);
 const {steps: fingerSteps} = handErgonomics(d);
 if (fingerSteps.length) {
  const spacing = el('details', {class: 'finger-spacings'}, host);
  const outside = fingerSteps.filter(({distance, min, limit}) => distance < min || distance > limit).length;
  el('summary', {text: outside ? t('Finger spacing · {value1} of {value2} outside the target', {value1: outside, value2: fingerSteps.length}) : t('Finger spacing')}, spacing);
  const list = el('ul', {class: 'foot'}, spacing);
  fingerSteps.forEach(({distance, min, limit}, i) => {
   el('li', {text: t('{value1}–{value2} · {value3} mm (target {value4}–{value5} mm)', {value1: i + 1, value2: i + 2, value3: fmt(distance, 1), value4: min, value5: limit})}, list);
  });
 }

 const top = el('div', {class: 'editor-toolbar'}, host);
 const views = el('div', {class: 'presets segmented'}, top);
 for (const [value, text] of [['side', t('Side views')], ['lanes', t('Unfolded view')]]) {
  const b = el('button', {type: 'button', text, 'aria-pressed': placementView === value}, views);
  b.onclick = () => {
   placementView = value;
   drawHoleGraphic(d);
  };
 }

 if (placementView === 'side') {
  const sideControls = el('div', {class: 'side-rotator'}, top);
  const prevBtn = el('button', {type: 'button', text: '◀', title: t('Rotate −45° (sync with 3D)'), 'aria-label': t('Previous side')}, sideControls);
  const side = el('select', {'aria-label': t('Instrument side')}, sideControls);
  const presets45 = [0, 45, 90, 135, 180, 225, 270, 315];
  if (!presets45.includes(placementAzimuth)) {
   el('option', {value: placementAzimuth, text: `3D · ${placementAzimuth}°`}, side);
  }
  for (const a of presets45) el('option', {value: a, text: t('Side {value1}°', {value1: a})}, side);
  side.value = String(placementAzimuth);
  const nextBtn = el('button', {type: 'button', text: '▶', title: t('Rotate +45° (sync with 3D)'), 'aria-label': t('Next side')}, sideControls);
  const setSide = angle => {
   placementAzimuth = ((Math.round(angle) % 360) + 360) % 360;
   drawHoleGraphic(d);
   viewer?.setAzimuth(placementAzimuth * Math.PI / 180);
  };
  prevBtn.onclick = () => setSide(Math.round(placementAzimuth / 45) * 45 - 45);
  nextBtn.onclick = () => setSide(Math.round(placementAzimuth / 45) * 45 + 45);
  side.onchange = () => setSide(Number(side.value));
 }

 // Unified note selector pills across both 2D views.
 const notes = el('div', {class: 'placement-notes'}, host);
 d.holes.forEach((q, i) => {
  const f = d.fingerings[i + 1];
  const fixed = Object.keys(manualHoleOverride(params, i)).length > 0;
  const b = el('button', {
   type: 'button',
   'aria-pressed': i === selectedHole,
   'data-severity': centSeverity(f.cents),
   title: t('Hole {value1}: {value2} ({value3}{value4}¢), tube {value5}, Z {value6} mm', {value1: i + 1, value2: f.note, value3: f.cents >= 0 ? '+' : '', value4: fmt(f.cents, 2), value5: q.column, value6: fmt(q.z, 1)})
  }, notes);
  el('span', {class: 'pill-num', text: String(i + 1)}, b);
  el('b', {text: f.note}, b);
  el('small', {text: `${f.cents >= 0 ? '+' : ''}${fmt(f.cents, 1)}¢`}, b);
  if (fixed) el('span', {class: 'pill-pin', title: t('Position locked manually'), text: '●'}, b);
  b.onclick = () => select(i);
 });

 if (placementView === 'side') {
  const surface = el('div', {class: 'physical-editor'}, host);
  renderSideEditor(surface, d, selectedHole, {...options, azimuth: placementAzimuth});
 } else {
  const content = el('div', {}, host);
  renderHoleEditor(content, d, selectedHole, options);
  const sc = content.querySelector('.placement-scroll');
  if (sc) sc.scrollLeft = scroll;
 }

 // Unified Selected Note Inspector Card (angle wheel + precise controls, zero duplication).
 const selFingering = d.fingerings[selectedHole + 1];
 const selected = el('div', {class: 'selected-note-settings'}, host);
 const selHead = el('div', {class: 'selected-note-head'}, selected);
 const selTitle = el('div', {class: 'selected-note-title'}, selHead);
 const titleRow = el('div', {class: 'selected-note-title-row'}, selTitle);
 el('b', {text: t('Hole {value1} · {value2}', {value1: selectedHole + 1, value2: selFingering.note})}, titleRow);
 el('span', {
  class: 'selected-note-cents',
  'data-severity': centSeverity(selFingering.cents),
  text: `${selFingering.cents >= 0 ? '+' : ''}${fmt(selFingering.cents, 2)}¢`
 }, titleRow);
 el('small', {
  text: t('Tube {value1} · Z {value2} mm · Ø {value3} mm', {value1: h.column, value2: fmt(h.z, 1), value3: fmt(h.diameter, 2)})
 }, selTitle);
 const hearBtn = el('button', {type: 'button', class: 'hear-note-btn', text: t('▶ Play note'), title: t('Play the selected note')}, selHead);
 hearBtn.onclick = () => {
  if (selFingering?.frequency) audition([selFingering.frequency]);
 };

 const inspectorBody = el('div', {class: 'selected-note-body'}, selected);
 const wheelWrap = el('div', {class: 'selected-note-wheel'}, inspectorBody);
 renderAngleWheel(wheelWrap, d, selectedHole, {
  compact: true,
  onAngle: options.onAngle,
  onBlocked: msg => { $('placement-result').textContent = msg; }
 });

 const selControls = el('div', {class: 'selected-note-controls'}, inspectorBody);

 const maxHoleD = Math.min(limits.holeDiameter[1], 2 * d.p.a - 0.2);
 const diamRow = el('div', {class: 'target-note target-note-diam'}, selControls);
 el('label', {for: 'selected-hole-diameter', text: t('Diameter, mm')}, diamRow);
 const diamWrap = el('div', {class: 'diam-input-wrap'}, diamRow);
 const diamInput = el('input', {
  id: 'selected-hole-diameter',
  type: 'number',
  min: limits.holeDiameter[0],
  max: maxHoleD.toFixed(2),
  step: 0.1,
  value: h.diameter.toFixed(2),
  'aria-label': t('Selected hole diameter')
 }, diamWrap);
 diamInput.onchange = () => {
  if (diamInput.value === '') {
   queueDiameter(d, selectedHole, null);
   return;
  }
  const v = Number(diamInput.value);
  if (diamInput.validity.valid && Number.isFinite(v)) {
   queueDiameter(d, selectedHole, v);
  } else {
   diamInput.value = h.diameter.toFixed(2);
  }
 };
 const diamReset = el('button', {
  type: 'button',
  class: 'diam-reset-btn',
  text: t('Default Ø'),
  title: t('Restore the shared diameter ({value1} mm)', {value1: fmt(params.holeDiameter, 1)})
 }, diamWrap);
 diamReset.disabled = Math.abs(h.diameter - params.holeDiameter) < 0.02;
 diamReset.onclick = () => queueDiameter(d, selectedHole, null);

 const angleRow = el('label', {class: 'target-note'}, selControls);
 el('span', {text: t('Angle, °')}, angleRow);
 const roundedAngle = ((Math.round(h.angle) % 360) + 360) % 360;
 const angleInput = el('input', {
  type: 'number',
  min: 0,
  max: 359,
  step: 1,
  value: roundedAngle,
  'aria-label': t('Selected hole angle')
 }, angleRow);
 angleInput.onchange = () => {
  if (angleInput.validity.valid && angleInput.value !== '') {
   const deg = ((Math.round(Number(angleInput.value)) % 360) + 360) % 360;
   queueAngle(d, selectedHole, deg);
  } else {
   angleInput.value = roundedAngle;
  }
 };

 const row = el('label', {class: 'target-note'}, selControls);
 el('span', {text: t('Note')}, row);
 const target = el('select', {'aria-label': t('Change the target note')}, row);
 const steps = holeSteps(params), base = noteFrequency(d.note, params.a4);
 for (let s = 1; s <= 24; s++) {
  const op = el('option', {value: s, text: noteName(base * 2 ** (s / 12), params.a4).note}, target);
  op.disabled = s !== steps[selectedHole] && steps.includes(s);
 }
 target.value = steps[selectedHole];
 target.onchange = () => changeTargetNote(d, Number(target.value));

 const selActions = el('div', {class: 'selected-note-actions'}, inspectorBody);
 const zeroBtn = el('button', {
  type: 'button',
  id: 'zero-tune-selected',
  text: t('Tune to 0¢'),
  title: t('Adjust Z to tune the selected hole to zero cents on its current tube')
 }, selActions);
 zeroBtn.disabled = Math.abs(selFingering.cents) < 0.03;
 zeroBtn.onclick = () => queueZeroTune(d, selectedHole);

 const release = el('button', {type: 'button', text: t('Unlock position')}, selActions);
 release.disabled = !Object.keys(manualHoleOverride(params, selectedHole)).length;
 release.onclick = () => {
  if (pending) return;
  if (!failed) startPlacement();
  params = releaseHolePosition(params, selectedHole);
  schedule();
 };
}

$('reset-folds').onclick = () => {
 pushUndo();
 params = releaseResolvedLayout(params);
 params.autoFitFolds = false;
 sync();
 schedule();
};

function drawLayout(d) {
 const host = $('layout-map');
 host.replaceChildren();
 const r = d.p.outer / 2, b = d.bounds;
 const scale = 175 / Math.max(d.w, d.d, 25), margin = 30, bottomPad = 20;
 const width = Math.max(150, d.w * scale + 2 * margin);
 const height = Math.max(150, d.d * scale + 2 * margin + bottomPad);
 const x = v => margin + (width - 2 * margin - d.w * scale) / 2 + (v - b[0]) * scale;
 const y = v => margin + (height - 2 * margin - bottomPad - d.d * scale) / 2 + (b[3] - v) * scale;

 const svg = svgEl('svg', {
  viewBox: `0 0 ${width} ${height}`,
  role: 'img',
  'aria-label': t('Top view with tube numbers along the bore and arrows at the tone holes.')
 }, host);

 for (const q of d.bundles || []) {
  svgEl('polygon', {points: q.hull.map(c => `${x(c[0])},${y(c[1])}`).join(' '), fill: 'var(--diagram-access)', opacity: '0.32'}, svg);
 }
 for (let i = 0; i < d.cols.length; i++) {
  const c = d.cols[i];
  svgEl('circle', {
   cx: x(c[0]), cy: y(c[1]), r: r * scale,
   fill: i < d.n ? 'var(--diagram-tube)' : 'var(--diagram-drone)',
   stroke: 'var(--diagram-tube-stroke)', 'stroke-width': 0.85
  }, svg);
 }
 for (let i = 1; i < d.cols.length; i++) {
  if (i === d.n) continue;
  const a = d.cols[i - 1], bb = d.cols[i];
  const moving = i % 2 && d.slider?.legs?.includes(i);
  svgEl('line', {
   x1: x(a[0]), y1: y(a[1]), x2: x(bb[0]), y2: y(bb[1]),
   stroke: moving ? 'var(--amber)' : 'var(--diagram-path-stroke)',
   'stroke-dasharray': i % 2 ? '3 3' : 'none', 'stroke-width': moving ? 2 : 0.9
  }, svg);
 }
 for (let i = 0; i < d.cols.length; i++) {
  const c = d.cols[i];
  svgEl('circle', {
   cx: x(c[0]), cy: y(c[1]), r: d.p.a * scale,
   fill: 'var(--diagram-surface)', stroke: 'var(--diagram-bore-stroke)', 'stroke-width': 0.7
  }, svg);
  const label = svgEl('text', {
   x: x(c[0]), y: y(c[1]) + 3, 'text-anchor': 'middle',
   fill: 'var(--diagram-text)', 'font-size': Math.max(7, Math.min(11, scale * r * 0.8))
  }, svg);
  label.textContent = i < d.n ? i + 1 : t('D') + (i - d.n + 1);
 }

 // Fan overlapping top-view markers slightly so holes stacked on the same tube & angle stay visible.
 const placed = [];
 for (const [i, h] of d.holes.entries()) {
  const [mx, my] = holeMouth(d, h);
  const baseEnd = r + Math.max(7, d.p.outer * 0.35);
  let stack = 0;
  for (const prev of placed) {
   if (prev.column === h.column && Math.abs(prev.angle - h.angle) < 12) stack++;
  }
  placed.push({column: h.column, angle: h.angle});
  const end = baseEnd + stack * (15 / scale);
  const fan = stack ? (stack % 2 ? 1 : -1) * Math.ceil(stack / 2) * 0.22 : 0;
  const cos = Math.cos(fan), sin = Math.sin(fan);
  const ux = h.ux * cos - h.uy * sin, uy = h.ux * sin + h.uy * cos;
  const ex = h.x + ux * end, ey = h.y + uy * end;
  const active = i === selectedHole;
  const g = svgEl('g', {
   class: 'map-hole',
   tabindex: '0',
   role: 'button',
   'aria-label': t('Hole {value1}, {value2}', {value1: i + 1, value2: d.fingerings[i + 1].note})
  }, svg);
  svgEl('line', {x1: x(mx), y1: y(my), x2: x(ex), y2: y(ey), stroke: 'var(--diagram-active)', 'stroke-width': active ? 2.8 : 2.1, 'stroke-linecap': 'round'}, g);
  svgEl('circle', {cx: x(mx), cy: y(my), r: 2.8, fill: 'var(--diagram-active)'}, g);
  svgEl('circle', {
   cx: x(ex), cy: y(ey), r: active ? 8 : 7,
   fill: active ? 'var(--diagram-active)' : 'var(--diagram-marker-muted)',
   stroke: active ? 'var(--diagram-active-stroke)' : 'var(--diagram-surface)',
   'stroke-width': active ? 1.6 : 0.9
  }, g);
  const num = svgEl('text', {x: x(ex), y: y(ey) + 3.4, 'text-anchor': 'middle', fill: 'var(--diagram-active-ink)', 'font-size': 9.5, 'font-weight': 700}, g);
  num.textContent = i + 1;
  g.addEventListener('click', () => { selectedHole = i; drawHoleGraphic(d); drawLayout(d); showHole(h, i); });
  g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectedHole = i; drawHoleGraphic(d); drawLayout(d); showHole(h, i); } });
 }

 const ax = svgEl('text', {x: width - 8, y: height - 6, 'text-anchor': 'end', fill: 'var(--diagram-label)', 'font-size': 9}, svg);
 ax.textContent = '+X →   +Y ↑';

 const legend = el('div', {class: 'map-legend'}, host);
 el('b', {text: t('Top-view diagram')}, legend);
 el('p', {text: t('Numbers follow the bore from inlet to far end. Dashes mark lower bends and solid lines mark upper bends. Select an orange hole marker to rotate the 3D view.')}, legend);
 if (lowerSlider(d)) el('p', {text: t('Orange dashes mark the moving bends.')}, legend);
 el('p', {text: t('The angle is 0° along +X and 90° along +Y. Z heights are measured from the build plate.')}, legend);
}

function updateWizardMeta(d) {
 if (!wizard) return;
 const holes = d?.holes.length ?? params.holeCount;
 const source = whistleEnabled(params) ? t('whistle') : t('membrane');
 const note = params.mode === 'note' ? d?.note || params.note : t('{value1} mm', {value1: fmt(d?.L ?? params.length, 0)});
 const count = d?.n ?? params.count;
 wizard.setMeta('notes', `${note} · ${source}`);
 wizard.setMeta('sound', audio.model === 'physical' ? t('geometry-based') : t('simplified'));
 wizard.setMeta('body', `Ø${formatNumber(d?.p.outer ?? params.outer, {maximumFractionDigits: 2, useGrouping: false})}${params.fdm ? ' · FDM' : ''}`);
 wizard.setMeta('layout', count ? `${count} ${plural(count, 'straight section', 'straight sections')}` : t('auto'));
 const err = d && holes ? tuningError(d) : null;
 if (err !== null) {
  const spanWarn = d.handSpan > params.handSpan + 0.5;
  const tuneWarn = err > tuningTolerance;
  wizard.setMeta('holes', `≤ ${fmt(err, 1)}¢`, tuneWarn ? 'error' : spanWarn ? 'warn' : 'ok');
 } else {
  wizard.setMeta('holes', params.sliderSteps ? t('slider') : holes ? t('{value1} holes', {value1: holes}) : t('no holes'));
 }
 const tunedCount = (d?.foldOffsets ?? params.foldOffsets).filter(v => Math.abs(v) > 0.05).length
  + manualOverrideCount(params);
 wizard.setMeta('finishing', tunedCount ? t('{value1} edits', {value1: tunedCount}) : t('auto'));
 const tuningWarning = err !== null && err > tuningTolerance;
 wizard.setMeta('review', !d ? t('calculating…') : tuningWarning ? t('tuning > 5¢') : t('ready'), !d ? '' : tuningWarning ? 'warn' : 'ok');
}

function renderPlacement(d) {
 if (postprintNoHoles) postprintNoHoles.hidden = (d?.holes?.length ?? 0) > 0;
 tuningUI?.sync(d);
 recordingUI.sync();
 drawLayout(d);
 syncStraightControls(d);
 const p = d.p, actual = p.actualGap;
 const mode = d.n === 1 ? t('Single straight section') : actual < 0 ? t('Wall overlap {value1} mm', {value1: fmt(-actual, 2)}) : t('Gap {value1} mm', {value1: fmt(actual, 2)});
 const message = t('{value1} · center spacing {value2} mm · bend radius {value3} mm{value4} · requested gap {value5} mm{value6}{value7} · footprint {value8} mm²{value9}.', {value1: mode, value2: fmt(p.pitch, 2), value3: fmt(p.R, 2), value4: p.clearanceLimited ? t(' · safe bore separation or minimum bend radius limits spacing') : p.gapAdjusted ? t(' · wall contact adjusted') : '', value5: fmt(p.gap, 2), value6: d.n > 1 ? t(' · straight-section partition {value1} mm', {value1: fmt(p.pitch - 2 * p.a, 2)}) : '', value7: d.bundles?.length ? (p.fillGaps ? t(' · gaps filled') : t(' · enclosed triangular gaps filled')) : '', value8: fmt(d.footprint, 0), value9: p.denseTrim && (d.n > 1 || d.drone?.n > 1) ? t(' · bends narrowed locally to preserve the partition. Acoustic model approximate') : ''});
 $('layout-summary').textContent = message;

 const fold = $('fold-editor'), foldRows = $('fold-rows');
 fold.hidden = d.n === 1 || params.symmetric;
 foldRows.replaceChildren();
 const shiftedFolds = (d.foldOffsets || []).filter(v => Math.abs(v) > 0.05).length;
 $('reset-folds').disabled = !shiftedFolds && !params.foldOffsets.some(v => Math.abs(v) > 0.05);
 $('reset-folds').textContent = shiftedFolds ? t('Reset offsets ({value1})', {value1: shiftedFolds}) : t('Reset offsets');
 d.upperZ.forEach((z, i) => {
  const label = el('label', {class: 'fold-item'}, foldRows);
  el('span', {text: `${i * 2 + 2}–${i * 2 + 3} · Z ${fmt(z, 1)}`}, label);
  const input = el('input', {
   type: 'number',
   min: -foldOffsetLimit,
   max: foldOffsetLimit,
   step: 1,
   value: d.foldOffsets?.[i] ?? params.foldOffsets[i] ?? 0,
   'aria-label': t('Bend offset {value1}, mm', {value1: i + 1})
  }, label);
  input.onchange = () => {
   if (!input.validity.valid || input.value === '') {
    input.value = d.foldOffsets?.[i] ?? 0;
    return;
   }
   clearResolvedPlacement({keepFolds: true});
   const next = Array.from({length: (d.n - 1) / 2}, (_, j) => d.foldOffsets?.[j] ?? 0);
   next[i] = Number(input.value);
   params.foldOffsets = next;
   params.autoFitFolds = false;
   if (!params.count) {
    params.count = d.n;
    params.countFromFold = true;
   }
   sync();
   schedule();
  };
 });

 const rows = $('hole-rows');
 syncHoleEditorAvailability(d);
 rows.replaceChildren();
 const warning = $('hole-warning');
 warning.hidden = !d.holeWarnings?.length;
 warning.textContent = (d.holeWarnings || []).join(' ');

 drawHoleGraphic(d);
 updateWizardMeta(d);

 const accessible = new Set(d.holes.length ? holeIntervals(d, d.p.holeDiameter).map(s => s.column) : []);
 for (const [i, h] of d.holes.entries()) {
  const o = manualHoleOverride(params, i), f = d.fingerings[i + 1];
  const isPinned = Object.keys(o).length > 0;
  const row = el('div', {class: isPinned ? 'hole-card pinned' : 'hole-card', 'data-hole': i + 1}, rows);
  const head = el('div', {class: 'hole-card-head'}, row);
  el('b', {text: `${i + 1} · ${f.note}`}, head);
  el('span', {class: Math.abs(f.cents) > 45 ? 'hole-error' : 'hole-cents', 'data-severity': centSeverity(f.cents), text: `${f.cents >= 0 ? '+' : ''}${fmt(f.cents, 1)}¢`}, head);
  if (isPinned) el('span', {class: 'pin-badge', text: t('locked')}, head);
  const show = el('button', {type: 'button', text: t('Show')}, head);
  show.onclick = () => showHole(h, i);

  el('p', {
   class: 'foot',
   text: t('Tube {value1} · Z {value2} mm · {value3}° · Ø {value4} mm · access ≥ {value5} mm', {value1: h.column, value2: fmt(h.z, 2), value3: ((Math.round(h.angle) % 360) + 360) % 360, value4: fmt(h.diameter, 2), value5: fmt(h.clearance, 1)})
  }, row);

  const fields = el('div', {class: 'hole-fields'}, row);
  const columnLabel = el('label', {}, fields);
  el('span', {text: t('Tube')}, columnLabel);
  const col = el('select', {'aria-label': t('Tube for hole {value1}', {value1: i + 1})}, columnLabel);
  el('option', {value: '', text: t('Auto ({value1})', {value1: h.column})}, col);
  for (let n = 1; n <= d.n; n++) {
   const op = el('option', {value: n, text: `${n}${accessible.has(n) ? '' : t(' · blocked')}`}, col);
   op.disabled = !accessible.has(n) && o.column !== n;
  }
  col.value = o.column ?? '';
  col.onchange = () => changeHole(i, 'column', col.value === '' ? null : Number(col.value));

  for (const [key, text, val, min, max] of [
   ['z', t('Z height, mm'), h.z, 0, 400],
   ['angle', t('Angle, °'), ((Math.round(h.angle) % 360) + 360) % 360, 0, 359],
   ['diameter', t('Diameter, mm'), h.diameter, limits.holeDiameter[0], Math.min(limits.holeDiameter[1], 2 * d.p.a - 0.2)]
  ]) {
   const label = el('label', {}, fields);
   el('span', {text}, label);
   const isAngle = key === 'angle';
   const input = el('input', {
    type: 'number',
    min,
    max,
    step: isAngle ? 1 : 'any',
    placeholder: isAngle ? t('Auto ({value1}°)', {value1: val}) : t('Auto ({value1})', {value1: fmt(val, 2)}),
    value: o[key] !== undefined ? (isAngle ? ((Math.round(o[key]) % 360) + 360) % 360 : o[key]) : '',
    'aria-label': t('{value1} for hole {value2}', {value1: text, value2: i + 1})
   }, label);
   input.onchange = () => {
    if (input.value === '') {
     if (isAngle) {
      input.value = val;
      return;
     }
     changeHole(i, key, null);
     return;
    }
    if (!input.validity.valid || !Number.isFinite(Number(input.value))) {
     input.value = o[key] !== undefined ? (isAngle ? ((Math.round(o[key]) % 360) + 360) % 360 : o[key]) : '';
     return;
    }
    const parsed = Number(input.value);
    changeHole(i, key, isAngle ? ((Math.round(parsed) % 360) + 360) % 360 : parsed);
   };
  }

  const reset = el('button', {type: 'button', class: 'hole-reset', text: t('Auto'), disabled: ''}, row);
  reset.disabled = !isPinned;
  reset.onclick = () => {
   params = resetHoleOverride(params, i);
   schedule();
  };
 }
}

function renderExportTuning(d) {
 const warning = $('review-tuning');
 const error = tuningError(d);
 const offTarget = error > tuningTolerance;
 const summary = d.holes.length ? t('Target tuning: {value1}.', {value1: d.fingerings.map(f => `${f.note} ${f.cents >= 0 ? '+' : ''}${fmt(f.cents, 2)}¢`).join(' · ')})
  : t('Instrument has no tone holes.');
 warning.textContent = offTarget
  ? t('{value1} Deviation up to {value2}¢ exceeds the {value3}¢ tolerance. The current geometry can still be exported as STL.', {value1: summary, value2: fmt(error, 2), value3: tuningTolerance})
  : summary + (d.holes.length ? t(' Within tolerance.') : '');
 warning.classList.toggle('fdm-warning', offTarget);
}

function render(d) {
 renderPlacement(d);
 renderExportTuning(d);

 $('fdm-sound-warning').hidden = !d.p.fdm;
 $('fdm-sound-warning').textContent = d.n === 1 && (!d.drone || d.drone.n === 1)
  ? t('FDM is on. This model has no bends, so the bore stays round and the sound is unchanged.')
  : t('FDM is on. Losses follow the varying cross section of the printable bends. ')
    + (d.p.denseTrim ? t('Local narrowing of bends can affect the actual cross section and tuning. ') : '')
    + t('Timbre is approximate. Check the printed part and its tuning.');

 updateNoteEditor(d.note);
 if (params.mode === 'length') {
  noteInput.value = d.note;
  refreshTonicKeys(true);
 }

 const m = $('metrics');
 m.replaceChildren();
 const headReserve = Math.max(d.p.headReserve, d.p.whistle?.top ?? 0);
 const maxZ = d.p.height - headReserve;
 const tightZ = d.inlet > maxZ * 0.92;
 for (const [label, val, unit, title, warn] of [
  [lowerSlider(d) ? t('Frequency at 0 mm') : t('Frequency'), fmt(d.frequency, 2), t('Hz'), t('Fundamental frequency of {value1}: {value2} Hz', {value1: d.note, value2: fmt(d.frequency, 2)}), false],
  [t('Length'), fmt(d.L, 0), t('mm'), t('Effective bore length: {value1} mm', {value1: fmt(d.L, 1)}), false],
  [t('Straights'), String(d.n), t('pcs'), `${d.n} ${plural(d.n, 'straight tube', 'straight tubes')}, ${d.n - 1} ${plural(d.n - 1, 'bend', 'bends')}`, false],
  [lowerSlider(d) ? t('Body height') : t('Height'), fmt(d.inlet, 0), t('mm'), t('Dimensions: {value1} × {value2} × {value3} mm (maximum Z with head clearance: {value4} mm)', {value1: fmt(d.w, 1), value2: fmt(d.d, 1), value3: fmt(d.inlet, 1), value4: fmt(maxZ, 0)}), tightZ]
 ]) {
  const c = el('div', {class: warn ? 'metric metric-tight' : 'metric', title}, m);
  el('small', {text: label}, c);
  const valRow = el('div', {class: 'metric-value'}, c);
  el('b', {text: val}, valRow);
  el('span', {class: 'metric-unit', text: unit}, valRow);
 }
 for (const [id, label] of [
  ['metric-plastic', lowerSlider(d) ? t('Body material') : t('Material')],
  ['metric-time', lowerSlider(d) ? t('Body print') : t('Print')]
 ]) {
  const c = el('div', {id, class: 'metric print-cell'}, m);
  el('small', {text: label}, c);
  const valRow = el('div', {class: 'metric-value'}, c);
  el('b', {text: '…'}, valRow);
 }

 const hs = d.p.whistle;
 const headSummary = $('head-spec-summary');
 if (hs) {
  const report = whistleReport(d.p, d.frequency);
  const title = hs.axial ? t('Axial whistle head') : t('Side whistle head');
  const openings = hs.axial ? t('windway {value1} × {value2} mm · window {value3} mm', {value1: fmt(hs.width), value2: fmt(hs.flue, 2), value3: fmt(hs.window)})
   : t('inlet under cover {value1} × {value2} mm · top window {value3} × {value4} mm', {value1: fmt(hs.width), value2: fmt(hs.flue, 2), value3: fmt(hs.window), value4: fmt(hs.width)});
  whistleSummary.textContent = t('{value1} · {value2} · neck {value3} mm. ', {value1: title, value2: openings, value3: fmt(hs.neck, 2)})
   + t('Jet estimate θ = {value1} · flow ≈ {value2} L/min · pressure range {value3} Pa. ', {value1: fmt(report.theta), value2: fmt(report.flow), value3: report.workingPressure.map(p => fmt(p, 0)).join('–')})
   + [hs.axial ? t('Blow through the upper annular channel.')
    : hs.cover === 'integrated' ? t('Blow into the side inlet and leave the top window clear.')
     : t('Hold the cover in place, blow into the side inlet and leave the top window clear.'), ...report.warnings].join(' ');
 } else if (headSummary) {
  const hs = mouthpieceSpec(d);
  headSummary.textContent = t('Fitting Ø {value1} × {value2} mm · ', {value1: fmt(hs.socketIR * 2, 2), value2: fmt(hs.socketDepth, 1)})
   + t('chamber Ø {value1} × {value2} mm · cap fitting Ø {value3} mm. ', {value1: fmt(hs.cupIR * 2, 1), value2: fmt(hs.chamberHeight, 1), value3: fmt(hs.capIR * 2, 2)})
   + t('The parts export separately. The cap is oriented grille-down.');
 }

 renderFingering(d);
 renderSlide(d);
 if (!d.slider) renderSpectrum(d);

 $('report').replaceChildren();
 const rows = [
  [d.slider ? t('Calculated body dimensions XYZ') : t('Calculated dimensions XYZ (with clearance)'), t('{value1} × {value2} × {value3} mm', {value1: fmt(d.w), value2: fmt(d.d), value3: fmt(d.inlet)})],
  [t('Height including head clearance'), t('{value1} mm', {value1: fmt(d.inlet + headReserve)})],
  [t('Bore diameter'), t('{value1} mm', {value1: fmt(2 * d.p.a, 2)})],
  [t('Print wall thickness'), t('{value1} mm ({value2} × {value3} mm)', {value1: fmt(d.p.wall, 2), value2: Math.round(d.p.wall / (d.p.extrusionWidth || 0.4)), value3: fmt(d.p.extrusionWidth || 0.4, 2)})],
  [t('Fitting'), t('{value1} mm', {value1: fmt(d.p.seatResolved, 2)})],
  [t('Taper'), t('{value1} mm', {value1: fmt(d.p.transitionResolved, 2)})],
  [t('Return bend radius'), t('{value1} mm', {value1: fmt(d.p.R, 2)})],
  [t('Center spacing'), t('{value1} mm', {value1: fmt(d.p.pitch, 2)})],
  [t('Requested gap or overlap'), t('{value1} mm', {value1: fmt(d.p.gap, 2)})],
  [t('Actual gap or overlap'), t('{value1} mm', {value1: fmt(d.p.actualGap, 2)})],
  ...(d.n > 1 ? [[t('Nominal straight-section partition'), t('{value1} mm', {value1: fmt(d.p.pitch - 2 * d.p.a, 2)})]] : []),
  [t('Bend profile'), d.p.fdm ? `FDM · ${fmt(d.p.fdmAngle, 0)}°` : t('Round')],
  [t('Base height and floor thickness'), t('{value1} mm (floor {value2} mm)', {value1: fmt(d.bottom), value2: fmt(d.p.floorResolved, 1)})],
  ...(hs ? [
   [t('Source'), hs.axial ? t('Whistle · axial head') : t('Whistle · side head')],
   ...(!hs.axial ? [[t('Windway cover'), hs.cover === 'integrated' ? t('Integrated with the head') : t('Separate part')]] : []),
   [t('Far end'), d.p.stopThickness ? t('Stopped · floor {value1} mm', {value1: fmt(d.p.stopThickness)}) : t('Open · correction {value1} mm', {value1: fmt(d.p.a * d.p.endCorrection, 2)})],
   [t('Neck / window correction'), t('{value1} / {value2} mm', {value1: fmt(hs.neck, 2), value2: fmt(d.p.whistleMouthCorrection, 2)})]
  ] : [
   [t('Open end'), t('{value1} mm', {value1: fmt(d.p.a * d.p.endCorrection, 2)})],
   [t('Bend correction'), t('{value1} mm', {value1: fmt((d.n - 1) * d.p.bendCorrection, 2)})]
  ]),
  ...(d.holes.length ? [
   [t('Tone holes'), t('{value1} holes · Ø {value2} mm', {value1: d.holes.length, value2: d.holes.map(h => fmt(h.diameter, 1)).join(' / ')})],
   [t('Tone hole span'), t('{value1} mm', {value1: fmt(d.handSpan)})],
   [t('Maximum tuning error'), t('{value1} cents', {value1: fmt(Math.max(...d.fingerings.map(f => Math.abs(f.cents))))})]
  ] : []),
  ...(d.drone ? [
   [t('Drone'), t('{value1} · {value2} mm', {value1: d.drone.note, value2: fmt(d.drone.L)})],
   [t('Drone straight sections'), d.drone.n],
   [t('Inlet separation'), t('{value1} mm{value2}', {value1: fmt(d.drone.spacing), value2: d.drone.layout === 'interleaved' ? t(' · at the same height') : ''})]
  ] : []),
  ...(d.slider ? [
   [t('Tuning mechanism'), sliderNames[sliderKindOf(d)]],
   [t('Printer build volume XYZ'), t('{value1} × {value2} × {value3} mm', {value1: d.p.width, value2: d.p.depth, value3: d.p.height})],
   [t('Slider travel'), t('{value1} mm', {value1: fmt(d.slider.travel, 2)})],
   ...(lowerSlider(d) ? [
    [t('Moving lower bends'), t('{value1} pcs', {value1: d.slider.pairs})],
    [t('Sliding tubes, outer Ø / bore Ø'), t('{value1} / {value2} mm', {value1: fmt(d.slider.outer * 2, 2), value2: fmt(d.slider.inner * 2, 2)})],
    [t('Radial / axial clearance'), t('{value1} / {value2} mm', {value1: fmt(d.slider.clearance, 2), value2: fmt(d.slider.axialClearance, 2)})],
    [t('Sliding tube overlap at full travel'), t('{value1} mm', {value1: fmt(d.slider.overlap, 2)})],
    [t('Calculated assembly dimensions XYZ'), t('{value1} mm', {value1: [0, 2, 4].map(i => fmt(d.slider.printBounds[i + 1] - d.slider.printBounds[i], 2)).join(' × ')})],
    [t('Assembled height at full travel (without mouthpiece)'), t('{value1} mm', {value1: fmt(Math.max(d.inlet, d.slider.assembledBounds[5]) - Math.min(0, d.slider.assembledBounds[4] - d.slider.travel), 2)})]
   ] : [
    [t('Insert outer Ø / bore Ø'), t('{value1} / {value2} mm', {value1: fmt(d.slider.outer * 2, 2), value2: fmt(d.slider.inner * 2, 2)})],
    [t('Calculated insert dimensions XYZ'), t('{value1} mm', {value1: [2 * d.slider.flangeRadius, 2 * d.slider.flangeRadius, d.slider.tenon + d.slider.flange].map(value => fmt(value, 2)).join(' × ')})]
   ]),
   [t('Lowest note'), t('{value1} · {value2} Hz', {value1: noteName(d.slider.lower, d.p.a4).note, value2: fmt(d.slider.lower, 2)})]
  ] : [])
 ];
 for (const [label, value] of rows) dataRow(label, value);
 syncWhistleExport(hs);
 reportVolumeNode = dataRow(lowerSlider(d) ? t('Body material volume') : t('Material volume'), t('calculating…'));
}

function updatePrintEstimates(d, bodyVolume, headStats) {
 const ew = d.p.extrusionWidth || 0.4;
 const bodyEst = estimatePrint(bodyVolume, d.inlet, ew);
 const headVol = (headStats?.mouthpiece?.volume || 0) + (headStats?.cap?.volume || 0);
 const headHeight = headStats ? Math.max(...Object.values(headStats).map(({bounds}) => bounds[5] - bounds[4])) : 0;
 const headEst = headVol > 0 ? estimatePrint(headVol, headHeight, ew) : null;
 const headLabel = d.p.whistle ? t('whistle head') : t('mouthpiece and cap');
 d.printEstimate = {body: bodyEst, head: headEst};

 const plasticCell = $('metric-plastic');
 if (plasticCell) {
  plasticCell.title = t('PLA: ~{value1} g ({value2} m of filament){value3}', {value1: Math.round(bodyEst.weightG), value2: fmt(bodyEst.filamentM, 1), value3: headEst ? t(' · {value1}: +{value2} g', {value1: headLabel, value2: Math.round(headEst.weightG)}) : ''});
  const valRow = plasticCell.querySelector('.metric-value');
  valRow.replaceChildren();
  el('b', {text: `~${Math.round(bodyEst.weightG)}`}, valRow);
  el('span', {class: 'metric-unit', text: t('g')}, valRow);
 }
 const timeCell = $('metric-time');
 if (timeCell) {
  timeCell.title = t('Estimated print time ({value1} mm layer, {value2} mm extrusion width){value3}', {value1: fmt(bodyEst.layerHeight, 2), value2: formatNumber(ew, {maximumFractionDigits: 2}), value3: headEst ? ` · ${headLabel}: +${formatDuration(headEst.minutes)}` : ''});
  const valRow = timeCell.querySelector('.metric-value');
  valRow.replaceChildren();
  el('b', {text: `~${formatDuration(bodyEst.minutes)}`}, valRow);
 }
 return {bodyEst, headEst};
}

function setError(text, {allowAdjust = true} = {}) {
 $('error').hidden = !text;
 $('error').textContent = text || '';
 $('adjust').hidden = !(text && failed && allowAdjust);
 const box = $('error-box');
 if (box) box.hidden = !text;
}

function lockDesign(locked) {
 toggle(!locked && !draftDesign);
 syncStraightControls();
 printCheckUI.sync();
 radiatorUI?.sync();
 showBendSource(current, bendSource);
 $('tempo').disabled = locked || noteList.length <= 1;
 for (const b of $('fingerings').querySelectorAll('button')) b.disabled = locked;
 const slide = $('slide-travel');
 if (slide) slide.disabled = locked;
 syncMobileFieldBar();
 document.body.classList.toggle('stale', locked && !!current);
}

function toggle(valid) {
 for (const id of ['play', 'download-wav', 'save-project', 'export-passport', 'quick-play']) {
  const node = $(id);
  if (node) node.disabled = !valid;
 }

 const acceptedDraft = !!draftDesign && !draftQueue && !draftBusy && !draftDragging && !pending && !failed;
 const stlReady = (valid || acceptedDraft) && !exportJob;
 $('export-draft-note').hidden = !acceptedDraft;
 for (const id of ['export-stl', 'export-mouthpiece', 'export-cap', 'export-slider']) {
  const node = $(id);
  if (node) node.disabled = !stlReady || node.hidden;
 }
}

function syncQuality(d) {
 const select = $('quality');
 const choices = [...select.options];
 const valid = allowedQuality(d.p.wall, choices.map(o => Number(o.value)));
 for (const o of choices) o.disabled = !valid.includes(Number(o.value));
 if (!valid.includes(Number(select.value))) select.value = String(Math.max(...valid));
}

function cancelImport() {
 importRevision++;
 importWorker?.terminate();
 importWorker = null;
}

function schedule(delay = 100, preplanned = null) {
 stopHeld();
 recordingUI.clear();
 fitUI.invalidate();
 tuningUI?.invalidate(true);
 cancelDraft();
 layoutAlternative = null;
 straightCountRejected = null;
 holeLayoutFailure.hidden = true;
 if (ergonomicWorker) {
  ergonomicWorker.terminate();
  ergonomicWorker = null;
  ergonomicButton.disabled = false;
  ergonomicButton.textContent = t('Fit to hand');
 }
 root.inert = !!placementTrial;
 cancelImport();
 cancelAdjust();
 clearTimeout(timer);
 revision++;
 worker?.terminate();
 worker = null;
 cancelExport();

 // Keep the last complete report while recalculating the design.
 if (current && current.p.source !== params.source) {
  replay = null;
  targetPlayer.stop(); player.stop();
  transportState(false);
 } else if (playing && playMode === 'single' && current) {
  replay = {index: fingering, sliderKind: sliderKindOf(current), fraction: slideFraction};
 } else if (playing && playMode === 'sequence') {
  replay = null;
  stopHeld(); player.stop();
 }

 pending = true;
 failed = false;
 syncHoleEditorAvailability(null);
 lockDesign(true);
 setError('');
 setStatus(t('Updating…'), 'busy');
 $('mesh-info').textContent = current ? t('Previous model · updating parameters…') : t('Calculating model…');
 beginPreviewUpdate();
 timer = setTimeout(() => {
  timer = null;
  update(preplanned);
 }, delay);
}

function beginPreviewUpdate() {
 if (!viewer || !$('preview-loading').hidden) return;
 $('preview-loading').hidden = false;
 $('whistle-inlet-view').disabled = true;
 viewer.setHead(null);
 viewer.draw();
}

function endPreviewUpdate(restore = false) {
 $('preview-loading').hidden = true;
 if (viewer && restore) {
  if (lastCompletePreview && current) {
   if (previewIntermediate) setPreviewModel(current, lastCompletePreview);
   else {
    viewer.setHead(lastCompletePreview.head);
    viewer.updateBounds();
    viewer.draw();
   }
   previewReady = true;
  } else {
   viewer.clearModel();
   previewReady = previewDone = false;
  }
 }
 $('whistle-inlet-view').disabled = !previewReady;
 previewIntermediate = false;
}

function setPreviewModel(d, data) {
 if (!viewer) return;
 let insertion = data.sliderParts;
 if (sliderKindOf(d) === 'end') {
  const [x, y] = d.cols.at(-1);
  insertion = sliderMesh(d.slider, {x, y, z: -d.slider.flange});
 }
 const sliderTravel = sliderKindOf(current) === sliderKindOf(d) ? (d.slider?.travel || 0) * slideFraction : 0;
 viewer.setModel(d, data, {fit: !previewDone, sliderPositions: insertion, sliderTravel});
}

function update(preplanned = null, exportAfter = null) {
 fieldView.clear();
 beginPreviewUpdate();
 const seq = revision;
 let w, planned = null;
 pending = true;
 failed = false;
 lockDesign(true);

 function finish() {
  w?.terminate();
  if (worker === w) worker = null;
 }

 function fail(message, tonicRange = false, layoutDiagnostic = null) {
  if (seq !== revision) return;
  finish();
  endPreviewUpdate(true);
  if (placementTrial) {
   params = cloneParams(placementTrial.params);
   selectedHole = placementTrial.selectedHole;
   placementAzimuth = placementTrial.azimuth;
   draftDesign = placementTrial.draftDesign || null;
   placementTrial = null;
   root.inert = false;
   pending = false;
   failed = false;
   sync();
   if (draftDesign) {
    document.body.classList.add('draft-active');
    renderPlacement(draftDesign);
    renderExportTuning(draftDesign);
    lockDesign(true);
    setStatus(t('2D ready'), 'draft');
    deferMesh();
   } else {
    document.body.classList.remove('draft-active');
    if (current) renderPlacement(current);
    lockDesign(false);
    setStatus(viewer && previewReady ? t('Ready') : t('Mesh ready'), 'ready');
   }
   $('mesh-info').textContent = t('The previous model was kept.');
   $('placement-result').textContent = t('Could not apply position: ') + message;
   return;
  }
  pending = false;
  failed = true;
  cancelDraft();
  replay = null;
  stopHeld(); player.stop();
  transportState(false);
  lockDesign(true);
  setStatus(t('Invalid parameters'), 'error');
  $('mesh-info').textContent = current
   ? t('Showing the last valid model. Fix the parameters to export or play audio.')
   : t('Preview unavailable.');
  setError(message, {allowAdjust: !tonicRange});
  syncHoleEditorAvailability(null);
  $('placement-result').textContent = '';
  showHoleLayoutFailure(message, layoutDiagnostic?.alternative);
 }

 try {
  setStatus(t('Calculating layout…'), 'busy');
  w = worker = new Worker(withLocale(new URL('./worker.js', import.meta.url)), {type: 'module'});
  w.onmessage = ({data}) => {
   if (seq !== revision || worker !== w) return;
   if (data.error) { fail(data.error, data.tonicRange, data.layoutDiagnostic); return; }

   if (data.phase === 'plan') {
    if (placementTrial && tuningError(data.design) > tuningTolerance) {
     fail(t('Deviation {value2}¢ exceeds the {value1}¢ tolerance. Choose a nearby position or unlock the fixed diameter.', {value1: tuningTolerance, value2: fmt(tuningError(data.design), 2)}));
     return;
    }
    planned = data.design;
    setStatus(t('Building mesh…'), 'busy');
    return;
   }

   // Fast first-pass preview mesh while the analytical full-detail mesh finishes.
   if (data.phase === 'preview' && planned) {
    try {
     const d = planned;
     previewIntermediate = true;
     setPreviewModel(d, data);
     if (viewer) {
      viewer.setHoles(d.holes, d.p.outer * 0.5, selectedHole);
      previewReady = true;
      previewDone = true;
     }
     $('mesh-info').textContent = t('Quick preview ({value1} triangles) · refining…', {value1: formatNumber(data.triangles)});
    } catch (e) {
     console.warn(t('Quick preview error'), e);
    }
    return;
   }

   if (data.phase !== 'mesh' || !planned) {
    fail(t('Unexpected response from the calculation worker.'));
    return;
   }

   const d = planned;
   finish();
   const intent = replay;
   replay = null;
   stopHeld(); player.stop();
   transportState(false);

   try {
    if (sliderKindOf(current) !== sliderKindOf(d)) { fingering = 0; slideFraction = 0; }
    setPreviewModel(d, data);
    lastCompletePreview = viewer ? data : null;
    previewReady = !!viewer;
    previewDone = !!viewer;
   } catch (e) {
    lastCompletePreview = null;
    previewReady = false;
    console.warn(t('Preview error'), e);
   }
   endPreviewUpdate();

   const wasPlacement = !!placementTrial;
   if (placementTrial) pushUndo(placementTrial);
   placementTrial = null;
   root.inert = false;
   current = d;
   cancelDraft();
   current.meshStats = {bounds: data.bounds, volume: data.volume, triangles: data.triangles, step: data.step};
   current.headStats = data.head ? Object.fromEntries(Object.entries(data.head).map(([name, part]) => {
    const {volume, triangles, bounds, spec} = part;
    return [name, {volume, triangles, bounds, spec}];
   })) : null;
   pending = false;
   failed = false;
   render(d);

   if (wasPlacement || preplanned) {
    $('placement-result').textContent = t('Position applied. Bore Ø {value1} mm · {value2} straight sections · all target notes within {value3}¢.', {value1: fmt(d.p.outer, 1), value2: d.n, value3: fmt(tuningError(d), 2)});
   }

   syncQuality(d);
   lockDesign(false);
   savedParams = cloneParams(params);
   persist();
   setError('');
   setStatus(viewer && previewReady ? t('Ready') : t('Mesh ready'), 'ready');
   $('mesh-info').textContent = t('Preview: {value1} triangles · {value2} mm step. {value3}Export uses a separate mesh.', {value1: formatNumber(data.triangles), value2: fmt(data.step, 2), value3: previewReady ? '' : t('WebGL is unavailable. ')});
   if (reportVolumeNode) reportVolumeNode.textContent = t('{value1} cm³', {value1: fmt(data.volume / 1000)});
   const {bodyEst, headEst} = updatePrintEstimates(d, data.volume, current.headStats);
   dataRow(lowerSlider(d) ? t('Body weight (PLA)') : t('Material weight (PLA)'), t('~{value1} g ({value2} m){value3}', {value1: Math.round(bodyEst.weightG), value2: fmt(bodyEst.filamentM, 1), value3: headEst ? t(' · head +{value1} g', {value1: Math.round(headEst.weightG)}) : ''}));
   dataRow(lowerSlider(d) ? t('Body print time') : t('Estimated print time'), `~${formatDuration(bodyEst.minutes)}${headEst ? t(' · head +{value1}', {value1: formatDuration(headEst.minutes)}) : ''}`);
   if (data.bounds) {
    dataRow(t('Actual XYZ dimensions (preview)'), [0, 2, 4].map(i => fmt(data.bounds[i + 1] - data.bounds[i], 2)).join(' × ') + t(' mm'));
   }
   updateCut();
   exportAfter?.click();
   if (intent && intent.sliderKind === sliderKindOf(d)) {
    const n = d.slider ? sliderNote(d, d.slider.travel * intent.fraction) : noteList[retainedIndex(intent.index, noteList.length)];
    if (n) void playNotes(d, [n]);
   }
  };
  w.onerror = e => { if (worker === w) fail(e.message || t('Calculation worker error')); };
  w.onmessageerror = () => { if (worker === w) fail(t('Could not read the calculation result.')); };
  w.postMessage(preplanned
   ? {design: preplanned, sendPlan: true, progressive: true, includeHead: true}
   : {params, progressive: true, includeHead: true});
 } catch (e) {
  fail(e.message);
 }
}

const adjustLabels = {
 autoFitFolds: t('Fit bend heights automatically'),
 autoHoleDiameter: t('Fit tone holes automatically'),
 holeDiameter: t('Tone hole diameter, mm'),
 count: t('Straight sections'),
 layout: t('Layout type'),
 symmetric: t('Symmetric bends'),
 placementResolved: t('Locked layout'),
 resolvedCount: t('Straight sections in the locked layout'),
 foldOffsets: t('Upper bend offsets, mm'),
 headReserve: t('Vertical head clearance, mm'),
 sliderPairs: t('Moving U-bends'),
 radius: t('Bend radius, mm'),
 width: t('Build plate width, mm'),
 depth: t('Build plate depth, mm'),
 height: t('Maximum print height, mm'),
 outer: t('Tube diameter, mm'),
 fdmAngle: t('FDM angle, °')
};

function adjustValue(key, value) {
 if (key === 'layout') return [...layoutSelect.options].find(option => option.value === value)?.textContent || value;
 if (key === 'sliderPairs' && value === 0) return t('Default (1)');
 if (['count', 'resolvedCount', 'radius'].includes(key) && value === 0) return t('Auto');
 if (typeof value === 'boolean') return value ? t('Yes') : t('No');
 if (Array.isArray(value)) return value.length ? value.join(' / ') : t('No offsets');
 return value ?? '—';
}

function cancelAdjust() {
 adjustRevision++;
 adjustWorker?.terminate();
 adjustWorker = null;
 adjustChoice = null;
 if ($('adjust-dialog').open) $('adjust-dialog').close();
}

$('adjust-close').onclick = cancelAdjust;
$('adjust-dialog').addEventListener('cancel', e => { e.preventDefault(); cancelAdjust(); });

$('adjust').onclick = () => {
 if (!failed) return;
 cancelAdjust();
 const seq = adjustRevision;
 const base = cloneParams(params);
 const printer = t('{value1} × {value2} × {value3} mm', {value1: base.width, value2: base.depth, value3: base.height});
 const range = `${base.sliderSteps} ${plural(base.sliderSteps, 'semitone', 'semitones')}`;
 $('adjust-results').replaceChildren();
 $('adjust-apply').disabled = true;
 $('adjust-description').textContent = base.sliderSteps
  ? t('Searching for {value1} · {value2} · {value3} within {value4}. The body and moving part are checked separately.', {value1: base.note, value2: sliderNames[base.sliderKind], value3: range, value4: printer})
  : t('Searches nearby settings for the selected notes, tone hole count and FDM mode. Verify the proposed build dimensions against your printer.');
 $('adjust-status').textContent = t('Searching for feasible settings…');
 $('adjust-dialog').showModal();
 const fail = message => {
  $('adjust-status').textContent = message;
  adjustWorker?.terminate();
  adjustWorker = null;
 };
 try {
  const w = adjustWorker = new Worker(withLocale(new URL('./worker.js', import.meta.url)), {type: 'module'});
  w.onmessage = ({data}) => {
   if (seq !== adjustRevision || adjustWorker !== w) return;
   if (data.error) { fail(data.error); return; }
   if (data.phase === 'adjust-progress') {
    $('adjust-status').textContent = t('Options tested: {value1} · found: {value2}', {value1: data.attempts, value2: data.found});
    return;
   }
   if (data.phase !== 'adjust') return;
   w.terminate();
   adjustWorker = null;
   if (data.results.length) {
    const count = data.results.length;
    $('adjust-status').textContent = t('{value1} {value2} {value3} · tested {value4}. Select a set of changes.', {value1: t('Found'), value2: count, value3: plural(count, 'option', 'options'), value4: data.attempts});
   } else if (base.sliderSteps) {
    const alternative = base.sliderKind === 'uauto' ? '' : t(' You can also select U-auto manually.');
    $('adjust-status').textContent = t('No workable fit within {value1} after {value2} checks. Try a smaller range.{value3}', {value1: printer, value2: data.attempts, value3: alternative});
   } else {
    $('adjust-status').textContent = t('No match among the {value1} options tested. Change the parameters manually.', {value1: data.attempts});
   }
   data.results.forEach((result, i) => {
    const label = el('label', {class: 'adjust-option'}, $('adjust-results'));
    const radio = el('input', {type: 'radio', name: 'adjust-option', value: i}, label);
    const content = el('div', {}, label), s = result.summary;
    const body = t('{value1} × {value2} × {value3} mm', {value1: fmt(s.width), value2: fmt(s.depth), value3: fmt(s.height)});
    if (s.slider) {
     const part = s.slider.kind === 'end' ? t('insert') : t('moving assembly');
     const partSize = s.slider.partSize.map(size => fmt(size)).join(' × ');
     el('b', {text: t('Option {value1} · {value2} · {value3} · {value4} · {value5} straight sections', {value1: i + 1, value2: s.note, value3: sliderNames[s.slider.kind], value4: range, value5: s.n})}, content);
     el('small', {text: t('Body {value1} · {value2} {value3} mm', {value1: body, value2: part, value3: partSize})}, content);
    } else {
     el('b', {text: t('Option {value1} · {value2} · {value3} holes · {value4} straight sections', {value1: i + 1, value2: s.note, value3: s.holes, value4: s.n})}, content);
     el('small', {text: t('{value1} · maximum tuning error {value2}¢', {value1: body, value2: fmt(s.maxCents, 1)})}, content);
    }
    for (const c of result.changes) {
     el('div', {class: 'changed', text: `${adjustLabels[c.key] || c.key} · ${adjustValue(c.key, c.from)} → ${adjustValue(c.key, c.to)}`}, content);
    }
    radio.onchange = () => { adjustChoice = result.params; $('adjust-apply').disabled = false; };
    if (i === 0) {
     radio.checked = true;
     adjustChoice = result.params;
     $('adjust-apply').disabled = false;
    }
   });
  };
  w.onerror = e => { if (adjustWorker === w) fail(e.message || t('Search error')); };
  w.onmessageerror = () => { if (adjustWorker === w) fail(t('Could not retrieve options')); };
  w.postMessage({params: base, adjust: true});
 } catch (e) {
  fail(e.message);
 }
};

$('adjust-apply').onclick = () => {
 if (!adjustChoice || !failed) return;
 pushUndo();
 params = {...adjustChoice};
 cancelAdjust();
 sync();
 schedule();
};

function download(buffer, name, type) {
 const url = URL.createObjectURL(new Blob([buffer], {type}));
 const a = el('a', {href: url, download: name}, document.body);
 a.click();
 a.remove();
 setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function cancelExport() {
 if (!exportJob) return;
 exportJob.worker.terminate();
 exportJob.button.innerHTML = exportJob.html;
 exportJob = null;
}

function designForExport(button) {
 if (button.disabled || pending || failed || draftQueue || draftBusy || draftDragging || exportJob) return null;
 if (!draftDesign) return current;
 applyDraftMesh({exportAfter: button});
 return null;
}

function exportSTL(button, request, filename) {
 if (button.disabled || pending || failed || draftDesign || draftBusy || draftDragging || exportJob) return;
 setError('');
 try {
  const w = new Worker(withLocale(new URL('./worker.js', import.meta.url)), {type: 'module'});
  exportJob = {worker: w, button, html: button.innerHTML};
  button.textContent = t('Generating STL…');
  toggle(true);

  const complete = ({error, buffer}) => {
   if (exportJob?.worker !== w) return;
   cancelExport();
   toggle(true);
   if (error) setError(error);
   else download(buffer, filename, 'model/stl');
  };
  w.onmessage = ({data}) => complete(data);
  w.onerror = e => complete({error: e.message || t('STL error')});
  w.onmessageerror = () => complete({error: t('Could not retrieve the STL.')});
  w.postMessage(request);
 } catch (e) {
  cancelExport();
  toggle(true);
  setError(e.message);
 }
}

$('export-stl').onclick = () => {
 const button = $('export-stl');
 const d = designForExport(button);
 if (!d) return;
 const step = Number($('quality').value);
 if (!allowedQuality(d.p.wall, [step]).length) {
  setError(t('Select a finer mesh step for the thin wall.'));
  return;
 }

 const suffix = d.p.whistle ? `-whistle-${d.p.termination}` : lowerSlider(d) ? `-${sliderNames[d.slider.kind].toLowerCase()}-body` : '';
 exportSTL(button, {design: d, step, exporting: true}, `bass-tube-${d.note}-${d.n}legs${d.p.fdm ? '-fdm' : ''}${suffix}.stl`);
};

for (const [id, part, name] of [
 ['export-mouthpiece', 'mouthpiece', 'mouthpiece'],
 ['export-cap', 'cap', 'membrane-cap']
]) {
 const button = $(id);
 button.onclick = () => {
  const d = designForExport(button);
  if (!d) return;
  const h = d.p.whistle;
  const integrated = h?.cover === 'integrated';
  const flue = h && part === 'cap' ? (integrated && Number(whistleLidSelect.value)) || h.flue : undefined;
  const suffix = h ? (part === 'cap' ? `whistle-lid-${flue}mm`
   : `whistle-${d.p.whistleHead}-head${integrated ? '-integrated' : ''}`) : name;
  exportSTL(button, {exportPart: part, design: d, flue}, `bass-tube-${d.note}-${suffix}.stl`);
 };
}

$('export-slider').onclick = () => {
 const button = $('export-slider');
 const d = designForExport(button);
 if (!d?.slider) return;
 if (lowerSlider(d)) {
  exportSTL(button, {exportPart: 'slider', design: d}, `bass-tube-${d.note}-${sliderNames[d.slider.kind].toLowerCase()}-slider.stl`);
 } else {
  download(stl(sliderMesh(d.slider)), `bass-tube-${d.note}-slider.stl`, 'model/stl');
 }
};

$('head-toggle').onclick = () => {
 if (!viewer) return;
 viewer.setHeadVisible(!viewer.showHead);
 $('head-toggle').setAttribute('aria-pressed', viewer.showHead);
 updateCut();
};

$('whistle-inlet-view').onclick = () => {
 const h = current?.p.whistle;
 if (!viewer || !previewReady || pending || !h || h.axial) return;
 viewer.section = false;
 $('section').setAttribute('aria-pressed', 'false');
 $('section-tools').hidden = true;
 $('camera-view').value = 'left';
 viewer.setHeadVisible(true);
 $('head-toggle').setAttribute('aria-pressed', 'true');
 viewer.focusSideWhistleInlet(current);
};

$('section').onclick = () => {
 if (!viewer) return;
 viewer.section = !viewer.section;
 $('section').setAttribute('aria-pressed', viewer.section);
 $('section-tools').hidden = !viewer.section;
 viewer.draw();
};

$('fit').onclick = () => {
 if (!viewer) return;
 viewer.reset();
 $('camera-view').value = 'iso';
};

$('camera-view').onchange = () => viewer?.setView($('camera-view').value);

$('projection').onclick = () => {
 if (!viewer) return;
 viewer.projection = viewer.projection === 'perspective' ? 'orthographic' : 'perspective';
 $('projection').setAttribute('aria-pressed', viewer.projection === 'orthographic');
 viewer.draw();
};

$('hole-rings').onclick = () => {
 if (!viewer) return;
 viewer.showHoleRings = !viewer.showHoleRings;
 $('hole-rings').setAttribute('aria-pressed', viewer.showHoleRings);
 viewer.draw();
};

function updateCut(align = false) {
 const axis = $('cut-axis').value;
 const posEl = $('cut-position');
 paintRange(posEl);
 const fraction = Number(posEl.value) / 100;
 const reverse = $('cut-flip').getAttribute('aria-pressed') === 'true';
 $('cut-value').textContent = axis === 'z' && viewer
  ? t('Z {value1} mm', {value1: fmt(viewer.bounds[4] + fraction * (viewer.bounds[5] - viewer.bounds[4]), 1)})
  : `${Math.round(fraction * 100)}%`;
 $('cut-align').hidden = axis !== 'camera';
 viewer?.setCut(align ? axis : null, fraction, reverse);
}

$('cut-axis').onchange = () => updateCut(true);
$('cut-position').oninput = () => updateCut();
$('cut-flip').onclick = () => {
 $('cut-flip').setAttribute('aria-pressed', $('cut-flip').getAttribute('aria-pressed') !== 'true');
 updateCut();
};
$('cut-align').onclick = () => updateCut(true);

$('smooth').onclick = () => {
 if (!viewer) return;
 viewer.smooth = !viewer.smooth;
 $('smooth').setAttribute('aria-pressed', viewer.smooth);
 viewer.draw();
};

$('grid').onclick = () => {
 if (!viewer) return;
 viewer.grid = !viewer.grid;
 $('grid').setAttribute('aria-pressed', viewer.grid);
 viewer.draw();
};

$('tempo').onchange = () => { audio.bpm = Number($('tempo').value); audioChanged(); };

function triggerPlay() {
 if (!current || pending || failed) return;
 if (playing) {
  replay = null;
  stopHeld(); player.stop();
  transportState(false);
  return;
 }
 const sequence = noteList.length > 1;
 void playNotes(current, sequence ? noteList : [selectedNote(current)], sequence);
}

$('play').onclick = () => {
 if (current && !pending && !failed) {
  const sequence = noteList.length > 1;
  void playNotes(current, sequence ? noteList : [selectedNote(current)], sequence);
 }
};

$('stop').onclick = () => {
 replay = null;
 stopHeld(); player.stop();
 transportState(false);
};

$('download-wav').onclick = () => {
 if (current && !pending && !failed) {
  try {
   const sequence = noteList.length > 1;
   const clip = makeSequence(current, sequence ? noteList : [selectedNote(current)], audio, {sequence, bpm: audio.bpm});
   download(wav(clip.data, clip.sampleRate), `bass-tube-${current.note}${sequence ? '-scale' : ''}.wav`, 'audio/wav');
  } catch (e) {
   setError(t('Could not create WAV: ') + e.message);
  }
 }
};

$('reset').onclick = () => {
 const prevSnapshot = {
  params: cloneParams(params),
  audio: {...audio},
  step: wizard?.step ?? 'notes'
 };
 targetPlayer.stop();
 placementTrial = null;
 placementAzimuth = null;
 root.inert = false;
 replay = null;
 stopHeld(); player.stop();
 transportState(false);
 pushUndo(placementSnapshot());
 selectedHole = 0;
 params = {...defaults, autoFitFolds: true, autoHoleDiameter: true, droneLayout: 'interleaved'};
 audio = {...audioDefaults};
 fingering = 0;
 slideFraction = 0;
 sync();
 schedule();
 showToast(t('Parameters reset to defaults'), t('Undo'), () => {
  params = prevSnapshot.params;
  audio = prevSnapshot.audio;
  sync();
  schedule();
  wizard?.show(prevSnapshot.step);
 });
};

function importProjectText(rawText, displayName) {
 cancelImport();
 const id = importRevision;
 try {
  const next = readProject(JSON.parse(rawText));
  if (id !== importRevision) return;
  const w = importWorker = new Worker(withLocale(new URL('./worker.js', import.meta.url)), {type: 'module'});
  const fail = message => {
   if (importWorker !== w) return;
   cancelImport();
   setError(t('Could not open project: ') + message);
  };
  w.onerror = e => fail(e.message || t('Calculation worker error'));
  w.onmessageerror = () => fail(t('Could not read the calculation result.'));
  w.onmessage = ({data}) => {
   if (importWorker !== w) return;
   if (data.error && !data.tonicRange) { fail(data.error); return; }
   if (data.phase !== 'plan' && !data.tonicRange) return;
   cancelImport();
   replay = null;
   stopHeld(); player.stop();
   transportState(false);
   placementTrial = null;
   placementAzimuth = null;
   pushUndo(placementSnapshot());
   selectedHole = 0;
   params = next.params;
   audio = next.audio;
   fingering = 0;
   slideFraction = 0;
   sync();
   schedule(0);
   const label = data.tonicRange ? t('Parameters loaded') : t('Project loaded');
   showToast(`${label}: ${displayName}`, '', null, 4500);
  };
  w.postMessage({params: next.params, planOnly: true});
 } catch (e) {
  if (id === importRevision) {
   cancelImport();
   setError(t('Could not open project: ') + e.message);
  }
 }
}

$('save-project').onclick = () => download(projectJSON(params, audio), 'bass-tube-project.json', 'application/json');
$('load-project').onclick = () => $('file').click();
$('file').onchange = async () => {
 const f = $('file').files[0];
 $('file').value = '';
 if (!f) return;
 if (f.size > 100000) { setError(t('Could not open project: the file is too large.')); return; }
 importProjectText(await f.text(), f.name);
};
$('examples').onchange = async () => {
 const sel = $('examples');
 const file = sel.value;
 if (!file) return;
 const label = sel.selectedOptions[0]?.textContent || file;
 sel.value = '';
 try {
  const res = await fetch(`./examples/${file}`);
  if (!res.ok) throw Error(`HTTP ${res.status}`);
  importProjectText(await res.text(), label);
 } catch (e) {
  setError(t('Could not load example: ') + e.message);
 }
};

// Separate sound definition, body, arrangement, ergonomics and fine tuning.
const bodyFields = controls.get('outer').row.parentElement;
const seatFields = controls.get('module').row.parentElement;
const headFields = controls.get('headSocketClearance').row.parentElement;
const bedFields = controls.get('width').row.parentElement;
const calibration = controls.get('a4').row.closest('details');

ergonomicDetails = el('details', {class: 'ergonomic-details'});
el('summary', {text: t('Hand settings and accessible placement')}, ergonomicDetails);
const ergonomicFields = el('fieldset', {}, ergonomicDetails);
el('legend', {text: t('Finger comfort')}, ergonomicFields);
for (const key of ['fingerClearance', 'holeSide', 'handSpan']) ergonomicFields.append(controls.get(key).row);
for (const key of ['radius', 'gap']) layoutGroup.append(controls.get(key).row);

const shapePresets = el('fieldset', {});
el('legend', {text: t('Body preset')}, shapePresets);
const presetRow = el('div', {class: 'body-presets'}, shapePresets);
for (const [name, desc, patch] of bodyPresetDefs) {
 const b = el('button', {type: 'button', class: 'body-preset'}, presetRow);
 el('b', {text: name}, b);
 el('small', {text: desc}, b);
 b.onclick = () => {
  clearResolvedPlacement();
  Object.assign(params, patch);
  sync();
  schedule();
 };
 bodyPresetButtons.push(b);
}

const mapPanel = el('div', {class: 'stage-box'});
el('h3', {text: t('Air path layout')}, mapPanel);
mapPanel.append($('layout-map'), $('layout-summary'));

const finePanel = el('div', {class: 'stage-box'});
finePanel.append($('fold-editor'), $('hole-numeric'));
fitLabel = $('fit-folds').parentElement;
finePanel.prepend(fitLabel);

const placement = $('placement-panel');
placement.querySelector('.heading').remove();
placement.classList.remove('panel');
const holesLayoutControls = el('div');
const straightControls = el('fieldset', {}, holesLayoutControls);
el('legend', {text: t('Bore layout')}, straightControls);
const holeStraightCount = addStraightCountSelect(straightControls, 'holes-count');
const straightCountTools = el('div', {class: 'tube-tools'}, straightControls);
const straightMinus = el('button', {type: 'button', text: t('− 2 sections'), 'aria-label': t('Remove a pair of straight sections')}, straightCountTools);
const straightPlus = el('button', {type: 'button', text: t('+ 2 sections'), 'aria-label': t('Add a pair of straight sections')}, straightCountTools);
const straightCountActual = el('span', {class: 'tube-count-pill', id: 'holes-count-actual', 'aria-live': 'polite'}, straightCountTools);
const straightCountReason = el('p', {class: 'foot', id: 'holes-count-reason', role: 'status', hidden: ''}, straightControls);
const resetStraightCount = el('button', {type: 'button', text: t('Restore automatic layout')}, straightControls);
resetStraightCount.onclick = () => setStraightCount(0);
const holeLayoutFailure = el('div', {class: 'empty-state', id: 'holes-layout-failure', hidden: ''}, holesLayoutControls);
const holeLayoutError = el('p', {class: 'foot', id: 'holes-layout-error', role: 'status'}, holeLayoutFailure);
const tryLayoutAlternative = el('button', {type: 'button', id: 'holes-auto-alternative', hidden: ''}, holeLayoutFailure);

const editablePlan = () => draftDesign || (!pending && !failed ? current : null);
const straightCountForStep = d => d?.n || params.count || (params.placementResolved ? params.resolvedCount : 0);

function syncStraightControls(d = editablePlan()) {
 const selected = chosenStraightCount(params);
 const base = straightCountForStep(d);
 const locked = pending || !!draftQueue || !!draftBusy || draftDragging;
 $('count').value = holeStraightCount.value = selected;
 straightMinus.disabled = locked || !base || base <= 1 || straightCountRejected?.count === base - 2;
 straightPlus.disabled = locked || !base || base >= limits.count[1] || straightCountRejected?.count === base + 2;
 straightCountActual.hidden = !d;
 straightCountActual.textContent = d ? t('{value1} {value2} in the model', {value1: d.n, value2: plural(d.n, 'straight section', 'straight sections')}) : '';
 straightCountReason.hidden = !straightCountRejected;
 straightCountReason.textContent = straightCountRejected
  ? straightCountRejected.reason || t('No layout with {value1} straight sections meets the tuning tolerance. Check hole settings or select Auto.', {value1: straightCountRejected.count}) : '';
 resetStraightCount.hidden = !!selected || !(params.placementResolved || params.foldOffsets.length);
}

function changeStraightPair(step) {
 const d = editablePlan();
 const count = straightCountForStep(d) + step;
 if (!d) {
  setStraightCount(count);
  return;
 }
 queueGeometry({...params, autoFitFolds: !params.symmetric}, {count, keepAuto: chosenStraightCount(params) === 0});
}

straightMinus.onclick = () => changeStraightPair(-2);
straightPlus.onclick = () => changeStraightPair(2);

function showHoleLayoutFailure(message, alternative) {
 layoutAlternative = alternative || null;
 holeLayoutFailure.hidden = false;
 holeLayoutError.textContent = message;
 tryLayoutAlternative.hidden = !layoutAlternative;
 if (alternative) tryLayoutAlternative.textContent = t('Apply automatic layout · {value1} {value2}', {value1: alternative.count, value2: plural(alternative.count, 'straight section', 'straight sections')});
}

tryLayoutAlternative.onclick = () => {
 if (!failed || pending || !layoutAlternative) return;
 const {patch, design} = layoutAlternative;
 pushUndo();
 params = {...params, ...patch, countFromFold: false};
 sync();
 schedule(0, design);
};

emptyErgonomic = el('div', {id: 'empty-ergonomics', class: 'empty-state'}, placement);
el('b', {text: t('No tone holes yet')}, emptyErgonomic);
el('p', {class: 'foot', text: t('Set the hole count or choose Custom notes from the scale list. The placement editor appears after calculation.')}, emptyErgonomic);
emptyErgonomic.hidden = true;
const sliderHoleNotice = el('div', {class: 'empty-state', hidden: ''});
el('b', {text: t('Slider mode is on')}, sliderHoleNotice);
el('p', {class: 'foot', text: t('Switch to Melody to add tone holes.')}, sliderHoleNotice);
const goNotesBtn = el('button', {type: 'button', text: t('← Choose a mode')}, sliderHoleNotice);
goNotesBtn.onclick = () => wizard.show('notes');

ergGeometry = el('fieldset', {class: 'erg-geometry'}, placement);
el('legend', {text: t('Shape and ergonomics')}, ergGeometry);

const asymLabel = el('label', {class: 'fdm-toggle'}, ergGeometry);
asymInput = el('input', {id: 'asymmetric-tubes', type: 'checkbox'}, asymLabel);
el('span', {text: t('Asymmetric tubes')}, asymLabel);

const groupLabel = el('label', {class: 'fdm-toggle'}, ergGeometry);
ergGroup = el('input', {id: 'group-move', type: 'checkbox'}, groupLabel);
el('span', {text: t('Retune all notes when moving a hole')}, groupLabel);
ergGroup.checked = groupMove;
ergGroup.onchange = () => { groupMove = ergGroup.checked; };

ergGeometry.append(autoDiameterLabel);
autoDiameterLabel.querySelector('span').textContent = t('Fit diameters for tuning');

const ergHeightRow = el('label', {class: 'erg-field'}, ergGeometry);
el('span', {text: t('Target body height, mm')}, ergHeightRow);
ergHeight = el('input', {id: 'erg-height', type: 'number', min: 10, max: 400, step: 1, 'aria-label': t('Target body height')}, ergHeightRow);
ergHeightRange = el('input', {id: 'erg-height-range', type: 'range', min: 10, max: 400, step: 1, 'aria-label': t('Body height slider')}, ergHeightRow);
el('small', {text: t('For equal-length tubes, the height follows the count and total bore length. The app finds the closest feasible height at the same tube spacing.')}, ergHeightRow);

function syncHoleEditorAvailability(d) {
 const requested = params.holeCount > 0;
 const placed = !!d?.holes.length;
 $('hole-editor').hidden = !requested;
 $('hole-graphic').hidden = $('zero-tune-all').hidden = $('hole-numeric').hidden = !placed;
 if (!placed) $('hole-warning').hidden = true;
 ergGeometry.hidden = ergonomicDetails.hidden = !requested;
 groupLabel.hidden = fitLabel.hidden = !placed;
 ergHeightRow.hidden = !placed || !params.symmetric;
 emptyErgonomic.hidden = requested || failed;
 asymInput.checked = !params.symmetric;
}

const previewHeading = document.querySelector('.workspace > .panel > .heading');
const previewActions = el('div', {class: 'preview-heading-actions'}, previewHeading);
quickPlay = el('button', {id: 'quick-play', type: 'button', text: t('▶ Sound'), title: t('Play the instrument from any stage')}, previewActions);
quickPlay.onclick = triggerPlay;
apply3d = el('button', {id: 'apply-3d', type: 'button', text: t('Update 3D'), disabled: '', hidden: ''}, previewActions);
apply3d.onclick = applyDraftMesh;
previewActions.append($('status'));

autoDiameterInput.onchange = () => {
 const d = editablePlan();
 if (!d?.holes.length) {
  change('autoHoleDiameter', autoDiameterInput.checked, 0);
  return;
 }
 if (!beginDraft()) return;
 stopDraftWorker();
 const raw = resultParams({...params, autoHoleDiameter: autoDiameterInput.checked}, d);
 commitDraft({params: raw, design: {...d, p: {...d.p, autoHoleDiameter: raw.autoHoleDiameter}}}, {});
};

asymInput.onchange = () => {
 const d = editablePlan();
 const raw = {...params, symmetric: !asymInput.checked, autoFitFolds: asymInput.checked};
 if (!d?.holes.length) {
  pushUndo();
  params = raw.symmetric ? releaseResolvedLayout(raw) : raw;
  sync();
  schedule(0);
  return;
 }
 if (asymInput.checked) {
  if (!beginDraft()) return;
  stopDraftWorker();
  const q = {...d, p: {...d.p, symmetric: false, autoFitFolds: true}};
  commitDraft({params: resultParams(raw, q), design: q}, {});
 } else {
  queueGeometry(raw, {count: d.n, keepAuto: chosenStraightCount(params) === 0});
 }
};

ergHeightRange.oninput = () => { ergHeight.value = ergHeightRange.value; paintRange(ergHeightRange); };
ergHeightRange.onchange = () => queueGeometry(params, {target: Number(ergHeightRange.value), count: chosenStraightCount(params), keepAuto: chosenStraightCount(params) === 0});
ergHeight.onchange = () => {
 if (ergHeight.validity.valid && ergHeight.value !== '') {
  ergHeightRange.value = ergHeight.value;
  paintRange(ergHeightRange);
  const count = chosenStraightCount(params);
  queueGeometry(params, {target: Number(ergHeight.value), count, keepAuto: count === 0});
 }
};

const resultMessage = el('p', {id: 'placement-result', class: 'placement-result', role: 'status'}, $('hole-editor'));
$('hole-graphic').before(resultMessage);
fitLabel.hidden = false;

ergonomicButton = el('button', {type: 'button', text: t('Fit to hand')}, $('hole-editor'));
document.querySelector('.hole-tools').prepend(ergonomicButton);
document.querySelector('.hole-tools').append($('reset-holes'));
document.querySelector('.hole-heading')?.remove();
ergonomicButton.onclick = () => {
 if (ergonomicWorker) {
  ergonomicWorker.terminate();
  ergonomicWorker = null;
  ergonomicButton.textContent = t('Fit to hand');
  $('placement-result').textContent = t('Search stopped.');
  deferMesh();
  return;
 }
 if (pending || !params.holeCount) return;
 stopDraftWorker();
 clearDraftTimers();
 const before = placementSnapshot();
 const w = ergonomicWorker = new Worker(withLocale(new URL('./worker.js', import.meta.url)), {type: 'module'});
 ergonomicButton.textContent = t('Stop search');
 $('placement-result').textContent = t('Fitting positions, diameters and bend heights…');
 const done = () => {
  w.terminate();
  if (ergonomicWorker === w) ergonomicWorker = null;
  ergonomicButton.disabled = false;
  ergonomicButton.textContent = t('Fit to hand');
  root.inert = false;
 };
 w.onerror = e => { if (ergonomicWorker !== w) return; done(); $('placement-result').textContent = e.message || t('The fit search failed.'); deferMesh(); };
 w.onmessageerror = () => { if (ergonomicWorker !== w) return; done(); $('placement-result').textContent = t('Could not retrieve fit options.'); deferMesh(); };
 w.onmessage = ({data}) => {
  if (ergonomicWorker !== w) return;
  if (data.phase === 'ergonomic-progress') {
   $('placement-result').textContent = t('Searching · {value1} options tested…', {value1: data.attempts});
   return;
  }
  done();
  if (data.error || !data.best) {
   $('placement-result').textContent = data.error || t('No option meets 5¢ within the search limits. Unlock some constraints or change the dimensions.');
   deferMesh();
   return;
  }
  const {best} = data;
  const span = fmt(best.span, 1);
  const reach = best.span > before.params.handSpan + 0.5 ? t(' · missed the {value1} mm target', {value1: before.params.handSpan}) : '';
  if (best.unchanged) {
   $('placement-result').textContent = t('No improvement within the search limits. Span {value1} mm{value2}.', {value1: span, value2: reach});
   deferMesh();
   return;
  }
  placementTrial = failed ? null : before;
  params = best.params;
  const boreChange = params.outer === before.params.outer ? '' : t(' · body Ø {value1} mm', {value1: fmt(params.outer, 1)});
  $('placement-result').textContent = t('Span {value1} mm · {value2} tubes · tuning ≤ {value3}¢{value4}{value5}.', {value1: span, value2: best.n, value3: fmt(best.error, 2), value4: reach, value5: boreChange});
  placementAzimuth = params.holeSide < 0 ? null : Math.round(params.holeSide / 45) * 45 % 360;
  sync();
  schedule();
 };
 w.postMessage({
  params: before.params,
  ergonomic: true
 });
};

const review = document.querySelector('.report');
review.classList.remove('panel', 'report');
review.classList.add('passport-section');
review.querySelector('.heading').remove();
const passportHeading = el('h3', {class: 'section-subhead', text: t('Model report')}, review);
review.prepend(passportHeading);
const reviewTuning = el('p', {id: 'review-tuning', role: 'status'});

const sound = document.querySelector('.sound-panel');
const soundStudio=el('div',{class:'sound-studio'});
const finalSound=el('div',{class:'final-sound'});
const dock=el('div',{class:'note-dock'});
sound.querySelector('.heading').after($('pitch-forecast-warning'), dock);
dock.append(sound.querySelector('.sound-head'),$('fingerings'));
function syncNoteDockHeight() {
 document.documentElement.style.setProperty('--note-dock-height', `${dock.offsetHeight}px`);
}
new ResizeObserver(syncNoteDockHeight).observe(dock);
const spectrumCard=sound.querySelector('.spectrum-card');
const transportMeta=sound.querySelector('.transport-meta');
const printCheck=$('print-check');
const sliderPosition=$('slider-position');
const fdmSoundWarning=$('fdm-sound-warning');
const soundModelNote=$('sound-model-note');

let activeSoundTab = 'sound';
const soundSubtabs = el('div', {
 class: 'sound-subtabs',
 role: 'tablist',
 'aria-label': t('Sound settings sections')
});
const soundPanelMain = el('div', {
 id: 'sound-panel-sound',
 class: 'sound-subpanel',
 role: 'tabpanel',
 'aria-labelledby': 'sound-tab-sound'
});
el('p', {
 class: 'sound-subpanel-intro',
 text: t('Set the film response and playback volume. The 3D model and hole geometry stay the same.')
}, soundPanelMain);

const soundPanelPostprint = el('div', {
 id: 'sound-panel-postprint',
 class: 'sound-subpanel',
 role: 'tabpanel',
 'aria-labelledby': 'sound-tab-postprint',
 hidden: ''
});
const postprintFlow = el('ol', {class: 'postprint-flow'}, soundPanelPostprint);
for (const [num, title, desc] of [
 ['1', t('Measure the instrument'), t('MP3 or WAV recording, or tuner frequencies')],
 ['2', t('Fit the film model'), t('Calibrate the sound profile to measurements')],
 ['3', t('Retune holes'), t('Calculate Z and Ø for the next print')]
]) {
 const step = el('li', {class: 'postprint-step'}, postprintFlow);
 const head = el('div', {class: 'postprint-step-head'}, step);
 el('span', {class: 'postprint-step-num', text: num}, head);
 el('strong', {text: title}, head);
 el('small', {text: desc}, step);
}
postprintNoHoles = el('p', {
 class: 'postprint-no-holes',
 text: t('Add tone holes in the Holes stage to calibrate and retune their geometry. The print tuning log below is available now.')
}, soundPanelPostprint);

const sourceSoundCopy = [
 [soundPanelMain.querySelector('.sound-subpanel-intro'), t('Adjust playback settings here. Set head dimensions and pressure in Finishing.')],
 [postprintFlow.children[1].querySelector('strong'), t('Compare with the model')],
 [postprintFlow.children[1].querySelector('small'), t('Measured and predicted frequencies')],
 [$('profile-fit-title'), t('Measure the printed whistle')],
 [$('profile-fit-description'), t('Upload a recording or enter tuner frequencies. These measurements are used to retune the tone holes.')],
 [$('hole-tuning-description'), t('Your measurements and the passive resonances determine new hole positions (Z) and diameters (Ø). Select “Calculate proposal” to compare before and after. Select “Apply to holes” to update the 3D model.')]
].map(([node, jet]) => [node, node.textContent, jet]);

const soundPanelLab = el('div', {
 id: 'sound-panel-lab',
 class: 'sound-subpanel',
 role: 'tabpanel',
 'aria-labelledby': 'sound-tab-lab',
 hidden: ''
});
el('p', {
 class: 'sound-subpanel-intro',
 text: t('Engineering charts and experimental analysis.')
}, soundPanelLab);

const soundSubpanels = {
 sound: soundPanelMain,
 postprint: soundPanelPostprint,
 lab: soundPanelLab
};
const soundTabs = [
 ['sound', t('Sound and timbre')],
 ['postprint', t('After printing')],
 ['lab', t('Lab')]
].map(([key, label]) => {
 const btn = el('button', {
  id: `sound-tab-${key}`,
  class: 'sound-subtab',
  type: 'button',
  role: 'tab',
  'aria-controls': `sound-panel-${key}`,
  'data-sound-tab': key,
  'aria-selected': String(key === 'sound'),
  text: label
 }, soundSubtabs);
 btn.tabIndex = key === 'sound' ? 0 : -1;
 btn.onclick = () => showSoundTab(key);
 return [key, btn];
});
function showSoundTab(name) {
 const activeKey = Object.hasOwn(soundSubpanels, name) ? name : 'sound';
 activeSoundTab = activeKey;
 soundStudio.dataset.soundTab = activeKey;
 for (const [key, btn] of soundTabs) {
  const on = key === activeKey;
  btn.setAttribute('aria-selected', String(on));
  btn.tabIndex = on ? 0 : -1;
  soundSubpanels[key].hidden = !on;
 }
 radiatorUI?.sync();
}
soundSubtabs.onkeydown = event => {
 const currentIndex = soundTabs.findIndex(([, btn]) => btn === document.activeElement);
 if (currentIndex < 0) return;
 const nextIndex = event.key === 'ArrowRight' ? (currentIndex + 1) % soundTabs.length
  : event.key === 'ArrowLeft' ? (currentIndex + soundTabs.length - 1) % soundTabs.length
   : event.key === 'Home' ? 0 : event.key === 'End' ? soundTabs.length - 1 : -1;
 if (nextIndex < 0) return;
 event.preventDefault();
 const [key, btn] = soundTabs[nextIndex];
 showSoundTab(key);
 btn.focus();
};

const editSound=el('button',{type:'button',class:'edit-sound',text:t('Adjust sound')});
editSound.onclick=()=>wizard.show('sound');
finalSound.append(editSound);
function syncQuickPlay(step = wizard?.step) {
 const hasPrimaryTransport = step === 'sound' || (step === 'review' && !finalSound.hidden);
 quickPlay.classList.toggle('preview-playback-stop', hasPrimaryTransport);
}
function placeSound(step){
 if(step==='sound'){
  soundStudio.append(sound);
  $('fingerings').before(transportMeta);
  sliderPosition.after(soundSubtabs, soundPanelMain, soundPanelPostprint, soundPanelLab);
  soundPanelMain.append($('physical-calibration'), $('playback-settings'));
  if(soundModelNote) soundPanelMain.append(soundModelNote);
  soundPanelPostprint.append(postprintFlow, postprintNoHoles, $('physical-tuning'), printCheck);
  soundPanelLab.append(spectrumCard, $('radiators'), bendSetting);
  showSoundTab(activeSoundTab);
 } else {
  finalSound.prepend(sound);
  fdmSoundWarning.after(transportMeta);
  sliderPosition.after(printCheck,spectrumCard);
  if(soundModelNote) spectrumCard.after(soundModelNote);
  soundPanelMain.append($('physical-calibration'), $('playback-settings'));
  soundPanelPostprint.append(postprintFlow, postprintNoHoles, $('physical-tuning'));
  soundPanelLab.append($('radiators'), bendSetting);
  soundStudio.append(soundSubtabs, soundPanelMain, soundPanelPostprint, soundPanelLab);
 }
 if(step!=='sound' && (step!=='review' || finalSound.hidden)) stopHeld();
 syncQuickPlay(step);
 fieldView.sync();
 radiatorUI?.sync();
}
const fieldTools = $('field-tools');
if (fieldTools) {
 const mobileFieldBar = el('div', {class: 'mobile-field-bar', role: 'group', 'aria-label': t('Quick note selection for the 3D field')});
 mobileFieldPrev = el('button', {type: 'button', text: '‹', 'aria-label': t('Previous note'), title: t('Previous note')}, mobileFieldBar);
 mobileFieldNote = el('span', {class: 'mobile-field-note', text: '—'}, mobileFieldBar);
 mobileFieldNext = el('button', {type: 'button', text: '›', 'aria-label': t('Next note'), title: t('Next note')}, mobileFieldBar);
 mobileFieldHold = el('button', {type: 'button', text: t('Hold'), 'aria-pressed': 'false', title: t('Hold the selected note')}, mobileFieldBar);
 const stepMobileFieldNote = delta => {
  if (!current || pending || failed || noteList.length <= 1) return;
  const idx = current.slider
   ? noteList.reduce((best, item, i) => Math.abs(item.travel - current.slider.travel * slideFraction) < Math.abs(noteList[best].travel - current.slider.travel * slideFraction) ? i : best, 0)
   : Math.max(0, noteList.findIndex(item => item.id === fingering));
  const next = noteList[(idx + delta + noteList.length) % noteList.length];
  if (!next) return;
  selectNote(current, next);
  if (holdRequested) queueHeldUpdate();
  else void playNotes(current, [next]);
 };
 mobileFieldPrev.onclick = () => stepMobileFieldNote(-1);
 mobileFieldNext.onclick = () => stepMobileFieldNote(1);
 mobileFieldHold.onclick = () => holdButton.click();
 fieldTools.prepend(mobileFieldBar);
}
document.addEventListener('keydown',event=>{
 if(event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
 if(event.key==='Escape' && (playing || holdRequested)){
  event.preventDefault();$('stop').click();return;
 }
 if(!sound.isConnected || sound.closest('[hidden]') || event.repeat ||
    event.target.closest?.('input:not([type=range]),textarea,select,[contenteditable]:not([contenteditable=false])')) return;
 if(!/^[0-9]$/.test(event.key)) return;
 const key=$('fingerings').querySelector('[aria-keyshortcuts="'+event.key+'"]');
 if(!key || key.disabled) return;
 event.preventDefault();
 key.click();
});
sound.classList.remove('panel');
const exportControls = document.querySelector('.export');
const reviewExport = el('div', {class: 'stage-box review-export'});
el('h3', {text: t('Export model')}, reviewExport);
const whistleExportHelp = el('p', {class: 'foot', id: 'whistle-export-help', hidden: ''}, reviewExport);
const exportDraftNote = el('p', {class: 'foot', id: 'export-draft-note', hidden: '',
 text: t('The current layout will be meshed before downloading the STL.')});
const whistleRepair = el('details', {class: 'stage-accordion', id: 'whistle-repair', hidden: ''});
el('summary', {text: t('Replacement cover for an earlier side head')}, whistleRepair);
const whistleLidSelect = labeledSelect(whistleRepair, 'whistle-lid-flue', t('Replacement cover windway height, mm'), []);
function syncWhistleExport(h) {
 const side = h && !h.axial;
 const integrated = side && h.cover === 'integrated';
 const separate = side && !integrated;
 const cap = $('export-cap'), mouthpiece = $('export-mouthpiece'), headToggle = $('head-toggle');
 const previous = whistleLidSelect.value;
 whistleExportHelp.hidden = !h;
 whistleExportHelp.textContent = separate
  ? t('Download three STL files for the body, side head and cover. Fit the cover to play.')
  : t('Download two STL files. The body and head print separately.')
   + (integrated ? t(' The side head STL includes the windway cover.') : '');
 whistleRepair.hidden = !integrated;
 if (integrated) {
  if (cap.parentElement !== whistleRepair) whistleRepair.append(cap);
  const options = [['0', t('Calculated · {value1} mm', {value1: fmt(h.flue, 2)})],
   ...h.lids.filter(flue => flue !== h.flue).map(flue => [String(flue), t('{value1} mm', {value1: fmt(flue, 2)})])];
  whistleLidSelect.replaceChildren(...options.map(([value, text]) => el('option', {value, text})));
  whistleLidSelect.value = options.some(([value]) => value === previous) ? previous : '0';
 } else {
  whistleRepair.open = false;
  if (cap.parentElement !== exportControls) exportControls.insertBefore(cap, $('export-slider'));
 }
 cap.hidden = !!h?.axial;
 cap.classList.toggle('primary', !!separate);
 cap.textContent = h ? (integrated ? t('Replacement cover STL') : t('Side head cover STL')) : t('Cap STL');
 cap.title = h ? (integrated ? t('Download a cover for the earlier two-piece head') : t('Download the cover for this head'))
  : t('Download the cap in grille-down print orientation');
 mouthpiece.classList.toggle('primary', !!h);
 mouthpiece.textContent = side ? (integrated ? t('Integrated side head STL') : t('Side head STL'))
  : h ? t('Axial head STL') : t('Mouthpiece STL');
 mouthpiece.title = h ? t('Download the whistle head') : t('Download the mouthpiece');
 headToggle.textContent = h ? t('Head') : t('Mouthpiece');
 headToggle.title = h ? t('Show the whistle head at the inlet') : t('Show the mouthpiece and membrane cap at the inlet');
 $('whistle-inlet-view').hidden = !side;
}
reviewExport.append(reviewTuning, exportDraftNote, exportControls, $('slider-export-help'), whistleRepair);

const passport = el('button', {id: 'export-passport', type: 'button', text: t('Model report JSON')}, reviewExport);
passport.onclick = () => {
 if (current && !pending && !failed) {
  download(JSON.stringify({
   note: current.note,
   length: current.L,
   geometry: {width: current.w, depth: current.d, height: current.inlet, pitch: current.p.pitch},
   mesh: current.meshStats,
   head: current.headStats,
   ...(current.p.whistle ? {whistle: whistleReport(current.p, current.frequency)} : {}),
   ...(current.slider ? {slider: current.slider} : {}),
   printEstimate: current.printEstimate,
   tuningTolerance,
   fingerings: current.fingerings,
   holes: current.holes,
   project: JSON.parse(projectJSON(params, audio))
  }, null, 2), 'bass-tube-passport.json', 'application/json');
 }
};

const seatDetails = el('details', {class: 'stage-accordion'});
el('summary', {text: t('Membrane fitting')}, seatDetails);
seatDetails.append(seatFields);

const headDetails = el('details', {class: 'stage-accordion'});
el('summary', {text: t('Mouthpiece and membrane holder')}, headDetails);
headDetails.append(headFields);

const reviewStage = el('div', {class: 'review-stage'});
const reviewTabBar = el('div', {class: 'review-tabs', role: 'tablist', 'aria-label': t('Final stage sections')}, reviewStage);
const reviewPanels = {sound:finalSound, export: reviewExport, passport: review};
const reviewTabs = [
 ['sound', t('Acoustics')],
 ['export', t('Export')],
 ['passport', t('Design report')]
].map(([key, label]) => {
 const btn = el('button', {
  id: `review-tab-${key}`,
  type: 'button',
  role: 'tab',
  'aria-controls': `review-panel-${key}`,
  'data-review-tab': key,
  'aria-selected': String(key === 'sound'),
  text: label
 }, reviewTabBar);
 const panel = reviewPanels[key];
 panel.id = `review-panel-${key}`;
 panel.setAttribute('role', 'tabpanel');
 panel.setAttribute('aria-labelledby', btn.id);
 btn.onclick = () => showReviewTab(key);
 return [key, btn];
});
function showReviewTab(activeKey) {
 if(activeKey!=='sound' && wizard?.step==='review') stopHeld();
 reviewStage.dataset.activeTab = activeKey;
 for (const [key, btn] of reviewTabs) {
  const on = key === activeKey;
  btn.setAttribute('aria-selected', String(on));
  btn.tabIndex = on ? 0 : -1;
  reviewPanels[key].hidden = !on;
 }
 syncQuickPlay();
}
reviewTabBar.onkeydown = event => {
 const currentIndex = reviewTabs.findIndex(([, btn]) => btn === document.activeElement);
 if (currentIndex < 0) return;
 const nextIndex = event.key === 'ArrowRight' ? (currentIndex + 1) % reviewTabs.length
  : event.key === 'ArrowLeft' ? (currentIndex + reviewTabs.length - 1) % reviewTabs.length
   : event.key === 'Home' ? 0 : event.key === 'End' ? reviewTabs.length - 1 : -1;
 if (nextIndex < 0) return;
 event.preventDefault();
 const [key, btn] = reviewTabs[nextIndex];
 showReviewTab(key);
 btn.focus();
};
reviewStage.append(finalSound, reviewExport, review);
showReviewTab('sound');

fieldView.observe($('controls'), sound);
wizard = mountWizard({
 groups: {
  notes: [tonicFields, sourceFields, droneGroup, slideGroup],
  holes: [holesLayoutControls, musical, sliderHoleNotice, placement, ergonomicDetails],
  sound: [soundStudio],
  body: [shapePresets, bodyFields, fdmGroup],
  layout: [layoutGroup, bedFields, mapPanel],
  finishing: [finePanel, lengthDetails, seatDetails, headDetails, sideHeadPrint, whistleDetails, calibration],
  review: [reviewStage]
 },
 onStep: placeSound,
 onTheme: mode => {
  if (viewer) {
   viewer.light = mode === 'light';
   viewer.draw();
  }
 }
});
syncQuickPlay();
syncMobileFieldBar();

$('reset').addEventListener('click', () => { showReviewTab('sound'); wizard.show('notes'); });
$('zero-tune-all').onclick = () => queueZeroTune(draftDesign || current, null);
const recordingPanel = $('recording-import');
const recordingSource = $('profile-fit-recording');
const manualPanel = $('profile-fit-manual');
const measuredInput = $('tuning-measured');
const manualMeasurements = () => parseMeasuredHz(measuredInput.value, current.fingerings.length);
const recordingUI = mountRecordingUI(recordingPanel, {
 automatic: true,
 title: '',
 help: t('Start with every hole closed. Record a note after each hole opens. Pause between notes. The file stays on your device.'),
 getCount: () => current?.fingerings?.length || 0,
 onChange: () => { if (recordingSource.checked) fitMeasurementsChanged(); },
 compare: async (index,hz,samples,rate) => {
  if (!current || pending || failed) throw Error(t('Wait for the model calculation to finish.'));
  const rendered = noteSound(current,playableNotes(current)[index],{
   ...audio,model:'physical',excitation:'sustain',droneLevel:0,volume:.25,
   playingFrequencyHz:hz,sampleRate:rate,duration:samples.length/rate
  });
  const {data,cues} = listeningPair(samples,rendered,rate,audio.volume);
  targetPlayer.stop();
  stopHeld(); player.stop();
  fieldView.clear();
  replay=null;
  playMode='comparison';
  await player.play(data,rate,{cues,onState:transportState,onCue:cue=>{
   $('playback-status').textContent=cue ? t('{value1} · {value2} Hz', {value1: cue.label, value2: fmt(hz,2)}) : t('Pause');
  }});
 }
});
const fitUI = mountFitUI($('profile-fit-actions'), {
 getDesign: () => pending || failed || draftDesign || draftDragging ? null : current,
 getAudio: () => audio,
 getMeasurements: manualMeasurements,
 getRecording: recordingUI.getMeasurements,
 applyCalibration: calibration => {
  audio = {...audio,model:'physical',calibration,lossScale:calibration.lossScale};
  sync();
  audioChanged();
 },
 audition: calibration => playNotes(current,playableNotes(current),true,{
  ...audio,model:'physical',excitation:'sustain',droneLevel:0,calibration,lossScale:calibration.lossScale
 }),
 stop: () => {
  if (playMode === 'sequence') { stopHeld(); player.stop(); transportState(false); }
 }
});
measuredInput.addEventListener('input', () => {
 if (!recordingSource.checked) fitMeasurementsChanged();
});
const tuningUI = mountTuningUI($('physical-tuning'), {
 getParams: () => params,
 getDesign: () => current,
 getAudio: () => audio,
 getMeasurements: () => recordingSource.checked ? recordingUI.getMeasurements()?.frequencies ?? null : manualMeasurements(),
 canApply: () => !!current && !pending && !failed && !draftDesign && !draftDragging,
 apply: next => {
  pushUndo(placementSnapshot());
  params = cloneParams(next);
  sync();
  schedule(0);
 },
 stopAudio: () => {
  if (playMode === 'tuning') { stopHeld(); player.stop(); transportState(false); }
 },
 audition: async ({base, proposal, variant, open}) => {
  const d = variant === 'after' ? proposal.design : base;
  const rows = open === null ? proposal.rows : proposal.rows.filter(row => row.open === open);
  if (!d || !rows.length) return;
  targetPlayer.stop();
  fieldView.clear();
  replay = null;
  stopHeld(); player.stop();
  playMode = 'tuning';
  try {
   const clips = rows.map(row => {
    const n = playableNotes(d)[row.open];
    return noteSound(d, n, {
     ...audio, model: 'physical', excitation: 'sustain', droneLevel: 0,
     playingFrequencyHz: variant === 'after' ? row.after : row.before,
     duration: open === null ? 0.6 : Math.min(1.5, audio.duration),
     sampleRate: SAMPLE_RATE
    });
   });
   const gap = Math.round(SAMPLE_RATE * 0.12);
   const size = clips.reduce((sum, clip) => sum + clip.length, 0) + gap * Math.max(0, clips.length - 1);
   const data = new Float32Array(size);
   const cues = [];
   let offset = 0;
   clips.forEach((clip, i) => {
    data.set(clip, offset);
    cues.push({id: rows[i].open, start: offset / SAMPLE_RATE, end: (offset + clip.length) / SAMPLE_RATE});
    offset += clip.length + gap;
   });
   await player.play(data, SAMPLE_RATE, {
    cues,
    onState: active => { fieldView.stop(); transportState(active); },
    onCue: (cue, i) => {
     if (cue) $('playback-status').textContent = t('{value1} · {value2} · {value3} Hz', {value1: variant === 'after' ? t('After') : t('Before'), value2: rows[i].open ? t('{value1} open', {value1: rows[i].open}) : t('all closed'), value3: fmt(variant === 'after' ? rows[i].after : rows[i].before, 2)});
    }
   });
  } catch (error) {
   stopHeld(); player.stop();
   setError(t('Could not play the comparison: ') + error.message);
  }
 }
});
const printCheckUI = mountPrintCheckUI($('print-check'), {
 getCurrent: () => current && !pending && !failed && !draftDesign && !draftDragging
  ? {design: current, audio, travel: (current.slider?.travel || 0) * slideFraction}
  : null,
 getTuningHz: () => recordingSource.checked ?
  recordingUI.getMeasurements()?.frequencies.map(value => value.toFixed(2)).join('\n') ?? '' : measuredInput.value,
 download,
 onSendToTuning: text => {
  if (wizard.step !== 'sound') wizard.show('sound');
  showSoundTab('postprint');
  const tuning = $('physical-tuning');
  if (tuning && !tuning.hidden) tuning.open = true;
  const freqRadio = $('profile-fit-frequencies');
  if (freqRadio) {
   freqRadio.checked = true;
   freqRadio.dispatchEvent(new Event('change', {bubbles: true}));
  }
  measuredInput.value = text;
  measuredInput.dispatchEvent(new Event('input', {bubbles: true}));
  syncNoteDockHeight();
  $('hole-tuning-title').focus({preventScroll: true});
  $('hole-tuning').scrollIntoView({block: 'start'});
 }
});
function fitMeasurementsChanged() {
 fitUI.invalidate();
 tuningUI.invalidate();
 printCheckUI.sync();
}
function syncFitSource() {
 recordingPanel.hidden = !recordingSource.checked;
 manualPanel.hidden = recordingSource.checked;
 fitUI.setSource(recordingSource.checked);
 tuningUI.invalidate();
 printCheckUI.sync();
}
$('profile-fit-source').addEventListener('change', syncFitSource);
syncFitSource();
radiatorUI = mountRadiatorUI($('radiators'), {
 isActive: () => wizard.step === 'sound' && activeSoundTab === 'lab' && !whistleEnabled(params),
 getRequest: () => {
  if (audio.model !== 'physical') return {message: t('Available with the geometry model.')};
  if (audio.excitation !== 'sustain') return {message: t('Choose a supported excitation in the playback settings.')};
  if (!current || pending || failed || draftDesign || draftDragging) return {message: t('Wait for the model calculation to finish.')};
  const note = selectedNote(current);
  if (!note) return {message: t('Choose a note.')};
  return {
   design: current, note: note.note, modes: note.modes,
   settings: {
    fingering: note.fingering ?? 0, travel: note.travel ?? 0, sampleRate: SAMPLE_RATE,
    brightness: audio.brightness, calibration: audio.calibration, lossScale: audio.lossScale
   }
  };
 }
});
syncUndoButton();
if (Object.hasOwn(soundSubpanels, languageResume?.soundTab)) showSoundTab(languageResume.soundTab);
if (Object.hasOwn(reviewPanels, languageResume?.reviewTab)) showReviewTab(languageResume.reviewTab);
if (languageResume?.stage) wizard.show(languageResume.stage);
languageSelect.onchange = () => {
 if (languageSelect.value === locale) return;
 try {
  sessionStorage.setItem(languageResumeKey, JSON.stringify({
   project: JSON.parse(projectJSON(params, audio)), stage: wizard.step,
   soundTab: activeSoundTab, reviewTab: reviewStage.dataset.activeTab
  }));
 } catch {}
 saveLanguage(languageSelect.value);
 window.location.reload();
};
sync();
toggle(false);
update();
