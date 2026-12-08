// A square spiral has no crossing edges. Nonincident lattice edges and
// columns are at least one pitch apart, even where U-bends share a plane.
export function squareColumns(n,pitch){
 const result=[[0,0]];let x=0,y=0,run=1,dir=0;
 const directions=[[1,0],[0,1],[-1,0],[0,-1]];
 while(result.length<n){for(let j=0;j<2&&result.length<n;j++){
  const [dx,dy]=directions[dir++%4];for(let k=0;k<run&&result.length<n;k++){x+=dx;y+=dy;result.push([x*pitch,y*pitch]);}
 }run++;}return result;
}
// Clearance for a round bore: a shared wall is intentional, but never
// merge the acoustic channels. For hexagonal nonincident edges the
// conservative planar clearance is sqrt(3)/2 times the lattice pitch.
export function packing(p,turnOuter){
 const web=p.wall,requested=p.outer+p.gap;
 if(p.layout==='legacy'){
  const pitch=Math.max(2*p.radius,(2*turnOuter+Math.max(p.gap,.5))*2/Math.sqrt(3),2*turnOuter+.02);
  return {pitch,web,actualGap:pitch-p.outer,clearanceLimited:pitch>requested+.001};
 }
 // Dense round bends use a local partition in the mesh instead of
 // enlarging the pitch of every straight. Shaped roofs use the same round
 // centerline partition, not a distance comparison between shaped fields.
 const dense=p.layout==='dense',ratio=p.layout==='hex'?Math.sqrt(3)/2:1;
 const innerEnvelope=dense?p.a:Math.max(p.a,turnOuter-p.wall);
 const safe=Math.max(2*p.radius,(2*innerEnvelope+web)/ratio,2*innerEnvelope+.1);
 // Tangent outer surfaces produce a zero-width joint. At near-zero gaps
 // prefer a printable overlap; if clearance forbids it, separate instead.
 const desired=p.outer+(p.gap<=0?Math.min(-.4,p.gap):Math.max(.4,p.gap));
 let pitch=Math.max(desired,safe);
 if(pitch>p.outer-.4+1e-8&&pitch<p.outer+.4-1e-8)pitch=p.outer+.4;
 // Round a small concave notch at actual overlapping neighbours, not
 // the entire outside of the cluster. This avoids sealed sub-grid slivers.
 const ro=p.outer/2,joinRadius=dense&&pitch< p.outer-.1?Math.min(ro,Math.sqrt(Math.max(0,ro*ro-pitch*pitch/4))+Math.min(.5,p.wall/4)):0;
 const joinExtra=joinRadius?Math.max(0,Math.hypot(pitch-Math.sqrt(Math.max(0,ro*ro-joinRadius*joinRadius)),joinRadius)-ro):0;
 return {pitch,web,actualGap:pitch-p.outer,clearanceLimited:pitch>requested+.001,gapAdjusted:Math.abs(pitch-requested)>.001,denseTrim:dense&&(p.fdm||pitch*Math.sqrt(3)/2<2*innerEnvelope+web-1e-8),joinRadius,joinExtra};
}

// Convex hull of the tube axes. Used for the optional solid interstitial
// core, plinth and the same exterior-access check in the hole planner.
export function hull(points){
 const cross=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
 // Quantize only the sorting keys, not geometry: rotated lattice columns
 // with theoretically identical X must sort together despite roundoff.
 const q=v=>Math.round(v*1e8);
 const s=[...new Map(points.map(p=>[p.map(q).join(','),p])).values()].sort((a,b)=>q(a[0])-q(b[0])||q(a[1])-q(b[1]));
 if(s.length<2)return s;
 const half=points=>{const out=[];for(const p of points){while(out.length>1&&cross(out.at(-2),out.at(-1),p)<=1e-8)out.pop();out.push(p);}return out.slice(0,-1);};
 return [...half(s),...half(s.slice().reverse())];
}
export function hullDistance(h,x,y){
 if(h.length===1)return Math.hypot(x-h[0][0],y-h[0][1]);
 let inside=h.length>2,distSq=Infinity;
 for(let i=0;i<h.length;i++){
  const [a,b]=h[i],[c,d]=h[(i+1)%h.length],u=c-a,v=d-b;
  const denom=u*u+v*v||1,t=Math.max(0,Math.min(1,((x-a)*u+(y-b)*v)/denom));
  const dx=x-a-t*u,dy=y-b-t*v,d2=dx*dx+dy*dy;
  if(d2<distSq)distSq=d2;
  if(u*(y-b)-v*(x-a)<0)inside=false;
 }
 const dist=Math.sqrt(distSq);
 return inside?-dist:dist;
}

