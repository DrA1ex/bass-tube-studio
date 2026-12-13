import * as T from './three.module.min.js'
import {sampleField} from './core/src/acoustic-field.js'

const V=T.Vector3
const vertexShader=`
 attribute float signal;
 varying vec3 normalView;
 varying float level;
 varying vec2 coord;
 void main(){
   normalView=normalMatrix*normal;
   level=signal;
   coord=uv;
   gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
 }`
const fragmentShader=`
 varying vec3 normalView;
 varying float level;
 varying vec2 coord;
 void main(){
   vec3 n=normalize(normalView);
   float lum=.52+.44*max(0.,dot(n,normalize(vec3(-.6,.7,.42))));
   float edge=pow(1.-abs(n.z),2.);
   float gain=pow(clamp(abs(level)*2.5,0.,1.),.56);
   vec3 pulse=level>0.?vec3(1.,.276,.155):vec3(.035,.62,1.);
   vec3 rgb=mix(vec3(.33,.44,.65),pulse,gain)*lum;
   rgb+=gain*.2*pulse+vec3(.22,.37,.45)*edge;
   float ring=abs(fract(coord.x/6.)-.5);
   rgb+=vec3(.27,.34,.43)*(1.-smoothstep(.0,.055,ring))*(.4+gain);
   rgb+=vec3(.29)*pow(max(0.,dot(n,normalize(vec3(-.45,.46,.9)))),14.);
   gl_FragColor=vec4(rgb,1.);
 }`

// Parallel transport a circular display surface along the core's sampled bore.
// Scalars and particle displacement are sampled from the solver, in station order.
function voice(field){
 const geo=new T.BufferGeometry(),pts=field.samples
 const pos=[],norm=[],uv=[],index=[],sides=20,rows=pts.length
 const centers=pts.map(p=>new V(p.x,p.y,p.z))
 let u=new V(1,0,0),v=new V(),t=new V(),normal=new V()
 const dots=[],tracers=[]
 for(let i=0;i<rows;i++){
  const p=pts[i],c=centers[i]
  t.subVectors(centers[Math.min(i+1,rows-1)],centers[Math.max(0,i-1)]).normalize()
  if(t.lengthSq()<.5)t.set(0,0,-1)
  if(Math.abs(t.dot(u))>.999)u.set(0,1,0)
  v.crossVectors(t,u).normalize()
  u.crossVectors(v,t).normalize()
  const r=p.radius*.83
  for(let j=0;j<sides;j++){
   const a=j*2*Math.PI/sides
   normal.copy(u).multiplyScalar(Math.cos(a)).addScaledVector(v,Math.sin(a))
   pos.push(...c.clone().addScaledVector(normal,r).toArray())
   norm.push(...normal.toArray())
   uv.push(p.s,j/sides)
   if(i){
    const a=(i-1)*sides+j,b=(i-1)*sides+(j+1)%sides
    index.push(a,b,a+sides,b,b+sides,a+sides)
   }
  }
  if(i%5===0){
   for(let j=0;j<5;j++){
    const angle=j*Math.PI*.4+i*.091
    const base=c.clone().addScaledVector(u,r*1.03*Math.cos(angle)).addScaledVector(v,r*1.03*Math.sin(angle))
    tracers.push({i,base,dir:t.clone()})
    dots.push(...base.toArray())
   }
  }
 }
 const attr=(name,values,size)=>geo.setAttribute(name,new T.Float32BufferAttribute(values,size))
 attr('position',pos,3);attr('normal',norm,3);attr('uv',uv,2)
 attr('signal',new Float32Array(rows*sides),1);geo.setIndex(index)
 const mesh=new T.Mesh(geo,new T.ShaderMaterial({vertexShader,fragmentShader,side:T.DoubleSide}))
 const particles=new T.BufferGeometry()
 particles.setAttribute('position',new T.Float32BufferAttribute(dots,3))
 const points=new T.Points(particles,new T.PointsMaterial({color:0xffffff,size:3,sizeAttenuation:false,transparent:true,opacity:.85}))
 mesh.add(points)
 const samples=new Float32Array(field.count*3)
 const get=(p,k)=>samples[3*p.i+k]*(1-p.t)+samples[3*p.i+3+k]*p.t
 const a=geo.attributes.signal,b=particles.attributes.position
 return {mesh,update(time,component){
  sampleField(field,time,samples)
  for(let i=0;i<rows;i++)a.array.fill(get(pts[i],component),i*sides,(i+1)*sides)
  for(let k=0;k<tracers.length;k++){
   const {i,base,dir}=tracers[k]
   const delta=5*get(pts[i],2)
   b.setXYZ(k,base.x+dir.x*delta,base.y+dir.y*delta,base.z+dir.z*delta)
  }
  a.needsUpdate=b.needsUpdate=true
 },dispose(){
  mesh.material.dispose();geo.dispose();points.material.dispose();particles.dispose()
 }}
}
export function createPressure(){
 const scene=new T.Scene()
 let active=null,voices=[]
 function set(fields){
  if(fields===active)return
  active=fields
  for(const item of voices){scene.remove(item.mesh);item.dispose()}
  voices=(fields||[]).map(voice)
  for(const item of voices)scene.add(item.mesh)
 }
 return {scene,set,update(fields,time,component){
  set(fields)
  for(const item of voices)item.update(time,component)
 }}
}
