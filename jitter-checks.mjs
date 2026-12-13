import {chromium} from 'playwright'
import assert from 'node:assert/strict'
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
const page=await browser.newPage({viewport:{width:1366,height:768}})
const errors=[]
page.on('pageerror',e=>errors.push(String(e)))
page.setDefaultTimeout(11000)
await page.addInitScript(()=>{
 window.starts=0
 const WorkerBase=window.Worker
 window.Worker=class extends WorkerBase{
  postMessage(data,...rest){
   if(data.job==='arrange'){
    starts++
    if(window.hold){
     window.resume=()=>{window.hold=false;super.postMessage(data,...rest)}
     return
    }
   }
   super.postMessage(data,...rest)
  }
 }
})
const click=k=>page.locator('[data-do="'+k+'"]').first().click()
const settle=()=>page.locator('.skNote.matched').waitFor()
const valid=()=>page.waitForFunction(()=>!document.querySelector('[data-do="sk:apply"]').disabled)
const state=()=>page.evaluate(()=>{
 const $=q=>document.querySelector(q),box=q=>$(q).getBoundingClientRect()
 // The selected note is drawn last in SVG. Compare by note index.
 const collect=key=>Array.from(document.querySelectorAll('[data-'+key+']'))
  .sort((a,b)=>a.dataset[key]-b.dataset[key]).map(n=>Math.round(+n.dataset.z*10)/10)
 return {jobs:starts,column:+$('[data-hole="0"]').dataset.column,folds:collect('fold'),notes:collect('hole'),
  diameter:$('[data-key="sk.diameter"]').value,pitch:$('.skPitch').textContent,
  points:Array.from(document.querySelectorAll('[data-fold]'),n=>n.getAttribute('transform')),
  info:[box('.skPitch').width,box('.skNote').height,box('#plan2d').height],mode:$('.skNote').className}
})
const begin=async()=>{
 const p=await page.evaluate(()=>{
  const rect=q=>document.querySelector(q).getBoundingClientRect()
  const b=rect('[data-hole="0"]')
  return {x:b.x+b.width/2,y:b.y+b.height/2,step:rect('[data-pipe="2"]').x-rect('[data-pipe="1"]').x}
 })
 await page.mouse.move(p.x,p.y);await page.mouse.down()
 return (dy,tubes=-1,offset=0)=>page.mouse.move(p.x+tubes*p.step+offset,p.y+dy)
}
try{
 await page.goto(process.env.BASS_TUBE_URL??'http://127.0.0.1:5374/')
 await page.locator('.status:not(.busy):not(.invalid)').waitFor()
 await click('view:layout')
 await page.locator('[data-hole="0"]').waitFor()
 for(const [width,height] of [[1366,768],[390,844],[320,720]]){
  await page.setViewportSize({width,height})
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const move=await begin()
  const initial=await state()
  await move(2,0,4)
  assert.deepEqual(await state(),initial)
  await move(0);await settle()
  const first=await state()
  assert.equal(first.column,6)
  // Small vertical motion and horizontal movement along the centreline
  // between lanes must not switch back to the original tube.
  for(const [dy,lane,offset] of [[1,-1,0],[-1,-1,1],[2,-1,-1],[-2,-1,0],[0,-.5,1],[0,-.5,-1]]){
   await move(dy,lane,offset)
   assert.deepEqual(await state(),first)
  }
  // With a real displacement the accepted geometry remains visible
  // throughout the pending frame, including an early release.
  await page.evaluate(()=>{window.hold=true})
  await move(8)
  const pending=await state()
  assert.equal(pending.jobs,first.jobs+1)
  assert.match(pending.mode,/searching/)
  for(const k of ['notes','pitch','diameter','points','folds','info'])assert.deepEqual(pending[k],first[k],k)
  assert.equal(await page.locator('.skTarget').count(),1)
  await page.evaluate(()=>window.resume())
  await settle()
  const second=await state()
  assert.equal(second.column,6)
  assert.deepEqual(second.info,first.info)
  assert.notDeepEqual(second.notes,first.notes)
  await move(9);assert.deepEqual(await state(),second)
  await move(15)
  await page.mouse.up();await valid()
  const final=await state()
  assert.equal(final.column,6)
  assert.equal(final.jobs,first.jobs+2)
  assert.equal(await page.locator('.skTarget').count(),0)
  assert.notDeepEqual(final.notes,second.notes)
  assert.equal(await page.locator('.previewPitch.drift').count(),0)
  console.log('PASS',width,'px · stable fields, no duplicate solves, last target applied')
  await click('sk:reset')
 }
 // Switch to fine adjustment while the next linked solution is in flight.
 // The fine adjustment should use the visible geometry, and a late answer
 // should never replace it.
 const move=await begin()
 await move(0);await settle()
 const shown=await state()
 await page.evaluate(()=>{window.hold=true})
 await move(8)
 await page.keyboard.down('Shift')
 await move(10)
 await page.mouse.up();await page.keyboard.up('Shift')
 await page.evaluate(()=>window.resume())
 await valid()
 const fine=await state()
 for(const k of ['column','folds','diameter'])assert.deepEqual(fine[k],shown[k],k)
 assert(fine.notes[0]<shown.notes[0]&&fine.notes[0]>shown.notes[0]-1)
 assert.deepEqual(fine.notes.slice(1),shown.notes.slice(1))
 assert.equal(fine.jobs,shown.jobs+1)
 console.log('PASS Shift during a pending solve')
 assert.deepEqual(errors,[])
}finally{await browser.close()}
