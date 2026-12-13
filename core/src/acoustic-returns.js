import {CoreError} from './messages.js';
// Lengths are in mm. Volume and inertance are expressed as the lengths of
// straight, constant-bore tubes with the same volume and inertance.
export function readAcousticReturns(raw) {
 if (raw == null) return null;
 const {boreD, turnRadius, wall, layout, sections} = raw;
 const length = value => Number.isFinite(value) && value > 0 && value <= 6000;
 if (!length(boreD) || !length(turnRadius) || !length(wall) || !['dense', 'square', 'hex', 'legacy'].includes(layout)
  || !Array.isArray(sections) || sections.length < 2 || sections.length > 36 || sections.length % 2) {
  throw new CoreError('acoustics.invalidCadMeasurements');
 }
 return {
  boreD, turnRadius, wall, layout,
  sections: sections.map((section, index) => {
   const {kind, nominalLength, volumeLength, massLength} = section || {};
   if (kind !== (index % 2 ? 'b2' : 'b1')
    || !length(nominalLength) || nominalLength < Math.PI * turnRadius
    || !length(volumeLength) || !length(massLength)) {
    throw new CoreError('acoustics.invalidCadMeasurements');
   }
   return {kind, nominalLength, volumeLength, massLength};
  })
 };
}

export function readApplicableAcousticReturns(d) {
 const p = d?.p;
 const measured = p?.acousticReturns;
 if (!measured || p.fdm || p.droneNote || p.sliderSteps || p.bendCorrection
  || measured.layout !== p.layout || Math.abs(measured.boreD - 2 * p.a) > 1e-6
  || Math.abs(measured.turnRadius - p.R) > 1e-6 || Math.abs(measured.wall - p.wall) > 1e-6
  || measured.sections.length !== d.n - 1
  || d.segments?.length !== 2 * d.n - 1) return null;

 const arc = Math.PI * p.R;
 let cursor = 0, previousEnd = p.joint;
 for (let i = 0; i < d.segments.length; i++) {
  const segment = d.segments[i];
  if (i % 2 === 0) {
   if (segment.kind !== 'line') return null;
   cursor += Math.abs(segment.z1 - segment.z0);
   continue;
  }
  const section = measured.sections[(i - 1) / 2];
  if (segment.kind !== 'turn' || segment.sign !== (section.kind === 'b1' ? -1 : 1)) return null;
  const stub = (section.nominalLength - arc) / 2;
  const start = cursor - stub, end = cursor + arc + stub;
  if (stub < -1e-6 || start <= previousEnd + 1e-6 || end >= d.L - 1e-6
   || d.holes?.some(h => h.s - h.diameter / 2 <= end + 1e-6
    && h.s + h.diameter / 2 >= start - 1e-6)) return null;
  previousEnd = end;
  cursor += arc;
 }
 return measured;
}
