import {t} from './i18n.js';
import {
 physicalCalibrationRanges, readPhysicalCalibration,
 listCalibrationProfiles, saveCalibrationProfile, deleteCalibrationProfile,
 parseCalibrationProfile, calibrationProfileJSON
} from './physical-calibration.js';
import {referenceProfile, balancedProfile, startingCalibration} from './reference-profile.js';

const builtIns = new Map([
 ['@built-in-reference', {...referenceProfile, name: t(referenceProfile.name), label: t('Thin PE · 5 holes')}],
 ['@built-in-balanced', {...balancedProfile, name: t(balancedProfile.name), label: t('PE · balanced across notes')}]
]);

const controlGroups = [
 {
  title: t('Timbre and tuning'),
  advanced: false,
  controls: [
   ['pitchCents', t('Pitch offset'), t('Shifts pitch up or down from the calculated bore resonance'), 1, '¢'],
   ['filmTension', t('Film tension'), t('Higher values give a brighter attack, a more focused sound, and a slightly higher pitch'), 0.01, '×'],
   ['emissionBalance', t('Film radiation'), t('Balances the direct film sound and the tube outlet'), 0.01, '×'],
   ['lossScale', t('Bore losses'), t('Viscosity, printed wall roughness, and air leaks'), 0.05, '×'],
   ['filmDamping', t('Film damping'), t('Softens higher harmonics and closes the film faster'), 0.01, '×']
  ]
 },
 {
  title: t('Advanced membrane settings'),
  advanced: true,
  controls: [
   ['sealBias', t('Rim contact pressure'), t('Higher values shorten the open phase of the valve for a drier, sharper sound'), 0.01, ''],
   ['modalRadiation', t('Film resonances'), t('Contribution of the film surface and edge vibrations'), 0.01, '×'],
   ['contactResponse', t('Closure response'), t('Sound from the free edge of the film as it contacts the rim'), 0.01, '×'],
   ['feedback', t('Film feedback'), t('How film vibrations affect valve opening. Try a value of 0.5.'), 0.05, '×'],
   ['complianceMl', t('Inlet compliance'), t('Effective air volume near the membrane, which affects pitch and response'), 0.1, t('mL')]
  ]
 }
];

function paintRange(input) {
 if (!input || input.type !== 'range') return;
 const min = Number(input.min) || 0, max = Number(input.max) || 100, val = Number(input.value);
 const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
 input.style.setProperty('--pct', `${pct.toFixed(1)}%`);
}

function node(tag, className, parent, text = '') {
 const el = document.createElement(tag);
 if (className) el.className = className;
 if (text) el.textContent = text;
 parent.append(el);
 return el;
}

