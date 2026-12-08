import {t} from './i18n.js';
import {limits} from './design.js';
import {holeIntervals, holeAccess, holeAngleAt, holeDirection, tuningError} from './holes.js';

function placementDiameter(d, index) {
 const pinned = d.p.placementResolved ? undefined : d.p.holeOverrides[index]?.diameter;
 return pinned ?? (d.p.autoHoleDiameter ? limits.holeDiameter[0] : d.holes[index]?.diameter ?? d.p.holeDiameter);
}

// A development of the straight sections: columns are in acoustic order,
// all heights share the physical Z axis (not distance along the air path).
export function placementLanes(d, index) {
 const diameter = placementDiameter(d, index);
 const spaces = holeIntervals(d, diameter);
 const lines = d.segments.filter(s => s.kind === 'line').slice(0, d.n);
 return lines.map((line, i) => {
  const column = i + 1, space = spaces.find(s => s.column === column);
  const angle = space ? space.at(space.a).angle : holeDirection(d, line, diameter)?.angle;
  return {column, line, space, angle};
 });
}

export function placementAt(d, index, column, z, fit, lanes = placementLanes(d, index)) {
 const lane = lanes[column - 1];
 if (lane?.angle === undefined || (!fit && !lane.space)) return null;
 const h = d.holes[index], diameter = placementDiameter(d, index), margin = diameter / 2 + 2;
 const low = lane.space?.zLow ?? (d.n === 1 ? 0 : d.bottom + 0.5) + margin;
 const high = fit ? d.p.height - d.p.headReserve - margin : lane.space.zHigh;
 if (high < low) return null;
 z = Math.max(low, Math.min(high, Math.round(z * 10) / 10));

 // A new tube gets a safe automatically chosen outward direction. Keep the
 // previous angle only if it remains accessible on that same tube.
 const angle = column === h.column && holeAccess(d, lane.line, h.angle, diameter)
  ? h.angle
  : lane.angle;
 return {column, z, angle};
}

function makeHtml(tag, attrs, parent) {
 const e = document.createElement(tag);
 for (const [k, v] of Object.entries(attrs)) {
  if (k === 'text') e.textContent = v;
  else e.setAttribute(k, v);
 }
 parent?.append(e);
 return e;
}

function makeSvg(tag, attrs, parent) {
 const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
 for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
 parent?.append(e);
  return e;
}

function atLastPointer(state, e) {
 return state.lastX === e.clientX && state.lastY === e.clientY;
}

function sameLane(a, b) {
 return a?.column === b.column && a.angle === b.angle;
}

export function renderAngleWheel(host, d, index, {onAngle = () => {}, onBlocked = () => {}, compact = false} = {}) {
 const h = d.holes[index];
 if (!h) return;
 const row = compact ? host : makeHtml('div', {class: 'placement-angle'}, host);
 const wheel = makeSvg('svg', {
  viewBox: '0 0 132 132',
  width: compact ? 104 : 112,
  height: compact ? 104 : 112,
  class: 'angle-wheel-svg',
  'aria-label': t('Top view of the hole direction')
 }, row);
 const cx = 66, cy = 66, r = d.p.outer / 2;

 makeSvg('circle', {cx, cy, r: 26, fill: 'var(--diagram-tube)', stroke: 'var(--diagram-stroke)', 'stroke-width': 1.2}, wheel);
 makeSvg('circle', {cx, cy, r: 26 * d.p.a / r, fill: 'var(--diagram-surface)'}, wheel);

 for (let a = 0; a < 360; a += 5) {
  const ok = holeAngleAt(d, index, a);
  const t = a * Math.PI / 180;
  makeSvg('line', {
   x1: cx + 33 * Math.cos(t),
   y1: cy - 33 * Math.sin(t),
   x2: cx + 43 * Math.cos(t),
   y2: cy - 43 * Math.sin(t),
   stroke: ok ? 'var(--diagram-access)' : 'var(--diagram-grid)',
   'stroke-width': ok ? 3.2 : 2,
   'stroke-linecap': 'round'
  }, wheel);
 }

 for (const [lbl, lx, ly] of [['0°', 120, 70], ['90°', 66, 13], ['180°', 13, 70], ['270°', 66, 126]]) {
  const t = makeSvg('text', {x: lx, y: ly, 'text-anchor': 'middle', fill: 'var(--diagram-label)', 'font-size': 9}, wheel);
  t.textContent = lbl;
 }

 const rad = h.angle * Math.PI / 180;
 makeSvg('line', {
  x1: cx,
  y1: cy,
  x2: cx + 46 * Math.cos(rad),
  y2: cy - 46 * Math.sin(rad),
  stroke: 'var(--diagram-active)',
  'stroke-width': 3.2,
  'stroke-linecap': 'round'
 }, wheel);
 makeSvg('circle', {cx: cx + 46 * Math.cos(rad), cy: cy - 46 * Math.sin(rad), r: 3.5, fill: 'var(--diagram-active)'}, wheel);

 wheel.addEventListener('click', e => {
  const pt = wheel.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  const q = pt.matrixTransform(wheel.getScreenCTM().inverse());
  const angle = (Math.round(Math.atan2(cy - q.y, q.x - cx) * 180 / Math.PI / 5) * 5 + 360) % 360;
  if (holeAngleAt(d, index, angle)) onAngle(index, angle);
  else onBlocked(t('Adjacent tubes block this direction.'));
 });

 if (!compact) {
  const detail = makeHtml('div', {class: 'angle-detail'}, row);
  makeHtml('b', {text: t('{value1} · tube {value2}', {value1: d.fingerings[index + 1].note, value2: h.column})}, detail);
  makeHtml('p', {
   class: 'foot',
   text: t('Z {value1} mm · angle {value2}° · Ø {value3} mm', {value1: h.z.toFixed(1), value2: Math.round(h.angle) % 360, value3: h.diameter.toFixed(2)})
  }, detail);
  makeHtml('p', {
   class: 'foot',
   text: t('Select a green sector to rotate the hole around the tube at the current height.')
  }, detail);
 }
}