// Exact minimum signed distance from ray P(t) = (ox, oy) + t*(ux, uy), t >= tMin,
// to a counter-clockwise convex polygon h. Replaces dense 1 mm ray stepping.
export function rayHullDistance(h,ox,oy,ux,uy,tMin){
 const n=h.length;
 if(n===0)return Infinity;
 if(n===1){
  const dx=h[0][0]-ox,dy=h[0][1]-oy,t=Math.max(tMin,dx*ux+dy*uy);
  return Math.hypot(dx-t*ux,dy-t*uy);
 }

 // Check if ray intersects or starts inside the convex polygon via Cyrus-Beck clipping.
 if(n>2){
  let tEnter=tMin,tExit=Infinity,intersects=true;
  for(let i=0;i<n;i++){
   const [ax,ay]=h[i],[bx,by]=h[(i+1)%n],u=bx-ax,v=by-ay;
   const num=u*(oy-ay)-v*(ox-ax),den=u*uy-v*ux;
   if(Math.abs(den)<1e-12){
    if(num<0){intersects=false;break;}
   }else if(den>0){
    const t=-num/den;if(t>tEnter)tEnter=t;
   }else{
    const t=-num/den;if(t<tExit)tExit=t;
   }
   if(tEnter>tExit){intersects=false;break;}
  }
  if(intersects&&tEnter<=tExit)return 0;
 }

 // Disjoint convex sets: minimum occurs at ray start P(tMin) or a polygon vertex.
 const px=ox+tMin*ux,py=oy+tMin*uy;
 let minSq=Infinity;
 for(let i=0;i<n;i++){
  const [ax,ay]=h[i],[bx,by]=h[(i+1)%n],u=bx-ax,v=by-ay;
  const denom=u*u+v*v||1,s=Math.max(0,Math.min(1,((px-ax)*u+(py-ay)*v)/denom));
  const ex=px-ax-s*u,ey=py-ay-s*v,e2=ex*ex+ey*ey;
  if(e2<minSq)minSq=e2;

  const vx=ax-ox,vy=ay-oy,t=Math.max(tMin,vx*ux+vy*uy);
  const rx=vx-t*ux,ry=vy-t*uy,r2=rx*rx+ry*ry;
  if(r2<minSq)minSq=r2;
 }
 return Math.sqrt(minSq);
}

// Finite triangular-lattice cluster: six neighbours at the requested pitch.
// Compare a ring spiral with a radius-sorted cluster; select by the area of
// the rounded convex envelope, not by a rectangular bounding box alone.
const axialDirs=[[1,0],[0,1],[-1,1],[-1,0],[0,-1],[1,-1]];
const axialXY=([q,r])=>[q+r/2,r*Math.sqrt(3)/2];
const key=([q,r])=>`${q},${r}`;
function radialPath(n){
 const angle=p=>{const [x,y]=axialXY(p);return Math.atan2(y,x);};
 const points=[];for(let q=-4;q<=4;q++)for(let r=-4;r<=4;r++)points.push([q,r]);
 points.sort((a,b)=>(a[0]**2+a[0]*a[1]+a[1]**2)-(b[0]**2+b[0]*b[1]+b[1]**2)||angle(a)-angle(b));
 const chosen=points.slice(0,n),indices=new Map(chosen.map((p,i)=>[key(p),i])),adj=chosen.map(([q,r])=>axialDirs.map(([u,v])=>indices.get(key([q+u,r+v]))).filter(i=>i!==undefined));
 const used=new Uint8Array(n),path=[];let budget=5000;
 function search(i){
  if(--budget<0)return false;used[i]=1;path.push(i);if(path.length===n)return true;
  const degree=j=>adj[j].filter(k=>!used[k]).length;
  const next=adj[i].filter(j=>!used[j]).sort((a,b)=>degree(a)-degree(b)||a-b);
  for(const j of next){if(search(j))return true;if(budget<0)break;}
  path.pop();used[i]=0;return false;
 }
 return search(0)?path.map(i=>axialXY(chosen[i])):null;
}
const radialCache=new Map();
export function footprintArea(cols,r){
 const h=hull(cols);let area=0,perimeter=0;
 for(let i=0;i<h.length;i++){const a=h[i],b=h[(i+1)%h.length];area+=(a[0]*b[1]-a[1]*b[0])/2;perimeter+=Math.hypot(a[0]-b[0],a[1]-b[1]);}
 return Math.abs(area)+perimeter*r+Math.PI*r*r;
}
export function denseColumns(n,pitch,spiral,radius,width,depth,seatRadius=radius){
 if(!radialCache.has(n))radialCache.set(n,radialPath(n));
 const radial=radialCache.get(n),paths=[spiral,...(radial?[radial.map(([x,y])=>[x*pitch,y*pitch])]:[])];
 let best=null;
 for(const path of paths)for(let k=0;k<6;k++){
  const a=k*Math.PI/6,cs=Math.cos(a),sn=Math.sin(a),cols=path.map(([x,y])=>[x*cs-y*sn,x*sn+y*cs]);
  const rs=cols.map((_,i)=>i===0?Math.max(radius,seatRadius):radius);
  const w=Math.max(...cols.map((v,i)=>v[0]+rs[i]))-Math.min(...cols.map((v,i)=>v[0]-rs[i])),d=Math.max(...cols.map((v,i)=>v[1]+rs[i]))-Math.min(...cols.map((v,i)=>v[1]-rs[i]));
  const area=footprintArea(cols,radius),fits=w<=width+1e-8&&d<=depth+1e-8;
  const score=[fits?0:1,area,Math.max(w/width,d/depth),w*d];
  if(!best||score.some((v,i)=>v<best.score[i]-1e-7&&score.slice(0,i).every((x,j)=>Math.abs(x-best.score[j])<=1e-7)))best={cols,score};
 }
 return best.cols;
}

