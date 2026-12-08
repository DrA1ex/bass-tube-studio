// Dynamic pressure and volume flow share the CAD camera and world coordinates.
// Cache the translucent shell between camera changes so an audio frame never
// needs to redraw the full marching-cubes mesh.
import {sampleField,valveOpening} from './acoustic-field.js';
import {volumeGrid} from './field-volume.js';

function program(gl, vertex, fragment) {
 const p=gl.createProgram();
 for(const [type,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
  const shader=gl.createShader(type);
  gl.shaderSource(shader,'#version 300 es\n'+src);
  gl.compileShader(shader);
  if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
  gl.attachShader(p,shader); gl.deleteShader(shader);
 }
 gl.linkProgram(p);
 if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
 return p;
}

const vertex=`
uniform mat4 mvp;
out vec3 origin;
out vec3 ray;
void main(){
 vec2 uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
 gl_Position=vec4(uv*2.-1.,0.,1.);
 mat4 inv=inverse(mvp);
 vec4 a=inv*vec4(gl_Position.xy,-1.,1.);
 vec4 b=inv*vec4(gl_Position.xy,0.,1.);
 origin=a.xyz/a.w;
 ray=b.xyz/b.w-origin;
}`;

// Front-to-back emission/absorption. The sign comes exclusively from the
// solver. The fixed, multiscale optical texture gives the cloud depth without
// inventing travelling ripples or moving noise when the signal is stationary.
const fragment=`
precision highp float;
precision highp sampler3D;
in vec3 origin;
in vec3 ray;
uniform sampler3D grid;
uniform sampler2D stations;
uniform vec3 lower;
uniform vec3 extent;
uniform float stride;
uniform float radius;
uniform int section;
uniform vec4 plane;
out vec4 pixel;
vec4 station(int id){return texelFetch(stations,ivec2(id%256,id/256),0);}
float hash(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711,.00584))));}
void main(){
 vec3 dir=normalize(ray);
 vec3 inv=sign(dir+vec3(1e-12))/max(abs(dir),vec3(1e-7));
 vec3 a=(lower-origin)*inv,b=(lower+extent-origin)*inv;
 vec3 nearV=min(a,b),farV=max(a,b);
 float front=max(0.,max(max(nearV.x,nearV.y),nearV.z));
 float back=min(min(farV.x,farV.y),farV.z);
 if(back<=front) discard;
 float dt=max(stride*.74,(back-front)/260.);
 float grain=hash(gl_FragCoord.xy);
 vec4 sum=vec4(0.);
 ivec3 dims=textureSize(grid,0);
 for(int i=0;i<262;i++){
  float t=front+(float(i)+grain)*dt;
  if(t>back || sum.a>.992) break;
  vec3 p=origin+dir*t;
  if(section==1 && dot(p,plane.xyz)>plane.w) continue;
  vec3 uv=(p-lower)/extent;
  vec4 voxel=texture(grid,uv);
  if(voxel.b<.012) continue;
  vec2 code=texelFetch(grid,clamp(ivec3(uv*vec3(dims)),ivec3(0),dims-1),0).rg;
  int id=int(round(code.x*255.))+256*int(round(code.y*255.));
  if(id==0) continue;
  vec4 v=station(id);
  // Interpolate along the nearest centreline segment. The sentinel prevents
  // interpolation across the gap between melody and drone.
  vec4 prev=station(id-1),next=station(id+1);
  if(prev.w>100. || distance(prev.xyz,v.xyz)>4.) prev=v;
  if(next.w>100. || distance(next.xyz,v.xyz)>4.) next=v;
  vec4 to=dot(p-v.xyz,next.xyz-prev.xyz)>0.?next:prev;
  vec3 delta=to.xyz-v.xyz;
  float pressure=mix(v.w,to.w,clamp(dot(p-v.xyz,delta)/max(.0001,dot(delta,delta)),0.,1.));
  float amplitude=abs(pressure);
  if(amplitude<.0001) continue;
  float broad=texture(grid,fract(uv*.31+vec3(.18,.37,.51))).a;
  float fine=texture(grid,fract(uv*2.73)).a;
  float cloud=clamp(.48*broad+.34*voxel.a+.18*fine,0.,1.);
  float density=smoothstep(.01,.68,voxel.b+.24*(cloud-.5));
  float level=1.-exp(-3.1*amplitude);
  float heat=clamp(level*.78+cloud*1.08+voxel.b*.36-.60,0.,1.);
  vec3 cold=mix(vec3(.035,.055,.48),vec3(.015,.39,1.),smoothstep(.02,.54,heat));
  cold=mix(cold,vec3(.04,.84,1.),smoothstep(.53,.92,heat));
  vec3 hot=mix(vec3(.43,.004,.10),vec3(1.,.045,.055),smoothstep(.02,.55,heat));
  hot=mix(hot,vec3(1.,.48,.045),smoothstep(.55,.94,heat));
  vec3 color=mix(pressure>0.?hot:cold,vec3(1.,.97,.80),smoothstep(.90,1.,heat)*.72);
  float optical=1.94*density*pow(level,.83)*(.035+3.3*cloud*cloud)*dt/radius;
  float alpha=1.-exp(-optical);
  sum.rgb+=(1.-sum.a)*alpha*color;
  sum.a+=(1.-sum.a)*alpha;
 }
 if(sum.a<.001) discard;
 pixel=vec4(sum.rgb*(.94+.14*grain),sum.a*.91);
}`;
export class FieldRenderer {
 constructor(gl){
  this.gl=gl;
  this.points=program(gl,vertex,fragment);
  this.copy=program(gl,`
   out vec2 uv;
   void main(){uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(uv*2.-1.,0.,1.);}`,`
   precision highp float;
   in vec2 uv;uniform sampler2D image;out vec4 pixel;
   void main(){pixel=texture(image,uv);}`);
  this.texture=gl.createTexture();
  this.vao=gl.createVertexArray();
  this.grid=gl.createTexture();
  this.stations=gl.createTexture();
  this.u=Object.fromEntries(['mvp','grid','stations','lower','extent','stride','radius','section','plane'].map(k=>[k,gl.getUniformLocation(this.points,k)]));
  this.film=program(gl,`
   uniform mat4 mvp;
   uniform vec3 center;
   uniform float radius;
   uniform float opening;
   out float r;
   out vec3 world;
   void main(){
    int cell=gl_VertexID/6;
    int v=gl_VertexID%6;
    r=(float(cell/48)+(v==1||v==2||v==4?1.:0.))/10.;
    float a=6.2831853*(float(cell%48)+(v==2||v==4||v==5?1.:0.))/48.;
    world=center+vec3(radius*r*vec2(cos(a),sin(a)),opening*3.5*(1.-r*r));
    gl_Position=mvp*vec4(world,1.);
   }`,`
   precision highp float;
   in float r;in vec3 world;
   uniform highp float opening;
   uniform int section;uniform vec4 plane;
   out vec4 pixel;
   void main(){
    if(section==1 && dot(world,plane.xyz)>plane.w) discard;
    float edge=smoothstep(.90,.98,r);
    vec3 col=mix(vec3(.91,.54,.14),vec3(1.,.96,.66),opening);
    pixel=vec4(col,.26+.56*edge+.14*cos(r*31.416)+opening*.28);
   }`);
 }
 dispose(){
  const g=this.gl;
  g.deleteTexture(this.texture);g.deleteTexture(this.grid);g.deleteTexture(this.stations);g.deleteProgram(this.film);g.deleteVertexArray(this.vao);
  g.deleteProgram(this.copy);g.deleteProgram(this.points);
 }
 background(key,draw){
  const g=this.gl;
  g.activeTexture(g.TEXTURE0);g.bindTexture(g.TEXTURE_2D,this.texture);
  g.disable(g.DEPTH_TEST);
  if(this.key!==key){
   draw();
   g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR);
   g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MAG_FILTER,g.LINEAR);
   g.copyTexImage2D(g.TEXTURE_2D,0,g.RGBA,0,0,g.drawingBufferWidth,g.drawingBufferHeight,0);
   this.key=key;
  }else{
   g.useProgram(this.copy);g.bindVertexArray(this.vao);
   g.drawArrays(g.TRIANGLES,0,3);g.bindVertexArray(null);
  }
 }
 draw(frame,mvp,cut,showHead){
  const g=this.gl;
  if(!frame){g.enable(g.DEPTH_TEST);return;}
  const {voices,time}=frame;
  g.activeTexture(g.TEXTURE1);g.bindTexture(g.TEXTURE_3D,this.grid);
  if(this.voices!==voices || this.showHead!==showHead){
   this.voices=voices;this.showHead=showHead;
   const grid=this.volume=volumeGrid(voices,showHead);
   g.texParameteri(g.TEXTURE_3D,g.TEXTURE_MIN_FILTER,g.LINEAR);
   g.texParameteri(g.TEXTURE_3D,g.TEXTURE_MAG_FILTER,g.LINEAR);
   for(const axis of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T,g.TEXTURE_WRAP_R]) g.texParameteri(g.TEXTURE_3D,axis,g.CLAMP_TO_EDGE);
   g.texImage3D(g.TEXTURE_3D,0,g.RGBA8,...grid.dims,0,g.RGBA,g.UNSIGNED_BYTE,grid.data);
   const rows=Math.ceil((grid.samples.length+2)/256);
   this.data=new Float32Array(rows*256*4);
   this.data[3]=this.data[(grid.samples.length+1)*4+3]=999;
   grid.samples.forEach((p,i)=>this.data.set([p.x,p.y,p.z],(i+1)*4));
   delete grid.data;
  }
  let index=1;
  for(const v of voices){
   const values=sampleField(v,time,v.scratch??=new Float32Array(3*v.count));
   for(const p of v.samples){
    if(!showHead && p.s<v.head) continue;
    const j=p.i*3;
    this.data[index++*4+3]=(values[j]*(1-p.t)+values[j+3]*p.t)*v.level;
   }
  }
  g.activeTexture(g.TEXTURE2);g.bindTexture(g.TEXTURE_2D,this.stations);
  g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.NEAREST);
  g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MAG_FILTER,g.NEAREST);
  g.texImage2D(g.TEXTURE_2D,0,g.RGBA32F,256,this.data.length/1024,0,g.RGBA,g.FLOAT,this.data);
  g.bindVertexArray(this.vao);g.useProgram(this.points);
  const u=this.u,grid=this.volume;
  g.uniform1i(u.grid,1);g.uniform1i(u.stations,2);
  g.uniformMatrix4fv(u.mvp,false,mvp);
  g.uniform3fv(u.lower,grid.lo);g.uniform3fv(u.extent,grid.dims.map(x=>x*grid.step));
  g.uniform1f(u.stride,grid.step);g.uniform1f(u.radius,grid.radius);
  g.uniform1i(u.section,cut?1:0);
  if(cut)g.uniform4f(u.plane,...cut.normal,cut.offset);
  g.disable(g.DEPTH_TEST);g.enable(g.BLEND);g.blendFunc(g.ONE,g.ONE_MINUS_SRC_ALPHA);
  g.drawArrays(g.TRIANGLES,0,3);
  if(showHead){
   g.useProgram(this.film);g.blendFunc(g.SRC_ALPHA,g.ONE_MINUS_SRC_ALPHA);
   const loc=k=>g.getUniformLocation(this.film,k);
   g.uniformMatrix4fv(loc('mvp'),false,mvp);
   g.uniform1i(loc('section'),cut?1:0);
   if(cut)g.uniform4f(loc('plane'),...cut.normal,cut.offset);
   for(const v of voices){
    if(v.frames || v.whistle)continue;
    const p=v.samples[0];
    g.uniform3f(loc('center'),p.x,p.y,p.z);
    g.uniform1f(loc('radius'),v.cupRadius);
    g.uniform1f(loc('opening'),valveOpening(v,time));
    g.drawArrays(g.TRIANGLES,0,48*10*6);
   }
  }
  g.activeTexture(g.TEXTURE0);g.disable(g.BLEND);g.enable(g.DEPTH_TEST);g.bindVertexArray(null);
 }
}
