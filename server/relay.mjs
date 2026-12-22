import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

// A single simulation per relay. Never forward hardware addresses, intake or dispatch records.
export function mobileFrame(s) {
  const id = s.selectedCase;
  if (![1,2,3].includes(id)) throw Error('Unknown case');
  const current = s['case'+id];
  const units = id === 1 ? [{lngLat:current.ambulanceLngLat}] :
    id === 2 ? [current.east,current.north] : [current.ambulanceA,current.ambulanceB];
  const point = ({lngLat}) => {
    if (!Array.isArray(lngLat) || lngLat.length !== 2 || !lngLat.every(Number.isFinite)) throw Error('Invalid location');
    return lngLat;
  };
  const cars=s.vehicles.slice(0,120);
  const heading=degrees=>Number.isFinite(degrees)?Math.round(degrees*10)/10:null;
  const unitHeadings=id===1?[current.ambulanceBearing]:units.map(u=>u.bearing);
  return {
    time:Number.isFinite(s.timestamp)?s.timestamp:0,
    ids:cars.map((c,i)=>Number.isSafeInteger(c.id)?c.id:i+1),
    directions:cars.map(c=>['N','S','E','W'].includes(c.type)?c.type:'?'),
    headings:cars.map(c=>heading(c.bearing)),
    unitHeadings:unitHeadings.map(heading),
    leg:id===3?Math.max(0,Math.min(4,current.ambulanceB.currentWaypointIdx|0)):0,
    signals:['e','n','w','s'].map(d=>s.signals[d+'Green']?'G':s.signals[d+'Yellow']?'Y':'R').join(''),
    id, active: !!current.isSimulationRunning && !current.trafficCycleActive,
    paused: !!current.isFrozen, priority: !!s.signals.isPreempted,
    phase: id === 2 ? current.phase : '', diverted: !!current.deadlockDetected,
    units:units.map(point), cars:cars.map(point)
  };
}

export function relay(key) {
  if (!key) throw Error('Set SEMTOS_KEY for the publisher');
  const phones = new Set();
  let availableCase=0, requestTime=0, requestedCase=0, report;
  let last = '', updated = 0;
  const server = createServer(async (req,res) => {
    const reply = (status,data={}) => {
      res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(data));
    };
    if (req.method === 'GET' && req.url === '/health') return reply(200,{ok:true});
    if (req.method === 'GET' && req.url === '/events') {
      if (phones.size >= 100) return reply(503);
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'});
      phones.add(res);
      res.on('close',()=>phones.delete(res));
      res.write(Date.now()-updated < 2000 ? last : ': connected\n\n');
      return;
    }
    // A phone may ask for the current simulation. Only the dashboard can approve it.
    if(req.method==='POST' && req.url==='/request-start'){
      if(req.headers['x-semtos-case']!==String(availableCase) || !availableCase ||
          Date.now()-updated>2500 || Date.now()-requestTime<5000) return reply(409);
      // Only fixed simulation categories travel upstream. Never copy free-text intake into telemetry.
      const code=req.headers['x-semtos-report'];
      if(typeof code!=='string' || !/^[01][1-5][1-3]$/.test(code) || (availableCase===1 && code[0]!=='0')) return reply(400);
      report={
        unit: Number(code[0]),
        condition: ['', 'Stable', 'Deteriorating', 'Critical', 'Unknown', 'Awaiting pickup'][code[1]],
        priority: ['', 'Routine', 'Urgent', 'Critical'][code[2]]
      };
      requestedCase=availableCase;
      requestTime=Date.now();
      return reply(202);
    }
    if (req.method !== 'POST' || req.url !== '/publish') return reply(404);
    if (req.headers.authorization !== 'Bearer '+key) return reply(403);
    try {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 256000) return reply(413);
      }
      const frame=mobileFrame(JSON.parse(body));
      availableCase=frame.active?0:frame.id;
      last = 'data: '+JSON.stringify(frame)+'\n\n';
      updated = Date.now();
      for (const phone of phones) {
        if (phone.writableNeedDrain) phone.destroy();
        else phone.write(last);
      }
      const startRequest=availableCase===requestedCase && requestedCase && Date.now()-requestTime<3000;
      reply(200,{phones:phones.size,...(startRequest?{requestedCase,report}:{})});
      requestedCase=0;report=null;
    } catch { reply(400); }
  });
  const heartbeat = setInterval(()=>{
    if (Date.now()-updated > 2000) for(const phone of phones) phone.write(': waiting\n\n');
  },2000).unref();
  server.on('close',()=>clearInterval(heartbeat));
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  relay(process.env.SEMTOS_KEY).listen(Number(process.env.PORT || 8787));
}
