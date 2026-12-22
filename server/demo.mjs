// Local-only viewer. Both phone frames use the installed APK preview and its event stream.
import { createServer, request } from 'node:http';
import { readFileSync } from 'node:fs';

const phonePaths = new Set(['/phone','/app.js','/map.js','/route.js','/runs.js','/events','/request-start']);
createServer((req,res)=>{
  if(req.headers.host !== '127.0.0.1:8790') return res.writeHead(403).end();
  const path=req.url.split('?')[0];
  if(path==='/demo'){
    res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','x-frame-options':'SAMEORIGIN'});
    return res.end(readFileSync(new URL('./demo.html',import.meta.url)));
  }
  const port=phonePaths.has(path)?8788:3000;
  const headers={...req.headers,host:'127.0.0.1:'+port,connection:'close'};
  const upstream=request({hostname:'127.0.0.1',port,path:path==='/phone'?'/':req.url,method:req.method,headers},reply=>{
    res.writeHead(reply.statusCode,reply.headers);
    reply.on('error',()=>res.destroy());
    reply.pipe(res);
  });
  upstream.on('error',()=>res.writeHead(502).end('Start the dashboard and APK preview first.'));
  res.on('close',()=>upstream.destroy());
  req.pipe(upstream);
}).listen(8790,'127.0.0.1',()=>console.log('http://127.0.0.1:8790/demo'));
