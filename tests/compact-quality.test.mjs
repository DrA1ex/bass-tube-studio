import {test} from 'node:test';
import assert from 'node:assert/strict';
import {defaults,design,normalize,noteFrequency} from '../src/design.js';
import {squareColumns,hull,partitionDistance,boreGroups} from '../src/layout.js';
import {holeAccess,holeMouth,holeResponse} from '../src/holes.js';
import {mesh,stl} from '../src/mesh.js';
import {readProject,projectJSON,audioDefaults} from '../src/project.js';

const near=(a,b,t=1e-7)=>assert.ok(Math.abs(a-b)<=t,`${a} vs ${b}`);
const c1={...defaults,layout:'square',note:'C1',count:19,holeCount:4};
function pathLength(d){return d.segments.reduce((s,v)=>s+(v.kind==='turn'?Math.PI*d.p.R:Math.abs(v.z1-v.z0)),0);}

test('compact square layout fuses outer walls; larger diameters do not enlarge the requested gap',()=>{
 for(const outer of [19.5,24,30,40]){const p=normalize({...defaults,layout:'square',outer});near(p.actualGap,-1);near(p.pitch,outer-1);assert.ok(p.pitch-2*p.a>=p.wall);}
 const limited=normalize({...defaults,layout:'square',gap:-6});near(limited.pitch-2*limited.a,limited.wall);assert.ok(limited.clearanceLimited);
 const tangent=normalize({...defaults,layout:'square',gap:0});assert.ok(tangent.actualGap<=-.4+1e-8||tangent.actualGap>=.4-1e-8);
 const c=squareColumns(37,18.5);assert.equal(new Set(c.map(v=>v.join(','))).size,37);for(let i=1;i<c.length;i++)near(Math.hypot(c[i][0]-c[i-1][0],c[i][1]-c[i-1][1]),18.5);
 const a=design({...defaults,layout:'square',count:5,height:350}),b=design({...defaults,count:5,height:350,layout:'legacy',gap:1,radius:11});assert.ok(a.w*a.d<b.w*b.d);assert.ok(a.bundles.length);assert.equal(b.bundles.length,0);assert.equal(design({...defaults,layout:'square',fillGaps:false}).bundles.length,0);near(pathLength(a),a.L);near(a.frequency,noteFrequency(a.note));
});
test('C1/19/4 holes are exterior, have a full finger approach, and identify actual columns',()=>{
 const d=design(c1);assert.equal(d.n,19);assert.equal(d.holes.length,4);assert.ok(d.w<100&&d.d<80);
 for(const h of d.holes){assert.deepEqual([h.x,h.y],d.cols[h.column-1]);assert.ok(holeAccess(d,h,h.angle,h.diameter));assert.ok(h.clearance>=d.p.fingerClearance);}
 const [x,y]=d.cols[0];for(let a=0;a<360;a+=5)assert.equal(holeAccess(d,{x,y},a,d.p.holeDiameter),null);
 for(let i=0;i<d.holes.length;i++)for(let j=i+1;j<d.holes.length;j++){let a=holeMouth(d,d.holes[i]),b=holeMouth(d,d.holes[j]);assert.ok(Math.hypot(...a.map((v,k)=>v-b[k]))>=2*d.p.fingerClearance-1e-7);}
 assert.ok(d.fingerings.every(f=>Math.abs(f.cents)<=45));near(pathLength(d),d.L);
});
test('manual column, height and angle are exact; a locked height retunes its diameter',()=>{
 const a=design(c1),h=a.holes[0],override={column:h.column,z:h.z+2,angle:h.angle};const p={...c1,holeOverrides:[override]},d=design(p),v=d.holes[0];
 assert.equal(v.column,override.column);near(v.z,override.z);near(v.angle,override.angle);assert.notEqual(v.diameter,h.diameter);assert.ok(Math.abs(d.fingerings[1].cents)<5);assert.ok(v.manual);
 const fixed=design({...p,holeOverrides:[{...override,diameter:8}]});near(fixed.holes[0].diameter,8);near(fixed.holes[0].z,override.z);
 assert.throws(()=>design({...c1,holeOverrides:[{column:1,z:50,angle:0}]}),/tone hole/i);
 const restored=readProject(JSON.parse(projectJSON(p,audioDefaults)));assert.deepEqual(restored.params.holeOverrides,[override]);
});
test('individual upper-fold adjustments preserve total channel length and pitch',()=>{
 const a=design(c1),d=design({...c1,foldOffsets:[10,-10,5]});near(d.L,a.L);near(pathLength(d),a.L);near(d.upperZ[0]-d.upperZ[1],20);near(d.upperZ[2]-d.upperZ[1],15);assert.ok(d.holes.some((h,i)=>Math.abs(h.z-a.holes[i].z)>1));assert.ok(d.inlet+d.p.headReserve<=d.p.height);
 const regular=design({...defaults,note:'G3'});assert.throws(()=>normalize({...defaults,foldOffsets:[351]}));
 assert.ok(regular.upperZ.length===1);
});
test('ergonomic diameter search never silently ignores a requested reach',()=>{
 const d=design({...c1,autoHoleDiameter:true,holeSide:90,handSpan:65});assert.equal(d.holes.length,4);assert.ok(d.holes.some(h=>h.diameter!==d.p.holeDiameter));assert.ok(d.fingerings.every(f=>Math.abs(f.cents)<=45));assert.ok(d.handSpan<=66||d.holeWarnings.some(w=>w.includes('span')));
});
// Use exact float32 vertex coordinates, not rounded/approximate welding.
function audit(m){
 const ids=new Map(),edges=new Map(),parent=[];let next=0,triangles=0;
 function root(i){while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;}
 function join(a,b){parent[root(a)]=root(b);}
 function vertex(i){const p=m.positions,k=`${p[i]},${p[i+1]},${p[i+2]}`;let id=ids.get(k);if(id===undefined){id=next++;ids.set(k,id);parent[id]=id;}return id;}
 for(let i=0;i<m.positions.length;i+=9){const v=[vertex(i),vertex(i+3),vertex(i+6)];assert.equal(new Set(v).size,3);join(v[0],v[1]);join(v[1],v[2]);const p=m.positions,ax=p[i+3]-p[i],ay=p[i+4]-p[i+1],az=p[i+5]-p[i+2],bx=p[i+6]-p[i],by=p[i+7]-p[i+1],bz=p[i+8]-p[i+2];assert.ok(Math.hypot(ay*bz-az*by,az*bx-ax*bz,ax*by-ay*bx)>0);for(let j=0;j<3;j++){const a=v[j],b=v[(j+1)%3],key=Math.min(a,b)*16777216+Math.max(a,b),old=edges.get(key)||0;edges.set(key,old+(a<b?1:4));}triangles++;}
 for(const v of edges.values())assert.equal(v,5,'Each edge has exactly two opposite incident faces');assert.equal(new Set(parent.map((_,i)=>root(i))).size,1,'One connected boundary, without detached shells or enclosed voids');return next-edges.size+triangles;
}
function rayHits(m,h){
 const p=m.positions,dx=-h.ux,dy=-h.uy,ox=h.x-dx*100,oy=h.y-dy*100,oz=h.z;let count=0;
 for(let i=0;i<p.length;i+=9){const az=p[i+2],bz=p[i+5],cz=p[i+8];if(Math.min(az,bz,cz)>oz||Math.max(az,bz,cz)<oz)continue;
  const ax=p[i],ay=p[i+1],ex=p[i+3]-ax,ey=p[i+4]-ay,ez=bz-az,fx=p[i+6]-ax,fy=p[i+7]-ay,fz=cz-az;
  const vx=dy*fz,vy=-dx*fz,vz=dx*fy-dy*fx,det=ex*vx+ey*vy+ez*vz;if(Math.abs(det)<1e-9)continue;
  const sx=ox-ax,sy=oy-ay,sz=oz-az,u=(sx*vx+sy*vy+sz*vz)/det;if(u<0||u>1)continue;
  const qx=sy*ez-sz*ey,qy=sz*ex-sx*ez,qz=sx*ey-sy*ex,v=(dx*qx+dy*qy)/det;if(v<0||u+v>1)continue;
  const t=(fx*qx+fy*qy+fz*qz)/det;if(t>1e-6&&t<100-1e-6)count++;
 }
 return count;
}
test('actual compact C1 STL has one continuous shell, four open finger holes and no extra handles',()=>{
 const d=design(c1),m=mesh(d,.8);assert.ok(m.triangles<900000);assert.equal(audit(m),-8);for(const h of d.holes)assert.equal(rayHits(m,h),0);assert.ok(m.volume>100000);
});
test('fine STL is closed and more accurate; smooth normals do not change exported geometry',()=>{
 const d=design({...defaults,mode:'length',length:60,count:1}),coarse=mesh(d,1.1),fine=mesh(d,.4),preview=mesh(d,.4,{smooth:true});
 assert.equal(audit(fine),0);assert.deepEqual(preview.positions,fine.positions);assert.equal(preview.normals.length,fine.positions.length);assert.ok(preview.normals.every(Number.isFinite));
 const exact=Math.PI*(d.p.outer**2/4-d.p.a**2)*d.L;assert.ok(Math.abs(fine.volume-exact)<Math.abs(coarse.volume-exact));assert.equal(stl(fine.positions).byteLength,84+fine.triangles*50);
});

