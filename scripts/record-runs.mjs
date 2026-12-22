// Run with a production build. Capture the same packets sent by the 3D dashboard,
// isolated from the operator's running dashboard, relay and physical devices.
import puppeteer from 'puppeteer-core';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','3198'],{stdio:'inherit',env:{...process.env,SEMTOS_RELAY:''}});
let browser;
try{
 browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--enable-unsafe-swiftshader','--disable-background-timer-throttling']});
 for(const id of (process.argv.length>2?process.argv.slice(2).map(Number):[1,2,3])){
  const page=await browser.newPage();
  await page.setViewport({width:560,height:400});
  await page.setRequestInterception(true);
  const frames=[];
  let done=false;
  page.on('pageerror',e=>console.error(e.message));
  page.on('request',r=>{
    if(r.url().includes('/api/esp32'))return r.abort();
    if(r.url().endsWith('/api/v2x') && r.method()==='POST'){
      const s=JSON.parse(r.postData()).payload;
      if(s?.selectedCase===id && !done){
        const unit=s['case'+id];
        if(unit.isSimulationRunning && !unit.trafficCycleActive){
          if(frames.length%40===0)console.log(id,frames.length,s.vehicles.length,unit.phase||unit.ambulanceB?.currentWaypointIdx||'');
          frames.push(s);
        }else if(frames.length>2)done=true;
      }
    }
    return r.continue();
  });
  await page.goto('http://127.0.0.1:3198');
  await page.waitForSelector('.demo-toggle');
  await page.waitForFunction(()=>document.querySelector('.connections strong'));
  if(!await page.$('.demo-grid'))await page.click('.demo-toggle');
  await page.waitForSelector('.demo-grid button',{timeout:5000});
  await page.evaluate(n=>document.querySelectorAll('.demo-grid button')[n-1].click(),id);
  for(let i=0;i<420 && !done;i++)await new Promise(r=>setTimeout(r,500));
  console.log('case',id,frames.length,'finished',done);
  if(!done)throw Error('Incomplete capture for case '+id);
  if(frames.length)fs.writeFileSync('build/run'+id+'.json',JSON.stringify(frames));
  await page.close();
 }
}finally{await browser?.close();server.kill();}
