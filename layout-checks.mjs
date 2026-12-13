import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {mkdir,readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
const dir=fileURLToPath(new URL('./test-output/',import.meta.url))
await mkdir(dir,{recursive:true})
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
const page=await browser.newPage({viewport:{width:1366,height:768},locale:'en-US'})
const errors=[]
page.on('pageerror',e=>{errors.push(e);console.log(String(e))})
page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,200))})
const $=q=>page.locator(q),btn=k=>$('[data-do="'+k+'"]'),click=k=>btn(k).first().click(),input=k=>$('[data-key="'+k+'"]')
const shot=async n=>{await page.waitForTimeout(250);await page.screenshot({path:dir+n+'.png'})}
const ready=()=>$('.status:not(.busy):not(.invalid)').waitFor({state:'attached'})
const valid=()=>page.waitForFunction(()=>!document.querySelector('[data-do="sk:apply"]').disabled)
const notes=()=>page.evaluate(()=>Array.from(document.querySelectorAll('[data-hole]')).sort((a,b)=>a.dataset.hole-b.dataset.hole).map(n=>({z:+n.dataset.z,c:+n.dataset.column})))
const cents=()=>page.evaluate(()=>Array.from(document.querySelectorAll('.previewPitch span'),n=>parseFloat(n.innerText.replace(',','.'))))
const cols=async()=> (await notes()).map(h=>h.c)
const tuned=async()=>{const v=await cents();assert(v.length===5&&v.every(c=>Math.abs(c)<=5),v.join(','))}
const field=async(k,v)=>{await input(k).fill(String(v));await input(k).press('Enter')}
const drag=async(i,dc,dy,hold=false)=>{
 const pos=await page.evaluate(i=>{
  const box=document.querySelector('[data-hole="'+i+'"]').getBoundingClientRect()
  const step=document.querySelector('[data-pipe="2"]').getBoundingClientRect().x-document.querySelector('[data-pipe="1"]').getBoundingClientRect().x
  return {x:box.x+box.width/2,y:box.y+box.height/2,step}
 },i)
 await page.mouse.move(pos.x,pos.y);await page.mouse.down()
 await page.mouse.move(pos.x+pos.step*dc,pos.y+dy,{steps:6})
 if(hold){
  await $('.skNote.matched').waitFor()
  await tuned();await shot('whileDragging')
 }
 await page.mouse.up()
}
page.setDefaultTimeout(11000)
try{
 await page.goto(process.env.BASS_TUBE_URL??'http://127.0.0.1:5374/')
 await ready()
 await click('view:layout');await shot('start-layout')
 await click('sk:pair');await valid()
 console.log('2+2',await cols(),await cents())
 await shot('pairs')
 assert.deepEqual(await cols(),[6,6,5,5]);await tuned()
 await click('sk:reset')
 await drag(0,0,-40);await valid()
 assert.equal((await cols())[0],6);await tuned()
 await click('sk:reset')
 await drag(0,-1,0,true);await valid()
 console.log('D2',await cols(),await cents())
 assert.equal((await cols())[0],6);await tuned()
 if((await cols())[2]!==5)await drag(2,-1,-9)
 await valid()
 console.log('F2',await cols(),await cents())
 assert.deepEqual(await cols(),[6,6,5,5]);await tuned()
 await shot('bothMoved')
 await click('sk:undo');await valid();await click('sk:redo');await valid()
 assert.deepEqual(await cols(),[6,6,5,5])
 await click('sk:single')
 await field('sk.z',(await notes())[3].z);await $('.skNote.problem').waitFor()
 assert(await btn('sk:tune').isEnabled());await shot('collision')
 await click('sk:tune');await valid();await tuned()
 console.log('Collision solved',await cols(),await cents())
 await shot('rescued')
 await click('sk:reset');await click('sk:linked')
 await click('sk:more');await valid();await tuned()
 assert.equal(await $('[data-pipe]').count(),9)
 await shot('nine')
 await click('sk:undo');await valid();assert.equal(await $('[data-pipe]').count(),7)
 await click('sk:less');await valid();await tuned()
 assert.equal(await $('[data-pipe]').count(),5)
 assert(await $('.overZ').isVisible());await shot('five')
 await click('sk:less')
 await $('.skNote.problem').waitFor()
 assert.match(await $('.skNote').innerText(),/solver limit/i)
 assert.equal(await $('[data-pipe]').count(),5)
 await click('sk:apply');await ready();assert(await btn('export').isEnabled())
 await $('.status.tooTall').waitFor({state:'attached'})
 await click('export');await $('#modal .warning').waitFor()
 const [stl]=await Promise.all([page.waitForEvent('download',{timeout:45000}),click('stl:body')])
 const bytes=await readFile(await stl.path())
 assert(bytes.length>84&&bytes.length===84+50*bytes.readUInt32LE(80))
 await click('close')
 const [dl]=await Promise.all([page.waitForEvent('download'),click('save')])
 const file=dir+'oversize.json'
 await dl.saveAs(file)
 const json=JSON.parse(await readFile(file,'utf-8'))
 assert.equal(json.params.height,250);assert.equal(json.params.count,5)
 await click('open');const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('upload')])
 await chooser.setFiles(file);await $('#modal').waitFor({state:'hidden'});await ready()
 assert.equal(await $('[data-pipe]').count(),5)
 await $('.status.tooTall').waitFor({state:'attached'})
 await shot('reopened')
 await click('open');await click('new');await ready()
 await click('sk:pair');await valid();await click('sk:apply');await ready()
 assert.deepEqual(await cols(),[6,6,5,5])
 const [proj]=await Promise.all([page.waitForEvent('download'),click('save')])
 await proj.saveAs(dir+'C2-2-plus-2.json')
 for(const [w,h] of [[1024,760],[390,844],[320,720]]){
  await page.setViewportSize({width:w,height:h});await shot('pairs-'+w)
  const panel=await $('#sketch').boundingBox()
  for(const name of ['less','more','linked','single','pair','tune','apply']){
   const b=await btn('sk:'+name).boundingBox()
   assert(b.x>=panel.x&&b.x+b.width<=panel.x+panel.width&&b.y+b.height<=panel.y+panel.height,name+' within sketch '+w)
  }
 }
 assert.equal(errors.length,0);console.log('PASS layout')
}catch(e){
 console.error(e);await shot('layout-failure');console.log((await $('body').innerText()).slice(-800));process.exitCode=1
}finally{await browser.close()}
