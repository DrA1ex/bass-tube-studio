import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {readFile,mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import appMessages from './ui/app-messages.js'
import labMessages from './ui/lab-messages.js'
const dir=fileURLToPath(new URL('./test-output/',import.meta.url))
await mkdir(dir,{recursive:true})
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
const page=await browser.newPage({viewport:{width:1366,height:768},locale:'en-US'})
const errors=[]
page.on('pageerror',e=>{errors.push(e);console.error(e)})
page.on('console',m=>{if(m.type()==='error')console.error(m.text())})
page.setDefaultTimeout(15500)
await page.addInitScript(()=>{
 const original=AudioBufferSourceNode.prototype.start
 window.signals=[]
 AudioBufferSourceNode.prototype.start=function(...args){
  const analyzer=this.context.createAnalyser()
  this.connect(analyzer)
  const signal={max:0,duration:this.buffer.duration,rate:this.buffer.sampleRate}
  window.signals.push(signal)
  const timer=setInterval(()=>{
   const values=new Float32Array(analyzer.fftSize);analyzer.getFloatTimeDomainData(values)
   signal.max=Math.max(signal.max,...values)
   signal.elapsed=this.context.currentTime
   signal.state=this.context.state
  },20)
  this.addEventListener('ended',()=>clearInterval(timer),{once:true})
  return original.apply(this,args)
 }
})
const $=sel=>page.locator(sel),btn=a=>$('[data-do="'+a+'"]')
const click=a=>btn(a).first().click()
const input=k=>$('[data-key="'+k+'"]')
const field=async(k,v)=>{await input(k).fill(String(v));await input(k).press('Enter')}
const shot=async n=>{await page.waitForTimeout(300);await page.screenshot({path:dir+n+'.png'})}
const ready=async()=>{
 await page.waitForFunction(()=>document.querySelector('.status:not(.busy):not(.invalid), #error p'))
 if(await $('#error p').count())throw Error(await $('#error').innerText())
}
const save=async(a,name)=>{
 const [download]=await Promise.all([page.waitForEvent('download',{timeout:45000}),click(a)])
 await download.saveAs(dir+name);return readFile(dir+name)
}
const load=async(a,name)=>{
 const [dialog]=await Promise.all([page.waitForEvent('filechooser'),click(a)])
 await dialog.setFiles(dir+name)
}
const stl=async(part,tag)=>{
 const b=await save('stl:'+part,tag+'-'+part+'.stl')
 assert.equal(b.length,b.readUInt32LE(80)*50+84)
 console.log(tag,part,b.readUInt32LE(80))
 return b.length
}
const play=async(a='play')=>{
 const start=await page.evaluate(()=>window.signals.length)
 await click(a)
 await page.waitForFunction(n=>window.signals.length>n&&window.signals.at(-1).max>0.00001,start)
 const signal=await page.evaluate(()=>window.signals.at(-1))
 assert.equal(signal.state,'running')
 console.log(a,signal)
 await click('play')
}
const example=async i=>{await click('open');await click('example:'+i);await $('#modal').waitFor({state:'hidden'});await ready()}
const small=process.argv.includes('small')
try{
 await page.goto(process.env.BASS_TUBE_URL??'http://127.0.0.1:5374/')
 await ready()
 if(process.argv.includes('extended')){
  assert.equal(await page.evaluate(()=>window.signals.length),0)
  await click('markers');await $('.marker').first().click();await $('dialog .toggle').last().click()
  await click('lockHole');await ready()
  const pin=JSON.parse(await save('save','pin.json'))
  assert(pin.params.holeOverrides.some(h=>h.diameter))
  await click('open');await click('new');await ready()
  await page.evaluate(()=>{
   for(const name of ['C1','D2','F2','G2']){
    const el=document.querySelector('[data-key="note"]')
    el.value=name;el.dispatchEvent(new Event('change',{bubbles:true}))
   }
  })
  await ready()
  assert.equal(await $('.key strong').first().textContent(),'G2')
  await shot('race')
  const race=JSON.parse(await save('save','race.json'))
  assert.equal(race.params.note,'G2')
  await click('open')
  const [dialog]=await Promise.all([page.waitForEvent('filechooser'),click('upload')])
  await dialog.setFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({version:1,params:{holeCount:3,sliderSteps:3}}))})
  await $('#modal').waitFor({state:'hidden'})
  assert.deepEqual(JSON.parse(await save('save','after.json')),race)
  await click('open');await click('new');await ready()
  await input('scale').selectOption('custom');await ready()
  await click('interval:7');await ready();assert.equal(await $('.key').count(),4)
  await click('interval:8');await ready();assert.equal(await $('.key').count(),5)
  await click('source:whistle');await ready()
  await input('whistleHead').selectOption('axial');await ready()
  await input('termination').selectOption('stopped');await ready();await shot('axial')
  await click('export');assert.equal(await btn('stl:cap').count(),0);await click('close')
  await input('mode').selectOption('length');await ready()
  await click('audioSettings');await input('audio.model').selectOption('simple');await click('close');await play()
  await click('open');await click('new');await ready()
  await input('count').selectOption('1');await $('#error').waitFor()
  await shot('alternative')
  if(await btn('autoAlternative').count())await click('autoAlternative')
  else await click('restore')
  await ready()
  await click('open');await click('new');await ready()
  await click('play');await input('note').selectOption('A2');await ready()
  assert.equal(await btn('play').getAttribute('title'),appMessages.en['app.play'])
  await shot('changed')
  assert.equal(errors.length,0);console.log('PASS extended');await browser.close();process.exit(0)
 }
 if(small){
  await page.setViewportSize({width:390,height:844})
  await shot('phone')
  await click('drawer');await input('note').selectOption('D2');await ready()
  if(await $('aside').isVisible())await page.keyboard.press('Escape')
  await click('note:2');await play();await click('view:section');await shot('phone-section');await click('view:solid')
  await save('save','phone.json');await click('open');await load('upload','phone.json');await $('#modal').waitFor({state:'hidden'});await ready()
  await click('export');await shot('phone-export');await stl('body','phone');await click('close')
  await click('page:sound');await shot('phone-sound')
  await click('page:journal');await click('freeze');await click('addTake');await shot('phone-log')
 }else{
  await click('open');await click('new');await ready()
  assert.equal(await $('.key').count(),5)
  await shot('start')
  await click('note:2');await play();await play('sequence')
  await click('wav');const wav=await save('soundFile:scale','scale.wav');assert.equal(wav.readUInt32LE(24),44100)
  await click('export');const size=await stl('body','first');await click('close')
  const old=await $('#stats').innerText(),pitch=await $('.selected.key').innerText()
  await field('outer',20.5);await ready()
  assert.notEqual(await $('#stats').innerText(),old)
  console.log('Design update',old,'→',await $('#stats').innerText(),pitch,'→',await $('.selected.key').innerText())
  await play();await click('export');assert.notEqual(size,await stl('body','updated'));await click('close')
  await click('view:section');await shot('section')
  await click('view:parts');await shot('parts');await click('view:solid')
  await $('details[data-section=geometry] .sub summary').click()
  await field('fold.0',179);await $('#modal').waitFor({state:'hidden'});await ready()
  console.log('fold',await input('fold.0').inputValue(),await $('#toast').innerText());await click('page:sound');await click('profile:1');await shot('analysis')
  await click('field');await $('#field0').waitFor();await click('radiators');await $('#radiators table').waitFor()
  await $('#field').scrollIntoViewIfNeeded();await shot('field')
  await click('page:design')
  const json=JSON.parse(await save('save','saved.json'))
  console.log('coords',json.params.holeOverrides.length,json.params.foldOffsets,json.audio.calibration)
  assert.equal(json.params.holeOverrides.length,4)
  assert(json.params.foldOffsets.some(x=>x!==0))
  await click('open');await click('new');await ready()
  await click('open');await load('upload','saved.json');await $('#modal').waitFor({state:'hidden'});await ready()
  assert.deepEqual(JSON.parse(await save('save','copy.json')),json)
  await $('details[data-section=printer] summary').click()
  await field('height',40);await $('.status.tooTall').waitFor({state:'attached'})
  assert(await btn('export').isEnabled());await shot('height-warning');await click('undo');await ready()
  await click('page:journal');await input('conditions').fill('Control A');await click('freeze');await btn('addTake').waitFor()
  for(let n=0;n<2;n++){
   await click('addTake')
   for(const [j,x] of [65.2,73.4,82.4,87.5,98.1].entries())await input('take.'+j).fill(String(x+n*.2))
   await click('commitTake')
  }
  await shot('journal')
  const log=JSON.parse(await save('saveLog','log.json'));assert.equal(log.takes.length,2)
  await click('newLog');await click('clearLog');await load('loadLog','log.json');await btn('refine').waitFor()
  assert.deepEqual(JSON.parse(await save('saveLog','log2.json')),log)
  await click('refine');await $('#proposal h3').waitFor({timeout:80000});await shot('tuning')
  await click('fit');await $('#proposal h3').waitFor({timeout:60000})
  await load('record','scale.wav');await input('ordered').waitFor();await shot('record');await click('cancelTake')
  await click('page:design');await click('open');await click('new');await ready();await click('page:journal')
  assert(await btn('refine').isDisabled());assert.deepEqual(JSON.parse(await save('saveLog','log3.json')),log)
  await click('page:design')
  for(let i=0;i<4;i++){
   await example(i);await shot('demo'+i);await play()
   await click('export')
   for(const part of ['body','mouthpiece','cap',...(i===1?['slider']:[])])await stl(part,'demo'+i)
   await click('close')
   if(i===1){
    await click('page:journal');await click('newLog');await click('clearLog');await click('freeze');await btn('saveLog').first().waitFor()
    await click('page:design');await click('note:3');await click('page:journal')
    assert((await $('#lab').innerText()).includes(labMessages.en['lab.transferBlocked']));await click('page:design')
   }
  }
  await click('open');await click('new');await ready()
  await input('kind').selectOption('slider');await ready()
  await click('export');await stl('end','slider');await click('close')
 }
 assert.equal(errors.length,0)
 console.log('PASS')
}catch(e){
 console.error(e);await shot('failure');console.log((await $('body').innerText()).slice(-1100));process.exitCode=1
}finally{await browser.close()}
