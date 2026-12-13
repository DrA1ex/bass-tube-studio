import {CoreError, coreMessageDetail, formatCoreMessage} from './messages.js';
import {fft} from './physical-audio.js';

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const median = values => {
 const sorted = [...values].sort((a, b) => a - b);
 const mid = Math.floor(sorted.length / 2);
 return sorted.length ? (sorted[mid] + sorted[(sorted.length - 1) >> 1]) / 2 : 0;
};

// Pauses, not pitch changes, define note boundaries. A repeated note can thus
// occupy two separate regions. RMS thresholds adapt to the recording's noise
// floor and peak level; no note names or expected interval pattern are assumed.
export function splitRecordingNotes(samples, sampleRate, {maxSeconds = 120} = {}) {
 if (!samples?.length || !(sampleRate >= 4000) || samples.length > sampleRate * maxSeconds) {
  throw new CoreError('recording.invalidInput');
 }
 const hop = Math.max(1, Math.round(sampleRate * 0.01));
 const width = Math.max(hop, Math.round(sampleRate * 0.025));
 const levels = [];
 for (let start = 0; start < samples.length; start += hop) {
  let power = 0, count = 0;
  for (let i = start; i < Math.min(samples.length, start + width); i++) {
   const x = samples[i];
   power += x * x; count++;
  }
  levels.push(Math.sqrt(power / Math.max(1, count)));
 }
 const sorted = [...levels].sort((a, b) => a - b);
 const floor = sorted[Math.floor(sorted.length * 0.18)] || 0;
 const peak = sorted.at(-1) || 0;
 if (!(peak > 1e-5)) return {segments: [], floor, threshold: 0, peak};
 const threshold = Math.max(floor * 3.5, peak * 0.012);
 const active = levels.map(x => x >= threshold);
 const bridge = Math.round(0.11 * sampleRate / hop);
 for (let i = 0; i < active.length;) {
  if (active[i]) { i++; continue; }
  const start = i;
  while (i < active.length && !active[i]) i++;
  if (start > 0 && i < active.length && i - start <= bridge) active.fill(true, start, i);
 }
 const segments = [];
 for (let i = 0; i < active.length;) {
  if (!active[i]) { i++; continue; }
  const start = i;
  while (i < active.length && active[i]) i++;
  const begin = Math.max(0, start * hop / sampleRate);
  const end = Math.min(samples.length / sampleRate, (i * hop + width) / sampleRate);
  if (end - begin >= 0.15) segments.push({start: begin, end, peak: Math.max(...levels.slice(start, i))});
 }
 return {segments: segments.slice(0, 32), floor, threshold, peak, truncated: segments.length > 32};
}

function spectrum(samples, rate, maxFft = 32768) {
 let size = 1;
 while (size < Math.max(8192, samples.length * 8)) size <<= 1;
 size = Math.min(size, maxFft);
 const re = new Float64Array(size), im = new Float64Array(size);
 for (let i = 0; i < Math.min(samples.length, size); i++) {
  re[i] = samples[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / Math.max(1, samples.length - 1)));
 }
 fft(re, im);
 const mags = new Float64Array(size / 2);
 for (let i = 1; i < mags.length; i++) mags[i] = Math.hypot(re[i], im[i]);
 const noise = [];
 const df = rate / size;
 for (let i = Math.max(2, Math.floor(35 / df)); i < Math.min(mags.length, Math.floor(3000 / df)); i += 17) noise.push(mags[i]);
 return {mags, df, noise: Math.max(1e-9, median(noise))};
}

function spectralPeak(spec, frequency, width = 2) {
 const {mags, df} = spec;
 const lo = clamp(Math.floor((frequency - width) / df), 1, mags.length - 2);
 const hi = clamp(Math.ceil((frequency + width) / df), lo, mags.length - 2);
 let best = lo;
 for (let i = lo + 1; i <= hi; i++) if (mags[i] > mags[best]) best = i;
 const a = Math.log(mags[best - 1] + 1e-12);
 const b = Math.log(mags[best] + 1e-12);
 const c = Math.log(mags[best + 1] + 1e-12);
 const curvature = a - 2 * b + c;
 const shift = Math.abs(curvature) > 1e-12 ? clamp(0.5 * (a - c) / curvature, -0.5, 0.5) : 0;
 return {frequency: (best + shift) * df, amplitude: mags[best]};
}

