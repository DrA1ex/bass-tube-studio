function source(kind, hole = null) {
 return {
  id: kind === 'hole' ? `hole-${hole}` : kind,
  kind, hole, harmonics: [], rms: 0
 };
}

function addHarmonic(source, order, frequencyHz, re, im, phaseRe, phaseIm) {
 const alignedRe = re * phaseRe - im * phaseIm;
 const alignedIm = re * phaseIm + im * phaseRe;
 const rms = Math.hypot(alignedRe, alignedIm);
 source.harmonics.push({order, frequencyHz, re: alignedRe, im: alignedIm, rms});
}

// Coefficients use RMS amplitude units. Apply the same circular linear
// interpolation used to align the full-pressure cycle for playback.
export function radiatorSpectrum({
 f0, apertures, flowRe, flowIm, boreRe, boreIm, filmRe, filmIm, filmProjection, phaseOffset
}) {
 const film = source('membrane');
 const exit = source('exit');
 const holes = new Map(apertures[1].filter(aperture => aperture.hole !== null)
  .map(aperture => [aperture.hole, source('hole', aperture.hole)]));
 const sources = [film, exit, ...[...holes.values()].sort((a, b) => a.hole - b.hole)];
 const total = source('total');
 const count = boreRe.length;
 const delay = phaseOffset * count;
 const integerDelay = Math.floor(delay);
 const fraction = delay - integerDelay;
 const scale = Math.SQRT2 / count;
 for (let h = 1; h < apertures.length; h++) {
  const omega = 2 * Math.PI * h / count;
  const a = -omega * integerDelay, b = a - omega;
  const phaseRe = scale * ((1 - fraction) * Math.cos(a) + fraction * Math.cos(b));
  const phaseIm = scale * ((1 - fraction) * Math.sin(a) + fraction * Math.sin(b));
  const f = h * f0;
  const directRe = filmProjection * filmRe[h], directIm = filmProjection * filmIm[h];
  addHarmonic(film, h, f, directRe, directIm, phaseRe, phaseIm);
  for (const {hole, re, im} of apertures[h]) {
   const radiator = hole === null ? exit : holes.get(hole);
   const apertureRe = re * flowRe[h] - im * flowIm[h];
   const apertureIm = re * flowIm[h] + im * flowRe[h];
   addHarmonic(radiator, h, f, apertureRe, apertureIm, phaseRe, phaseIm);
  }
  // Keep the production sum independent of the per-aperture decomposition.
  addHarmonic(total, h, f, boreRe[h] + directRe, boreIm[h] + directIm, phaseRe, phaseIm);
 }
 for (const radiator of [...sources, total]) {
  radiator.rms = Math.sqrt(radiator.harmonics.reduce((sum, {rms}) => sum + rms * rms, 0));
 }
 return {fundamentalHz: f0, units: 'model', sources, total};
}