export function renderHoleEditor(host, d, index, {
 fit, onSelect, onPlace, onPreview = () => {}, onStart = () => {},
 onCancel = () => {}, onAngle = () => {}, onFold = () => {},
 onFoldPreview = () => {},
 showNoteButtons = true, showAngleWheel = true
}) {
 const previousScroll = host.querySelector('.placement-scroll')?.scrollLeft ?? 0;
 host.replaceChildren();
 if (!d.holes.length) return;

 const h = d.holes[index];
 const lanes = placementLanes(d, index);

 if (showNoteButtons) {
  const buttons = makeHtml('div', {class: 'placement-notes'}, host);
  d.holes.forEach((q, i) => {
   const f = d.fingerings[i + 1];
   const sign = f.cents >= 0 ? '+' : '';
   const b = makeHtml('button', {
    type: 'button',
    'aria-pressed': i === index,
    text: `${i + 1} · ${f.note} (${sign}${f.cents.toFixed(1)}¢)`
   }, buttons);
   b.onclick = () => onSelect(i);
  });
 }

 const wrap = makeHtml('div', {class: 'placement-scroll'}, host);
 const left = 42, top = 26, bottom = 32, height = 278;
 const pitch = d.n <= 8 ? Math.max(36, Math.floor((336 - left - 14) / Math.max(1, d.n))) : 38;
 const contentW = left + pitch * d.n + 14;
 const width = Math.max(336, contentW);
 const xPad = Math.max(0, (width - contentW) * 0.5);
 const maxZ = Math.max(d.inlet, fit ? d.p.height - d.p.headReserve : 0);
 const y = z => top + (maxZ - z) * (height - top - bottom) / maxZ;
 const xx = c => left + xPad + (c - 0.5) * pitch;

 const map = makeSvg('svg', {
  viewBox: `0 0 ${width} ${height}`,
  width: d.n <= 8 ? '100%' : width,
  height,
  preserveAspectRatio: 'xMidYMid meet',
  class: d.n <= 8 ? 'lanes-svg fit-svg' : 'lanes-svg',
  'aria-label': t('Unfolded view of tube heights. Select a note and drag the hole.')
 }, wrap);
 wrap.scrollLeft = previousScroll;

 // Z-axis gridlines and labels.
 const zStep = maxZ > 220 ? 50 : maxZ > 120 ? 40 : 20;
 for (let z = 0; z <= maxZ; z += zStep) {
  makeSvg('line', {
   x1: left - 4, x2: width - 6, y1: y(z), y2: y(z),
   stroke: 'var(--diagram-grid)', 'stroke-dasharray': '3 4', 'stroke-width': 0.9
  }, map);
  makeSvg('text', {
   x: left - 8, y: y(z) + 3.5, fill: 'var(--diagram-label)', 'text-anchor': 'end', 'font-size': 10
  }, map).textContent = z;
 }
 makeSvg('text', {x: 6, y: 14, fill: 'var(--diagram-label)', 'font-size': 10, 'font-weight': 600}, map).textContent = t('Z, mm');

 // Draw tube lanes and accessible green bands.
 for (const lane of lanes) {
  const {column: c, line, space, angle} = lane;
  const x = xx(c), lo = Math.min(line.z0, line.z1), hi = Math.max(line.z0, line.z1);
  const available = space || (fit && angle !== undefined);
  makeSvg('rect', {
   'data-live-tube': c,
   x: x - 12,
   y: y(hi),
   width: 24,
   height: Math.max(1, y(lo) - y(hi)),
   rx: 5,
   fill: available ? 'var(--diagram-tube)' : 'var(--diagram-locked)',
   stroke: c === h.column ? 'var(--diagram-active)' : 'var(--diagram-stroke)',
   'stroke-width': c === h.column ? 1.5 : 1
  }, map);

  if (available) {
   makeSvg('rect', {
    'data-live-space': c,
    x: x - 9,
    y: y(space?.zHigh ?? hi),
    width: 18,
    height: space ? Math.max(1, y(space.zLow) - y(space.zHigh)) : 1,
    rx: 3.5,
    fill: 'var(--diagram-access)',
    opacity: space ? 0.78 : 0
   }, map);
  }

  const label = makeSvg('text', {
   x, y: height - 12,
   fill: available ? 'var(--diagram-text)' : 'var(--diagram-label)',
   'text-anchor': 'middle', 'font-size': 10.5, 'font-weight': c === h.column ? 700 : 500
  }, map);
  label.textContent = c;
 }

 // Inlet & outlet indicators.
 makeSvg('text', {x: xx(1), y: height - 2, fill: 'var(--accent)', 'text-anchor': 'middle', 'font-size': 8.5, 'font-weight': 700}, map).textContent = t('inlet');
 if (d.n > 1) {
  makeSvg('text', {x: xx(d.n), y: height - 2, fill: 'var(--diagram-label)', 'text-anchor': 'middle', 'font-size': 8.5}, map).textContent = t('outlet');
 }

 // Draggable upper-fold height handles bridging each tube pair.
 if (fit) {
  for (const [i, z] of d.upperZ.entries()) {
   const c = 2 * i + 2, x = (xx(c) + xx(c + 1)) / 2;
   const g = makeSvg('g', {
    'data-fold-handle': i,
    role: 'slider',
    tabindex: '0',
    'aria-label': t('Height of pair {value1}–{value2}, mm', {value1: c, value2: c + 1}),
    'aria-valuemin': 0,
    'aria-valuemax': Math.round(maxZ),
    'aria-valuenow': Math.round(z)
   }, map);
   makeSvg('rect', {
    x: x - 16, y: y(z) - 6, width: 32, height: 12, rx: 6,
    fill: 'var(--diagram-active)', stroke: 'var(--diagram-fold-stroke)', 'stroke-width': 1.2
   }, g);
   makeSvg('line', {x1: x - 6, x2: x + 6, y1: y(z) - 1.5, y2: y(z) - 1.5, stroke: 'var(--diagram-fold-stroke)', 'stroke-width': 1.2, 'stroke-linecap': 'round', 'pointer-events': 'none'}, g);
   makeSvg('line', {x1: x - 6, x2: x + 6, y1: y(z) + 1.8, y2: y(z) + 1.8, stroke: 'var(--diagram-fold-stroke)', 'stroke-width': 1.2, 'stroke-linecap': 'round', 'pointer-events': 'none'}, g);
   g.addEventListener('keydown', e => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
     e.preventDefault();
     onFold(i, z + (e.key === 'ArrowUp' ? 5 : -5));
    }
   });
  }
 }

 // Finger-hole markers with note labels directly inside each circle.
 for (const [i, q] of d.holes.entries()) {
  const note = d.fingerings[i + 1].note;
  const g = makeSvg('g', {
   'data-placement-hole': i,
   role: 'button',
   tabindex: '0',
   'aria-label': t('Hole {value1}, {value2}', {value1: i + 1, value2: note})
  }, map);
  makeSvg('circle', {
   cx: xx(q.column),
   cy: y(q.z),
   r: i === index ? 12.5 : 10.5,
   fill: i === index ? 'var(--diagram-active)' : 'var(--diagram-marker)',
   stroke: i === index ? 'var(--diagram-active-stroke)' : 'var(--diagram-fold-stroke)',
   'stroke-width': i === index ? 2 : 1.5
  }, g);
  makeSvg('text', {
   x: xx(q.column),
   y: y(q.z) + 3.5,
   'text-anchor': 'middle',
   'font-size': note.length > 2 ? 8.5 : 9.5,
   'font-weight': 700,
   fill: 'var(--diagram-active-ink)',
   'pointer-events': 'none'
  }, g).textContent = note;
  g.addEventListener('keydown', e => {
   if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    onSelect(i);
   }
  });
 }

 const zGuide = makeSvg('line', {
  x1: left - 4, x2: width - 6, y1: 0, y2: 0,
  stroke: 'var(--diagram-active)', 'stroke-width': 1, 'stroke-dasharray': '3 3', opacity: 0, 'pointer-events': 'none'
 }, map);
 const ghost = makeSvg('g', {opacity: 0, 'pointer-events': 'none'}, map);
 const ghostCircle = makeSvg('circle', {
  r: 12.5, fill: 'var(--diagram-active)', stroke: 'var(--diagram-active-stroke)', 'stroke-width': 1.8, 'stroke-dasharray': '3 2'
 }, ghost);
 const ghostIcon = makeSvg('text', {
  y: 4, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 800, fill: 'var(--diagram-active-ink)'
 }, ghost);

 const hint = makeHtml('p', {
  class: 'foot editor-hint',
  text: fit
   ? t('Drag notes between tubes. Amber handles change pair heights. Green areas show finger access.')
   : t('Drag note markers within the green areas. Enable Asymmetric tubes to adjust the heights.')
 }, host);

 function setGhost(cx, cy, state, zVal = null) {
  ghost.setAttribute('opacity', '0.96');
  ghost.setAttribute('transform', `translate(${cx} ${cy})`);
  const color = state === 'ok' ? 'var(--diagram-ok)' : state === 'bad' ? 'var(--diagram-bad)' : 'var(--diagram-active)';
  ghostCircle.setAttribute('fill', color);
  ghostCircle.setAttribute('stroke-dasharray', state === 'ok' ? 'none' : '3 2');
  ghostIcon.textContent = state === 'ok' ? '✓' : state === 'bad' ? '✕' : state === 'near' ? '≈' : '•';
  ghostIcon.setAttribute('fill', state === 'bad' ? '#ffffff' : 'var(--diagram-active-ink)');
  if (zVal !== null) {
   zGuide.setAttribute('y1', cy);
   zGuide.setAttribute('y2', cy);
   zGuide.setAttribute('stroke', color);
   zGuide.setAttribute('opacity', '0.65');
  }
 }

 function hideGhost() {
  ghost.setAttribute('opacity', '0');
  zGuide.setAttribute('opacity', '0');
  delete hint.dataset.state;
 }

 // Update existing SVG nodes in-place without replacing pointer-captured targets.
 const paint = (next, snapped, latest) => {
  if (!next) {
   if (!latest) return false;
   if (drag.lastCx !== undefined) setGhost(drag.lastCx, drag.lastCy, 'bad', drag.lastZ);
   hint.dataset.state = 'error';
   hint.textContent = drag.fold !== undefined
    ? t('No tuning solution at this pair height.')
    : t('No in-tune position on the selected tube.');
   return false;
  }
  const ls = next.segments.filter(s => s.kind === 'line');
  const spaces = placementLanes(next, drag.index ?? index);
  for (const lane of lanes) {
   const line = ls[lane.column - 1];
   const r = map.querySelector(`[data-live-tube="${lane.column}"]`);
   if (r && line) {
    r.setAttribute('y', y(Math.max(line.z0, line.z1)));
    r.setAttribute('height', Math.max(1, Math.abs(y(line.z0) - y(line.z1))));
   }
   const a = map.querySelector(`[data-live-space="${lane.column}"]`);
   const space = spaces[lane.column - 1]?.space;
   if (a) {
    a.setAttribute('opacity', space ? 0.78 : 0);
    if (space) {
     a.setAttribute('y', y(space.zHigh));
     a.setAttribute('height', Math.max(1, y(space.zLow) - y(space.zHigh)));
    }
   }
  }
  for (const [i, z] of next.upperZ.entries()) {
   const g = map.querySelector(`[data-fold-handle="${i}"]`);
   g?.setAttribute('transform', `translate(0 ${y(z) - y(d.upperZ[i])})`);
   g?.setAttribute('aria-valuenow', Math.round(z));
  }
  for (const [i, nh] of next.holes.entries()) {
   const prev = d.holes[i];
   const g = map.querySelector(`[data-placement-hole="${i}"]`);
   g?.setAttribute('transform', `translate(${xx(nh.column) - xx(prev.column)} ${y(nh.z) - y(prev.z)})`);
  }
  // Draw the last tuned geometry even while another point on this lane is pending.
  if (!latest) return true;
  const tuning = t('Tuning ≤ {value1}¢ · span {value2} mm', {value1: tuningError(next).toFixed(1), value2: next.handSpan.toFixed(0)});
  hint.dataset.state = snapped ? 'near' : 'ok';
  if (drag.fold !== undefined) {
   hint.textContent = t('Pair height {value1} mm · {value2}', {value1: next.upperZ[drag.fold].toFixed(1), value2: tuning});
   return true;
  }

  const h = next.holes[drag.index];
  setGhost(xx(h.column), y(h.z), snapped ? 'near' : 'ok', h.z);
  const label = snapped ? t('≈ Closest position') : t('✓ Within tolerance');
  hint.textContent = t('{value1} · tube {value2}, Z {value3} mm · {value4}', {value1: label, value2: h.column, value3: h.z.toFixed(1), value4: tuning});
  return true;
 };

 function point(e) {
  const pt = map.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  return pt.matrixTransform(map.getScreenCTM().inverse());
 }

 let drag = null;
 function inspectPointer(e) {
  const q = point(e), c = Math.floor((q.x - left - xPad) / pitch) + 1;
  const clampedZ = Math.max(0, Math.min(maxZ, maxZ - (q.y - top) * maxZ / (height - top - bottom)));
  if (c < 1 || c > d.n) return {patch: null, cx: q.x, cy: y(clampedZ), z: clampedZ, reason: t('Outside the tube area')};
  const patch = placementAt(d, drag.index, c, clampedZ, fit, drag.lanes);
  if (!patch) {
   return {
    patch: null,
    cx: xx(c),
    cy: y(clampedZ),
    z: clampedZ,
    reason: t('No accessible area on tube {value1}', {value1: c})
   };
  }
  return {patch, cx: xx(c), cy: y(patch.z), z: patch.z};
 }

 map.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  const handle = e.target.closest('[data-fold-handle]');
  if (handle) {
   drag = {fold: Number(handle.dataset.foldHandle), startX: e.clientX, startY: e.clientY, moved: false};
   map.setPointerCapture(e.pointerId);
   onStart();
   e.preventDefault();
   return;
  }
  const marker = e.target.closest('[data-placement-hole]'), q = point(e);
  if (!marker && (q.x < left + xPad || q.x >= left + xPad + pitch * d.n || q.y < top || q.y > height - bottom)) return;
  drag = {
   index: marker ? Number(marker.dataset.placementHole) : index,
   startX: e.clientX,
   startY: e.clientY,
   marker: Boolean(marker),
   moved: false,
   lastSentKey: ''
  };
  drag.lanes = drag.index === index ? lanes : placementLanes(d, drag.index);
  map.setPointerCapture(e.pointerId);
  onStart();
  e.preventDefault();
 });

 map.addEventListener('pointermove', e => {
  if (!drag) return;
  if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 3) drag.moved = true;
  if (!drag.moved) return;
  drag.lastX = e.clientX;
  drag.lastY = e.clientY;
  if (drag.fold !== undefined) {
   const fold = drag.fold;
   const z = Math.max(0, Math.min(maxZ, maxZ - (point(e).y - top) * maxZ / (height - top - bottom)));
   const key = `f:${Math.round(z / 1.5)}`;
   if (key !== drag.lastSentKey) {
    drag.lastSentKey = key;
    drag.lastTarget = z;
    hint.dataset.state = 'busy';
    hint.textContent = t('Pair height: {value1} mm · recalculating…', {value1: z.toFixed(1)});
    onFoldPreview(fold, z, (next, snapped) => drag?.fold === fold && paint(next, snapped, drag.lastTarget === z));
   }
   return;
  }
  const info = inspectPointer(e);
  drag.lastCx = info.cx;
  drag.lastCy = info.cy;
  drag.lastZ = info.z;
  if (!info.patch) {
   drag.lastSentKey = '';
   drag.lastInfo = info;
   setGhost(info.cx, info.cy, 'bad', info.z);
   hint.dataset.state = 'error';
   hint.textContent = `✕ ${info.reason}`;
   return;
  }
  const quantZ = Math.round(info.patch.z / 1.5) * 1.5;
  const key = `${info.patch.column}:${quantZ}:${info.patch.angle}`;
  if (key !== drag.lastSentKey) {
   drag.lastSentKey = key;
   drag.lastInfo = info;
   setGhost(info.cx, info.cy, 'busy', info.patch.z);
   hint.dataset.state = 'busy';
   hint.textContent = t('Tube {value1} · Z {value2} mm · checking tuning…', {value1: info.patch.column, value2: info.patch.z.toFixed(1)});
   onPreview(drag.index, info.patch, (next, snapped) => sameLane(drag?.lastInfo?.patch, info.patch)
    && paint(next, snapped, drag.lastInfo === info));
  }
 });

 map.addEventListener('pointerup', e => {
  if (!drag) return;
  const state = drag;
  if (state.fold !== undefined) {
   const z = atLastPointer(state, e) ? state.lastTarget
    : Math.max(0, Math.min(maxZ, maxZ - (point(e).y - top) * maxZ / (height - top - bottom)));
   drag = null;
   hideGhost();
   if (state.moved) onFold(state.fold, z);
   else onCancel();
   return;
  }
  const info = atLastPointer(state, e) ? state.lastInfo : inspectPointer(e);
  drag = null;
  hideGhost();
  if (state.marker && !state.moved) {
   onCancel();
   onSelect(state.index);
   return;
  }
  if (info.patch) onPlace(state.index, info.patch);
  else {
   onCancel();
   hint.dataset.state = 'error';
   hint.textContent = `✕ ${info.reason || t('This tube has no accessible area for a hole.')}`;
  }
 });

 map.addEventListener('pointercancel', () => {
  drag = null;
  hideGhost();
  onCancel();
 });

 if (showAngleWheel) {
  renderAngleWheel(host, d, index, {
   onAngle,
   onBlocked: msg => { hint.textContent = msg; }
  });
 }
}