function prepareWindow(samples, sampleRate, start, end, highpass = true, targetRate = 8000) {
 const stride = Math.max(1, Math.floor(sampleRate / targetRate));
 const rate = sampleRate / stride;
 const i0 = Math.max(0, Math.floor(start * sampleRate));
 const i1 = Math.min(samples.length, Math.ceil(end * sampleRate));
 const data = new Float64Array(Math.floor((i1 - i0) / stride));
 let low = 0;
 const a = Math.exp(-2 * Math.PI * 25 / rate);
 let mean = 0;
 for (let i = 0; i < data.length; i++) {
  let x = 0;
  for (let j = 0; j < stride; j++) x += samples[i0 + i * stride + j];
  x /= stride;
  if (highpass) {
   low = a * low + (1 - a) * x;
   data[i] = x - low;
  } else {
   data[i] = x;
   mean += x;
  }
 }
 if (!highpass && data.length) {
  mean /= data.length;
  for (let i = 0; i < data.length; i++) data[i] -= mean;
 }
 return {data, rate};
}

// First 48 harmonic pressure levels from three steady central windows. The
// search around each multiple follows modest pitch drift without crossing
// into the next partial. Values are relative dB (strongest = 0, floor = -40);
// null means the harmonic lies at or above the source Nyquist frequency.
export function harmonicLevels(samples, sampleRate, frequency, startSeconds, endSeconds) {
 if (!samples?.length || !Number.isFinite(sampleRate) || sampleRate < 4000
  || !Number.isFinite(frequency) || frequency <= 0
  || !Number.isFinite(startSeconds) || !Number.isFinite(endSeconds)
  || endSeconds <= startSeconds) throw new CoreError('recording.invalidSpectrum');
 const duration = endSeconds - startSeconds;
 const width = Math.min(0.38, Math.max(0.16, duration * 0.44));
 const spectra = [0.35, 0.5, 0.65].map(frac => {
  const center = startSeconds + duration * frac;
  const {data, rate} = prepareWindow(samples, sampleRate, center - width / 2, center + width / 2, false, sampleRate);
  return data.length >= rate * 0.12 ? {spec: spectrum(data, rate, 65536), rate} : null;
 }).filter(Boolean);
 const levels = new Array(48).fill(null);
 if (!spectra.length) return levels;
 const amps = new Array(48).fill(null);
 for (let h = 1; h <= 48; h++) {
  const harmonic = h * frequency;
  if (harmonic >= sampleRate / 2) continue;
  const values = spectra.map(({spec, rate}) => {
   if (harmonic >= rate / 2) return null;
   const widthHz = Math.min(frequency * 0.35, Math.max(2, harmonic * 0.012));
   return spectralPeak(spec, harmonic, widthHz).amplitude;
  }).filter(value => value != null);
  if (values.length) amps[h - 1] = median(values);
 }
 const strongest = Math.max(0, ...amps.filter(value => value != null));
 if (!(strongest > 1e-10)) return levels;
 for (let i = 0; i < amps.length; i++) {
  if (amps[i] != null) levels[i] = Math.round(clamp(20 * Math.log10(Math.max(1e-12, amps[i]) / strongest), -40, 0) * 10) / 10;
 }
 return levels;
}

