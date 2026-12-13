import {setCoreLanguage} from './core/src/messages.js'
import app from './app-messages.js'
import parameters from './parameters-messages.js'
import sketch from './sketch-messages.js'
import lab from './lab-messages.js'
import shared from './shared-messages.js'

const preferenceKey='bass-tube-studio-language'
const catalogs={en:{},ru:{}}
for(const group of [app,parameters,sketch,lab,shared]){
 for(const locale of Object.keys(catalogs))Object.assign(catalogs[locale],group[locale])
}
const resolveLanguage=value=>{
 const code=String(value??'').toLowerCase().split('-')[0]
 return Object.hasOwn(catalogs,code)?code:'en'
}
let language='en'
export const getLanguage=()=>language
export function setLanguage(value,{remember=false}={}){
 language=resolveLanguage(value)
 setCoreLanguage(language)
 if(globalThis.document)document.documentElement.lang=language
 if(remember){
  try{globalThis.localStorage?.setItem(preferenceKey,language)}catch{}
 }
}
function browserLanguage(){
 try{
  const saved=globalThis.localStorage?.getItem(preferenceKey)
  if(Object.hasOwn(catalogs,saved))return saved
 }catch{}
 return globalThis.navigator?.language
}
setLanguage(globalThis.document?browserLanguage():'en')

export function t(key,values={}){
 const message=catalogs[language][key]??catalogs.en[key]??key
 return message.replace(/\{(\w+)\}/g,(token,name)=>{
  if(!Object.hasOwn(values,name))return token
  const value=values[name]
  return typeof value==='number'?formatNumber(value,{maximumFractionDigits:6}):String(value)
 })
}
const numberFormats=new Map()
export function formatNumber(value,options={}){
 const key=language+JSON.stringify(options)
 if(!numberFormats.has(key))numberFormats.set(key,new Intl.NumberFormat(language,options))
 return numberFormats.get(key).format(value)
}
export const plural=count=>new Intl.PluralRules(language).select(count)
export const formatList=items=>new Intl.ListFormat(language).format(items)
