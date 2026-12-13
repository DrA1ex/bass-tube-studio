import {coreMessage} from './messages.js';
// Practical FDM 3D-printing weight and time estimator.
// Assumes airtight acoustic-instrument walls (mostly perimeters, PLA 1.24 g/cm³).

const PLA_DENSITY = 1.24; // g / cm³
const FILAMENT_AREA = Math.PI * (1.75 / 2) ** 2; // mm² for 1.75 mm filament

export function layerHeightFor(extrusionWidth = 0.4) {
 const w = Math.max(0.15, Number(extrusionWidth) || 0.4);
 return Math.round(Math.min(0.36, w * 0.5) * 100) / 100;
}

export function estimatePrint(volumeMm3, heightMm = 0, extrusionWidth = 0.4) {
 if (!Number.isFinite(volumeMm3) || volumeMm3 <= 0) {
  return {volumeCm3: 0, weightG: 0, filamentM: 0, minutes: 0, layerHeight: layerHeightFor(extrusionWidth), layers: 0};
 }

 const w = Math.max(0.15, Number(extrusionWidth) || 0.4);
 const layerHeight = layerHeightFor(w);
 const volumeCm3 = volumeMm3 / 1000;
 const weightG = volumeCm3 * PLA_DENSITY;
 const filamentM = volumeMm3 / (FILAMENT_AREA * 1000);
 const layers = heightMm > 0 ? Math.max(1, Math.ceil(heightMm / layerHeight)) : 0;

 // Typical average volumetric flow including outer-wall slowdowns, curves, retractions and accelerations.
 const effectiveSpeed = w <= 0.25 ? 50 : w <= 0.45 ? 65 : w <= 0.65 ? 56 : 42;
 const flowRate = Math.min(12.5, w * layerHeight * effectiveSpeed); // mm³/s
 const extrudeSeconds = volumeMm3 / Math.max(0.5, flowRate);
 const layerOverheadSeconds = layers * 0.65;
 const warmupSeconds = 180;
 const minutes = Math.max(1, Math.round((extrudeSeconds + layerOverheadSeconds + warmupSeconds) / 60));

 return {volumeCm3, weightG, filamentM, minutes, layerHeight, layers};
}

export function formatDuration(minutes) {
 if (!Number.isFinite(minutes) || minutes <= 0) return '—';
 const total = Math.round(minutes);
 const hours = Math.floor(total / 60);
 const remaining = total % 60;
 if (hours === 0) return coreMessage('print.durationMinutes', {minutes: remaining});
 if (remaining === 0) return coreMessage('print.durationHours', {hours});
 return coreMessage('print.durationHoursMinutes', {hours, minutes: remaining});
}