function estimateWindow(samples, sampleRate, start, end, {minHz = 20, maxHz = 2000} = {}) {
 const {data, rate} = prepareWindow(samples, sampleRate, start, end);
 if (data.length < rate * 0.12) return null;
 const spec = spectrum(data, rate);
 const minLag = Math.max(2, Math.floor(rate / maxHz));
 const maxLag = Math.min(Math.floor(rate / minHz), Math.floor(data.length * 0.55));
 const ac = new Float64Array(maxLag + 1);
 for (let lag = minLag; lag <= maxLag; lag++) {
  let cross = 0, e0 = 0, e1 = 0;
  for (let i = 0, end = data.length - lag; i < end; i++) {
   const x = data[i], y = data[i + lag];
   cross += x * y; e0 += x * x; e1 += y * y;
  }
  ac[lag] = cross / (Math.sqrt(e0 * e1) + 1e-20);
 }
 const candidates = [];
 for (let lag = minLag + 1; lag < maxLag; lag++) {
  if (ac[lag] < 0.14 || ac[lag] < ac[lag - 1] || ac[lag] < ac[lag + 1]) continue;
  const curvature = ac[lag - 1] - 2 * ac[lag] + ac[lag + 1];
  const shift = Math.abs(curvature) > 1e-9 ? clamp(0.5 * (ac[lag - 1] - ac[lag + 1]) / curvature, -0.5, 0.5) : 0;
  const frequency = rate / (lag + shift);
  let weighted = 0, occupied = 0, weightSum = 0;
  for (let h = 1; h <= 10 && h * frequency < rate * 0.45; h++) {
   const peak = spectralPeak(spec, h * frequency, Math.max(1.6, frequency * 0.018 * h));
   const weight = 1 / Math.sqrt(h);
   weighted += weight * Math.log1p(peak.amplitude / spec.noise);
   weightSum += weight;
   if (peak.amplitude > spec.noise * 5) occupied++;
  }
  const evidence = weighted / Math.max(1, weightSum);
  const score = ac[lag] + 0.09 * evidence + 0.035 * occupied;
  candidates.push({frequency, correlation: ac[lag], score, occupied, evidence});
 }
 if (!candidates.length) return null;
 candidates.sort((a, b) => b.score - a.score);
 const best = candidates[0];
 // Refine from actual partial frequencies. A weak H1 can be outweighed by
 // clean H2/H3/H4 while still contributing to the autocorrelation decision.
 const partials = [];
 for (let h = 1; h <= 12 && h * best.frequency < rate * 0.45; h++) {
  const peak = spectralPeak(spec, h * best.frequency, Math.max(2, h * best.frequency * 0.018));
  if (peak.amplitude > spec.noise * 4) partials.push({f: peak.frequency / h, weight: peak.amplitude ** 2 / h});
 }
 const sumWeight = partials.reduce((sum, p) => sum + p.weight, 0);
 const refined = sumWeight ? partials.reduce((sum, p) => sum + p.f * p.weight, 0) / sumWeight : best.frequency;
 return {frequency: refined, confidence: clamp(0.45 * best.correlation + 0.035 * best.occupied + 0.08 * best.evidence, 0, 1), correlation: best.correlation};
}

export function analyzeRecording(samples, sampleRate, options = {}) {
 const split = splitRecordingNotes(samples, sampleRate, options);
 const warningDetails = [];
 if (split.truncated) warningDetails.push(coreMessageDetail('recording.segmentLimit'));
 if (!split.segments.length) warningDetails.push(coreMessageDetail('recording.noNotes'));
 const notes = split.segments.map((segment, index) => {
  const duration = segment.end - segment.start;
  const window = Math.min(0.38, Math.max(0.18, duration * 0.52));
  const centers = [0.35, 0.5, 0.65];
  const estimates = centers.map(frac => {
   const center = segment.start + duration * frac;
   return estimateWindow(samples, sampleRate, center - window / 2, center + window / 2, options);
  }).filter(Boolean);
  if (!estimates.length) {
   const warningDetail = coreMessageDetail('recording.weakSegment');
   return {index, start: segment.start, end: segment.end, frequency: null, confidence: 0, spectrum: null, warningDetail, warning: formatCoreMessage(warningDetail)};
  }
  const freqs = estimates.map(x => x.frequency);
  const frequency = median(freqs);
  const spreadCents = Math.max(...freqs.map(f => Math.abs(1200 * Math.log2(f / frequency))));
  const confidence = median(estimates.map(x => x.confidence)) * Math.exp(-spreadCents / 45);
  const warningDetail = spreadCents > 35 ? coreMessageDetail('recording.unstablePitch')
   : confidence < 0.45 ? coreMessageDetail('recording.lowConfidence') : null;
  const spectrum = harmonicLevels(samples, sampleRate, frequency, segment.start, segment.end);
  return {index, start: segment.start, end: segment.end, frequency, confidence, spreadCents, spectrum, warningDetail, warning: formatCoreMessage(warningDetail)};
 });
 if (notes.some(note => note.warningDetail)) warningDetails.push(coreMessageDetail('recording.reviewNeeded'));
 return {notes, warningDetails, warnings: warningDetails.map(formatCoreMessage), floor: split.floor, threshold: split.threshold, peak: split.peak};
}