// Group the two incident straight channels of every U-bend. Below the
// split, the upper turns contribute only endpoint caps already contained in
// their straights; above it the same holds for lower turns. A partition
// must never be inserted between the two limbs of an intended U-turn.
export function boreGroups(segments){
 const result=[];let start=0,voice=0;
 while(start<segments.length){
  let end=start+1;while(end<segments.length&&!segments[end].first)end++;
  const turns=segments.slice(start,end).filter(s=>s.kind==='turn'),lower=turns.filter(s=>s.sign<0),upper=turns.filter(s=>s.sign>0);
  const split=lower.length?(lower[0].z+(upper.length?Math.min(...upper.map(s=>s.z)):lower[0].z))/2:Infinity;
  for(let k=start;k<end;k++){const s=segments[k],i=Math.floor((k-start)/2),lo=voice*40+Math.floor(i/2),hi=voice*40+Math.floor((i+1)/2);
   result.push(z=>z<=split?s.kind==='turn'&&s.sign>0?-1:lo:s.kind==='turn'&&s.sign<0?-1:hi);
  }
  start=end;voice++;
 }
 return result;
}
// Signed distance to the locally separated bore. The difference of two
// round distance fields is 2-Lipschitz, so the two clipped interiors are
// at least `wall` apart. Where the original bores already have this web,
// this is exactly the original surface (including the straight sections).
export function partitionDistance(first,second,wall){return Math.max(first,(wall-(second-first))/2);}

// Closed triangular interstices cannot be printed as useful open gaps. Fill
// just those cells when the optional full convex core is disabled.
export function triangularCells(cols,pitch){
 const near=(a,b)=>Math.abs(Math.hypot(a[0]-b[0],a[1]-b[1])-pitch)<1e-6;
 const cells=[];for(let i=0;i<cols.length;i++)for(let j=i+1;j<cols.length;j++)if(near(cols[i],cols[j]))for(let k=j+1;k<cols.length;k++)if(near(cols[i],cols[k])&&near(cols[j],cols[k]))cells.push(hull([cols[i],cols[j],cols[k]]));
 return cells;
}

// All nearest-neighbour joins in the common straight band. The plan is
// shared by preview, STL and the conservative exterior-access calculation.
export function tubeJoins(cols,pitch,radius,z0,z1){
 if(!radius||cols.length<2)return [];
 const edges=[];
 for(let i=0;i<cols.length;i++)for(let j=i+1;j<cols.length;j++)if(Math.abs(Math.hypot(cols[i][0]-cols[j][0],cols[i][1]-cols[j][1])-pitch)<1e-6)edges.push([cols[i],cols[j]]);
 return edges.length?[{edges,radius,z0,z1}]:[];
}
