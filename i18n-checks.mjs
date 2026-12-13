import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import appMessages from './ui/app-messages.js'
import labMessages from './ui/lab-messages.js'
import parameterMessages from './ui/parameters-messages.js'
import sharedMessages from './ui/shared-messages.js'
import sketchMessages from './ui/sketch-messages.js'

const catalogKeys=new Set()
const placeholders=value=>[...value.matchAll(/\{(\w+)\}/g)].map(match=>match[1]).sort()
for(const catalog of [appMessages,labMessages,parameterMessages,sharedMessages,sketchMessages]){
 assert.deepEqual(Object.keys(catalog.en).sort(),Object.keys(catalog.ru).sort(),'Catalog keys differ by language')
 for(const [key,value] of Object.entries(catalog.en)){
  assert(!catalogKeys.has(key),'Duplicate message key: '+key)
  catalogKeys.add(key)
  assert.deepEqual(placeholders(value),placeholders(catalog.ru[key]),'Interpolation fields differ for '+key)
 }
}

const url=process.env.BASS_TUBE_URL??'http://127.0.0.1:5374/'
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
const errors=[]
const cyrillic=/[\u0400-\u052f]/

async function open(locale,viewport={width:1366,height:768}){
 const page=await browser.newPage({locale,viewport})
 page.on('pageerror',error=>errors.push(error))
 await page.goto(url)
 await ready(page)
 return page
}

const action=(page,key)=>page.locator('[data-do="'+key+'"]').first()
const field=(page,key)=>page.locator('[data-key="'+key+'"]')
const ready=page=>page.locator('.status:not(.busy):not(.invalid)').waitFor({state:'attached'})

async function checkLanguage(page,language){
 await page.waitForFunction(value=>document.documentElement.lang===value,language)
 assert.equal(await field(page,'language').inputValue(),language)
 for(const [tab,message] of [['design','design'],['sound','acoustics'],['journal','measurements']]){
  assert.equal((await action(page,'page:'+tab).innerText()).trim(),appMessages[language]['app.'+message])
 }
}

async function visibleStrings(page){
 return page.locator('body').evaluate(body=>[
  body.innerText,
  ...[...body.querySelectorAll('[title],[aria-label],[placeholder],option')].filter(element=>
   (element.tagName==='OPTION'?element.closest('select'):element).getClientRects().length
  ).flatMap(element=>[
   element.getAttribute('title'),element.getAttribute('aria-label'),element.getAttribute('placeholder'),
   element.tagName==='OPTION'?element.textContent:''
  ])
 ].filter(Boolean).join('\n'))
}

async function checkEnglishSurface(page){
 const strings=await visibleStrings(page)
 const localLanguageName=await field(page,'language').locator('option[value="ru"]').textContent()
 const englishStrings=strings.replaceAll(localLanguageName,'')
 assert(!cyrillic.test(englishStrings),englishStrings.split('\n').filter(line=>cyrillic.test(line)).join('\n'))
}

try{
 const fallback=await open('fr-FR')
 await checkLanguage(fallback,'en')
 await checkEnglishSurface(fallback)
 await action(fallback,'open').click()
 await fallback.locator('#modal').waitFor()
 await checkEnglishSurface(fallback)
 await action(fallback,'close').click()
 await action(fallback,'view:layout').click()
 await fallback.locator('#plan2d .handle').first().waitFor()
 await checkEnglishSurface(fallback)
 await action(fallback,'view:section').click()
 await checkEnglishSurface(fallback)
 await action(fallback,'view:solid').click()
 await field(fallback,'count').selectOption('1')
 await fallback.locator('#error p').waitFor()
 const diagnostic=fallback.locator('#error p')
 const englishError=await diagnostic.innerText()
 assert(!cyrillic.test(englishError))
 await field(fallback,'language').selectOption('ru')
 await checkLanguage(fallback,'ru')
 assert(cyrillic.test(await diagnostic.innerText()))
 await field(fallback,'language').selectOption('en')
 await checkLanguage(fallback,'en')
 assert.equal(await diagnostic.innerText(),englishError)
 await fallback.close()

 const russian=await open('ru-RU')
 await checkLanguage(russian,'ru')
 assert.equal(await action(russian,'play').getAttribute('title'),appMessages.ru['app.play'])
 assert((await russian.locator('#side').innerText()).includes(parameterMessages.ru['parameters.outer']))
 await field(russian,'note').selectOption('D2')
 await ready(russian)
 await action(russian,'page:sound').click()
 assert((await russian.locator('#lab').innerText()).includes(labMessages.ru['lab.acousticField']))
 const heading=russian.locator('#lab h1')
 assert((await heading.innerText()).includes('D2'))
 await action(russian,'field').click()
 await russian.locator('#field0').waitFor()

 await field(russian,'language').selectOption('en')
 await checkLanguage(russian,'en')
 assert((await heading.innerText()).includes('D2'))
 assert((await russian.locator('#lab').innerText()).includes(labMessages.en['lab.acousticField']))
 assert.equal(await russian.locator('#field0').count(),1)
 assert((await russian.locator('#time').innerText()).endsWith(' '+labMessages.en['lab.ms']))
 await action(russian,'audioSettings').click()
 assert.equal(await russian.locator('dialog h2').innerText(),labMessages.en['lab.audioSettings'])
 await checkEnglishSurface(russian)
 await action(russian,'close').click()

 await action(russian,'page:journal').click()
 await action(russian,'freeze').click()
 await action(russian,'addTake').waitFor()
 await field(russian,'language').selectOption('ru')
 await checkLanguage(russian,'ru')
 assert.equal(await action(russian,'addTake').innerText(),labMessages.ru['lab.enterScale'])
 await field(russian,'language').selectOption('en')
 await checkLanguage(russian,'en')
 await checkEnglishSurface(russian)
 await russian.reload()
 await ready(russian)
 await checkLanguage(russian,'en')
 await russian.close()

 const small=await open('ru-RU',{width:390,height:844})
 await checkLanguage(small,'ru')
 assert(await field(small,'language').isVisible())
 await action(small,'drawer').click()
 assert((await small.locator('#side').innerText()).includes(parameterMessages.ru['parameters.outer']))
 await small.close()

 assert.deepEqual(errors,[])
 console.log('PASS · English fallback, Russian detection, live switching, persistence, and mobile language selection')
}finally{
 await browser.close()
}