export function mountPhysicalCalibration(host, {getCalibration, setCalibration, storage = null}) {
 try { storage ??= globalThis.localStorage; } catch {
  storage = {getItem: () => null, setItem: () => { throw Error(t('Browser storage is unavailable. Export the profile as JSON.')); }};
 }
 const fields = new Map();
 const applyProfile = calibration => setCalibration(readPhysicalCalibration({
  ...calibration, bend3d: getCalibration().bend3d
 }));

 const profileRow = node('div', 'calibration-profiles', host);
 const selectLabel = node('label', '', profileRow, t('Membrane profile'));
 selectLabel.htmlFor = 'calibration-profile-select';
 const select = node('select', '', profileRow);
 select.id = 'calibration-profile-select';
 select.setAttribute('aria-label', t('Saved calibration profiles'));
 const load = node('button', '', profileRow, t('Restore'));
 load.type = 'button';
 load.title = t('Restore the saved settings for the selected profile');
 load.setAttribute('aria-label', t('Load'));

 const status = node('p', 'calibration-status', host);
 status.setAttribute('role', 'status');
 status.textContent = '';

 let feedbackRow = null, depNote = null;
 const initialCal = readPhysicalCalibration(getCalibration());
 for (const group of controlGroups) {
  let grid;
  if (group.advanced) {
   const details = node('details', 'calibration-advanced stage-accordion', host);
   node('summary', '', details, group.title);
   grid = node('div', 'calibration-grid', details);
  } else {
   const section = node('div', 'calibration-group', host);
   node('h4', 'calibration-group-title', section, group.title);
   grid = node('div', 'calibration-grid', section);
  }
  for (const [key, label, help, step, unit] of group.controls) {
   const row = node('div', 'physical-calibration-row', grid);
   const caption = node('label', '', row, label);
   const range = node('input', '', row);
   const numeric = node('input', '', row);
   range.type = 'range'; numeric.type = 'number';
   range.id = `calibration-${key}`;
   caption.htmlFor = range.id;
   range.min = numeric.min = physicalCalibrationRanges[key][0];
   range.max = numeric.max = physicalCalibrationRanges[key][1];
   range.step = numeric.step = step;
   range.value = numeric.value = initialCal[key];
   paintRange(range);
   numeric.setAttribute('aria-label', unit ? `${label}, ${unit}` : label);
   node('span', 'calibration-unit', row, unit);
   node('small', '', row, help);
   if (key === 'feedback') {
    feedbackRow = row;
    depNote = node('small', 'calibration-dep-note', row, t('Set Film resonances and Closure response above zero to enable feedback.'));
    depNote.style.gridRow = '4';
   }
   const apply = value => {
    const next = readPhysicalCalibration({...getCalibration(), [key]: Number(value)});
    if (next[key] !== Number(value)) { sync(); return; }
    setCalibration(next);
    sync();
   };
   range.addEventListener('input', () => { paintRange(range); apply(range.value); });
   range.addEventListener('change', () => paintRange(range));
   numeric.addEventListener('change', () => apply(numeric.value));
   fields.set(key, {range, numeric});
  }
 }

 const manage = node('details', 'profile-management stage-accordion', host);
 node('summary', '', manage, t('Manage calibration profiles'));
 const name = node('input', '', manage);
 name.type = 'text'; name.maxLength = 60; name.placeholder = t('Profile name');
 name.setAttribute('aria-label', t('Calibration profile name'));
 const buttons = node('div', 'calibration-buttons', manage);
 const button = (text, handler, className = '') => {
  const el = node('button', className, buttons, text);
  el.type = 'button'; el.onclick = handler;
  return el;
 };
 const message = (text, error = false) => {
  status.textContent = text;
  status.dataset.error = String(error);
 };

 let deleteBtn = null;
 const syncDeleteState = () => {
  if (deleteBtn) deleteBtn.dataset.builtin = String(!select.value || builtIns.has(select.value));
 };
 const refreshProfiles = selected => {
  const profiles = listCalibrationProfiles(storage);
  select.replaceChildren();
  const empty = node('option', '', select, t('Select a profile'));
  empty.value = '';
  const builtInGroup = node('optgroup', '', select);
  builtInGroup.label = t('Built-in presets');
  for (const [id, profile] of builtIns) {
   node('option', '', builtInGroup, profile.label).value = id;
  }
  if (profiles.length > 0) {
   const userGroup = node('optgroup', '', select);
   userGroup.label = t('My profiles');
   for (const profile of profiles) {
    const option = node('option', '', userGroup, profile.name);
    option.value = profile.name;
   }
  }
  select.value = builtIns.has(selected) || profiles.some(profile => profile.name === selected) ? selected : '';
  select.title = builtIns.get(select.value)?.name || select.value;
  syncDeleteState();
 };
 const sync = () => {
  const cal = readPhysicalCalibration(getCalibration());
  for (const [key, {range, numeric}] of fields) {
   range.value = numeric.value = cal[key];
   paintRange(range);
  }
  const feedbackInactive = cal.modalRadiation <= 0 || cal.contactResponse <= 0;
  if (feedbackRow) feedbackRow.dataset.inactive = String(feedbackInactive);
  if (depNote) depNote.hidden = !feedbackInactive;
  const matches = profile => Object.keys(cal).every(key => key === 'bend3d' || cal[key] === profile.calibration[key]);
  const matching = [...builtIns].find(([, profile]) => matches(profile))?.[0] ?? listCalibrationProfiles(storage).find(matches)?.name;
  refreshProfiles(matching || select.value);
 };

 load.onclick = () => {
  if (builtIns.has(select.value)) {
   const preset = builtIns.get(select.value);
   applyProfile(preset.calibration);
   name.value = preset.name;
   sync();
   message(t('Loaded built-in profile “{name}”.', {name: preset.name}));
   return;
  }
  const profile = listCalibrationProfiles(storage).find(item => item.name === select.value);
  if (!profile) { message(t('Select a profile.'), true); return; }
  applyProfile(profile.calibration);
  name.value = profile.name;
  sync();
  message(t('Loaded profile “{name}”.', {name: profile.name}));
 };
 select.onchange = () => {
  syncDeleteState();
  if (select.value) load.click();
 };

 button(t('Save'), () => {
  try {
   const profile = saveCalibrationProfile(storage, name.value || (builtIns.get(select.value)?.name ?? select.value), getCalibration());
   name.value = profile.name;
   refreshProfiles(profile.name);
   message(t('Saved profile “{name}” in this browser.', {name: profile.name}));
  } catch (error) { message(error.message, true); }
 }, 'btn-primary');
 deleteBtn = button(t('Delete'), () => {
  if (builtIns.has(select.value)) { message(t('Built-in profiles cannot be deleted.'), true); return; }
  if (!select.value) { message(t('Select a profile.'), true); return; }
  const old = select.value;
  deleteCalibrationProfile(storage, old);
  refreshProfiles('');
  message(t('Deleted profile “{name}”.', {name: old}));
 }, 'btn-danger');
 button(t('Reset'), () => {
  applyProfile(startingCalibration);
  sync();
  message(t('Calibration reset.'));
 });
 button(t('Export JSON'), () => {
  try {
   const title = name.value || (builtIns.get(select.value)?.name ?? select.value) || t('Calibration');
   const json = calibrationProfileJSON(title, getCalibration());
   const url = URL.createObjectURL(new Blob([json], {type: 'application/json'}));
   const link = document.createElement('a');
   link.href = url;
   link.download = `bass-tube-calibration-${title.replace(/[^\p{L}\p{N}-]+/gu, '-').slice(0, 40)}.json`;
   link.click();
   setTimeout(() => URL.revokeObjectURL(url), 0);
   message(t('Profile exported as JSON.'));
  } catch (error) { message(error.message, true); }
 });
 const importInput = node('input', 'calibration-import', host);
 importInput.type = 'file'; importInput.accept = '.json,application/json'; importInput.hidden = true;
 button(t('Import JSON'), () => importInput.click());
 importInput.addEventListener('change', async () => {
  const file = importInput.files?.[0];
  importInput.value = '';
  if (!file) return;
  try {
   if (file.size > 20000) throw Error(t('The profile file is too large.'));
   const profile = parseCalibrationProfile(await file.text());
   saveCalibrationProfile(storage, profile.name, profile.calibration);
   applyProfile(profile.calibration);
   name.value = profile.name;
   sync();
   refreshProfiles(profile.name);
   message(t('Imported and loaded profile “{name}”.', {name: profile.name}));
  } catch (error) { message(error.message, true); }
 });

 sync();
 return {sync};
}
