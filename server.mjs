import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {extname} from 'node:path'
import {files} from './build.mjs'
const port=Number(process.env.PORT||5374)
const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'}
createServer(async(req,res)=>{
 const url=req.url.split('?')[0], file=files.get(url==='/'?'/index.html':url)
 if(!file){res.writeHead(404);res.end();return}
 try{
  const path=file.slice(5)
  const data=await readFile(/^three\.|^icons\.svg|^core\/|woff2$|LICENSE/.test(path)?file:'ui/'+path)
  res.writeHead(200,{'Content-Type':types[extname(file)]||'text/plain','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' data:; object-src 'none'"})
  res.end(data)
 }catch{res.writeHead(500);res.end()}
}).listen(port,'127.0.0.1',()=>console.log('Bass Tube Studio · http://127.0.0.1:'+port+'/'))
