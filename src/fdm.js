// Equal-area circular/teardrop sections. Angles are slopes from the horizontal.
// A circular arc is joined tangentially to a pair of roof segments. At the
// ends of a bend the roof vanishes continuously, leaving the round fittings.
export function roofProfile(radius,angle){
 const extra=Math.tan(angle)-angle;
 const r=radius*Math.sqrt(Math.PI/(Math.PI+extra));
 return {r,tip:r/Math.cos(angle),area:Math.PI*radius*radius,perimeter:2*r*(Math.PI+extra)};
}
export function roofAngle(degrees,sine){return Math.atan(Math.tan(degrees*Math.PI/180)*Math.max(0,Math.min(1,sine)));}
export function bendEnvelope(p){return p.fdm?Math.max(p.outer/2,roofProfile(p.a,p.fdmAngle*Math.PI/180).tip+p.wall):p.outer/2;}
// A roof extends mostly vertically. Project the circumscribed normal-plane
// circle and roof tip into XY; the maximum projected tip is bounded by
// a * max_s sqrt((1+tan(angle)^2*s^2)*(1-s^2)), 0 <= s <= 1.
// This is a conservative planar envelope, independent of straight pitch.
export function bendPlanarEnvelope(p){
 if(!p.fdm)return p.outer/2;
 const t=Math.tan(p.fdmAngle*Math.PI/180);
 return p.a*(t>1?(1+t*t)/(2*t):1)+p.wall;
}
// Signed Euclidean distance to the convex profile in its local normal plane.
export function roofDistance(x,y,radius,angle){
 if(angle<1e-8)return Math.sqrt(x*x+y*y)-radius;
 return roofDistanceAtSlope(x,y,radius,Math.tan(angle),angle);
}
// For a swept bend the local slope is already known. Avoid converting it
// to an angle and back, and recover the unit roof normal from that slope.
export function roofDistanceAtSlope(x,y,radius,t,angle=Math.atan(t)){
 if(t<1e-8)return Math.sqrt(x*x+y*y)-radius;
 const extra=t-angle;
 const r=radius*Math.sqrt(Math.PI/(Math.PI+extra));
 const length=Math.sqrt(1+t*t),tip=r*length;
 if(x<0)x=-x;
 if(y*t<=x)return Math.sqrt(x*x+y*y)-r;
 const dy=y-tip;
 if(x<dy*t)return Math.sqrt(x*x+dy*dy);
 return (x*t+y)/length-r;
}
// Integral of the extra wetted perimeter, expressed as equivalent additional
// millimetres of round duct. Midpoint quadrature is sufficient for loss estimates.
export function bendExtraLength(p,part=1){
 if(!p.fdm||part<=0)return 0;part=Math.min(1,part);
 const count=64,step=Math.PI*part/count;let sum=0;
 for(let i=0;i<count;i++){const angle=roofAngle(p.fdmAngle,Math.sin((i+.5)*step));sum+=roofProfile(p.a,angle).perimeter/(2*Math.PI*p.a)-1;}
 return sum*step*p.R;
}
export function shapedPathExtra(d,{drone=false,path=d.L}={}){
 if(!d.p.fdm)return 0;
 const n=drone?d.drone.n:d.n,segments=drone?d.segments.slice(2*d.n-1):d.segments.slice(0,2*n-1);let cursor=0,extra=0;
 for(const s of segments){const len=s.kind==='turn'?Math.PI*d.p.R:Math.abs(s.z1-s.z0);if(s.kind==='turn')extra+=bendExtraLength(d.p,(path-cursor)/len);cursor+=len;if(cursor>=path)break;}
 return extra;
}
// A small permanent exterior gusset reshapes the underside of an upper U
// into a pointed arch in its central plane. Blend it out across the width
// so it does not produce a separate fin. The bore is subtracted afterwards.
// This reduces, but does not eliminate, external overhangs.
export function upperArchSupport(u,v,w,R,ro){
 const half=ro*.65;
 if(w<0||v>=half||v<=-half)return Infinity;
 const opening=R-Math.sqrt(ro*ro-v*v);
 const round=Math.sqrt(Math.max(0,opening*opening-u*u));
 const pointed=Math.max(0,opening-(u<0?-u:u));
 const vh=v/half,t=1-vh*vh,blend=t*t;
 const roof=round+(pointed-round)*blend;
 const av=v<0?-v:v;
 return Math.max(av-half,Math.sqrt(u*u+w*w)-opening-.1,roof-w,-w);
}