// Physical projection along a chosen viewing direction. Unlike the acoustic
// development, neighbouring lanes here are neighbouring places for a hand.
export function sideLanes(d, index, azimuth) {
 const a = azimuth * Math.PI / 180;
 const u = [Math.cos(a), Math.sin(a)], v = [-u[1], u[0]];
 const diameter = placementDiameter(d, index);
 const lines = d.segments.filter(s => s.kind === 'line').slice(0, d.n), out = [];
 for (const [i, line] of lines.entries()) {
  let best = null;
  for (let delta = 0; delta <= 60 && !best; delta += 5) {
   for (const sign of delta ? [-1, 1] : [1]) {
    const angle = (azimuth + delta * sign + 360) % 360;
    const access = holeAccess(d, line, angle, diameter);
    if (!access) continue;
    const space = holeIntervals(d, diameter, {column: i + 1, angle})[0];
    if (!space) continue;
    const x = line.x * v[0] + line.y * v[1] + d.p.outer / 2 * (access.ux * v[0] + access.uy * v[1]);
    best = {column: i + 1, line, space, x, angle, depth: line.x * u[0] + line.y * u[1]};
    break;
   }
  }
  if (best) out.push(best);
 }
 return {u, v, lanes: out.sort((a, b) => a.x - b.x || b.depth - a.depth)};
}

