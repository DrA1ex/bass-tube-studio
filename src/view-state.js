// View preferences do not participate in design or export.
export function planeFor(bounds, normal, fraction, reverse = false) {
 const corners = [];
 for (const x of bounds.slice(0, 2)) {
  for (const y of bounds.slice(2, 4)) {
   for (const z of bounds.slice(4, 6)) {
    corners.push(x * normal[0] + y * normal[1] + z * normal[2]);
   }
  }
 }
 const min = Math.min(...corners);
 const max = Math.max(...corners);
 const f = Math.max(0, Math.min(1, fraction));
 return {
  normal: normal.map(v => (reverse ? -v : v)),
  offset: (min + (max - min) * f) * (reverse ? -1 : 1)
 };
}

export function cameraDirection(yaw, pitch) {
 return [
  Math.cos(pitch) * Math.cos(yaw),
  Math.cos(pitch) * Math.sin(yaw),
  Math.sin(pitch)
 ];
}

// Orthonormal screen basis (right, up) matching the camera view matrix,
// including top/bottom pole views where the world Z axis is collinear with z.
export function cameraBasis(z) {
 const upRef = Math.abs(z[2]) > 0.999 ? [0, 1, 0] : [0, 0, 1];
 const rx = upRef[1] * z[2] - upRef[2] * z[1];
 const ry = upRef[2] * z[0] - upRef[0] * z[2];
 const rz = upRef[0] * z[1] - upRef[1] * z[0];
 const rl = Math.hypot(rx, ry, rz) || 1;
 const right = [rx / rl, ry / rl, rz / rl];
 const up = [
  z[1] * right[2] - z[2] * right[1],
  z[2] * right[0] - z[0] * right[2],
  z[0] * right[1] - z[1] * right[0]
 ];
 return {right, up};
}

// Preserve degree/ordinal, not note spelling. If it disappears, use nearest available degree.
export function retainedIndex(index, count) {
 return Math.max(0, Math.min(Math.max(0, count - 1), Number.isInteger(index) ? index : 0));
}
