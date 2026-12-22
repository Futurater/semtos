// Preview only the public UI bundled in the debug APK and its read-only event stream.
import { createServer, get, request } from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const apk='build/SEMTOS.apk';
const files=new Map([['/SEMTOS.apk',['application/vnd.android.package-archive',readFileSync(apk)]]]);
for(const file of ['index.html','map.js','route.js','runs.js','app.js']){
  const body=execFileSync('unzip',['-p',apk,'assets/'+file],{maxBuffer:12*1024*1024});
  files.set(file==='index.html'?'/':'/'+file,[file==='index.html'?'text/html; charset=utf-8':'text/javascript',body]);
}
createServer((req,res)=>{
  if(req.method==='POST' && req.url==='/request-start' && /^[123]$/.test(req.headers['x-semtos-case'])){
    const start=request('http://127.0.0.1:8787/request-start',{method:'POST',headers:{'x-semtos-case':req.headers['x-semtos-case'],'x-semtos-report':req.headers['x-semtos-report']||''}},reply=>{
      reply.resume();
      res.writeHead(reply.statusCode).end();
    });
    start.on('error',()=>res.writeHead(503).end());
    start.end();
    return;
  }
  if(req.method!=='GET') return res.writeHead(405).end();
  if(req.url==='/events'){
    const relay=get('http://127.0.0.1:8787/events',stream=>{
      res.writeHead(stream.statusCode,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
      stream.on('error',()=>res.destroy());
      stream.pipe(res);
    });
    relay.on('error',()=>res.destroy());
    res.on('close',()=>relay.destroy());
    return;
  }
  const file=files.get(req.url);
  if(!file) return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':file[0],'Content-Length':file[1].length,'Cache-Control':'no-store'});
  res.end(file[1]);
}).listen(Number(process.env.PREVIEW_PORT || 8788));
