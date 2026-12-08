// Installed centerline, in millimetres. Each tenon translates with its lower
// return. The fixed bore ends at the tip of the tenon on each side.
export function returnSliderPath(d, travel) {
 const {returns, inner, tenon, web, taper, taperSteps} = d.slider;
 const moving = new Map(returns.map(spec => [spec.column * 2 + 1, spec]));
 const path = [];

 for (let i = 0; i < d.segments.length; i++) {
  const segment = d.segments[i];
  const spec = moving.get(i);
  if (!spec) {
   path.push(segment);
   continue;
  }

  const before = path.pop();
  const after = d.segments[++i];
  const shoulder = spec.shoulderZ - travel;
  const tip = shoulder + tenon;
  const bend = segment.z - travel;
  const narrowEnd = shoulder - web;
  const wideStart = narrowEnd - taper;
  const span = taper / taperSteps;
  const profile = [[tip, narrowEnd, inner]];
  for (let j = 0; j < taperSteps; j++) {
   const radius = inner + (d.p.a - inner) * (j + 0.5) / taperSteps;
   profile.push([narrowEnd - j * span, narrowEnd - (j + 1) * span, radius]);
  }
  profile.push([wideStart, bend, d.p.a]);
  path.push(
   {...before, z1: tip},
   ...profile.map(([z0, z1, radius]) => ({kind: 'line', x: before.x, y: before.y, z0, z1, radius})),
   {...segment, z: bend},
   ...profile.reverse().map(([z1, z0, radius]) => ({kind: 'line', x: after.x, y: after.y, z0, z1, radius})),
   {...after, z0: tip}
  );
 }
 return path;
}
