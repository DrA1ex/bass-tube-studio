import {test} from 'node:test';
import assert from 'node:assert/strict';
import {design,defaults} from '../src/design.js';
import {holeAccess,holeIntervals} from '../src/holes.js';
import {placementAt,placementLanes} from '../src/hole-editor.js';
import {mesh,stl} from '../src/mesh.js';
import {readProject,projectJSON,audioDefaults} from '../src/project.js';
const base={...defaults,note:'C1',count:19,holeCount:4,gap:-2,fdm:true};
const pathLength=d=>d.segments.reduce((sum,s)=>sum+(s.kind==='line'?Math.abs(s.z1-s.z0):Math.PI*d.p.R),0);
const maxError=d=>Math.max(...d.fingerings.map(f=>Math.abs(f.cents)));
test('placement lanes expose actual safe exterior tubes, preserve physical Z, and exclude blocked columns',()=>{
 const d=design(base),lanes=placementLanes(d,0),h=d.holes[0];assert.equal(lanes.length,d.n);assert.equal(lanes[0].space,undefined);assert.equal(placementAt(d,0,1,50,true),null);
 const other=lanes.find(q=>q.space&&q.column!==h.column);const pos=placementAt(d,0,other.column,50,false);assert.equal(pos.column,other.column);assert.ok(pos.z>=other.space.zLow-.051&&pos.z<=other.space.zHigh+.051);assert.ok(holeAccess(d,other.line,pos.angle,3));
 const same=placementAt(d,0,h.column,h.z+20,true);assert.equal(same.column,h.column);assert.ok(Math.abs(same.z-h.z-20)<.051);assert.equal(same.angle,h.angle);
});
test('fold fitting preserves two pinned physical positions and requested diameters while improving actual tuning',()=>{
 const a=design(base),holeOverrides=a.holes.map((h,i)=>i<2?{column:h.column,z:h.z+20,angle:h.angle,diameter:h.diameter}:{}),raw={...base,holeOverrides};
 const before=design(raw),after=design({...raw,autoFitFolds:true});
 assert.ok(after.foldOffsets.some(v=>Math.abs(v)>1));assert.ok(maxError(after)<maxError(before)-10);
 assert.equal(after.n,a.n);assert.equal(after.p.pitch,a.p.pitch);assert.ok(Math.abs(after.L-a.L)<1e-8);assert.ok(Math.abs(pathLength(after)-a.L)<1e-8);assert.ok(after.inlet+after.p.headReserve<=after.p.height);
 for(let i=0;i<2;i++)for(const k of ['column','z','angle','diameter'])assert.ok(Math.abs(after.holes[i][k]-holeOverrides[i][k])<1e-8);
 assert.deepEqual(after.p.foldOffsets,base.foldOffsets);assert.deepEqual(design({...raw,autoFitFolds:true}).foldOffsets,after.foldOffsets);
 const project=readProject(JSON.parse(projectJSON({...raw,autoFitFolds:true},audioDefaults)));assert.equal(project.params.autoFitFolds,true);assert.deepEqual(project.params.holeOverrides,holeOverrides);
});
test('an impossible internal placement is rejected even with automatic fold fitting',()=>{
 assert.throws(()=>design({...base,autoFitFolds:true,holeOverrides:[{column:1,z:50,angle:0}]}),/tone hole/i);
});
function audit(m){const edges=new Map(),vertices=new Set();for(let i=0;i<m.positions.length;i+=9){const pts=Array.from({length:3},(_,j)=>Array.from(m.positions.subarray(i+3*j,i+3*j+3)).join(','));assert.equal(new Set(pts).size,3);for(let j=0;j<3;j++){const a=pts[j],b=pts[(j+1)%3];vertices.add(a);const key=a<b?`${a}|${b}`:`${b}|${a}`;edges.set(key,(edges.get(key)||0)+(a<b?1:4));}}for(const v of edges.values())assert.equal(v,5);return vertices.size-edges.size+m.triangles;}
// Independent ray intersections with the STL triangles. The opening must
// be a single circular aperture: in every angular direction the material
// outside it is present, and the throat is unobstructed. A manifold edge
// count alone cannot detect an inverted or spiked lip.
function drillTriangles(m,q,d){const out=[];for(let i=0;i<m.positions.length;i+=9){const pts=Array.from({length:3},(_,j)=>{const a=i+j*3,x=m.positions[a]-q.x,y=m.positions[a+1]-q.y;return [-x*q.uy+y*q.ux,m.positions[a+2]-q.z,x*q.ux+y*q.uy];});if(pts.some(v=>v[2]>0)&&pts.every(v=>Math.abs(v[0])<q.diameter/2+2&&Math.abs(v[1])<q.diameter/2+2))out.push(pts);}return out;}
function rayHits(tris,x,y){const hits=[];for(const [a,b,c] of tris){const u=b.map((v,i)=>v-a[i]),v=c.map((w,i)=>w-a[i]),det=u[0]*v[1]-u[1]*v[0];if(Math.abs(det)<1e-12)continue;const s=((x-a[0])*v[1]-(y-a[1])*v[0])/det,t=(u[0]*(y-a[1])-u[1]*(x-a[0]))/det;if(s>=-1e-9&&t>=-1e-9&&s+t<=1+1e-9){const z=a[2]+s*u[2]+t*v[2];if(z>0&&!hits.some(h=>Math.abs(h-z)<1e-5))hits.push(z);}}return hits;}
test('drilled STL has an accurate throat, eased lip and no stray apertures in a sampled annulus',()=>{
 const d=design({...defaults,note:'G4',count:1,holeCount:2,height:350}),q=d.holes[0];
 for(const step of [.8,.4,.3]){const m=mesh(d,step),preview=mesh(d,step,{smooth:true});assert.deepEqual(preview.positions,m.positions);assert.equal(audit(m),-4);assert.ok(preview.normals.every(Number.isFinite));let count=0,maxError=0;
  for(let i=0;i<m.positions.length;i+=3){const x=m.positions[i]-q.x,y=m.positions[i+1]-q.y,z=m.positions[i+2]-q.z,t=x*q.ux+y*q.uy,r=Math.hypot(x,y);if(t<0||r<d.p.a+.65||r>d.p.outer/2-.65||Math.abs(z)>q.diameter/2+.5)continue;
   const err=Math.abs(Math.hypot(x-t*q.ux,y-t*q.uy,z)-q.diameter/2);if(err<1){count++;maxError=Math.max(maxError,err);}}
  assert.ok(count>40);assert.ok(maxError<.003,`cutter throat radius error ${maxError}`);
  const tris=drillTriangles(m,q,d),r=q.diameter/2;
  for(let i=0;i<120;i++){const a=(i+.371)*Math.PI*2/120;for(const [radius,expected] of [[r-.18,0],[r+.65,2],[r+1,2]]){const hits=rayHits(tris,radius*Math.cos(a),radius*Math.sin(a));assert.equal(hits.length,expected,`step ${step} angle ${i} radius ${radius}: ${hits}`);}}
  assert.equal(stl(m.positions).byteLength,84+50*m.triangles);
 }
});

test('raised exterior tube allows a safe pinned height above a shorter unrelated fold',()=>{
 const d=design({...base,autoFitFolds:true,foldOffsets:[-12,0,0,0,0,0,0,10,20]});const z=d.top+3;const space=holeIntervals(d,5,{column:17,z,angle:300})[0];assert.ok(space);assert.ok(Math.abs(space.at(space.a).z-z)<1e-8);assert.equal(holeIntervals({...d,p:{...d.p,autoFitFolds:false}},5,{column:17,z,angle:300}).length,0);
});