test('dense triangular lattice preserves the requested straight pitch and packs full hexagonal rings',()=>{
 for(const outer of [19.5,24,30,40])for(const gap of [-1,-2,-6]){
  const p=normalize({...defaults,layout:'dense',outer,gap});near(p.pitch,Math.max(outer+gap,outer-p.wall));assert.ok(p.pitch-2*p.a>=p.wall-1e-8);
 }
 for(let n=1;n<=37;n+=2){
  const raw={...defaults,mode:'length',length:120*n,count:n,width:350,depth:350,height:350,layout:'dense',gap:-2};const d=design(raw);
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){const dist=Math.hypot(d.cols[i][0]-d.cols[j][0],d.cols[i][1]-d.cols[j][1]);assert.ok(dist>=d.p.pitch-1e-7);if(j===i+1)near(dist,d.p.pitch);}
  near(pathLength(d),d.L);near(d.p.pitch-2*d.p.a,d.p.wall);
  if([7,19,37].includes(n)){const radius=(Math.sqrt(12*n-3)-3)/6;const center=d.cols[0];assert.ok(d.cols.every(q=>Math.hypot(q[0]-center[0],q[1]-center[1])<=radius*d.p.pitch+1e-7));const h=hull(d.cols);assert.equal(h.length,6);const R=d.p.pitch*radius,r=d.p.outer/2+.05;near(d.footprint,3*Math.sqrt(3)/2*R*R+6*R*r+Math.PI*r*r,1e-5);}
 }
 const square=design({...c1}),dense=design({...c1,layout:'dense'}),max=design({...c1,layout:'dense',gap:-2});assert.ok(dense.footprint<square.footprint*.91);assert.ok(max.footprint<square.footprint*.84);near(dense.p.pitch,square.p.pitch);assert.ok(max.holes.every(h=>holeAccess(max,h,h.angle,h.diameter)));
});
test('local bore partition leaves safe surfaces alone and separates neighboring turns',()=>{
 const wall=2;near(partitionDistance(0,3,wall),0);near(partitionDistance(-2,1,wall),-0.5);near(partitionDistance(-1,-1,wall),1);
 // two circular bores that would overlap; sample their bisector and the
 // material strip across it. Each clipped channel retains its center.
 const r=7.75,s=15.15;const f=x=>{const a=Math.abs(x)-r,b=Math.abs(x-s)-r;return partitionDistance(Math.min(a,b),Math.max(a,b),wall);};
 assert.ok(f(0)<0&&f(s)<0);for(let x=s/2-wall/2+.001;x<s/2+wall/2;x+=.01)assert.ok(f(x)>0);
 const d=design({...c1,layout:'dense',gap:-2}),groups=boreGroups(d.segments),low=d.bottom-1,high=d.top+1;
 for(let i=0;i<d.n-1;i++){const j=2*i+1,z=i%2?high:low;assert.equal(groups[j](z),groups[j-1](z));assert.equal(groups[j](z),groups[j+1](z));assert.equal(groups[j](i%2?low:high),-1);}
 const fdm=normalize({...defaults,layout:'dense',fdm:true,gap:-2});assert.equal(fdm.denseTrim,true);near(fdm.pitch,17.5);near(fdm.pitch-2*fdm.a,fdm.wall);
});
test('dense C1 with four holes and adjusted folds exports a closed single-channel mesh',()=>{
 for(const foldOffsets of [[],[5,-5,3]]){const d=design({...c1,layout:'dense',gap:-2,foldOffsets}),m=mesh(d,.8);assert.equal(audit(m),-8);for(const h of d.holes)assert.equal(rayHits(m,h),0);near(pathLength(d),d.L);}
});

