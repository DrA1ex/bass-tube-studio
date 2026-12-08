import {t} from './i18n.js';
import {FieldRenderer} from './field-renderer.js';
import {planeFor, cameraDirection, cameraBasis} from './view-state.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = a => {
 const l = Math.hypot(a[0], a[1], a[2]) || 1;
 return [a[0] / l, a[1] / l, a[2] / l];
};

function multiply(a, b) {
 const r = new Float32Array(16);
 for (let i = 0; i < 4; i++) {
  for (let j = 0; j < 4; j++) {
   for (let k = 0; k < 4; k++) r[i * 4 + j] += a[k * 4 + j] * b[i * 4 + k];
  }
 }
 return r;
}

function look(eye, center) {
 const z = unit(sub(eye, center));
 const {right: x, up: y} = cameraBasis(z);
 return new Float32Array([
  x[0], y[0], z[0], 0,
  x[1], y[1], z[1], 0,
  x[2], y[2], z[2], 0,
  -dot(x, eye), -dot(y, eye), -dot(z, eye), 1
 ]);
}

function perspective(aspect, near, far) {
 const f = 1 / Math.tan(Math.PI / 8);
 return new Float32Array([
  f / aspect, 0, 0, 0,
  0, f, 0, 0,
  0, 0, (far + near) / (near - far), -1,
  0, 0, 2 * far * near / (near - far), 0
 ]);
}

function orthographic(aspect, half, near, far) {
 return new Float32Array([
  1 / (half * aspect), 0, 0, 0,
  0, 1 / half, 0, 0,
  0, 0, -2 / (far - near), 0,
  0, 0, -(far + near) / (far - near), 1
 ]);
}

const VERT_SRC = `#version 300 es
in vec3 position;
in vec3 normal;
uniform mat4 mvp;
uniform float zOffset;
out vec3 world;
out vec3 surfaceNormal;
void main() {
 world = position + vec3(0.0, 0.0, zOffset);
 surfaceNormal = normal;
 gl_Position = mvp * vec4(world, 1.0);
}`;

// Studio 3-point + hemisphere lighting with crisp rim light, subtle specular highlight,
// and warm interior backface tinting so section cuts clearly reveal wall thickness and bores.
const FRAG_SRC = `#version 300 es
precision highp float;
in vec3 world;
in vec3 surfaceNormal;
uniform int smoothSurface;
uniform vec3 eye;
uniform vec3 color;
uniform vec3 backColor;
uniform int mode;
uniform int section;
uniform vec3 cutNormal;
uniform float cutOffset;
out vec4 pixel;
void main() {
 if (mode == 1) {
  pixel = vec4(color, 1.0);
  return;
 }
 if (section == 1 && dot(world, cutNormal) > cutOffset) discard;
 vec3 n = smoothSurface == 1 && length(surfaceNormal) > 0.01
  ? normalize(surfaceNormal)
  : normalize(cross(dFdx(world), dFdy(world)));
 vec3 v = normalize(eye - world);
 bool interior = dot(n, v) < 0.0;
 if (interior) n = -n;

 if (mode == 2) {
  // A fine world-space lattice follows the actual printable surface, including
  // the mouthpiece, holes and non-circular FDM bends. Fresnel edges reveal depth.
  if (!gl_FrontFacing) discard;
  vec3 q = world / 5.;
  vec3 width = max(fwidth(q), vec3(.0001));
  vec3 lines = (1.-smoothstep(vec3(.22),vec3(.95),abs(fract(q+.5)-.5)/width))
               * (1.-smoothstep(vec3(.18),vec3(.5),width)) * (1.-abs(n));
  float grid = max(lines.x,max(lines.y,lines.z));
  float edge = pow(1.-abs(dot(n,v)),3.);
  pixel = vec4(color * (.65+.42*edge), .032+.23*grid+.55*edge);
  return;
 }
 vec3 keyDir = normalize(vec3(-0.45, -0.65, 0.85));
 vec3 fillDir = normalize(vec3(0.85, 0.35, 0.25));
 vec3 rimDir = normalize(vec3(0.15, 0.85, -0.35));

 float hemi = 0.5 + 0.5 * n.z;
 float key = max(dot(n, keyDir), 0.0);
 float fill = max(dot(n, fillDir), 0.0);
 float rim = pow(1.0 - max(dot(n, v), 0.0), 2.6) * (0.28 + 0.45 * max(dot(n, rimDir), 0.0));
 vec3 h = normalize(keyDir + v);
 float spec = pow(max(dot(n, h), 0.0), 42.0) * (interior ? 0.05 : 0.22);

 vec3 base = interior ? backColor : color;
 float light = 0.24 + 0.14 * hemi + 0.58 * key + 0.22 * fill;
 vec3 col = base * light + vec3(spec) + vec3(0.75, 0.92, 0.95) * rim * 0.28;
 pixel = vec4(col, 1.0);
}`;

