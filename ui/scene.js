import {createPressure} from './pressure.js'
import * as T from './three.module.min.js'
import {holeMouth} from './core/src/holes.js'
import {sliderMesh} from './core/src/slider.js'
import {t} from './i18n.js'

const V=T.Vector3, rad=Math.PI/180
const vertexShader=`
varying vec3 vNormal;
varying vec3 local;
void main(){
 vNormal=normalMatrix*normal;
 local=(modelMatrix*vec4(position,1.)).xyz;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`
const fragmentShader=`
varying vec3 vNormal;
varying vec3 local;
uniform vec3 ink;
uniform vec4 cut;
uniform float style;
void main(){
 if(dot(local,cut.xyz)>cut.w) discard;
 vec3 n=normalize(vNormal);
 if(!gl_FrontFacing)n=-n;
 float lit=max(0.,dot(n,normalize(vec3(-.43,.83,.47))));
 float side=max(0.,dot(n,normalize(vec3(.8,-.25,.25))));
 float shine=pow(max(0.,dot(n,normalize(vec3(-.33,.68,.77)))),14.);
 float rim=pow(1.-max(0.,n.z),3.);
 float glow=smoothstep(.71,.99,dot(n,normalize(vec3(.2,.8,.55))));
 float line=pow(max(dot(n,normalize(vec3(.72,-.63,.18))),0.),8.);
 vec3 col=ink*(.44+.66*lit+.25*side)+vec3(.11,.15,.19)*lit+vec3(.13,.14,.16)*shine;
 col+=vec3(.10,.12,.17)*line+vec3(.07,.08,.08)*glow+vec3(.16,.18,.22)*rim;
 if(!gl_FrontFacing)col=vec3(.48,.75,.98);
 gl_FragColor=vec4(col,style);
}`
// Screen-space contact shading. Depth samples are in the same orthographic projection.
const shade=`
uniform bool xray;
uniform sampler2D diffuse;
uniform sampler2D depth;
uniform float reach;
uniform vec2 pixel;
uniform float zScale;
varying vec2 tex;
void main(){
 vec4 obj=texture2D(diffuse,tex);
 if(obj.a<.01){gl_FragColor=vec4(0.);return;}
 float z=texture2D(depth,tex).r;
 if(xray){
  vec2 e=pixel*1.55;
  float edge=max(abs(texture2D(depth,tex+vec2(e.x,0.)).r-z),abs(texture2D(depth,tex+vec2(0.,e.y)).r-z));
  float rim=smoothstep(.35,2.4,edge*zScale);
  float opacity=.22+rim*.40;
  vec3 shell=mix(vec3(.12,.25,.5),vec3(.045,.15,.37),rim);
  gl_FragColor=vec4(shell*opacity,opacity);
  return;
 }
 vec2 dir=vec2(1.,0.);
 float occ=0.;
 for(int i=0;i<16;++i){
  float r=(.045+float(i)/16.)*reach;
  vec2 stepv=dir*r*pixel;
  float dz=(z-texture2D(depth,tex+stepv).r)*zScale;
  float dz2=(z-texture2D(depth,tex-stepv).r)*zScale;
  float a=dz/sqrt(r*r+dz*dz);
  float b=dz2/sqrt(r*r+dz2*dz2);
  occ+=max(0.,a+b-.08)*(1.-.45*float(i)/16.);
  dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
 }
 vec3 rgb=obj.rgb*max(.35,1.-occ*.063);
 gl_FragColor=vec4(rgb,1.);
}`

