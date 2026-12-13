import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
const dir=fileURLToPath(new URL('./test-output/',import.meta.url))
await mkdir(dir,{recursive:true})
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
const page=await browser.newPage({viewport:{width:1366,height:768},locale:'en-US'})
const errors=[]
page.on('pageerror',e=>errors.push(String(e)))
page.setDefaultTimeout(10000)
await page.addInitScript(()=>{
 window.metrics={jobs:[],workers:0,state:[]}
 const Native=window.Worker
 window.Worker=class extends Native{
  constructor(...args){super(...args);this.number=++metrics.workers}
  postMessage(data,...rest){
   if(data.job==='arrange')metrics.jobs.push({at:performance.now(),worker:this.number})
   super.postMessage(data,...rest)
  }
 }
 document.addEventListener('pointermove',e=>{
  if(!e.buttons)return
  metrics.last=performance.now()
  metrics.first ||= metrics.last
 },true)
 const obs=new MutationObserver(()=>{
  const el=document.querySelector('.skNote')
  if(!el)return
  const key=el.className+'|'+el.textContent
  if(metrics.key===key)return
  metrics.key=key
  metrics.state.push({at:performance.now(),key})
  if(el.classList.contains('matched'))metrics.preview=performance.now()
  if(el.classList.contains('searching')&&!metrics.busy){
   metrics.busy=performance.now()
   metrics.spinner=getComputedStyle(el,'::before').animationName
  }
 })
 obs.observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['class']})
})
const click=k=>page.locator('[data-do="'+k+'"]').first().click()
const ready=()=>page.waitForFunction(()=>!document.querySelector('[data-do="sk:apply"]').disabled)
const shot=name=>page.screenshot({path:dir+name+'.png'})
const start=async()=>{
 const pos=await page.evaluate(()=>{
  const box=document.querySelector('[data-hole="0"]').getBoundingClientRect()
  const step=document.querySelector('[data-pipe="2"]').getBoundingClientRect().x-document.querySelector('[data-pipe="1"]').getBoundingClientRect().x
  Object.assign(metrics,{jobs:[],state:[],preview:0,first:0,last:0,busy:0,spinner:null})
  return {x:box.x+box.width/2,y:box.y+box.height/2,step}
 })
 await page.mouse.move(pos.x,pos.y);await page.mouse.down()
 return (across,dy=0)=>page.mouse.move(pos.x+pos.step*across,pos.y+dy)
}
const release=async()=>{
 await page.mouse.up()
 await ready()
 const info=await page.evaluate(()=>({
  n:metrics.jobs.length,workers:new Set(metrics.jobs.map(j=>j.worker)).size,
  preview:metrics.preview?Math.round(metrics.preview-metrics.last):null,
  firstJob:Math.round(metrics.jobs[0]?.at-metrics.first),
  spinner:metrics.spinner,
  busy:metrics.busy?Math.round(metrics.busy-metrics.first):null,
  column:document.querySelector('[data-hole="0"]').dataset.column,
  over:document.querySelectorAll('.previewPitch.drift').length
 }))
 console.log(info)
 assert.equal(info.column,'6');assert.equal(info.over,0)
 assert(!await page.locator('.skNote.searching,.skNote.updating').count())
 return info
}
try{
 await page.goto(process.env.BASS_TUBE_URL??'http://127.0.0.1:5374/')
 await page.locator('.status:not(.busy):not(.invalid)').waitFor()
 await click('view:layout')
 await page.locator('[data-hole="0"]').waitFor()
 for(let i=0;i<3;i++){
  const move=await start()
  await move(-1)
  await page.waitForFunction(()=>metrics.preview>metrics.last)
  const info=await release()
  assert(info.busy!==null&&info.busy<info.preview);assert.equal(info.spinner,'skRotate');assert.equal(info.n,1)
  await click('sk:reset')
 }
 let move=await start()
 await move(-1);await shot('live-searching')
 await release()
 await click('sk:reset')
 move=await start()
 await move(-1);await page.waitForTimeout(35)
 const info=await release()
 assert.equal(info.n,1)
 await click('sk:reset')
 move=await start()
 for(let i=0;i<12;i++)await move(-1,11-i)
 await page.waitForFunction(()=>metrics.preview>metrics.last)
 await shot('live-ready')
 const batch=await release()
 assert.equal(batch.workers,1)
 // The newest target must win even when it switches columns several times.
 await click('sk:reset')
 move=await start()
 await move(-2,10);await move(0,5);await move(-1)
 const switched=await release()
 assert.equal(switched.workers,1)
 await click('sk:reset')
 await page.setViewportSize({width:390,height:844})
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
 move=await start()
 await move(-1);await shot('mobile-searching')
 await page.waitForFunction(()=>metrics.preview>metrics.last)
 await shot('mobile-ready')
 await release()
 await click('sk:reset');await click('sk:single')
 move=await start()
 await move(0,7);await page.mouse.up();await ready()
 assert.equal(await page.evaluate(()=>metrics.jobs.length),0)
 assert.equal(await page.evaluate(()=>metrics.busy),0)
 assert.deepEqual(errors,[])
 console.log('PASS live')
}finally{await browser.close()}
