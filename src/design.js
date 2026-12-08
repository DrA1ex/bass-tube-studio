import {t, formatNumber} from './i18n.js';
import {
 whistleDefaults, whistleLimits, whistleEnabled, validateWhistle, whistleSpec,
 whistleEndCorrection, whistleLengthAt, whistleModes, whistleResponse
} from './whistle.js';
import {bendEnvelope,bendPlanarEnvelope} from './fdm.js';
import {readAcousticReturns} from './acoustic-returns.js';
import {sliderTuning,sliderModes,returnSliderEnabled,returnSliderPlan,returnSliderStations,tuneReturnSlider} from './slider.js';
import {planHoles,scales,holeAccess,fitFoldOffsets,refineFingerings,handErgonomics,tuningError,tuningTolerance,HolePlacementError} from './holes.js';
import {analyzePhysicalImpedance,boreTransfer} from './physical-audio.js';
import {squareColumns,packing,hull,hullDistance,denseColumns,footprintArea,triangularCells,tubeJoins} from './layout.js';
import {columnBounds,droneInletSpacing,placeDrone} from './drone-layout.js';
// Algorithms adapted from Bass_Tube_Generator (MIT), see LICENSE.
export const defaults = Object.freeze({...whistleDefaults,mode:'note',note:'C2',length:1306,outer:19.5,wall:2,extrusionWidth:0.4,module:19.63,seat:0,seatLength:8,transition:0,radius:0,gap:-1,layout:'dense',fillGaps:true,foldOffsets:Object.freeze([]),autoFitFolds:false,symmetric:false,placementResolved:false,resolvedCount:0,legacyStoppedWhistleLayout:'',fingerClearance:7,holeSide:-1,handSpan:100,autoHoleDiameter:false,holeOverrides:Object.freeze([]),floor:3,headReserve:35,width:150,depth:150,height:250,count:0,countFromFold:false,headCorrection:0,bendCorrection:0,endCorrection:0.6,speed:343,a4:440,holeCount:0,holeDiameter:8,scale:'major',customSteps:Object.freeze([2,4,5,7]),droneNote:'',droneLayout:'side',sliderKind:'end',sliderSteps:0,sliderPairs:0,sliderClearance:.3,fdm:false,fdmAngle:45,headChamberGap:3.5,headChamberHeight:16,headBlowLength:24,headBlowAngle:40,headSocketClearance:0.15,headMembraneClearance:0.45,headCapHeight:11});
export const foldOffsetLimit=350;
export const limits={...whistleLimits,length:[40,6000],outer:[10,60],wall:[0.2,8],extrusionWidth:[0.15,1.2],module:[10,60],seat:[0,59],seatLength:[4,40],transition:[0,100],radius:[0,60],gap:[-6,8],fingerClearance:[4,12],holeSide:[-1,359],handSpan:[25,250],floor:[0.8,15],headReserve:[0,80],width:[30,350],depth:[30,350],height:[40,400],count:[0,37],resolvedCount:[0,37],headCorrection:[-30,100],bendCorrection:[-3,3],endCorrection:[0,1.5],speed:[320,365],a4:[415,466],holeCount:[0,8],holeDiameter:[2.5,14],sliderSteps:[0,12],sliderPairs:[0,18],sliderClearance:[.3,1.5],fdmAngle:[45,60],headChamberGap:[2,8],headChamberHeight:[10,30],headBlowLength:[14,42],headBlowAngle:[0,60],headSocketClearance:[0,0.6],headMembraneClearance:[0.15,1.2],headCapHeight:[6,18]};
export function noteFrequency(note,a4=440){if(typeof note!=='string'||!Number.isFinite(a4)||a4<=0)throw Error(t("Invalid note or A4 frequency."));const m=/^([A-Ga-g])([#b♯♭]?)(-?\d+)$/.exec(note.trim());if(!m)throw Error(t("Enter a note with its octave, such as C2 or F#2."));const n=12*(Number(m[3])+1)+({C:0,D:2,E:4,F:5,G:7,A:9,B:11}[m[1].toUpperCase()])+({'#':1,'♯':1,b:-1,'♭':-1}[m[2]]||0);const f=a4*2**((n-69)/12);if(f<15||f>2500)throw Error(t("Supported frequencies range from 15 to 2500 Hz."));return f;}
export function noteName(f,a4=440){let m=69+12*Math.log2(f/a4),n=Math.round(m);return {note:['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][((n%12)+12)%12]+(Math.floor(n/12)-1),cents:100*(m-n)};}
export const tonicOctaveLimit = holeCount => holeCount >= 6 ? 3 : Infinity;

export class TonicRangeError extends Error {
 constructor(p) {
  const octave = tonicOctaveLimit(p.holeCount);
  const action = p.mode === 'length' ? t("Increase the air-path length") : t("Lower the tonic");
  super(t("With 6 or more tone holes, the tonic must be B{octave} or lower. {action} or use no more than 5 tone holes.", {octave, action}));
 }
}

class LayoutFitError extends Error {
 constructor(fixedCount, height) {
  const mm = value => formatNumber(value, {maximumFractionDigits: 2});
  const layout = fixedCount === 1 ? t("One straight tube") : t("This layout");
  super(height
   ? t("{layout} requires {required} mm on Z, including a {reserve} mm head allowance. The printer height is {available} mm.", {layout,
    required: mm(Math.ceil(height.requiredHeight * 100) / 100), reserve: mm(height.headReserve), available: mm(height.availableHeight)})
   : t("No layout fits the printer dimensions. Increase the print volume or change the note, diameter, or straight tube count."));
  this.height = height;
 }
}

function tonicRangeExceeded(p, frequency) {
 const octave = tonicOctaveLimit(p.holeCount);
 // Length-mode tonics are rounded to the nearest semitone, as in noteName().
 return octave !== Infinity && frequency >= noteFrequency(`B${octave}`, p.a4) * 2 ** (1 / 24);
}

function sliderPacking(p, a, turnOuter, turnPlanar) {
 const latticeSeparation = p.layout === 'square' ? 1 : Math.sqrt(3) / 2;
 const outletRelief = p.outer / 2 + 1;
 // Preserve round sockets and full bore walls, including where a through
 // relief for the fixed outlet borders a moving return on the triangular grid.
 const minPitch = Math.max(2 * turnPlanar + 0.5, outletRelief + turnPlanar + 0.25) / latticeSeparation;
 const pack = packing({...p, a, radius: Math.max(p.radius, minPitch / 2, turnOuter + 0.25)}, turnOuter);
 return {...pack, denseTrim: false};
}

function returnSliderBodyPrintRadius(p) {
 const plinthRadius = p.outer / 2 + 0.05;
 if (!p.fdm) return plinthRadius;
 // Only upper roofs can project past their straight endpoints. With t =
 // sin²(turn angle), their outward tip projects at most
 // sqrt(1 - t) * (R + a * sqrt(1 + tan²(roof angle) * t)). Bounding each
 // square root by its tangent at t = 0 leaves a concave quadratic.
 const tangent = Math.tan(p.fdmAngle * Math.PI / 180) ** 2;
 const rise = Math.max(0, p.a * (tangent - 1) - p.R);
 const extra = rise ** 2 / (8 * p.a * tangent);
 return Math.max(plinthRadius, p.outer / 2 + extra);
}

function resolvedHolePins(p) {
 return p.placementResolved && p.holeCount > 0 && p.holeOverrides.length === p.holeCount
  && p.holeOverrides.every(o => o.column && o.z !== undefined && o.angle !== undefined && o.diameter !== undefined);
}

const stoppedWhistleLayoutKeys = [
 'mode', 'speed', 'a4', 'count', 'resolvedCount', 'layout', 'fillGaps', 'symmetric', 'outer', 'wall',
 'extrusionWidth', 'module', 'seat', 'seatLength', 'transition', 'radius', 'gap', 'floor', 'headReserve',
 'width', 'depth', 'height', 'fdm', 'fdmAngle', 'scale', 'holeDiameter', 'whistleHead', 'whistleFlue',
 'whistleWidth', 'whistleWindway', 'whistleWindow', 'whistleEdge', 'whistleOffset', 'whistleAzimuth',
 'whistleClearance', 'whistleMouthCorrection'
];

export function stoppedWhistleLayoutKey(p) {
 if (!whistleEnabled(p) || p.termination !== 'stopped' || !resolvedHolePins(p)) return '';
 // Keep the legacy calculation at the saved acoustic positions and dimensions.
 // Rotating a bore opening around its tube leaves that pitch calculation intact.
 return JSON.stringify([
  ...stoppedWhistleLayoutKeys.map(key => p[key]), p.mode === 'length' ? p.length : p.note,
  p.scale === 'custom' ? p.customSteps : [], p.symmetric ? [] : p.foldOffsets,
  p.holeOverrides.map(({column, z, diameter}) => [column, z, diameter])
 ]);
}

export function normalize(raw={}){const p={...defaults,...raw};
 if (typeof p.legacyStoppedWhistleLayout !== 'string') throw Error(t("Invalid saved whistle layout data."));
 if (!['side', 'interleaved'].includes(p.droneLayout)) throw Error(t("Unknown drone layout."));
 if(!['dense','square','hex','legacy'].includes(p.layout))throw Error(t("Unknown layout."));if(!Array.isArray(p.holeOverrides)||p.holeOverrides.length>8||p.holeOverrides.some(o=>!o||typeof o!=='object'||Array.isArray(o)||Object.entries(o).some(([k,v])=>!['column','z','angle','diameter'].includes(k)||!Number.isFinite(v)||(k==='column'&&(!Number.isInteger(v)||v<1||v>37))||(k==='z'&&(v<0||v>400))||(k==='angle'&&(v<0||v>=360))||(k==='diameter'&&(v<limits.holeDiameter[0]||v>limits.holeDiameter[1])))))throw Error(t("Invalid tone hole settings."));if(typeof p.placementResolved!=='boolean'||typeof p.symmetric!=='boolean'||typeof p.autoFitFolds!=='boolean'||typeof p.autoHoleDiameter!=='boolean'||typeof p.fillGaps!=='boolean'||!Array.isArray(p.foldOffsets)||p.foldOffsets.length>18||p.foldOffsets.some(v=>!Number.isFinite(v)||Math.abs(v)>foldOffsetLimit))throw Error(t("Invalid layout settings."));if(typeof p.fdm!=='boolean')throw Error(t("Invalid FDM mode."));if(!['note','length'].includes(p.mode))throw Error(t("Unknown mode."));if(!Number.isInteger(p.sliderSteps))throw Error(t("The slider range must be a whole number of semitones."));if(!['end','u','uu','uauto'].includes(p.sliderKind))throw Error(t("Unknown slider mechanism."));if(!Number.isInteger(p.sliderPairs))throw Error(t("The number of moving bends must be an integer."));if(p.sliderSteps&&(p.holeCount||p.droneNote))throw Error(t("A slider cannot be used with tone holes or a drone."));if(p.sliderSteps&&p.mode!=='note')throw Error(t("Choose tuning by note for a slider."));if(typeof p.droneNote!=='string')throw Error(t("Invalid drone note."));if(p.droneNote)noteFrequency(p.droneNote,p.a4);if(typeof p.note!=='string')throw Error(t("Invalid note."));for(const [k,[a,b]] of Object.entries(limits)){if(typeof p[k]!=='number'||!Number.isFinite(p[k])||p[k]<a||p[k]>b)throw Error(t("The {key} parameter must be between {min} and {max}.", {key: k, min: formatNumber(a), max: formatNumber(b)}));}if(!Number.isInteger(p.holeCount)||!(p.scale==='custom'||Object.hasOwn(scales,p.scale)))throw Error(t("Invalid tone hole count or scale."));if(!Array.isArray(p.customSteps)||p.customSteps.length>8||p.customSteps.some((v,i,a)=>!Number.isInteger(v)||v<1||v>24||(i>0&&v<=a[i-1])))throw Error(t("Choose up to eight distinct ascending notes within two octaves."));if(p.scale==='custom'&&p.holeCount!==p.customSteps.length)throw Error(t("The tone hole count must match the number of selected notes."));if([p.count,p.resolvedCount].some(n=>!Number.isInteger(n)||n!==0&&n%2!==1))throw Error(t("The straight tube count must be odd or 0 (automatic)."));if(p.symmetric){p.foldOffsets=[];p.autoFitFolds=false;}const seat=p.seat>0&&p.seat<p.module?p.seat:p.module-.13;const a=p.outer/2-p.wall,sa=seat/2-p.wall;if(Math.min(a,sa)<1)throw Error(t("The wall is too thick for the bore."));const transition=Math.abs(p.outer-seat)<1e-8?0:p.transition||Math.abs(p.outer-seat)/2/Math.tan(Math.PI/12);const turnOuter=bendEnvelope({...p,a}),turnPlanar=bendPlanarEnvelope({...p,a}),pack=returnSliderEnabled(p)?sliderPacking(p,a,turnOuter,turnPlanar):packing({...p,a},turnOuter),R=pack.pitch/2;const normalized={...p,...(p.acousticReturns == null ? {} : {acousticReturns: readAcousticReturns(p.acousticReturns)}),...pack,seatResolved:seat,a,sa,turnOuter,turnPlanar,transitionResolved:transition,joint:p.seatLength+transition,R,floorResolved:Math.max(p.floor,0.8)};
 validateWhistle(normalized);
 if (!whistleEnabled(normalized)) {
  delete normalized.whistle;
  delete normalized.stopThickness;
  return normalized;
 }
 const estimate = p.mode === 'note' ? noteFrequency(p.note, p.a4)
  : p.speed * 1000 / ((p.termination === 'stopped' ? 4 : 2) * (p.length + 12.5 + whistleEndCorrection(normalized)));
 const whistle = whistleSpec(normalized, estimate);
 const headWidth = whistle.axial ? 2 * whistle.radius
  : Math.max(whistle.bladeBack + whistle.wall, whistle.socketOR) - Math.min(whistle.inlet, -whistle.socketOR);
 const headDepth = 2 * (whistle.axial ? whistle.radius : whistle.socketOR);
 if (!((headWidth <= p.width && headDepth <= p.depth) || (headDepth <= p.width && headWidth <= p.depth))) {
  throw Error(t("The whistle head does not fit on the print bed. Increase X or Y."));
 }
 const legacyStoppedWhistleLayout = p.legacyStoppedWhistleLayout === stoppedWhistleLayoutKey(p) ? p.legacyStoppedWhistleLayout : '';
 return {...normalized, whistle, legacyStoppedWhistleLayout, stopThickness: p.termination === 'stopped' ? normalized.floorResolved : 0};
}
// Real representation of [[A, iB], [iC,D]].
export function mul([a,b,c,d],[e,f,g,h]){return [a*e-b*g,a*f+b*h,c*e+d*g,d*h-c*f];}
export function cyl(k,L,r){const z=1/(Math.PI*r*r),s=Math.sin(k*L),c=Math.cos(k*L);return [c,z*s,s/z,c];}

const frontCache=new WeakMap();
export function front(p,f){
 let cache=frontCache.get(p);
 if(cache){
  const hit=cache.get(f);
  if(hit)return hit;
 }

 const k=2*Math.PI*f/(p.speed*1000);
 const area0=Math.PI*p.sa*p.sa;
 const len0=p.seatLength+(p.whistle?.neck ?? p.headCorrection);
 const s0=Math.sin(k*len0),c0=Math.cos(k*len0);
 let a=c0,b=s0/area0,c=s0*area0,d=c0;
 if(p.whistle) {
  // The window inertance is a series load ahead of the neck.
  const reactance=k*p.whistleMouthCorrection/area0;
  a-=reactance*c;
  b+=reactance*d;
 }
 const tr=p.transitionResolved;
 if(tr>0){
  const segL=tr/64,dr=(p.a-p.sa)/64;
  const s=Math.sin(k*segL),cs=Math.cos(k*segL);
  for(let i=0;i<64;i++){
   const r=p.sa+dr*(i+0.5),area=Math.PI*r*r;
   const sb=s/area,sc=s*area;
   const na=a*cs-b*sc,nb=a*sb+b*cs,nc=c*cs+d*sc,nd=d*cs-c*sb;
   a=na;b=nb;c=nc;d=nd;
  }
 }

 const result=[a,b,c,d];
 if(!cache){cache=new Map();frontCache.set(p,cache);}
 if(cache.size>=256)cache.clear();
 cache.set(f,result);
 return result;
}

export function lengthAt(p,f,bends){if(p.whistle)return whistleLengthAt(p,f);const k=2*Math.PI*f/(p.speed*1000),[, ,c,d]=front(p,f);const phase=Math.atan2(d,c/(Math.PI*p.a*p.a));if(!(phase>0&&phase<Math.PI))throw Error(t("The socket and head correction are too large for the fundamental resonance."));const rest=phase/k-p.endCorrection*p.a-bends*p.bendCorrection;if(rest<=0||k*p.joint>=Math.PI/2)throw Error(t("The socket is too long for the selected frequency."));return p.joint+rest;}
export function response(p,L,bends,f){
 if(p.whistle)return whistleResponse(p,L,f);
 const k=2*Math.PI*f/(p.speed*1000),[, ,c,d]=front(p,f);
 const len=L-p.joint+p.endCorrection*p.a+bends*p.bendCorrection;
 const area=Math.PI*p.a*p.a;
 return d*Math.cos(k*len)-c*Math.sin(k*len)/area;
}
export function resonances(p,L,bends,n=8){
 if(p.whistle)return whistleModes(p,L,n);
 const estimate=p.speed*1000/(4*(L+p.headCorrection+p.endCorrection*p.a+bends*p.bendCorrection));
 const roots=[],step=estimate/36;
 let lo=0,vl=response(p,L,bends,0);
 for(let hi=step;hi<estimate*(n*3+4)&&roots.length<n;hi+=step){
  const vh=response(p,L,bends,hi);
  if(vh*vl<=0){
   let a=lo,b=hi,va=vl,vb=vh,side=0;
   for(let j=0;j<24;j++){
    let m=(vb!==va)?(a*vb-b*va)/(vb-va):(a+b)*0.5;
    if(!(m>a&&m<b)||j%4===3)m=(a+b)*0.5;
    const vm=response(p,L,bends,m);
    if(Math.abs(vm)<1e-13||Math.abs(b-a)<=1e-9*Math.max(1,m)){a=b=m;break;}
    if(vm*va>0){a=m;va=vm;if(side===1)vb*=0.5;side=1;}
    else{b=m;vb=vm;if(side===-1)va*=0.5;side=-1;}
   }
   roots.push((a+b)*0.5);
  }
  lo=hi;vl=vh;
 }
 return roots;
}
export function columns(n,pitch){const dirs=[[1,0],[1,-1],[0,-1],[-1,0],[-1,1],[0,1]],path=[[0,0]];for(let r=1;path.length<n;r++){let q=-r,t=r,ring=[];for(const [dq,dt] of dirs)for(let j=0;j<r;j++){ring.push([q,t]);q+=dq;t+=dt;}const [a,b]=path.at(-1),i=ring.findIndex(([x,y])=>Math.max(Math.abs(x-a),Math.abs(y-b),Math.abs(x-a+y-b))===1);path.push(...ring.slice(i),...ring.slice(0,i));}return path.slice(0,n).map(([q,r])=>[pitch*(q+r/2),pitch*r*Math.sqrt(3)/2]);}
// One geometry owner for complete plans and lightweight ergonomic drafts.
export function straightDimensions({p,L,n,slider},offsets){
 const plug=p.stopThickness||0;
 const bottom=n===1?plug:returnBottom(p),rise=n===1?0:p.R+p.turnOuter+p.joint+Math.max(0,...offsets);
 const movingTail = slider?.legs ? slider.q * (bottom - slider.z) : 0;
 const regular=n===1?L:(L-(n-1)*Math.PI*p.R-bottom+plug-rise-movingTail-2*offsets.reduce((a,b)=>a+b,0))/n;
 const top=bottom+regular,upperZ=offsets.map(v=>top+v);return {bottom,rise,regular,upperZ,lowestTop:Math.min(top,...upperZ),inlet:top+rise};
}

function returnBottom(p) {
 return p.floorResolved + p.R + Math.max(p.a, p.turnOuter - p.wall);
}

// Cache column-only topological data across fold-offset iterations.
const colLayoutCache=new WeakMap();
function cachedColLayout(cols,n,p){
 const key=`${n}|${p.outer}|${p.pitch}|${p.actualGap}|${p.layout}|${p.fillGaps}|${p.joinRadius}`;
 let entry=colLayoutCache.get(cols);
 if(entry&&entry.key===key)return entry;
 const denseCore=p.layout==='dense'&&n>2&&p.actualGap<-.1;
 const bundleHulls=n>2&&p.actualGap<-.1?(p.fillGaps?[hull(cols)]:denseCore?triangularCells(cols,p.pitch):[]):[];
 const joinTemplate=tubeJoins(cols,p.pitch,p.joinRadius,0,0);
 const joinEdges=joinTemplate.length?joinTemplate[0].edges:null;
 entry={key,footprint:footprintArea(cols,p.outer/2+.05),bundleHulls,joinEdges};
 colLayoutCache.set(cols,entry);
 return entry;
}

function routeSegments(p,n,cols,{bottom,upperZ,inlet},slider){
 const firstMoving = slider?.legs?.[0] ?? n;
 const segments=[];
 for(let i=0;i<n;i++){
  const [x,y]=cols[i],moving=i>=firstMoving&&i<n-1,lower=moving?slider.z:bottom;
  const z0=i===0?inlet:i%2?lower:upperZ[i/2-1],z1=i===n-1?(p.stopThickness||0):i%2?upperZ[(i-1)/2]:lower;
  segments.push({kind:'line',x,y,z0,z1,first:i===0,...(i===n-1&&p.stopThickness?{stopped:true}:{})});
  if(i<n-1){
   const [xx,yy]=cols[i+1];
   segments.push({kind:'turn',x:(x+xx)/2,y:(y+yy)/2,z:z1,ux:(xx-x)/(2*p.R),uy:(yy-y)/(2*p.R),sign:i%2?1:-1,
    ...(moving && i%2===0 ? {moving: true} : {})});
  }
 }
 return segments;
}

function bindReturnGeometry(p,n,cols,segments,slider){
 const stations = returnSliderStations(segments,p,slider);
 const movingIndices = new Set(slider.legs);
 const bodySegments = segments.flatMap((seg,i) => {
  if(seg.moving) return [];
  const column = i / 2;
  if(seg.kind==='line' && movingIndices.has(column)) {
   return [column % 2 ? {...seg,z0:0} : {...seg,z1:0}];
  }
  return [seg];
 });
 const clearance = p.outer / 2 + 1;
 const [outletX,outletY] = cols[n - 1];
 const movingColumns = slider.legs.map(i=>cols[i]);
 // The roof apices of lower returns face the inside of the semicircle.
 // In XY the cylindrical endpoints and their plinth bound the whole piece.
 const r = p.outer / 2 + 0.05;
 const movingHeight = slider.baseHeight + slider.tenon;
 const printBounds = [
  Math.min(...movingColumns.map(c=>c[0])) - r, Math.max(...movingColumns.map(c=>c[0])) + r,
  Math.min(...movingColumns.map(c=>c[1])) - r, Math.max(...movingColumns.map(c=>c[1])) + r,
  0, movingHeight
 ];
 const shift = slider.shoulderZ - slider.baseHeight;
 const assembledBounds = [...printBounds.slice(0,4),shift,movingHeight+shift];
 return {bodySegments,slider:{...slider,returns:stations,printBounds,assembledBounds,
   outletRelief:{x:outletX,y:outletY,radius:clearance}}};
}

const endSocketMargin = 2;
const endSocketPitch = p => (2*p.a+p.wall)/(Math.sqrt(3)/2);

function endSocketConflicts(p,cols,segments,slider) {
 if (!slider || slider.kind !== 'end' || !p.denseTrim || p.pitch >= endSocketPitch(p)-1e-8) return false;
 const outlet = cols.at(-1), reach = slider.tenon + p.a + p.wall;
 for (let i=0;i<cols.length-2;i++) {
  const turn = segments[2*i+1];
  const lowestAxis = turn.z - (turn.sign < 0 ? p.R : 0);
  // Dense FDM also partitions by round bore distance. A neighboring return
  // within the socket sweep can trim that vertical cylinder along the chord.
  if (lowestAxis < reach && hullDistance([cols[i],cols[i+1]],...outlet) < 2*p.a+p.wall-1e-8) return true;
 }
 return false;
}

function endSocketLength(p, n, {inlet,upperZ}) {
 return n === 1 ? inlet - p.joint : upperZ.at(-1);
}

function sliderSocketsFit(p, slider, n, dimensions) {
 const {inlet,upperZ} = dimensions;
 if (slider.legs) {
  const requiredZ = slider.tenon + slider.shoulderZ + Math.max(p.wall, 2);
  return slider.legs.every(i => (i === 0 ? inlet - p.joint : upperZ[Math.floor((i - 1) / 2)]) >= requiredZ);
 }
 return endSocketLength(p,n,dimensions) >= slider.tenon + endSocketMargin;
}

function longerEndSocket(p,L,n,slider,offsets) {
 if (n <= 3) return null;
 const dimensions = straightDimensions({p,L,n,slider},offsets);
 const shortfall = slider.tenon + endSocketMargin - endSocketLength(p,n,dimensions);
 if (shortfall <= 0) return null;
 // The last return lengthens two legs and raises the inlet above it.
 // straightDimensions distributes those three changes across all n legs.
 const raised = Math.ceil(10*(offsets.at(-1) + shortfall*n/(n-3)))/10;
 if (raised > foldOffsetLimit) return null;
 return [...offsets.slice(0,-1),raised];
}

const fitsPrintXY = (p, width, depth) => width <= p.width + 1e-8 && depth <= p.depth + 1e-8;
const headExtent = p => Math.max(p.headReserve, p.whistle?.top || 0);
const fixed1 = value => formatNumber(value, {minimumFractionDigits: 1, maximumFractionDigits: 1});

export function geometryFor({p,L,n,cols,bounds,w,d,slider},offsets,{allowEndSocketConflict=false}={}){
 const dimensions=straightDimensions({p,L,n,slider},offsets);
 const {bottom,rise,regular,upperZ,lowestTop,inlet}=dimensions;
 if(regular<1||regular+rise<p.joint||offsets.some(v=>regular+v<2))return null;
 if(slider&&!sliderSocketsFit(p,slider,n,dimensions))return null;
 if(!fitsPrintXY(p,w,d)||inlet+headExtent(p)>p.height)return null;

 const segments=routeSegments(p,n,cols,dimensions,slider);
 if (!allowEndSocketConflict && endSocketConflicts(p,cols,segments,slider)) return null;

 const {footprint,bundleHulls,joinEdges}=cachedColLayout(cols,n,p);
 const bundles=bundleHulls.length?bundleHulls.map(h=>({hull:h,z0:bottom,z1:lowestTop})):[];
 const joins=joinEdges?[{edges:joinEdges,radius:p.joinRadius,z0:bottom,z1:lowestTop}]:[];
 const moving = slider?.legs ? bindReturnGeometry(p,n,cols,segments,slider) : {};
 if (moving.slider) {
  const [x0,x1,y0,y1,z0,z1] = moving.slider.printBounds;
  if (!fitsPrintXY(p,x1-x0,y1-y0) || z1-z0 > p.height) return null;
 }
 return {p,L,n,bottom,top:lowestTop,upperZ,inlet,cols,bounds,w,d,foldOffsets:offsets,footprint,segments,slider,bundles,joins,...moving};
}

function tuneSlideLayout(p,target,n,cols,offsets){
 const slider=returnSliderPlan(p,n);
 const baseline=straightDimensions({p,L:0,n,slider},offsets);
 const L=-n*baseline.regular;
 const dimensions=straightDimensions({p,L,n,slider},offsets);
 const path=routeSegments(p,n,cols,dimensions,slider);
 const returns=returnSliderStations(path,p,slider);
 const topAtBed=p.height-p.headReserve;
 const lowestSocketTop=Math.min(...slider.legs.map(i=>i===0?dimensions.inlet-p.joint:dimensions.upperZ[Math.floor((i-1)/2)]));
 const maxTravel=topAtBed-dimensions.inlet+lowestSocketTop-Math.max(p.wall,2)-slider.overlap;
 return tuneReturnSlider(p,target,n,slider,{L,returns},maxTravel);
}

function fitHandPlan(geometry, makeGeometry) {
 let best, lastError;
 for (const fitHand of [false, true]) {
  try {
   const seed = planHoles(geometry, {fullModes: false, fitHand});
   const candidate = refineFingerings(geometry, seed, makeGeometry, {fitHand: true});
   const error = tuningError({...candidate.geometry, ...candidate.result});
   const hand = handErgonomics(candidate.geometry, candidate.result.holes);
   const score = error <= tuningTolerance ? hand.penalty + hand.span * 0.02 + error * 0.05 : Infinity;
   if (!best || score < best.score) best = {...candidate, score};
  } catch (e) { lastError = e; }
 }
 if (!best) throw lastError;
 return best;
}

function stoppedWhistleResponse(geometry, result) {
 const d = {...geometry, ...result};
 let peaks = 0, weakest = Infinity;
 for (const {open, frequency} of result.fingerings.slice(1)) {
  const {fundamental, model, soundingFrequency} = analyzePhysicalImpedance(d, [frequency], {fingering: open, points: 0});
  const [zr, zi, rr, ri] = boreTransfer(model, soundingFrequency);
  if (fundamental) peaks++;
  weakest = Math.min(weakest, model.inletZ0 * Math.hypot(rr, ri) / Math.hypot(zr, zi));
 }
 return {peaks, weakest};
}

function fitStoppedWhistleHoles(geometry, initial, makeGeometry) {
 const {p} = geometry;
 if (!p.whistle || p.termination !== 'stopped' || !p.autoHoleDiameter || !p.holeCount
  || p.holeDiameter !== defaults.holeDiameter || p.placementResolved || p.holeOverrides.some(o => Object.keys(o).length)) {
  return {geometry, result: initial};
 }

 let best = {geometry, result: initial};
 const fits = (g, result) => result.handSpan <= p.handSpan && tuningError({...g, ...result}) <= tuningTolerance;
 let response = initial && fits(geometry, initial) ? stoppedWhistleResponse(geometry, initial) : null;
 // A large vent can hit the lossless target while damping the window mode.
 // Try small diameters along the same route, always using the normal fit checks.
 const min = limits.holeDiameter[0];
 const trials = [3, 3.5, 4, min].map(diameter => Array(p.holeCount).fill(diameter));
 // Keep the middle vents small so they load the upper fingerings less.
 if (p.holeCount >= 3) trials.push([3.5, ...Array(p.holeCount - 2).fill(min), 3.25]);
 for (const trialDiameters of trials) {
  let result, trialGeometry = geometry;
  try {
   result = planHoles(geometry, {trialDiameters});
   if (tuningError({...geometry, ...result}) > tuningTolerance && (p.autoFitFolds || p.symmetric)) {
    const fixedDiameters = {...geometry, p: {...p, autoHoleDiameter: false}};
    const tuned = refineFingerings(fixedDiameters, result, makeGeometry);
    trialGeometry = tuned.geometry;
    result = tuned.result;
   }
  } catch {
   continue;
  }
  if (!fits(trialGeometry, result)) continue;
  const next = stoppedWhistleResponse(trialGeometry, result);
  if (!response || (next.peaks >= response.peaks && next.weakest > response.weakest)) {
   best = {geometry: {...trialGeometry, p}, result};
   response = next;
  }
 }
 return best;
}

function crosswisePair(p) {
 return p.droneNote && p.droneLayout === 'interleaved' && p.width > p.depth;
}

const quarterTurn = ([x,y]) => [-y,x];

function designSingle(raw, {fitHand = false, endSocketCount = 0} = {}) {
 const p = normalize(raw);
 if (endSocketCount) {
  const pack = packing({...p,radius:Math.max(p.radius,endSocketPitch(p)/2)},p.turnOuter);
  Object.assign(p,pack,{R:pack.pitch/2});
 }
 if (p.holeCount && p.holeDiameter >= 2 * p.a) throw Error(t("The tone hole diameter must be smaller than the bore diameter."));
 const target = p.mode === 'note' ? noteFrequency(p.note, p.a4) : null;
 if (target !== null && tonicRangeExceeded(p, target)) throw new TonicRangeError(p);

 let lastHoleError = null, tonicError = null;
 const moving = returnSliderEnabled(p);
 const endSlider = moving ? null : sliderTuning(p,target,0);
 const autoEndFold = endSlider && !p.symmetric && !p.placementResolved && !p.foldOffsets.length;
 let sliderBodyError, sliderSocketError, closestFootprint, endFoldPlan;
 let heightFit;
 let longestEndSocket = -Infinity;
 let endSocketError;
 const crosswise = crosswisePair(p);
 const fixedCount = endSocketCount || p.count || (p.placementResolved && p.resolvedCount);
 const minCount = moving ? (p.sliderKind==='u' ? 2*(p.sliderPairs||1)+1 : p.sliderKind==='uu' ? 5 : 3) : 1;
 if (fixedCount && fixedCount < minCount) throw Error(t("The selected slide requires at least {count} straight tubes.", {count: minCount}));
 for (let n = minCount; n <= 37; n += 2) {
  if (fixedCount && fixedCount !== n) continue;
  const envelope = n > 1 ? Math.max(p.turnPlanar, p.outer / 2 + .05) : p.outer / 2;
  const printRadius = moving ? returnSliderBodyPrintRadius(p) : envelope;
  const denseRoute = radius => denseColumns(n,p.pitch,columns(n,p.pitch),radius,
   crosswise ? p.depth : p.width,crosswise ? p.width : p.depth,p.seatResolved / 2);
  const route = p.layout === 'square' ? squareColumns(n,p.pitch) : p.layout === 'dense'
   ? denseRoute(envelope) : columns(n,p.pitch);
  let cols = crosswise ? route.map(quarterTurn) : route;
  const rad = cols.map((_,i) => i === 0 ? Math.max(printRadius,p.seatResolved / 2) : printRadius);
  const columnBounds = points => [
   Math.min(...points.map((c,i) => c[0]-rad[i])),Math.max(...points.map((c,i) => c[0]+rad[i])),
   Math.min(...points.map((c,i) => c[1]-rad[i])),Math.max(...points.map((c,i) => c[1]+rad[i]))
  ];
  let bounds = columnBounds(cols);
  let w = bounds[1]-bounds[0], d = bounds[3]-bounds[2];
  if ((moving || endSocketCount) && !fitsPrintXY(p,w,d)) {
   if (p.layout === 'dense' && printRadius < envelope) {
    cols = denseRoute(printRadius);
    bounds = columnBounds(cols);
    w = bounds[1]-bounds[0];
    d = bounds[3]-bounds[2];
   }
   // Keep the printable plinths down and rotate the complete route and the
   // socket axes together. Prefer the original orientation if it already fits.
   if (!fitsPrintXY(p,w,d) && fitsPrintXY(p,d,w)) {
    cols = cols.map(quarterTurn);
    bounds = columnBounds(cols);
    w = bounds[1]-bounds[0];
    d = bounds[3]-bounds[2];
   }
   if (!fitsPrintXY(p,w,d)) {
    const footprint = (width,depth) => ({width,depth,scale:Math.max(width/p.width,depth/p.depth)});
    let nearest = footprint(w,d);
    const rotated = footprint(d,w);
    if (rotated.scale < nearest.scale) nearest = rotated;
    if (!closestFootprint || nearest.scale < closestFootprint.scale) closestFootprint = nearest;
    continue;
   }
  }
  const offsets = Array.from({length: (n - 1) / 2}, (_, i) => p.foldOffsets[i] || 0);
  let L, slider;
  try {
   slider = moving ? tuneSlideLayout(p,target,n,cols,offsets)
    : endSlider && {...endSlider,L:endSlider.L-(n-1)*p.bendCorrection};
   L = slider ? slider.L : target ? lengthAt(p, target, n - 1) : p.length;
  } catch (e) {
   lastHoleError = e;
   continue;
  }
  if (L <= p.joint) continue;
  const layout = {p,L,n,cols,bounds,w,d,slider};
  const makeGeometry = offsets => geometryFor(layout,offsets);
  const nativeGeometry = offsets => geometryFor(layout,offsets,{allowEndSocketConflict:true});
  let candidate = nativeGeometry(offsets);
  let endFold = false;
  if (!candidate && autoEndFold && !endFoldPlan && fitsPrintXY(p,w,d)) {
   const raised = longerEndSocket(p,L,n,slider,offsets);
   if (raised) {
    candidate = nativeGeometry(raised);
    endFold = Boolean(candidate);
   }
  }
  if (candidate && endSocketConflicts(p,cols,candidate.segments,slider)) {
   try {
    const wider = designSingle(raw,{fitHand,endSocketCount:n});
    if (!endFold) return wider;
    endFoldPlan = wider;
   } catch (error) {
    endSocketError ??= error;
   }
   continue;
  }
  if (!candidate) {
   if ((slider || fixedCount) && fitsPrintXY(p,w,d)) {
    const dimensions = straightDimensions({p,L,n,slider},offsets);
    const headReserve = headExtent(p);
    const requiredHeight = dimensions.inlet + headReserve;
    if (!slider) {
     if (requiredHeight > p.height) {
      heightFit = {requiredHeight, availableHeight: p.height, headReserve, bodyHeight: dimensions.inlet};
     }
    } else if (requiredHeight > p.height) {
     sliderBodyError ??= Error(t("The body and head allowance exceed the printer's Z height. Add straight tubes or reduce the allowance."));
    } else if (!sliderSocketsFit(p,slider,n,dimensions)) {
     if (moving) {
      sliderSocketError = Error(t("The straight tubes are too short for the travel and overlap of the moving bends. Reduce the range or increase the number of moving bends."));
     } else {
      longestEndSocket = Math.max(longestEndSocket,endSocketLength(p,n,dimensions));
     }
    } else {
     sliderBodyError ??= Error(t("The straight tubes and bends do not fit. Change the straight tube count or heights."));
    }
   }
   continue;
  }

  const modes = slider ? sliderModes(candidate, 0) : resonances(p, L, n - 1);
  if (!modes.length) continue;
  if (target === null && tonicRangeExceeded(p, modes[0])) {
   tonicError = new TonicRangeError(p);
   continue;
  }

  if (target && Math.abs(1200 * Math.log2(modes[0] / target)) > 0.1) {
   lastHoleError = Error(t("The selected note is not the fundamental resonance of this profile. Reduce the socket length, transition length, or head correction."));
   continue;
  }

  const pitch = {modes, ...noteName(modes[0], p.a4), frequency: modes[0]};
  Object.assign(candidate, pitch);
  try {
   const completePins = resolvedHolePins(p);
   if (p.autoFitFolds && n > 1 && !completePins && p.holeOverrides.some(o => o.column && o.z !== undefined)) {
    candidate = {...fitFoldOffsets(candidate, makeGeometry), ...pitch};
   }

   let result, placementError;
   if (fitHand && p.holeCount && !completePins) {
    const tuned = fitHandPlan(candidate, makeGeometry);
    candidate = tuned.geometry;
    result = tuned.result;
   } else {
    try { result = planHoles(candidate); } catch (e) { placementError = e; }
   }
   if (result && !fitHand && (p.autoFitFolds || p.symmetric) && p.holeCount
    && (!completePins || (p.termination !== 'stopped' && Math.max(...result.fingerings.map(f => Math.abs(f.cents))) > tuningTolerance))) {
    const tuned = refineFingerings(candidate, result, makeGeometry);
    candidate = tuned.geometry;
    result = tuned.result;
   }
   if (!fitHand) {
    const tuned = fitStoppedWhistleHoles(candidate, result, makeGeometry);
    candidate = tuned.geometry;
    result = tuned.result;
   }
   if (!result) throw placementError;

   const closed = result.fingerings[0];
   const plan = {...candidate, ...result, ...(closed ? {modes: closed.modes, frequency: closed.frequency, cents: closed.cents} : {})};
   // Keep the original route of an existing printable project. Try a
   // taller outlet only after the usual layouts have all failed.
   if (!endFold) return plan;
   endFoldPlan = plan;
  } catch (e) {
   lastHoleError = e;
  }
 }

 if (endFoldPlan) return endFoldPlan;
 if (endSocketError) {
  throw Error(t("An adjacent bend obstructs the insert. The straight socket requires a center spacing of at least {pitch} mm. {detail}", {pitch: fixed1(endSocketPitch(p)), detail: endSocketError.message}));
 }
 if (longestEndSocket > -Infinity) {
  const need = fixed1(endSlider.tenon + endSocketMargin);
  const available = fixed1(longestEndSocket);
  const help = p.symmetric ? t("Turn off symmetry to allow the last bend to rise.")
   : t("Change the bend heights, print volume, or range.");
  throw Error(t("The last straight tube is too short. The retracted insert needs {need} mm, with {available} mm available. {help}", {need, available, help}));
 }
 if (sliderSocketError || sliderBodyError || lastHoleError || tonicError) {
  throw sliderSocketError || sliderBodyError || lastHoleError || tonicError;
 }
 if (closestFootprint) {
  const {width,depth} = closestFootprint;
  throw Error(t("The slider body does not fit on the bed in X/Y. The closest layout is {width} × {depth} mm on a {bedWidth} × {bedDepth} mm bed.", {width: fixed1(width), depth: fixed1(depth), bedWidth: formatNumber(p.width), bedDepth: formatNumber(p.depth)}));
 }
 throw new LayoutFitError(fixedCount, heightFit);
}

function interleavedPair(raw, firstMelody, options) {
 const {p} = firstMelody, target = noteFrequency(p.droneNote, p.a4);
 const count = p.count || (p.placementResolved && p.resolvedCount);
 const melodyCounts = count ? [count] : Array.from({length: (39 - firstMelody.n) / 2}, (_, i) => firstMelody.n + i * 2);
 let best = null, blockedByHoles = false;
 for (const n of melodyCounts) {
  if (best && n + 3 > best.count) break;
  let a;
  try { a = n === firstMelody.n ? firstMelody : designSingle({...raw, count: n}, options); }
  catch { continue; }
  const bottom = returnBottom(p), firstLength = a.inlet - bottom;
  const maxPair = firstLength - p.R - p.turnOuter - p.joint;
  const minPair = p.outer + p.wall;
  if (maxPair < minPair - 1e-8 || a.holes.some(h => h.z < bottom + 0.5 + h.diameter / 2 + 2 - 1e-8)) continue;
  for (let k = 3; k <= 37 && (!best || n + k <= best.count); k += 2) {
   let L;
   try { L = lengthAt(p, target, k - 1); }
   catch { continue; }
   const pairHeight = (L - a.inlet) / (k - 1) - Math.PI * p.R;
   if (pairHeight < minPair - 1e-8) break;
   if (pairHeight > maxPair + 1e-8) continue;

   const route = p.layout === 'square' ? squareColumns(k, p.pitch) : columns(k, p.pitch);
   const path = (crosswisePair(p) ? route.map(quarterTurn) : route).reverse();
   const placed = placeDrone(a, path, droneCols => {
    const {bundleHulls} = cachedColLayout(droneCols,k,p);
    const shape = {...a, cols: [...a.cols, ...droneCols], bundles: [...a.bundles, ...bundleHulls.map(h => ({hull:h,drone:true}))],
     drone: {layout: 'interleaved'}};
    const accessible = a.holes.every(h => holeAccess(shape, h, h.angle, h.diameter));
    blockedByHoles ||= !accessible;
    return accessible;
   });
   if (!placed || (best && n + k === best.count && placed.area >= best.area)) continue;

   const modes = resonances(p, L, k - 1);
   if (!modes.length || Math.abs(1200 * Math.log2(modes[0] / target)) > 0.1) continue;
   const droneCols = placed.cols, top = bottom + pairHeight;
   const dimensions = {bottom, upperZ: Array((k - 1) / 2).fill(top), inlet: a.inlet};
   const droneSegments = routeSegments(p, k, droneCols, dimensions);
   const {bundleHulls,joinEdges} = cachedColLayout(droneCols,k,p);
   const cols = [...a.cols, ...droneCols];
   best = {count: n + k, area: placed.area, plan: {
    ...a, cols, bounds: placed.bounds, w: placed.w, d: placed.d, bottom,
    bundles: [...a.bundles, ...bundleHulls.map(h => ({hull:h,z0:bottom,z1:top,drone:true}))],
    joins: [...a.joins, ...(joinEdges ? [{edges:joinEdges,radius:p.joinRadius,z0:bottom,z1:top}] : [])],
    footprint: footprintArea(cols, p.outer / 2 + 0.05),
    segments: [...a.segments, ...droneSegments].map(s => ({...s, voiceInlet:a.inlet})),
    drone: {note:noteName(modes[0],p.a4).note, frequency:modes[0], modes, L, n:k, inlet:a.inlet,
     spacing:droneInletSpacing, layout:'interleaved', clearance:placed.clearance}
   }};
  }
 }
 if (best) return best.plan;
 if (blockedByHoles && p.holeSide < 0 && !p.placementResolved) {
  for (const holeSide of [0, 90, 180, 270]) {
   const next = {...raw, holeSide};
   try {
    const plan = interleavedPair(next, designSingle(next, options), options);
    return {...plan, p: {...plan.p, holeSide: p.holeSide}};
   } catch {}
  }
 }
 throw Error(t("The drone does not fit at the same height with its inlet 48 mm from the melody inlet. Change the drone note, melody tube count, or print volume."));
}

// Keep the rectangular pair layout for projects saved before the 48 mm option.
export function design(raw={}, options){
 if (raw.droneLayout === 'interleaved') {
  const melody = designSingle(raw, options);
  return melody.p.droneNote ? interleavedPair(raw, melody, options) : melody;
 }
 const melody=designSingle(raw, options);if(!melody.p.droneNote)return melody;
 const p=melody.p,droneParams={...raw,placementResolved:false,resolvedCount:0,mode:'note',note:p.droneNote,droneNote:'',holeCount:0,holeOverrides:[],foldOffsets:[],scale:'major',count:0};
 let best=null,lastError=null;const fixed=p.count||p.placementResolved&&p.resolvedCount;const mainCounts=fixed?[fixed]:Array.from({length:19},(_,i)=>i*2+1);
 for(const n of mainCounts){let a;try{a=n===melody.n?melody:designSingle({...raw,count:n}, options);}catch(e){continue;}
 for(let k=1;k<=37;k+=2){let b;try{b=designSingle({...droneParams,count:k});}catch(e){lastError=e;continue;}const base=Math.max(a.bottom,b.bottom,5);if(base+.5>=Math.min(a.inlet-a.p.joint,b.inlet-b.p.joint))continue;
 // Reserve the entire bounding rectangle of each voice; no crossing bores.
 for(const axis of [0,1]){const i=axis*2,j=2-i,gap=Math.max(p.gap,1),delta=a.bounds[i+1]-b.bounds[i]+gap,centerShift=(a.bounds[j]+a.bounds[j+1]-b.bounds[j]-b.bounds[j+1])/2,dx=axis===0?delta:centerShift,dy=axis===1?delta:centerShift;
 const boundB=b.bounds.map((v,index)=>v+(index<2?dx:dy)),bounds=[Math.min(a.bounds[0],boundB[0])-.05,Math.max(a.bounds[1],boundB[1])+.05,Math.min(a.bounds[2],boundB[2])-.05,Math.max(a.bounds[3],boundB[3])+.05],w=bounds[1]-bounds[0],d=bounds[3]-bounds[2];if(w>p.width||d>p.depth)continue;
 if(a.holes.some(h=>h.z-h.diameter/2<=base+.5))continue;
 // Reject a drone that obstructs the radial access of any melody hole.
 const cols=[...a.cols,...b.cols.map(([x,y])=>[x+dx,y+dy])],bundles=[...a.bundles,...b.bundles.map(q=>({...q,hull:q.hull.map(([x,y])=>[x+dx,y+dy])}))];
 if(a.holes.some(h=>!holeAccess({...a,cols,bundles,w,d},h,h.angle,h.diameter)))continue;
 const inlet=Math.max(a.inlet,b.inlet),score=n+k+(w*d/(p.width*p.depth))*.1;if(best&&score>=best.score)continue;
 best={score,design:{...a,bounds,w,d,inlet,bottom:base,bundles,joins:[...a.joins,...b.joins.map(q=>({...q,edges:q.edges.map(edge=>edge.map(([x,y])=>[x+dx,y+dy]))}))],cols,footprint:footprintArea(cols,p.outer/2+.05),segments:[...a.segments.map(s=>({...s,voiceInlet:a.inlet})),...b.segments.map(s=>({...s,x:s.x+dx,y:s.y+dy,voiceInlet:b.inlet}))],drone:{note:b.note,frequency:b.frequency,modes:b.modes,L:b.L,n:b.n,inlet:b.inlet,spacing:Math.hypot(dx,dy)}}};
 }if(best&&n+k>best.score+2)break;}
 if(best&&n+1>best.score)break;}
 if(!best)throw Error(t("The melody and drone cannot share a base with adequate clearance. Increase the print volume or change the drone note or layout settings."));return best.design;
}

export function diagnoseFixedLayout(raw, error) {
 const fixedCount = raw.count || (raw.placementResolved && raw.resolvedCount);
 if (!fixedCount || raw.sliderSteps || raw.droneNote) return;
 if (!(error instanceof HolePlacementError || error instanceof LayoutFitError)) return;

 const diagnostic = {fixedCount, alternative: null};
 if (error instanceof HolePlacementError) diagnostic.hole = error.hole;
 if (error instanceof LayoutFitError && error.height) diagnostic.height = error.height;
 const patch = {count: 0, placementResolved: false, resolvedCount: 0, countFromFold: false};
 let candidate;
 try {
  candidate = design({...raw, ...patch});
 } catch {
  return diagnostic;
 }
 if (candidate.n === fixedCount || tuningError(candidate) > tuningTolerance) return diagnostic;

 // A shorter route can omit folds, and fitting can move a constrained
 // coordinate. Offer the candidate only if its geometry honors those values.
 const keepsFolds = (raw.foldOffsets ?? []).every((offset, i) =>
  offset === 0 || Math.abs(offset - candidate.foldOffsets[i]) < 1e-6);
 const keepsPins = (raw.holeOverrides ?? []).slice(0, candidate.holes.length).every((pin, i) =>
  Object.entries(pin).every(([key, value]) => Math.abs(value - candidate.holes[i][key]) < 1e-6));
 if (keepsFolds && keepsPins) {
  diagnostic.alternative = {count: candidate.n, length: candidate.L, patch, design: candidate};
 }
 return diagnostic;
}