function buildRingLines(holes, ro, selectedIndex) {
 const active = [], other = [];
 const segs = 28;
 for (let i = 0; i < holes.length; i++) {
  const h = holes[i];
  const target = i === selectedIndex ? active : other;
  const r = h.diameter * 0.5 + (i === selectedIndex ? 0.85 : 0.45);
  const dist = ro + (i === selectedIndex ? 0.65 : 0.4);
  const cx = h.x + h.ux * dist;
  const cy = h.y + h.uy * dist;
  const cz = h.z;
  // Tangent basis on the outer cylinder wall around the hole axis (ux, uy, 0).
  const tx = -h.uy, ty = h.ux;

  for (let s = 0; s < segs; s++) {
   const a0 = (s / segs) * Math.PI * 2;
   const a1 = ((s + 1) / segs) * Math.PI * 2;
   const c0 = Math.cos(a0) * r, s0 = Math.sin(a0) * r;
   const c1 = Math.cos(a1) * r, s1 = Math.sin(a1) * r;
   target.push(
    cx + tx * c0, cy + ty * c0, cz + s0,
    cx + tx * c1, cy + ty * c1, cz + s1
   );
  }

  // Outward pointer tick on the selected hole for clear orientation feedback.
  if (i === selectedIndex) {
   const tip = dist + Math.max(6, ro * 0.6);
   target.push(
    h.x + h.ux * dist, h.y + h.uy * dist, cz,
    h.x + h.ux * tip, h.y + h.uy * tip, cz
   );
  }
 }
 return {active: new Float32Array(active), other: new Float32Array(other)};
}

 export class Viewer {
 constructor(canvas) {
  this.canvas = canvas;
  const gl = this.gl = canvas.getContext('webgl2', {antialias: true});
  if (!gl) throw Error(t('WebGL 2 is required for 3D preview.'));

  this._cache = {
   positions: null,
   normals: null,
   grid: null,
   slider: null,
   head: null,
   holeActive: null,
   holeOther: null
  };
  this._initGL();

  this.smooth = true;
  this.hasNormals = false;
  this.sliderCount = 0;
  this.sliderTravel = 0;
  this.headMpCount = 0;
  this.headCapCount = 0;
  this.headBounds = [];
  this.showHead = true;
  this.holeActiveCount = 0;
  this.holeOtherCount = 0;
  this.showHoleRings = true;
  this.holes = [];
  this.holeOuterR = 10;
  this.selectedHole = -1;

  this.center = [0, 0, 100];
  this.radius = 120;
  this.count = 0;
  this.grid = true;
  this.section = false;
  this.cutNormal = [1, 0, 0];
  this.cutFraction = 0.5;
  this.cutReverse = false;
  this.projection = 'perspective';
  this.bounds = [-1, 1, -1, 1, 0, 200];
  this.bodyBounds = null;
  this.reset();

  const ac = this._abortController = new AbortController();
  const listen = (type, handler, opts) => canvas.addEventListener(type, handler, {...opts, signal: ac.signal});
  const pointers = new Map();

  listen('webglcontextlost', e => {
   e.preventDefault();
   pointers.clear();
   canvas.classList.remove('dragging');
   canvas.dispatchEvent(new CustomEvent('viewer-context-lost'));
  });
  listen('webglcontextrestored', () => {
   try {
    this._initGL();
    this._reuploadAll();
    this.draw();
    canvas.dispatchEvent(new CustomEvent('viewer-context-restored'));
   } catch (e) {
    console.warn(t('Could not restore the WebGL context'), e);
   }
  });
  listen('contextmenu', e => e.preventDefault());
  listen('dblclick', () => {
   this.reset();
   canvas.dispatchEvent(new CustomEvent('viewer-reset'));
  });
  listen('pointerdown', e => {
   canvas.setPointerCapture(e.pointerId);
   pointers.set(e.pointerId, [e.clientX, e.clientY]);
   canvas.classList.add('dragging');
  });
  listen('pointermove', e => {
   if (!pointers.has(e.pointerId)) return;
   const [x, y] = pointers.get(e.pointerId);
   const dx = e.clientX - x, dy = e.clientY - y;
   if (pointers.size === 2) {
    const other = [...pointers.entries()].find(([id]) => id !== e.pointerId)[1];
    const oldD = Math.hypot(x - other[0], y - other[1]);
    const nowD = Math.hypot(e.clientX - other[0], e.clientY - other[1]);
    if (oldD > 1 && nowD > 1) this.zoom(oldD / nowD);
   } else if (e.buttons === 2 || e.shiftKey) {
    const s = this.distance * 0.0015;
    const z = cameraDirection(this.yaw, this.pitch);
    const {right, up} = cameraBasis(z);
    this.pan = this.pan.map((v, i) => v + s * (-right[i] * dx + up[i] * dy));
   } else {
    this.yaw -= dx * 0.008;
    this.pitch = Math.max(-1.5707, Math.min(1.5707, this.pitch + dy * 0.008));
    this.emitOrbit();
   }
   pointers.set(e.pointerId, [e.clientX, e.clientY]);
   this.draw();
  });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) {
   listen(t, e => {
    pointers.delete(e.pointerId);
    if (!pointers.size) canvas.classList.remove('dragging');
   });
  }
  listen('wheel', e => {
   e.preventDefault();
   this.zoom(Math.exp(e.deltaY * 0.001));
   this.draw();
  }, {passive: false});
  listen('keydown', e => {
   if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '-'].includes(e.key)) return;
   e.preventDefault();
   if (e.key === 'ArrowLeft') this.yaw -= 0.1;
   if (e.key === 'ArrowRight') this.yaw += 0.1;
   if (e.key === 'ArrowUp') this.pitch = Math.min(1.5707, this.pitch + 0.1);
   if (e.key === 'ArrowDown') this.pitch = Math.max(-1.5707, this.pitch - 0.1);
   if (e.key === '+') this.zoom(0.9);
   if (e.key === '-') this.zoom(1.1);
   if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') this.emitOrbit();
   this.draw();
  });

  this._resizeObserver = new ResizeObserver(() => this.draw());
  this._resizeObserver.observe(canvas);
 }

 _initGL() {
  const gl = this.gl;
  const program = this.program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERT_SRC], [gl.FRAGMENT_SHADER, FRAG_SRC]]) {
   const s = gl.createShader(type);
   gl.shaderSource(s, source);
   gl.compileShader(s);
   if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
   gl.attachShader(program, s);
   gl.deleteShader(s);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));

  this.fieldRenderer = null;
  this.buffer = gl.createBuffer();
  this.normalBuffer = gl.createBuffer();
  this.gridBuffer = gl.createBuffer();
  this.sliderBuffer = gl.createBuffer();
  this.headMpBuffer = gl.createBuffer();
  this.headMpNormalBuffer = gl.createBuffer();
  this.headCapBuffer = gl.createBuffer();
  this.headCapNormalBuffer = gl.createBuffer();
  this.holeActiveBuffer = gl.createBuffer();
  this.holeOtherBuffer = gl.createBuffer();

  this.position = gl.getAttribLocation(program, 'position');
  this.normal = gl.getAttribLocation(program, 'normal');
  this.uniform = Object.fromEntries(
   ['mvp', 'zOffset', 'eye', 'color', 'backColor', 'mode', 'section', 'cutNormal', 'cutOffset', 'smoothSurface']
    .map(k => [k, gl.getUniformLocation(program, k)])
  );
 }

 _reuploadAll() {
  const gl = this.gl;
  if (!gl || gl.isContextLost()) return;
  const c = this._cache;
  if (c.positions) {
   gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
   gl.bufferData(gl.ARRAY_BUFFER, c.positions, gl.STATIC_DRAW);
  }
  if (c.normals) {
   gl.bindBuffer(gl.ARRAY_BUFFER, this.normalBuffer);
   gl.bufferData(gl.ARRAY_BUFFER, c.normals, gl.STATIC_DRAW);
  }
  if (c.grid) {
   gl.bindBuffer(gl.ARRAY_BUFFER, this.gridBuffer);
   gl.bufferData(gl.ARRAY_BUFFER, c.grid, gl.STATIC_DRAW);
  }
  if (c.slider) {
   gl.bindBuffer(gl.ARRAY_BUFFER, this.sliderBuffer);
   gl.bufferData(gl.ARRAY_BUFFER, c.slider, gl.STATIC_DRAW);
  }
  if (c.head) this.setHead(c.head);
  if (c.holeActive?.length) {
   gl.bindBuffer(gl.ARRAY_BUFFER, this.holeActiveBuffer);
   gl.bufferData(gl.ARRAY_BUFFER, c.holeActive, gl.DYNAMIC_DRAW);
  }
  if (c.holeOther?.length) {
   gl.bindBuffer(gl.ARRAY_BUFFER, this.holeOtherBuffer);
   gl.bufferData(gl.ARRAY_BUFFER, c.holeOther, gl.DYNAMIC_DRAW);
  }
 }

 dispose() {
  this._resizeObserver?.disconnect();
  this._resizeObserver = null;
  this._abortController?.abort();
  this._abortController = null;
  const gl = this.gl;
  if (gl && !gl.isContextLost()) {
   for (const b of [
    this.buffer, this.normalBuffer, this.gridBuffer, this.sliderBuffer,
    this.headMpBuffer, this.headMpNormalBuffer, this.headCapBuffer,
    this.headCapNormalBuffer, this.holeActiveBuffer, this.holeOtherBuffer
   ]) {
    if (b) gl.deleteBuffer(b);
   }
   this.fieldRenderer?.dispose();
   if (this.program) gl.deleteProgram(this.program);
  }
  this._cache = {
   positions: null,
   normals: null,
   grid: null,
   slider: null,
   head: null,
   holeActive: null,
   holeOther: null
  };
  this.gl = null;
 }

 setModel(d, {positions, normals, bounds, head}, {fit = false, sliderPositions = null, sliderTravel = 0} = {}) {
  const gl = this.gl;
  if (this.fieldRenderer) this.fieldRenderer.key = null;
  this._cache.positions = positions;
  this._cache.normals = normals || null;
  this.count = positions.length / 3;
  this.hasNormals = Boolean(normals);
  if (gl && !gl.isContextLost()) {
   gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
   gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
   if (normals) {
    gl.bindBuffer(gl.ARRAY_BUFFER, this.normalBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, normals, gl.STATIC_DRAW);
   }
  }

  if (fit) { this.acousticCamera = null; this.cadCamera = null; }
  this.bodyBounds = [...bounds];
  if (d.slider?.assembledBounds) {
   const part = d.slider.assembledBounds;
   for (const i of [0, 2, 4]) {
    this.bodyBounds[i] = Math.min(this.bodyBounds[i], part[i] - (i === 4 ? d.slider.travel : 0));
    this.bodyBounds[i + 1] = Math.max(this.bodyBounds[i + 1], part[i + 1]);
   }
  } else if (d.slider) {
   this.bodyBounds[4] = Math.min(this.bodyBounds[4], -d.slider.travel - d.slider.flange);
  }

  this.setHead(head);
  this.updateBounds(fit);

  const [minX, maxX, minY, maxY] = d.bounds;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const size = Math.ceil(Math.max(d.p.width, d.p.depth) / 10) * 10 / 2;
  const lines = [];
  for (let i = -size; i <= size; i += 10) {
   lines.push(
    cx + i, cy - size, -0.1, cx + i, cy + size, -0.1,
    cx - size, cy + i, -0.1, cx + size, cy + i, -0.1
   );
  }
  const gridArray = new Float32Array(lines);
  this._cache.grid = gridArray;
  if (gl && !gl.isContextLost()) {
   gl.bindBuffer(gl.ARRAY_BUFFER, this.gridBuffer);
   gl.bufferData(gl.ARRAY_BUFFER, gridArray, gl.STATIC_DRAW);
  }
  this.gridCount = lines.length / 3;

  this.setHoles(d.holes || [], d.p.outer * 0.5, this.selectedHole, false);
  this.setSlider(sliderPositions, sliderTravel);
  this.draw();
 }

 clearModel() {
  this.count = 0;
  this._cache.positions = this._cache.normals = null;
  this.setHead(null);
  this.setSlider(null, 0);
  this.setHoles([], 0, -1, false);
  this.draw();
 }

 updateBounds(fit = false) {
  if (!this.bodyBounds) return;
  const bounds = [...this.bodyBounds];
  if (this.showHead) {
   for (const part of this.headBounds) {
    for (const i of [0, 2, 4]) {
     bounds[i] = Math.min(bounds[i], part[i]);
     bounds[i + 1] = Math.max(bounds[i + 1], part[i + 1]);
    }
   }
  }

  const [minX, maxX, minY, maxY, minZ, maxZ] = bounds;
  this.bounds = bounds;
  this.center = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
  const oldRadius = this.radius;
  this.radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2;
  if (fit) {
   this.reset(false);
   if (this.fieldActive) {
    this.cadCamera = {yaw:this.yaw,pitch:this.pitch,distance:this.distance,pan:[...this.pan]};
    this.pitch=.53; this.yaw=-.68;
   }
  }
  else if (oldRadius > 0 && this.radius > 0) this.zoom(this.radius / oldRadius);
 }

 setHoles(holes, outerR = this.holeOuterR, selectedIndex = -1, draw = true) {
  const gl = this.gl;
  this.holes = holes || [];
  this.holeOuterR = outerR;
  this.selectedHole = selectedIndex;
  if (!this.holes.length) {
   this._cache.holeActive = null;
   this._cache.holeOther = null;
   this.holeActiveCount = 0;
   this.holeOtherCount = 0;
   if (draw) this.draw();
   return;
  }

  const {active, other} = buildRingLines(this.holes, outerR, selectedIndex);
  this._cache.holeActive = active;
  this._cache.holeOther = other;
  this.holeActiveCount = active.length / 3;
  this.holeOtherCount = other.length / 3;
  if (gl && !gl.isContextLost()) {
   if (this.holeActiveCount) {
    gl.bindBuffer(gl.ARRAY_BUFFER, this.holeActiveBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, active, gl.DYNAMIC_DRAW);
   }
   if (this.holeOtherCount) {
    gl.bindBuffer(gl.ARRAY_BUFFER, this.holeOtherBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, other, gl.DYNAMIC_DRAW);
   }
  }
  if (draw) this.draw();
 }

 setSlider(positions, travel) {
  const gl = this.gl;
  if (this.fieldRenderer) this.fieldRenderer.key = null;
  this._cache.slider = positions?.length ? positions : null;
  this.sliderCount = positions?.length / 3 || 0;
  this.sliderTravel = travel;
  if (this.sliderCount && gl && !gl.isContextLost()) {
   gl.bindBuffer(gl.ARRAY_BUFFER, this.sliderBuffer);
   gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
  }
 }

 setSliderTravel(travel) {
  this.sliderTravel = travel;
  this.draw();
 }

 setHead(head) {
  const gl = this.gl;
  if (this.fieldRenderer) this.fieldRenderer.key = null;
  this._cache.head = head || null;
  const mp = head?.mouthpiece;
  const cap = head?.cap;
  this.headBounds = [mp?.bounds, cap?.bounds].filter(Boolean);
  this.headCapIsLid = mp?.spec?.axial === false;
  this.headMpCount = mp?.positions?.length / 3 || 0;
  this.headCapCount = cap?.positions?.length / 3 || 0;
  if (!gl || gl.isContextLost()) return;
  if (this.headMpCount) {
   gl.bindBuffer(gl.ARRAY_BUFFER, this.headMpBuffer);
   gl.bufferData(gl.ARRAY_BUFFER, mp.positions, gl.STATIC_DRAW);
   gl.bindBuffer(gl.ARRAY_BUFFER, this.headMpNormalBuffer);
   gl.bufferData(gl.ARRAY_BUFFER, mp.normals, gl.STATIC_DRAW);
  }
  if (this.headCapCount) {
   gl.bindBuffer(gl.ARRAY_BUFFER, this.headCapBuffer);
   gl.bufferData(gl.ARRAY_BUFFER, cap.positions, gl.STATIC_DRAW);
   gl.bindBuffer(gl.ARRAY_BUFFER, this.headCapNormalBuffer);
   gl.bufferData(gl.ARRAY_BUFFER, cap.normals, gl.STATIC_DRAW);
  }
 }

 setHeadVisible(visible) {
  this.showHead = visible;
  this.updateBounds();
 }

 emitOrbit() {
  this.canvas.dispatchEvent(new CustomEvent('viewer-orbit', {
   detail: {yaw: this.yaw, pitch: this.pitch}
  }));
 }

 setAzimuth(rad, {gentlePitch = true} = {}) {
  this.yaw = rad;
  if (gentlePitch && Math.abs(this.pitch) > 0.75) this.pitch = 0.14;
  this.draw();
 }

 zoom(factor) {
  this.distance = Math.max(this.radius * 0.2, Math.min(this.radius * 15, this.distance * factor));
 }

 reset(draw = true) {
  this.yaw = -0.9;
  this.pitch = 0.31;
  this.distance = this.radius * 3.1;
  this.pan = [0, 0, 0];
  if (draw) {
   this.emitOrbit();
   this.draw();
  }
 }

 setView(view) {
  const angles = {
   iso: [-0.9, 0.31], front: [-Math.PI / 2, 0], back: [Math.PI / 2, 0],
   left: [Math.PI, 0], right: [0, 0], top: [-Math.PI / 2, 1.5707], bottom: [-Math.PI / 2, -1.5707]
  };
  if (angles[view]) {
   [this.yaw, this.pitch] = angles[view];
   this.emitOrbit();
   this.draw();
  }
 }

 focusHole(h) {
  this.yaw = Math.atan2(h.uy, h.ux);
  this.pitch = 0.08;
  this.pan = [h.x - this.center[0], h.y - this.center[1], h.z - this.center[2]];
  this.distance = Math.max(this.radius * 0.65, 36);
  this.emitOrbit();
  this.draw();
 }

 focusSideWhistleInlet(d) {
  const {x, y, z0} = d.segments[0];
  const {inlet, chamber, flue, width} = d.p.whistle;
  this.yaw = Math.PI;
  this.pitch = 0;
  this.pan = [x + inlet - this.center[0], y - this.center[1], z0 + chamber + flue / 2 - this.center[2]];
  this.distance = Math.max(28, width * 2.4);
  this.emitOrbit();
  this.draw();
 }

 setCut(axis, fraction, reverse = false) {
  const normals = {x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1]};
  if (axis) this.cutNormal = normals[axis] || cameraDirection(this.yaw, this.pitch);
  this.cutFraction = fraction;
  this.cutReverse = reverse;
  this.draw();
 }

 setField(active, frame = null) {
  if (this.fieldActive === active && !frame && !this.fieldFrame) return;
  // Give the acoustic view a steeper initial angle so the membrane and
  // return bends remain visible. Keep the CAD camera independent.
  if (Boolean(this.fieldActive) !== active) {
   const camera = {yaw:this.yaw,pitch:this.pitch,distance:this.distance,pan:[...this.pan]};
   if (active) {
    this.cadCamera = camera;
    Object.assign(this,this.acousticCamera || {...camera,pitch:0.53,yaw:-0.68});
   } else {
    this.acousticCamera = camera;
    Object.assign(this,this.cadCamera);
   }
  }
  this.fieldActive = active;
  this.fieldFrame = frame;
  this.draw();
 }

 draw() {
  const gl = this.gl, c = this.canvas;
  if (!gl || gl.isContextLost()) return;
  const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(c.clientWidth * dpr));
  const h = Math.max(1, Math.round(c.clientHeight * dpr));
  if (c.width !== w || c.height !== h) {
   c.width = w;
   c.height = h;
  }

  gl.viewport(0, 0, w, h);
  gl.clearColor(...(this.fieldActive ? [0.025,0.053,0.083,1] : this.light ? [0.925, 0.945, 0.96, 1] : [0.048, 0.072, 0.102, 1]));
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.useProgram(this.program);

  const center = this.center.map((x, i) => x + this.pan[i]);
  const dir = [Math.cos(this.pitch) * Math.cos(this.yaw), Math.cos(this.pitch) * Math.sin(this.yaw), Math.sin(this.pitch)];
  if (this._lastCamYaw !== this.yaw || this._lastCamPitch !== this.pitch) {
   this._lastCamYaw = this.yaw;
   this._lastCamPitch = this.pitch;
   this.canvas.dispatchEvent(new CustomEvent('viewer-camera', {
    detail: {yaw: this.yaw, pitch: this.pitch}
   }));
  }
  const eye = center.map((x, i) => x + this.distance * dir[i]);
  const near = Math.max(0.05, this.radius / 500);
  const far = this.radius * 30;
  const projection = this.projection === 'orthographic'
   ? orthographic(w / h, this.distance * Math.tan(Math.PI / 8), near, far)
   : perspective(w / h, near, far);
  const mvp = multiply(projection, look(eye, center));

  gl.uniformMatrix4fv(this.uniform.mvp, false, mvp);
  gl.uniform1f(this.uniform.zOffset, 0);
  gl.uniform3fv(this.uniform.eye, eye);
  gl.uniform1i(this.uniform.section, this.section ? 1 : 0);
  const cut = planeFor(this.bounds, this.cutNormal, this.cutFraction, this.cutReverse);
  gl.uniform3fv(this.uniform.cutNormal, cut.normal);
  gl.uniform1f(this.uniform.cutOffset, cut.offset);

  gl.enableVertexAttribArray(this.position);
  gl.disableVertexAttribArray(this.normal);
  gl.uniform1i(this.uniform.smoothSurface, 0);

  if (this.fieldActive) {
   const renderer = this.fieldRenderer ??= new FieldRenderer(gl);
   const key = [w,h,...mvp,this.section,...cut.normal,cut.offset,this.showHead,this.grid,this.sliderCount,this.sliderTravel].join(',');
   renderer.background(key, () => {
    if (this.grid && this.gridCount) {
     gl.bindBuffer(gl.ARRAY_BUFFER,this.gridBuffer);
     gl.vertexAttribPointer(this.position,3,gl.FLOAT,false,0,0);
     gl.uniform3fv(this.uniform.color,[.055,.11,.15]);
     gl.uniform1i(this.uniform.mode,1);
     gl.drawArrays(gl.LINES,0,this.gridCount);
    }
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1i(this.uniform.mode,2);
    const shell = (buffer,n,normals,color) => {
     if (!n) return;
     gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
     gl.vertexAttribPointer(this.position,3,gl.FLOAT,false,0,0);
     gl.uniform3fv(this.uniform.color,color);
     gl.uniform1i(this.uniform.smoothSurface,normals ? 1 : 0);
     if (normals) {
      gl.bindBuffer(gl.ARRAY_BUFFER,normals);
      gl.enableVertexAttribArray(this.normal);
      gl.vertexAttribPointer(this.normal,3,gl.FLOAT,false,0,0);
     }
     gl.drawArrays(gl.TRIANGLES,0,n);
     gl.disableVertexAttribArray(this.normal);
    };
    shell(this.buffer,this.count,this.hasNormals && this.normalBuffer,[.32,.67,.79]);
    gl.uniform1f(this.uniform.zOffset, -this.sliderTravel);
    shell(this.sliderBuffer,this.sliderCount,null,[.91,.65,.32]);
    gl.uniform1f(this.uniform.zOffset, 0);
    if (this.showHead) {
     shell(this.headMpBuffer,this.headMpCount,this.headMpNormalBuffer,[.52,.72,.88]);
     shell(this.headCapBuffer,this.headCapCount,this.headCapNormalBuffer,[1.,.68,.28]);
    }
    gl.disable(gl.BLEND);
   });
   renderer.draw(this.fieldFrame,mvp,this.section ? cut : null,this.showHead);
   return;
  }

  if (this.grid && this.gridCount) {
   gl.bindBuffer(gl.ARRAY_BUFFER, this.gridBuffer);
   gl.vertexAttribPointer(this.position, 3, gl.FLOAT, false, 0, 0);
   gl.uniform3fv(this.uniform.color, this.light ? [0.76, 0.81, 0.85] : [0.13, 0.19, 0.25]);
   gl.uniform1i(this.uniform.mode, 1);
   gl.drawArrays(gl.LINES, 0, this.gridCount);
  }

  if (this.count) {
   gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
   gl.vertexAttribPointer(this.position, 3, gl.FLOAT, false, 0, 0);
   gl.uniform1i(this.uniform.mode, 0);
   gl.uniform3fv(this.uniform.color, this.light ? [0.15, 0.59, 0.56] : [0.24, 0.72, 0.68]);
   gl.uniform3fv(this.uniform.backColor, this.light ? [0.76, 0.49, 0.25] : [0.80, 0.54, 0.28]);
   if (this.hasNormals && this.smooth) {
    gl.bindBuffer(gl.ARRAY_BUFFER, this.normalBuffer);
    gl.enableVertexAttribArray(this.normal);
    gl.vertexAttribPointer(this.normal, 3, gl.FLOAT, false, 0, 0);
    gl.uniform1i(this.uniform.smoothSurface, 1);
   }
   gl.drawArrays(gl.TRIANGLES, 0, this.count);
   gl.disableVertexAttribArray(this.normal);
   gl.uniform1i(this.uniform.smoothSurface, 0);
  }

  if (this.sliderCount) {
   gl.bindBuffer(gl.ARRAY_BUFFER, this.sliderBuffer);
   gl.vertexAttribPointer(this.position, 3, gl.FLOAT, false, 0, 0);
   gl.uniform3fv(this.uniform.color, [0.93, 0.63, 0.24]);
   gl.uniform3fv(this.uniform.backColor, [0.68, 0.42, 0.16]);
   gl.uniform1i(this.uniform.mode, 0);
   gl.uniform1f(this.uniform.zOffset, -this.sliderTravel);
   gl.drawArrays(gl.TRIANGLES, 0, this.sliderCount);
   gl.uniform1f(this.uniform.zOffset, 0);
  }

  if (this.showHead && (this.headMpCount || this.headCapCount)) {
   gl.uniform1i(this.uniform.mode, 0);
   if (this.headMpCount) {
    gl.bindBuffer(gl.ARRAY_BUFFER, this.headMpBuffer);
    gl.vertexAttribPointer(this.position, 3, gl.FLOAT, false, 0, 0);
    gl.uniform3fv(this.uniform.color, this.light ? [0.39, 0.30, 0.78] : [0.46, 0.38, 0.86]);
    gl.uniform3fv(this.uniform.backColor, [0.76, 0.50, 0.26]);
    if (this.smooth) {
     gl.bindBuffer(gl.ARRAY_BUFFER, this.headMpNormalBuffer);
     gl.enableVertexAttribArray(this.normal);
     gl.vertexAttribPointer(this.normal, 3, gl.FLOAT, false, 0, 0);
     gl.uniform1i(this.uniform.smoothSurface, 1);
    }
    gl.drawArrays(gl.TRIANGLES, 0, this.headMpCount);
    gl.disableVertexAttribArray(this.normal);
    gl.uniform1i(this.uniform.smoothSurface, 0);
   }
   if (this.headCapCount) {
    gl.bindBuffer(gl.ARRAY_BUFFER, this.headCapBuffer);
    gl.vertexAttribPointer(this.position, 3, gl.FLOAT, false, 0, 0);
    gl.uniform3fv(this.uniform.color, this.headCapIsLid ? [0.91, 0.65, 0.32]
     : this.light ? [0.51, 0.39, 0.86] : [0.59, 0.48, 0.94]);
    gl.uniform3fv(this.uniform.backColor, [0.80, 0.56, 0.30]);
    if (this.smooth) {
     gl.bindBuffer(gl.ARRAY_BUFFER, this.headCapNormalBuffer);
     gl.enableVertexAttribArray(this.normal);
     gl.vertexAttribPointer(this.normal, 3, gl.FLOAT, false, 0, 0);
     gl.uniform1i(this.uniform.smoothSurface, 1);
    }
    gl.drawArrays(gl.TRIANGLES, 0, this.headCapCount);
    gl.disableVertexAttribArray(this.normal);
    gl.uniform1i(this.uniform.smoothSurface, 0);
   }
  }

  // Draw crisp 3D finger-hole rings so selected holes stand out immediately on the model.
  if (this.showHoleRings && !this.section) {
   gl.uniform1i(this.uniform.mode, 1);
   if (this.holeOtherCount) {
    gl.bindBuffer(gl.ARRAY_BUFFER, this.holeOtherBuffer);
    gl.vertexAttribPointer(this.position, 3, gl.FLOAT, false, 0, 0);
    gl.uniform3fv(this.uniform.color, this.light ? [0.06, 0.46, 0.42] : [0.62, 0.94, 0.90]);
    gl.drawArrays(gl.LINES, 0, this.holeOtherCount);
   }
   if (this.holeActiveCount) {
    gl.bindBuffer(gl.ARRAY_BUFFER, this.holeActiveBuffer);
    gl.vertexAttribPointer(this.position, 3, gl.FLOAT, false, 0, 0);
    gl.uniform3fv(this.uniform.color, [0.98, 0.72, 0.24]);
    gl.drawArrays(gl.LINES, 0, this.holeActiveCount);
   }
  }
 }
}
