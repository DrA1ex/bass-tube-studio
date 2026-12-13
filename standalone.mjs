import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {extname} from 'node:path'
const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'}
const port=Number(process.env.PORT||5374)
const root=new URL('./dist/',import.meta.url)
createServer(async(req,res)=>{
 const path=req.url.split('?')[0]
 if(!/^\/(?:[a-zA-Z0-9._-]+\/)*[a-zA-Z0-9._-]*$/.test(path)||path.includes('..')){
  res.writeHead(404);res.end();return
 }
 try{
  const file=path==='/'?'index.html':path.slice(1)
  const data=await readFile(new URL(file,root))
  res.writeHead(200,{'Content-Type':types[extname(file)]||'text/plain','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' data:; object-src 'none'"})
  res.end(data)
 }catch{res.writeHead(404);res.end()}
}).listen(port,'127.0.0.1',()=>console.log('Bass Tube Studio · http://127.0.0.1:'+port+'/'))