export function createScene(canvas,axes){
 const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,preserveDrawingBuffer:true,powerPreference:'high-performance'})
 renderer.autoClear=false
 const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,12000)
 const post=new T.Scene(),quadCamera=new T.OrthographicCamera(-1,1,1,-1,0,2)
 const rt=new T.WebGLRenderTarget(1,1,{depthTexture:new T.DepthTexture(1,1),minFilter:T.NearestFilter,magFilter:T.NearestFilter})
 const pressure=createPressure()
 const uniforms={xray:{value:false},diffuse:{value:rt.texture},depth:{value:rt.depthTexture},pixel:{value:new T.Vector2()},reach:{value:30},zScale:{value:1}}
 const quad=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({uniforms,vertexShader:'varying vec2 tex;void main(){tex=uv;gl_Position=vec4(position,1.);}',fragmentShader:shade}))
 post.add(quad)
 const pieces=[],cut=new T.Vector4(0,0,0,1e6)
 let az=-112,el=15,fitTop=false,pan=false,angle=-120,reverse=false,mode='solid',zoom=1,tx=0,ty=0,section=0,plane='long',travel=0,body=[.135,.325,.85],pending
 let guide=null,d,full=true,initial=true,marked=false,fingers=0
 const markers=document.createElement('div')
 markers.id='markers'
 canvas.parentElement.after(markers)
 function showMarkers(){
  markers.replaceChildren()
  if(mode==='layout'&&guide){
   for(const [i,h] of guide.holes.entries()){
    const [x,y]=guide.d.cols[h.column-1]
    const pt=new V(...holeMouth(guide.d,{...h,x,y,ux:Math.cos(h.angle*rad),uy:Math.sin(h.angle*rad)})).project(camera)
    const mark=document.createElement('span')
    mark.className='guide'+(guide.index===i?' highlight':'')
    mark.style.left=50*(1+pt.x)+'%'
    mark.style.top=50*(1-pt.y)+'%'
    mark.textContent=guide.d.fingerings[i+1].note
    markers.append(mark)
   }
   return
  }
  if(['section','sound3d','layout'].includes(mode)||!d||!marked&&!fingers)return
  const forward=new V()
  camera.getWorldDirection(forward)
  d.holes.forEach((hole,i)=>{
   if(!marked&&i>=fingers||hole.ux*forward.x+hole.uy*forward.y>-.025)return
   const pt=new V(...holeMouth(d,hole)).project(camera)
   const marker=document.createElement('button')
   const note=d.fingerings[i+1]?.note||''
   marker.dataset.do='edit:'+i
   marker.title=t('scene.marker',{index:i+1,note})
   marker.ariaLabel=marker.title
   marker.className=marked?'marker':'ring'
   if(marked)marker.textContent=String(i+1)
   marker.style.left=50*(1+pt.x)+'%'
   marker.style.top=50*(1-pt.y)+'%'
   markers.append(marker)
  })
 }
 function add(data,key,ink,delta=new V()){
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.BufferAttribute(data.positions,3))
  if(data.normals?.length)g.setAttribute('normal',new T.BufferAttribute(data.normals,3))
  else g.computeVertexNormals()
  const mat=new T.ShaderMaterial({vertexShader,fragmentShader,side:T.DoubleSide,uniforms:{ink:{value:new V(...ink)},cut:{value:cut},style:{value:1}}})
  const obj=new T.Mesh(g,mat)
  obj.position.copy(delta)
  scene.add(obj)
  g.computeBoundingBox()
  pieces.push({obj,key,origin:delta})
 }
 function clear(){
  for(const {obj} of pieces){scene.remove(obj);obj.material.dispose();obj.geometry.dispose()}
  pieces.length=0
 }
 function set(next,m){
  clear()
  d=next
  add(m,'body',body)
  for(const [k,part] of Object.entries(m.head||{})){
   const ink=k==='cap'?[.28,.32,.4]:[.105,.125,.176]
   add(part,k,ink)
   if(d.drone){
    const [x,y]=d.cols[d.n], [a,b]=d.cols[0]
    add(part,k,ink,new V(x-a,y-b,d.drone.inlet-(d.segments[0].voiceInlet??d.inlet)))
   }
  }
  if(m.sliderParts)add({positions:m.sliderParts},'slider',[.29,.34,.43])
  else if(d.slider){
   const [x,y]=d.cols[d.n-1]
   add({positions:sliderMesh(d.slider,{x,y,z:-d.slider.flange})},'slider',[.29,.34,.43])
  }
  if(initial){orient();initial=false}
  draw()
 }
 function orient(){
  let x=0,y=0
  for(const h of d?.holes||[]){x+=h.ux;y+=h.uy}
  az=Math.hypot(x,y)>.01?Math.atan2(y,x)/rad:-112
  el=15
 }
 function reset(){zoom=1;tx=ty=0;fitTop=false;orient();draw()}
 function draw(){if(!pending)pending=requestAnimationFrame(render)}
 function compose(){
  renderer.setRenderTarget(null);renderer.clear()
  renderer.render(post,quadCamera)
  if(mode==='sound3d'){
   renderer.clearDepth()
   renderer.render(pressure.scene,camera)
  }
 }
 function render(){
  pending=0
  const w=canvas.clientWidth,h=canvas.clientHeight
  if(!w||!h||!pieces.length)return
  const ratio=Math.min(2.35,Math.max(1.7,devicePixelRatio),Math.sqrt(2700000/(w*h)))
  const W=Math.round(w*ratio),H=Math.round(h*ratio)
  if(canvas.width!==W||canvas.height!==H){
   renderer.setSize(W,H,false);rt.setSize(W,H)
  }
  const a=az*rad,b=el*rad
  const z=new V(Math.cos(a)*Math.cos(b),Math.sin(a)*Math.cos(b),Math.sin(b))
  const x=new V(-Math.sin(a),Math.cos(a),0)
  const y=new V().crossVectors(z,x)
  // Fit to fixed model-space extents. Orbit never changes the pivot or scale.
  const box=new T.Box3()
  for(const {obj,key,origin} of pieces){
   obj.visible=full||key==='body'
   if(!obj.visible)continue
   const gap=mode==='parts'?(key==='cap'?59:key==='mouthpiece'?30:key==='slider'?-30:0):0
   obj.position.copy(origin)
   obj.position.z+=gap-(key==='slider'?travel:0)
   box.union(obj.geometry.boundingBox.clone().translate(obj.position))
  }
  const size=box.getSize(new V()),center=box.getCenter(new V())
  const width=Math.hypot(size.x,size.y)
  const layout=mode==='layout',compact=w<610
  const top=layout?10:compact?63:68
  const bottom=layout?9:mode==='sound3d'?82:compact?53:56
  const usable=Math.max(h*.4,h-top-bottom)
  const footprint=Math.max(.02,Math.min(Math.max(w*.5,w-(compact?88:148))/width,usable/(size.z+width*.10)))
  if(fitTop){zoom=clampZoom(Math.min(usable,w-(compact?88:148))/width/footprint);fitTop=false}
  const k=footprint*zoom
  center.addScaledVector(x,-tx/k).addScaledVector(y,(ty+(top-bottom)/2)/k)
  camera.position.copy(center).addScaledVector(z,6000);camera.up.copy(y);camera.lookAt(center)
  camera.left=-w/2/k;camera.right=-camera.left;camera.top=h/2/k;camera.bottom=-camera.top;camera.updateProjectionMatrix()
  if(mode==='section'){
   const n=cutNormal()
   const r=.5*(Math.abs(n.x)*size.x+Math.abs(n.y)*size.y+Math.abs(n.z)*size.z)
   const pos=n.dot(box.getCenter(new V()))+section*r
   cut.set(n.x,n.y,n.z,pos).multiplyScalar(reverse?-1:1)
  }else cut.set(0,0,0,1e6)
  uniforms.xray.value=mode==='sound3d'
  uniforms.pixel.value.set(1/W,1/H)
  uniforms.zScale.value=k*ratio*(camera.far-camera.near)
  uniforms.reach.value=Math.min(125,k*ratio*d.p.outer*.82)
  axes.innerHTML=[['x','#e86569'],['y','#2bb282'],['z','#4677f6']].sort(([i],[j])=>z[i]-z[j]).map(([i,col])=>{
   const dx=26*x[i],dy=-26*y[i]
   return `<path d="M0 0 L${dx} ${dy}" stroke="${col}" stroke-width="1.8"/><circle cx="${dx}" cy="${dy}" fill="${col}" r="2.8"/><text font-weight="650" font-size="10" x="${dx*1.38}" y="${dy*1.38+3.4}" fill="${col}" text-anchor="middle">${i.toUpperCase()}</text>`
  }).join('')+'<circle r="3" fill="#909cb2"/>'
  renderer.setRenderTarget(rt);renderer.clear();renderer.render(scene,camera)
  compose();showMarkers()
 }
 function cutNormal(){return plane==='across'?new V(0,0,1):new V(Math.cos(angle*rad),Math.sin(angle*rad),0)}
 const pts=new Map()
 const clampZoom=v=>Math.min(9,Math.max(.25,v))
 const scale=(f,px=0,py=0)=>{
  const was=zoom
  zoom=clampZoom(zoom*f)
  tx=px+(tx-px)*zoom/was;ty=py+(ty-py)*zoom/was
  draw()
 }
 const tilt=deg=>el=T.MathUtils.clamp(deg,-89.99,89.99)
 canvas.onwheel=e=>{
  e.preventDefault()
  const rect=canvas.getBoundingClientRect()
  scale(Math.exp(-e.deltaY*(e.deltaMode===1?.035:.0017)),e.clientX-rect.left-rect.width/2,e.clientY-rect.top-rect.height/2)
 }
 canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);pts.set(e.pointerId,e)}
 canvas.oncontextmenu=e=>e.preventDefault()
 canvas.onpointermove=e=>{
  const last=pts.get(e.pointerId)
  if(!last)return
  const dx=e.clientX-last.clientX,dy=e.clientY-last.clientY
  if(pts.size===2){
   const other=[...pts.values()].find(p=>p!==last)
   const dist=p=>Math.max(1,Math.hypot(p.clientX-other.clientX,p.clientY-other.clientY))
   const r=canvas.getBoundingClientRect()
   scale(dist(e)/dist(last),(last.clientX+other.clientX-r.width)/2-r.left,(last.clientY+other.clientY-r.height)/2-r.top)
   tx+=dx/2;ty+=dy/2
  }else if(pan||e.shiftKey||e.buttons===2||e.buttons===4){tx+=dx;ty+=dy}
  else{
   az-=dx*.42
   tilt(el+dy*.36)
  }
  pts.set(e.pointerId,e);draw()
 }
 canvas.onlostpointercapture=canvas.onpointercancel=canvas.onpointerup=e=>pts.delete(e.pointerId)
 canvas.ondblclick=reset
 canvas.onkeydown=e=>{
  const opts={ArrowLeft:[10,0],ArrowRight:[-10,0],ArrowUp:[0,-10],ArrowDown:[0,10]}
  if(opts[e.key]){
   e.preventDefault()
   const [dx,dy]=opts[e.key]
   if(pan||e.shiftKey){tx-=dx*2;ty+=dy*2}else{az+=dx;tilt(el+dy)}
   draw()
  }
  if(e.key==='Home')reset()
  if('+-='.includes(e.key))scale(e.key==='-'?.84:1.2)
 }
 new ResizeObserver(draw).observe(canvas)
 return {set,reset,scale,draw,
  newProject(){reset();initial=true},
  guides(v){guide=v;showMarkers()},
  mark(v){marked=v;showMarkers()},
  fingers(v){fingers=v;showMarkers()},
  pan(v){pan=v;canvas.classList.toggle('panning',v)},
  pose(v){
   reset()
   if(v==='cut'){az=angle+(reverse?180:0);el=plane==='across'?(reverse?-89.99:89.99):0}
   else if(v!=='home'){az=v==='side'?0:-90;el=v==='top'?89.99:0}
   fitTop=Math.abs(el)>89
   draw()
  },
  mode(v){mode=v;full=true;if(mode!=='sound3d')pressure.set(null);draw()},
  cut(v,s,a,flip){plane=v;section=s;angle=a;reverse=flip;draw()},
  bodyOnly(v){full=!v;draw()},
  travel(v){if(travel===v)return;travel=v;draw()},
  field(fields,time=0,component=0){
   if(mode!=='sound3d')return
   pressure.update(fields,time,component)
   if(!pending&&pieces.length)compose()
  },
  color(rgb){body=rgb;pieces[0]?.obj.material.uniforms.ink.value.set(...rgb);draw()}
 }
}
