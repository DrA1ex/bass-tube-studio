import {CoreError, coreParameterDetail} from './messages.js';
// Acoustic settings. Pitch is in cents and equivalent compliance volume in ml.
export const physicalCalibrationDefaults = Object.freeze({
 filmTension: 1,
 filmDamping: 1,
 emissionBalance: 1,
 pitchCents: 0,
 lossScale: 1,
 sealBias: 0,
 contactResponse: 0,
 modalRadiation: 0,
 feedback: 0,
 complianceMl: 0,
 bend3d: 0
});

export const physicalCalibrationRanges = Object.freeze({
 filmTension: [0.6, 1.6],
 filmDamping: [0.4, 2.2],
 emissionBalance: [0.25, 2],
 pitchCents: [-80, 80],
 lossScale: [0.25, 4],
 sealBias: [-0.25, 0.35],
 contactResponse: [0, 3],
 modalRadiation: [0, 1],
 feedback: [0, 1],
 complianceMl: [0, 150],
 bend3d: [0, 1]
});

const profileKey = 'bass-tube-physical-calibrations-v1';
const profileFormat = 'bass-tube-physical-calibration';
const optional = ['complianceMl', 'contactResponse', 'sealBias', 'modalRadiation', 'feedback', 'bend3d'];

function isCalibrationValue(key, value, min, max) {
 return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
  && (key !== 'bend3d' || Number.isInteger(value));
}

export function readPhysicalCalibration(raw) {
 const result = {...physicalCalibrationDefaults};
 if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
 for (const [key, [min, max]] of Object.entries(physicalCalibrationRanges)) {
  const value = raw[key];
  if (isCalibrationValue(key, value, min, max)) result[key] = value;
 }
 return result;
}

export function validatePhysicalCalibration(raw) {
 if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new CoreError('calibration.invalidParameters');
 const result = {};
 for (const [key, [min, max]] of Object.entries(physicalCalibrationRanges)) {
  // Optional additions default to their original disabled state.
  const value = optional.includes(key) && raw[key] === undefined ? physicalCalibrationDefaults[key] : raw[key];
  if (!isCalibrationValue(key, value, min, max)) {
   throw new CoreError('calibration.parameterRange', {key: coreParameterDetail(key)});
  }
  result[key] = value;
 }
 return result;
}

function profileName(name) {
 const value = String(name ?? '').trim();
 if (!value || value.length > 60 || /[\u0000-\u001f]/.test(value)) throw new CoreError('calibration.invalidName');
 return value;
}

export function parseCalibrationProfile(text) {
 let raw;
 try { raw = JSON.parse(text); } catch { throw new CoreError('calibration.invalidJson'); }
 if (!raw || raw.format !== profileFormat || raw.version !== 1) throw new CoreError('calibration.unknownFormat');
 return {name: profileName(raw.name), calibration: validatePhysicalCalibration(raw.calibration)};
}

export function calibrationProfileJSON(name, calibration) {
 return JSON.stringify({
  format: profileFormat,
  version: 1,
  name: profileName(name),
  calibration: validatePhysicalCalibration(calibration)
 }, null, 2);
}

export function listCalibrationProfiles(storage = globalThis.localStorage) {
 try {
  const raw = JSON.parse(storage.getItem(profileKey));
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 40).flatMap(entry => {
   try {
    const name = profileName(entry?.name);
    return [{name, calibration: validatePhysicalCalibration(entry.calibration)}];
   } catch { return []; }
  });
 } catch { return []; }
}

export function saveCalibrationProfile(storage, name, calibration) {
 const profile = {name: profileName(name), calibration: validatePhysicalCalibration(calibration)};
 const profiles = listCalibrationProfiles(storage).filter(item => item.name !== profile.name);
 profiles.push(profile);
 if (profiles.length > 40) throw new CoreError('calibration.tooManyProfiles');
 storage.setItem(profileKey, JSON.stringify(profiles));
 return profile;
}

export function deleteCalibrationProfile(storage, name) {
 const profiles = listCalibrationProfiles(storage);
 const next = profiles.filter(item => item.name !== name);
 storage.setItem(profileKey, JSON.stringify(next));
 return next.length !== profiles.length;
}