test('a folded body with a 0.2 mm wall exports one closed shell', () => {
 const d = design({...defaults, mode: 'length', length: 90, count: 3, outer: 10, module: 10.13, wall: 0.2});
 const m = mesh(d, 0.15);
 assert.equal(audit(m), -4, 'The shell retains the gaps between tubes bridged by the base and bends');
 checkBendPath(d, m);
 near(d.p.outer / 2 - d.p.a, 0.2);
});

test('dense cluster fills closed triangular pockets even without the optional full core',()=>{
 const d=design({...c1,layout:'dense',gap:-2,fillGaps:false});assert.equal(d.bundles.length,24);const m=mesh(d,.8);assert.equal(audit(m),-8);for(const h of d.holes)assert.equal(rayHits(m,h),0);
});

// Independently intersect the exported triangle soup with a horizontal plane.
// This does not read the generator's implicit distance field.
function section(m,z){
 const p=m.positions,segments=[];
 for(let i=0;i<p.length;i+=9){
  const points=[];
  for(let j=0;j<3;j++){const a=i+j*3,b=i+(j+1)%3*3,za=p[a+2],zb=p[b+2];if((za>z)===(zb>z))continue;const t=(z-za)/(zb-za);points.push([p[a]+t*(p[b]-p[a]),p[a+1]+t*(p[b+1]-p[a+1])]);}
  if(points.length===2)segments.push(points);
 }
 return segments;
}
function crossings(segments,x,y,ux=1,uy=0){
 const result=[];
 for(const [a,b] of segments){const ax=a[0]-x,ay=a[1]-y,bx=b[0]-x,by=b[1]-y,av=-ax*uy+ay*ux,bv=-bx*uy+by*ux;
  if((av>0)===(bv>0))continue;const t=av/(av-bv);result.push((ax+(bx-ax)*t)*ux+(ay+(by-ay)*t)*uy);
 }
 return result.sort((a,b)=>a-b).filter((v,i,a)=>i===0||Math.abs(v-a[i-1])>1e-5);
}
function solidAt(segments,x,y){return crossings(segments,x,y).filter(v=>v>1e-5).length%2===1;}
function checkStraightSection(d,m,z){
 const segments=section(m,z);assert.ok(segments.length);
 for(const [x,y] of d.cols)assert.equal(solidAt(segments,x,y),false,'Bore center remains air');
 for(let i=0;i<d.cols.length;i++)for(let j=i+1;j<d.cols.length;j++){
  const [x,y]=d.cols[i],[u,v]=d.cols[j],length=Math.hypot(u-x,v-y);if(Math.abs(length-d.p.pitch)>1e-6)continue;
  const hits=crossings(segments,x,y,(u-x)/length,(v-y)/length).filter(t=>t>1e-4&&t<length-1e-4);
  assert.equal(hits.length,2,'Two bore surfaces with a solid web between them');near(hits[0],d.p.a,.13);near(length-hits[1],d.p.a,.13);assert.ok(hits[1]-hits[0]>=d.p.wall-.13);
  assert.equal(solidAt(segments,(x+u)/2,(y+v)/2),true);
 }
}
function checkBendPath(d,m){
 const cache=new Map();
 for(const s of d.segments.filter(s=>s.kind==='turn'))for(const t of [.22,.5,.78]){
  const a=Math.PI*t,z=s.z+s.sign*d.p.R*Math.sin(a),x=s.x+d.p.R*Math.cos(a)*s.ux,y=s.y+d.p.R*Math.cos(a)*s.uy;
  if(!cache.has(z))cache.set(z,section(m,z));const plane=cache.get(z);
  assert.equal(solidAt(plane,x,y),false,'Open centerline through actual U-bend');
  // Retain a substantial clear core across the turn, not merely a pinhole.
  for(const k of [-.65,.65]){const r=k*d.p.a;assert.equal(solidAt(plane,x-r*s.uy,y+r*s.ux),false,'Open lateral core in bend');}
 }
}
test('C1/19 dense FDM at 45 and 60 degrees preserves real circular sections, walls, turns and four holes',()=>{
 for(const fdmAngle of [45,60]){
  const d=design({...c1,layout:'dense',gap:-2,fdm:true,fdmAngle}),m=mesh(d,.8);
  near(d.p.pitch,17.5);near(d.p.actualGap,-2);assert.equal(d.n,19);assert.equal(d.holes.length,4);assert.ok(d.w<93&&d.d<84);assert.ok(d.bundles.length);assert.equal(audit(m),-8);near(pathLength(d),d.L);assert.ok(Math.abs(1200*Math.log2(d.frequency/noteFrequency('C1')))<1);
  for(const z of [d.bottom+13.123,(d.bottom+d.top)/2+.137,d.top-13.127])checkStraightSection(d,m,z);
  checkBendPath(d,m);for(const h of d.holes)assert.equal(rayHits(m,h),0);
 }
});
test('dense FDM joins prevent isolated outer slivers and preserve compact incomplete clusters',()=>{
 for(const gap of [-1,-2])for(const step of [1.1,.8]){
  const d=design({...defaults,note:'G3',count:3,fdm:true,gap}),m=mesh(d,step);assert.equal(audit(m),0);
 }
 const d=design({...defaults,count:5,height:350,fdm:true,gap:-2}),m=mesh(d,.8);near(d.p.pitch,17.5);assert.equal(audit(m),0);checkStraightSection(d,m,(d.bottom+d.top)/2+.137);checkBendPath(d,m);
});
test('dense FDM diameter and count matrix stays at the requested straight spacing',()=>{
 for(const outer of [19.5,24,30,40])for(const fdmAngle of [45,60]){
  const p=normalize({...defaults,outer,gap:-2,fdm:true,fdmAngle});near(p.pitch,outer-2);near(p.actualGap,-2);near(p.pitch-2*p.a,2);
 }
 for(const count of [1,3,5,7,9,13,19,25,37]){
  const d=design({...defaults,mode:'length',length:120*count,count,fdm:true,gap:-2,width:350,depth:350,height:350});assert.equal(d.n,count);near(pathLength(d),d.L);near(d.p.pitch,17.5);
 }
 const d=design({...c1,layout:'dense',gap:-2,fdm:true,foldOffsets:[5,-5,3]}),m=mesh(d,.8);assert.equal(audit(m),-8);near(pathLength(d),d.L);checkStraightSection(d,m,(d.bottom+d.top)/2+.137);checkBendPath(d,m);for(const h of d.holes)assert.equal(rayHits(m,h),0);
 const wide=design({...defaults,note:'C1',outer:30,count:13,width:200,depth:200,height:350,fdm:true,gap:-2});near(wide.p.pitch,28);const wm=mesh(wide,.8);assert.equal(audit(wm),0);checkStraightSection(wide,wm,(wide.bottom+wide.top)/2+.137);
});
