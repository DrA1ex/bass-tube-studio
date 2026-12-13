import {CoreError, serializeCoreError, setCoreLanguage} from './messages.js';
import {solvePlacement, symmetricHeight, replanCount, replanFoldHeight, rotateHole, resizeHole, finishDraft} from './ergonomics.js';
import {adjustmentOptions, ergonomicOptions, zeroTuneDraft} from './adjust.js';
import {design as plan, diagnoseFixedLayout, TonicRangeError} from './design.js';
import {mesh, stl} from './mesh.js';
import {mouthpieceMesh, membraneCapMesh} from './mouthpiece.js';
import {whistleHeadMesh, whistleLidMesh} from './whistle-head.js';
import {returnSliderMesh} from './return-slider-mesh.js';

let drag = null;

self.onmessage = ({data}) => {
 setCoreLanguage(data.language);
 let planning = false;
 try {
  if (data.exportPart) {
   const d = data.design;
   let m;
   switch (data.exportPart) {
    case 'slider': m = returnSliderMesh(d); break;
    case 'cap': m = d.p.whistle ? whistleLidMesh(d, {flue: data.flue}) : membraneCapMesh(d); break;
    case 'mouthpiece': m = d.p.whistle ? whistleHeadMesh(d) : mouthpieceMesh(d); break;
    default: throw new CoreError('export.unknownPart');
   }
   const buffer = stl(m.positions);
   self.postMessage({
    phase: 'part-stl',
    part: data.exportPart,
    buffer,
    triangles: m.triangles,
    volume: m.volume,
    bounds: m.bounds
   }, [buffer]);
   return;
  }

   if (data.placement || data.foldDraft) {
    const {raw, base, index, preview, patch, group, nearest, full, target} = data.placement ?? data.foldDraft;
    if (!drag || data.searchId === undefined || drag.id !== data.searchId) {
     drag = {id: data.searchId, base, samples: new Map()};
    }

    const key = patch ? `${index}:${patch.column}:${patch.angle}:${patch.z}:${group}` : `fold:${index}:${target}`;
    if (key !== drag.key) {
     const options = {preview: true, nearest, samples: drag.samples};
     drag.result = patch
      ? solvePlacement(raw, drag.base, index, patch, {...options, group, full})
      : replanFoldHeight(raw, drag.base, index, target, options);
     drag.key = key;
    }

    const result = preview ? drag.result : finishDraft(drag.result);
    self.postMessage({phase: 'placement', result});
    if (!preview) drag = null;
    return;
  }

  if (data.angleDraft) {
   const {raw, base, index, angle} = data.angleDraft;
   self.postMessage({phase: 'placement', result: rotateHole(raw, base, index, angle)});
   return;
  }

  if (data.diameterDraft) {
   const {raw, base, index, diameter, group} = data.diameterDraft;
   self.postMessage({phase: 'placement', result: resizeHole(raw, base, index, diameter, {group})});
   return;
  }

  if (data.zeroTuneDraft) {
   const {raw, base, index} = data.zeroTuneDraft;
   self.postMessage({phase: 'placement', result: zeroTuneDraft(raw, base, {index})});
   return;
  }

  if (data.heightDraft) {
   const {raw, target, count, keepAuto} = data.heightDraft;
   const result = symmetricHeight(raw, target, {count});
   if (result && keepAuto) result.params = {...result.params, count: 0, countFromFold: false};
   self.postMessage({phase: 'placement', result});
   return;
  }

  if (data.countDraft) {
   const {raw, count, keepAuto} = data.countDraft;
   self.postMessage({phase: 'placement', result: replanCount(raw, count, {keepAuto, details: true})});
   return;
  }

  if (data.ergonomic) {
   self.postMessage({
    phase: 'ergonomic',
    ...ergonomicOptions(data.params, {onProgress: attempts => self.postMessage({phase: 'ergonomic-progress', attempts})})
   });
   return;
  }

  if (data.adjust) {
   const result = adjustmentOptions(data.params, {
    onProgress: (attempts, found) => self.postMessage({phase: 'adjust-progress', attempts, found}),
    validate: d => {
     mesh(d, Math.min(1.1, d.p.wall / 1.1), {refine: false});
     if (d.slider?.returns) returnSliderMesh(d);
     return true;
    }
   });
   self.postMessage({phase: 'adjust', ...result});
   return;
  }

  planning = Boolean(data.params);
  const d = planning ? plan(data.params) : data.design;
  planning = false;
  if (data.params || data.sendPlan) {
   self.postMessage({phase: 'plan', design: d});
   if (data.planOnly) return;
  }

  const floorCap = d.n > 1 ? Math.max(0.25, (d.p.floorResolved ?? 2) / 2.0) : Infinity;
  const finalStep = data.step ?? Math.max(0.15, Math.min(d.holes.length ? 0.4 : 0.55, d.p.wall / 2.5, floorCap));
  const sliderParts = !data.exporting && d.slider?.returns ? returnSliderMesh(d, {assembled: true}).positions : null;

  // Two-pass progressive preview: emit a fast interactive mesh first, then refine to full detail.
  if (!data.exporting && data.progressive) {
   const quickStep = Math.min(0.85, Math.max(finalStep, Math.min(d.p.wall / 1.6, floorCap)));
   if (quickStep > finalStep * 1.2) {
    const q = mesh(d, quickStep, {smooth: true, refine: false});
    self.postMessage({phase: 'preview', ...q, ...(sliderParts ? {sliderParts} : {})}, [q.positions.buffer, q.normals.buffer]);
   }
  }

  const m = mesh(d, finalStep, {smooth: !data.exporting, refine: true});
  if (data.exporting) {
   const buffer = stl(m.positions);
   self.postMessage({phase: 'mesh', buffer, triangles: m.triangles, volume: m.volume}, [buffer]);
  } else {
   const payload = {...m};
   const transfers = [m.positions.buffer, m.normals.buffer];
   if (sliderParts) {
    payload.sliderParts = sliderParts;
    transfers.push(sliderParts.buffer);
   }
   if (data.includeHead) {
    const options = {smooth: true, assembled: true};
    const parts = d.p.whistle ? {
     mouthpiece: whistleHeadMesh(d, options),
     ...(d.p.whistle.cover === 'separate' ? {cap: whistleLidMesh(d, options)} : {})
    } : {mouthpiece: mouthpieceMesh(d, options), cap: membraneCapMesh(d, options)};
    payload.head = Object.fromEntries(Object.entries(parts).map(([name, part]) => {
     const {positions, normals, volume, triangles, bounds, spec} = part;
     transfers.push(positions.buffer, normals.buffer);
     return [name, {positions, normals, volume, triangles, bounds, spec}];
    }));
   }
   self.postMessage({phase: 'mesh', ...payload}, transfers);
  }
 } catch (e) {
  const layoutDiagnostic = planning && diagnoseFixedLayout(data.params, e);
  self.postMessage({
   ...serializeCoreError(e),
   tonicRange: e instanceof TonicRangeError,
   ...(layoutDiagnostic ? {layoutDiagnostic} : {})
  });
 }
};