export function sidePlacementAt(d, index, azimuth, x, z, fit, projection = sideLanes(d, index, azimuth)) {
 const lanes = projection.lanes;
 if (!lanes.length) return null;
 const sorted = lanes.slice().sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x) || b.depth - a.depth);
 const lane = sorted[0];
 if (Math.abs(lane.x - x) > d.p.outer * 0.65) return null;
 const diameter = placementDiameter(d, index);
 const high = fit ? Math.max(lane.space.zHigh, d.p.height - d.p.headReserve - diameter / 2 - 2) : lane.space.zHigh;
 return {column: lane.column, z: Math.max(lane.space.zLow, Math.min(high, Math.round(z * 10) / 10)), angle: lane.angle};
}

export function renderSideEditor(host, d, index, {
 azimuth, fit, onSelect, onPlace, onPreview = () => {}, onStart = () => {}, onCancel = () => {}, onAngle = () => {},
 showAngleWheel = true
}) {
 const projection = sideLanes(d, index, azimuth);
 const {u, v, lanes} = projection;

 const r = d.p.outer / 2;
 const values = d.cols.map(c => c[0] * v[0] + c[1] * v[1]);
 const min = Math.min(...values) - r, max = Math.max(...values) + r;
 const spanX = Math.max(2 * r, max - min);
 const maxZ = Math.max(d.inlet, fit ? d.p.height - d.p.headReserve : 0);
 const left = 40, right = 16, top = 20, bottom = 28;
 const plotW = 300, plotH = 264;
 const scale = Math.min(plotW / spanX, plotH / maxZ);
 const contentW = spanX * scale;
 const width = left + plotW + right;
 const height = top + maxZ * scale + bottom;
 const xOffset = left + (plotW - contentW) * 0.5;
 const xx = x => xOffset + (x - min) * scale;
 const yy = z => top + (maxZ - z) * scale;

 const map = makeSvg('svg', {
  viewBox: `0 0 ${width} ${height}`,
  width: '100%',
  preserveAspectRatio: 'xMidYMid meet',
  class: 'side-svg fit-svg',
  role: 'group',
  'aria-label': t('Physical side view. Horizontal distances and heights use the same scale.')
 }, host);

 const zStep = maxZ > 220 ? 50 : maxZ > 120 ? 40 : 20;
 for (let z = 0; z <= maxZ; z += zStep) {
  makeSvg('line', {
   x1: left - 4, x2: width - 4, y1: yy(z), y2: yy(z),
   stroke: 'var(--diagram-grid)', 'stroke-dasharray': '3 4', 'stroke-width': 0.9
  }, map);
  makeSvg('text', {
   x: left - 8, y: yy(z) + 3.5, fill: 'var(--diagram-label)', 'text-anchor': 'end', 'font-size': 10
  }, map).textContent = z;
 }

 const lines = d.segments.filter(s => s.kind === 'line').slice(0, d.n)
  .map((line, i) => ({line, i, x: line.x * v[0] + line.y * v[1], depth: line.x * u[0] + line.y * u[1]}))
  .sort((a, b) => a.depth - b.depth);
 const minDepth = lines.length ? lines[0].depth : 0;
 const depthSpan = lines.length > 1 ? Math.max(1, lines.at(-1).depth - minDepth) : 1;

 for (const {line, i, x, depth} of lines) {
  const lo = Math.min(line.z0, line.z1), hi = Math.max(line.z0, line.z1);
  const frontFactor = 0.52 + 0.48 * ((depth - minDepth) / depthSpan);
  makeSvg('rect', {
   'data-live-tube': i + 1,
   x: xx(x - r),
   y: yy(hi),
   width: 2 * r * scale,
   height: Math.max(1, (hi - lo) * scale),
   rx: Math.min(4, r * scale),
   fill: 'var(--diagram-tube)',
   opacity: frontFactor.toFixed(2),
   stroke: 'var(--diagram-stroke)',
   'stroke-width': 0.65
  }, map);
 }

 for (const lane of lanes) {
  const {space, x, column} = lane;
  makeSvg('rect', {
   'data-live-space': column,
   x: xx(x) - Math.max(3.5, r * scale * 0.4),
   y: yy(space.zHigh),
   width: Math.max(7, r * scale * 0.8),
   height: Math.max(1, yy(space.zLow) - yy(space.zHigh)),
   rx: 3,
   fill: 'var(--diagram-access)',
   opacity: 0.82
  }, map);
  makeSvg('text', {
   x: xx(x), y: Math.min(height - 7, yy(space.zLow) + 12),
   fill: 'var(--diagram-text)', 'text-anchor': 'middle', 'font-size': 9.5, 'font-weight': 600
  }, map).textContent = column;
 }

 const markerX = q => q.x * v[0] + q.y * v[1] + r * (q.ux * v[0] + q.uy * v[1]);
 for (const [i, q] of d.holes.entries()) {
  const visible = q.ux * u[0] + q.uy * u[1] > 0.25;
  const note = d.fingerings[i + 1].note;
  const g = makeSvg('g', {
   'data-side-hole': i,
   role: 'button',
   tabindex: '0',
   'aria-label': note,
   opacity: visible ? 1 : 0.28
  }, map);
  makeSvg('circle', {
   cx: xx(markerX(q)),
   cy: yy(q.z),
   r: i === index ? 10 : 8.5,
   fill: i === index ? 'var(--diagram-active)' : 'var(--diagram-marker)',
   stroke: i === index ? 'var(--diagram-active-stroke)' : 'var(--diagram-surface)',
   'stroke-width': i === index ? 1.8 : 1.1,
   ...(visible ? {} : {'stroke-dasharray': '2 2'})
  }, g);
  makeSvg('text', {
   x: xx(markerX(q)),
   y: yy(q.z) + 3,
   'text-anchor': 'middle',
   'font-size': note.length > 2 ? 7.5 : 8.5,
   'font-weight': 700,
   fill: 'var(--diagram-active-ink)',
   'pointer-events': 'none'
  }, g).textContent = note;
  g.addEventListener('keydown', e => {
   if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    onSelect(i);
   }
  });
 }

 const zGuide = makeSvg('line', {
  x1: left - 4, x2: width - 6, y1: 0, y2: 0,
  stroke: 'var(--diagram-active)', 'stroke-width': 1, 'stroke-dasharray': '3 3', opacity: 0, 'pointer-events': 'none'
 }, map);
 const ghost = makeSvg('g', {opacity: 0, 'pointer-events': 'none'}, map);
 const ghostCircle = makeSvg('circle', {
  r: 10.5, fill: 'var(--diagram-active)', stroke: 'var(--diagram-active-stroke)', 'stroke-width': 1.6, 'stroke-dasharray': '3 2'
 }, ghost);
 const ghostIcon = makeSvg('text', {
  y: 3.5, 'text-anchor': 'middle', 'font-size': 10, 'font-weight': 800, fill: 'var(--diagram-active-ink)'
 }, ghost);

 const hint = makeHtml('p', {
  class: 'foot editor-hint',
  text: t('X and Z use the same scale and follow the 3D camera. Green strips are accessible on this side. Dimmed notes are on the far side.')
 }, host);

 function setGhost(cx, cy, state, zVal = null) {
  ghost.setAttribute('opacity', '0.96');
  ghost.setAttribute('transform', `translate(${cx} ${cy})`);
  const color = state === 'ok' ? 'var(--diagram-ok)' : state === 'bad' ? 'var(--diagram-bad)' : 'var(--diagram-active)';
  ghostCircle.setAttribute('fill', color);
  ghostCircle.setAttribute('stroke-dasharray', state === 'ok' ? 'none' : '3 2');
  ghostIcon.textContent = state === 'ok' ? '✓' : state === 'bad' ? '✕' : state === 'near' ? '≈' : '•';
  ghostIcon.setAttribute('fill', state === 'bad' ? '#ffffff' : 'var(--diagram-active-ink)');
  if (zVal !== null) {
   zGuide.setAttribute('y1', cy);
   zGuide.setAttribute('y2', cy);
   zGuide.setAttribute('stroke', color);
   zGuide.setAttribute('opacity', '0.65');
  }
 }

 function hideGhost() {
  ghost.setAttribute('opacity', '0');
  zGuide.setAttribute('opacity', '0');
  delete hint.dataset.state;
 }

 let drag = null;
 const paint = (next, snapped, latest) => {
  if (!next) {
   if (!latest) return false;
   if (drag.lastCx !== undefined) setGhost(drag.lastCx, drag.lastCy, 'bad', drag.lastZ);
   hint.dataset.state = 'error';
   hint.textContent = t('No in-tune position on the selected tube.');
   return false;
  }
  const ls = next.segments.filter(s => s.kind === 'line');
  const spaces = sideLanes(next, drag.index, azimuth).lanes;
  for (const [i, line] of ls.slice(0, next.n).entries()) {
   const rRect = map.querySelector(`[data-live-tube="${i + 1}"]`);
   if (rRect) {
    rRect.setAttribute('y', yy(Math.max(line.z0, line.z1)));
    rRect.setAttribute('height', Math.max(1, Math.abs(yy(line.z0) - yy(line.z1))));
   }
   const aRect = map.querySelector(`[data-live-space="${i + 1}"]`);
   const space = spaces.find(l => l.column === i + 1)?.space;
   if (aRect) {
    aRect.setAttribute('opacity', space ? 0.82 : 0);
    if (space) {
     aRect.setAttribute('y', yy(space.zHigh));
     aRect.setAttribute('height', Math.max(1, yy(space.zLow) - yy(space.zHigh)));
    }
   }
  }
  for (const [i, nh] of next.holes.entries()) {
   const prev = d.holes[i];
   const g = map.querySelector(`[data-side-hole="${i}"]`);
   g?.setAttribute('transform', `translate(${xx(markerX(nh)) - xx(markerX(prev))} ${yy(nh.z) - yy(prev.z)})`);
   g?.setAttribute('opacity', nh.ux * u[0] + nh.uy * u[1] > 0.25 ? 1 : 0.28);
  }
  if (!latest) return true;
  const activeHole = next.holes[drag.index];
  setGhost(xx(markerX(activeHole)), yy(activeHole.z), snapped ? 'near' : 'ok', activeHole.z);
  const label = snapped ? t('≈ Closest position') : t('✓ Within tolerance');
  hint.dataset.state = snapped ? 'near' : 'ok';
  hint.textContent = t('{value1} · tuning ≤ {value2}¢ · span {value3} mm', {value1: label, value2: tuningError(next).toFixed(1), value3: next.handSpan.toFixed(0)})
   + t(' · T{value1}, Z {value2} mm', {value1: activeHole.column, value2: activeHole.z.toFixed(1)});
  return true;
 };

 function pos(e) {
  const pt = map.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  const q = pt.matrixTransform(map.getScreenCTM().inverse());
  return {x: min + (q.x - xOffset) / scale, z: maxZ - (q.y - top) / scale, svgX: q.x, svgY: q.y};
 }

 function inspectSidePointer(e) {
  const q = pos(e);
  const clampedZ = Math.max(0, Math.min(maxZ, q.z));
  const patch = sidePlacementAt(d, drag.index, azimuth, q.x, clampedZ, fit, drag.projection);
  if (!patch) {
   return {
    patch: null,
    cx: Math.max(left, Math.min(width - right, q.svgX)),
    cy: yy(clampedZ),
    z: clampedZ,
    reason: t('Point to a green strip on a tube accessible from this side')
   };
  }
  const lane = drag.projection.lanes.find(l => l.column === patch.column);
  return {
   patch,
   cx: xx(lane.x),
   cy: yy(patch.z),
   z: patch.z
  };
 }

 map.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  const m = e.target.closest('[data-side-hole]');
  const i = m ? Number(m.dataset.sideHole) : index;
  drag = {
   index: i,
   marker: Boolean(m),
   x: e.clientX,
   y: e.clientY,
   moved: false,
   lastSentKey: '',
   projection: i === index ? projection : sideLanes(d, i, azimuth)
  };
  map.setPointerCapture(e.pointerId);
  onStart();
  e.preventDefault();
 });

 map.addEventListener('pointermove', e => {
  if (!drag) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 3) drag.moved = true;
  if (!drag.moved) return;
  drag.lastX = e.clientX;
  drag.lastY = e.clientY;
  const info = inspectSidePointer(e);
  drag.lastCx = info.cx;
  drag.lastCy = info.cy;
  drag.lastZ = info.z;
  if (!info.patch) {
   drag.lastSentKey = '';
   drag.lastInfo = info;
   setGhost(info.cx, info.cy, 'bad', info.z);
   hint.dataset.state = 'error';
   hint.textContent = `✕ ${info.reason}`;
   return;
  }
  const quantZ = Math.round(info.patch.z / 1.5) * 1.5;
  const key = `${info.patch.column}:${quantZ}:${info.patch.angle}`;
  if (key !== drag.lastSentKey) {
   drag.lastSentKey = key;
   drag.lastInfo = info;
   setGhost(info.cx, info.cy, 'busy', info.patch.z);
   hint.dataset.state = 'busy';
   hint.textContent = t('Tube {value1} · Z {value2} mm · checking tuning…', {value1: info.patch.column, value2: info.patch.z.toFixed(1)});
   onPreview(drag.index, info.patch, (next, snapped) => sameLane(drag?.lastInfo?.patch, info.patch)
    && paint(next, snapped, drag.lastInfo === info));
  }
 });

 map.addEventListener('pointerup', e => {
  if (!drag) return;
  const state = drag, info = atLastPointer(state, e) ? state.lastInfo : inspectSidePointer(e);
  drag = null;
  hideGhost();
  if (state.marker && !state.moved) {
   onCancel();
   onSelect(state.index);
   return;
  }
  if (info.patch) onPlace(state.index, info.patch);
  else {
   onCancel();
   hint.dataset.state = 'error';
   hint.textContent = t('✕ Choose an accessible green area on this side.');
  }
 });

 map.addEventListener('pointercancel', () => {
  drag = null;
  hideGhost();
  onCancel();
 });

 if (showAngleWheel) {
  renderAngleWheel(host, d, index, {
   onAngle,
   onBlocked: msg => { hint.textContent = msg; }
  });
 }
}
