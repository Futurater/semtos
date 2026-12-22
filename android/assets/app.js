const $=s=>document.querySelector(s);
const canvas=$('canvas'), ctx=canvas.getContext('2d');
const xy=([lon,lat])=>[(lon-77.6079337)*108480,(12.9750849-lat)*111320];
const length=([x,y])=>Math.hypot(x,y);
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1]];
const mix=(a,b,t)=>a+(b-a)*t;
const lerp=(a,b,t)=>[mix(a[0],b[0],t),mix(a[1],b[1],t)];
const angle=(a,b)=>Math.atan2(b[1]-a[1],b[0]-a[0]);
const turn=(a,b,t)=>a+Math.atan2(Math.sin(b-a),Math.cos(b-a))*t;
let liveFrame, replay, frame, last, selected=0, following=true, alerting=false;
let trip=null, pendingUntil=0, startError='';
let respond=localStorage.role==='respond';
let chosenDirection=null, approachingUnit=null;
function setText(selector,value){
  const node=$(selector);
  if(node.textContent!==value)node.textContent=value;
}
function icon(selector,id){
  const node=$(selector);
  if(node.getAttribute('href')!=='#'+id)node.setAttribute('href','#'+id);
}
function route(...names){
  const points=names.flatMap(n=>roads[n]).map(xy);
  const distances=[0];
  for(let i=1;i<points.length;i++) distances.push(distances[i-1]+length(sub(points[i],points[i-1])));
  const total=distances.at(-1);
  function at(m){
    if(m<=0)return points[0];
    if(m>=total)return points.at(-1);
    const i=distances.findIndex(d=>d>=m);
    return lerp(points[i-1],points[i],(m-distances[i-1])/(distances[i]-distances[i-1]));
  }
  function nearest([x,y]){
    let best=Infinity, progress=0;
    for(let i=1;i<points.length;i++){
      const [a,b]=points[i-1], [dx,dy]=sub(points[i],points[i-1]);
      const t=Math.max(0,Math.min(1,((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy||1)));
      const dist=Math.hypot(x-a-t*dx,y-b-t*dy);
      if(dist<best){best=dist;progress=mix(distances[i-1],distances[i],t);}
    }
    return progress;
  }
  return {points,total,at,nearest,heading:m=>angle(at(m-8),at(m+8))};
}
const east=route('eastIn','eastOut'),west=route('westIn','westOut','westExit');
const north=route('brigadeIn','northOut'),south=route('southIn','brigadeOut');
const diversion=route('westIn','northOut','cubbon','central','westExit');
const routes=[east,west,north,south];
function itinerary(i){
  if(frame?.id===3) return i?diversion:north;
  return i?north:east;
}

// Cache district geometry separately from text and moving traffic.
const shapes={}, labels=[];
for(const {geometry:g,properties:p} of mapData.features){
  if(g.type==='Point'){
    if(p.name && p.name.length<34) labels.push({pt:xy(g.coordinates),name:p.name,kind:'place',a:0});
    continue;
  }
  const key=p.kind==='main'?'main'+Math.round(p.widthMeters||9):p.kind;
  const path=shapes[key] ||= new Path2D();
  for(const line of g.type==='Polygon'?g.coordinates:[g.coordinates]){
    const pts=line.map(xy);
    pts.forEach((v,i)=>i?path.lineTo(...v):path.moveTo(...v));
    if(g.type==='Polygon') path.closePath();
    else if(p.name && p.kind!=='path'){
      let remaining=0;
      for(let i=1;i<pts.length;i++){
        const d=length(sub(pts[i],pts[i-1]));
        if(remaining<=0 && d>15){
          labels.push({pt:lerp(pts[i-1],pts[i],.5),name:p.name,kind:p.kind,a:angle(pts[i-1],pts[i])});
          remaining=145;
        }
        remaining-=d;
      }
    }
  }
}
const atlas=document.createElement('canvas'), pen=atlas.getContext('2d');
const resolution=1.65;
atlas.width=2400*resolution;atlas.height=1900*resolution;
pen.scale(resolution,resolution);pen.translate(1250,1040);
pen.fillStyle='#e9edf1';pen.fillRect(-1250,-1040,2400,1900);
for(const [key,color] of Object.entries({water:'#9cd6ef',green:'#bce8d0',building:'#dce3e8'})){
  if(key==='building'){
    pen.save();pen.translate(.85,1.15);
    pen.fillStyle='#c9d3da';pen.fill(shapes[key],'evenodd');pen.restore();
  }
  pen.fillStyle=color;pen.fill(shapes[key],'evenodd');
  if(key==='building'){pen.strokeStyle='#ced9df';pen.lineWidth=.5;pen.stroke(shapes[key]);}
}
// Low contrast canopy texture, clipped to the mapped green areas.
pen.save();pen.clip(shapes.green,'evenodd');
let seed=37;
const random=()=> (seed=seed*16807%2147483647)/2147483647;
for(let i=0;i<10500;i++){
  const x=random()*2400-1250,y=random()*1900-1040;
  pen.fillStyle=i%2?'#80c8a33b':'#e1f8da55';
  pen.beginPath();pen.arc(x,y,3+random()*5,0,2*Math.PI);pen.fill();
}
pen.restore();
pen.lineCap='round';pen.lineJoin='round';
function ink(path,color,width){pen.lineWidth=width;pen.strokeStyle=color;pen.stroke(path);}
ink(shapes.path,'#fafbf8',2.8);
ink(shapes.street,'#c6d0d8',8);ink(shapes.street,'#fffefa',6.7);
const highways=Object.keys(shapes).filter(k=>k.startsWith('main'));
for(const key of highways) ink(shapes[key],'#afbecb',+key.slice(4)+2.6);
for(const key of highways) ink(shapes[key],'#fffcf5',+key.slice(4)+1.2);
pen.setLineDash([3,4]);
for(const key of highways) if(+key.slice(4)>6) ink(shapes[key],'#bfccd4',.55);
pen.setLineDash([]);
// Painted crossings perpendicular to the four approaches.
for(const r of routes){
  const m=r.nearest([0,0])-(r===east || r===south?29:15);
  pen.save();pen.translate(...r.at(m));pen.rotate(r.heading(m));
  pen.fillStyle='#afbfca';
  for(let j=-4;j<=4;j++)pen.fillRect(-2,j,4,.48);
  pen.restore();
}
let w,h,dpr,center=[0,0],zoom=1.6,rotation=0,targetZoom=2.05,manual=false,northUp=false;
// Keep the follow point inside the unobstructed map as the sheet changes size.
let anchorX,anchorY,viewWidth,viewHeight;
function measureMap(){
  const top=$('header').getBoundingClientRect().bottom;
  const sheet=$('footer').getBoundingClientRect();
  const side=matchMedia('(orientation:landscape) and (min-width:540px),(min-width:850px)').matches;
  viewWidth=side?w-sheet.right:w;
  viewHeight=side?h:Math.max(1,sheet.top-top);
  anchorX=w-viewWidth/2;
  anchorY=side?h/2:top+viewHeight/2;
  document.body.style.setProperty('--tools-top',Math.round(top+10)+'px');
  document.body.classList.toggle('tight',!side && viewHeight<215);
}
function resize(){
  w=canvas.clientWidth;h=canvas.clientHeight;dpr=Math.min(2,devicePixelRatio);
  canvas.width=w*dpr;canvas.height=h*dpr;measureMap();
}
resize();window.onresize=resize;
const layoutObserver=new ResizeObserver(measureMap);
layoutObserver.observe($('header'));
layoutObserver.observe($('footer'));
function screen([x,y]){
  const dx=x-center[0],dy=y-center[1],c=Math.cos(rotation),s=Math.sin(rotation);
  return [anchorX+(dx*c-dy*s)*zoom,anchorY+(dx*s+dy*c)*zoom];
}
function text(name,x,y,a,color,size){
  ctx.save();ctx.translate(x,y);ctx.rotate(a);
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='600 '+size+'px system-ui';
  ctx.lineJoin='round';ctx.strokeStyle='#ffffffef';ctx.lineWidth=3.5;ctx.strokeText(name,0,0);
  ctx.fillStyle=color;ctx.fillText(name,0,0);ctx.restore();
}
function streetNames(occupied){
  const used=new Set();
  for(const {pt,name,a,kind} of labels){
    if(used.has(name)) continue;
    let [x,y]=screen(pt);
    if(kind==='main'){
      const offset=zoom*7+10;
      x+=Math.sin(a+rotation)*offset;
      y-=Math.cos(a+rotation)*offset;
    }
    if(x<35||x>w-35||y<35||y>h-30)continue;
    let tilt=kind==='place'?0:a+rotation;
    tilt=Math.atan2(Math.sin(tilt),Math.cos(tilt));
    if(Math.abs(tilt)>Math.PI/2)tilt+=Math.PI;
    const rx=Math.abs(Math.cos(tilt))*name.length*3.5+15,ry=Math.abs(Math.sin(tilt))*name.length*3.5+15;
    if(occupied.some(([u,v,r,t])=>Math.abs(x-u)<rx+r && Math.abs(y-v)<ry+t))continue;
    occupied.push([x,y,rx,ry]);used.add(name);
    if(kind==='place'){
      const color=/park/i.test(name)?'#31865a':'#796496';
      circle(x,y-15,7,color);circle(x,y-15,3,'white');
      text(name,x,y,0,color,12);
    }else text(name,x,y,tilt,'#536379',kind==='main'?13:11);
  }
}
function circle(x,y,r,color){
  ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
}
function highlight(path,m){
  const points=[path.at(m)];
  for(let i=m+5;i<path.total;i+=5)points.push(path.at(i));
  points.push(path.at(path.total));
  ctx.beginPath();points.forEach((v,i)=>i?ctx.lineTo(...screen(v)):ctx.moveTo(...screen(v)));
  ctx.lineCap='round';ctx.lineJoin='round';
  const width=Math.max(5,Math.min(10,zoom*3.7));
  for(const [color,size] of [['#fffffff0',width+6],['#184994',width+3],['#327bf3',width]]){
    ctx.strokeStyle=color;ctx.lineWidth=size;ctx.stroke();
  }
  for(let i=path.total-20;i>m+22/zoom;i-=88/zoom){
    const [x,y]=screen(path.at(i));
    if(x<0||y<0||x>w||y>h)continue;
    ctx.save();ctx.translate(x,y);ctx.rotate(path.heading(i)+rotation);
    const r=Math.min(3.4,width*.42);
    ctx.beginPath();ctx.moveTo(-r,-r);ctx.lineTo(1,0);ctx.lineTo(-r,r);
    ctx.lineWidth=2;ctx.strokeStyle='#f2fcff';ctx.stroke();ctx.restore();
  }
}

// Bake the small vehicle illustrations once. Only the emergency lights
// change between frames, even while the camera turns and zooms.
function vehicleSprite(color,ambulance=false){
  const sprite=document.createElement('canvas');
  sprite.width=80;sprite.height=120;
  const c=sprite.getContext('2d');
  c.translate(40,60);c.scale(2,2);
  function box(x,y,w,h,r,fill){
    c.beginPath();
    if(c.roundRect)c.roundRect(x,y,w,h,r);else c.rect(x,y,w,h);
    c.fillStyle=fill;c.fill();
  }
  const radius=ambulance?4:8;
  c.shadowColor='#142f4a66';c.shadowBlur=6;c.shadowOffsetY=4;
  box(-12,-23,24,46,radius+1,'#ffffff');
  c.shadowColor='transparent';
  box(-11,-22,22,44,radius,'#263a4e');
  box(-9.8,-20.8,19.6,41.6,radius-1,color);
  box(-9,-15,18,29,5,'#1d354d');
  box(-8,-14,16,5,2,'#567893');
  box(-7,-8,14,16,3,color);
  box(-6,-7,2,13,1,'#ffffff5c');
  for(const side of [-9,4]){
    box(side,-20,5,2,1,'#fff7cd');
    box(side,17,5,3,1,'#e84445');
  }
  if(ambulance){
    box(-10,-6,20,26,2,'#ffffff');
    for(const side of [-10,8])box(side,-4,2,21,1,'#ef423c');
    box(-6,4,12,4,1,'#df263b');box(-2,0,4,12,1,'#df263b');
    box(-10,-11,20,6,2,'#1f3451');
    box(-8,15,16,2,1,'#d1dce5');
  }
  return sprite;
}
const carSprites=['#34718e','#e4d6b5','#364964','#d75745','#fcfcfa','#7697ac','#eeaf43'].map(color=>vehicleSprite(color));
const medicSprite=vehicleSprite('#ffffff',true);
function vehicle(pt,heading,i,ambulance,now){
  const [x,y]=screen(pt);
  if(x< -40||x>w+40||y< -40||y>h+40)return;
  ctx.save();ctx.translate(x,y);ctx.rotate(heading+rotation+Math.PI/2);
  const scale=ambulance?Math.min(1.04,Math.max(.55,zoom*.32)):Math.min(.68,Math.max(.2,zoom*.14));
  ctx.scale(scale,scale);
  if(ambulance){
    const glow=ctx.createRadialGradient(0,0,12,0,0,42);
    glow.addColorStop(0,'#146bff66');glow.addColorStop(1,'#1278ff00');circle(0,0,42,glow);
  }
  ctx.drawImage(ambulance?medicSprite:carSprites[Math.abs(i|0)%carSprites.length],-20,-30,40,60);
  if(ambulance){
    for(const [offset,c] of [[-9,'#fc314b'],[1,'#007bff']]){
      ctx.shadowColor=c;ctx.shadowBlur=8+5*Math.sin(now/160+offset/4);
      ctx.fillStyle=c;ctx.fillRect(offset,-10,8,4);
    }
  }
  ctx.restore();
}
let viewIdle=false,previous,received=0,interval=100;
// Keep movement on the sender's timeline even when Wi-Fi delivers packets in bursts.
const samples=[];
let clockOffset=0, displayTime=0;
let chosen=null, roster='', markers=[];
const approach=createApproachCheck(roads);
const carRoutes={E:east,N:north,W:west,S:south};
const roadNames={E:'M.G. Road',W:'M.G. Road',N:'Brigade Road',S:'Kamaraj Road'};
const directions={E:'Eastbound',W:'Westbound',N:'Northbound',S:'Southbound'};
const radians=b=>(b-90)*Math.PI/180;
const carIndex=()=>respond||chosen==null?-1:frame?.ids.indexOf(chosen)??-1;
function decode(data){
  return {...data,geo:data,units:data.units.map(xy),cars:data.cars.map(xy),
    ids:data.ids||[],directions:data.directions||[]};
}
function update(data){
  const same=frame?.id===data.id;
  const now=performance.now();
  if(!same || frame.active!==data.active || data.paused || frame.paused ||
      data.time<=frame.time || data.time-frame.time>500 || !samples.length){
    samples.length=0;
    displayTime=data.time-140;
    clockOffset=now-data.time;
  }else{
    clockOffset=mix(clockOffset,now-data.time,.04);
  }
  samples.push(data);
  if(samples.length>12)samples.shift();
  if(!same && frame){chosen=null;selected=0;viewIdle=false;}
  if(trip && (trip.id!==data.id || (trip.started && !data.active)))clearTrip();
  if(data.active && trip){trip.started=true;pendingUntil=0;}
  if(data.active)startError='';
  frame=data;
  if(selected>=data.units.length)selected=0;
  if(!respond && chosen==null && data.units.length===2)selected=Number(length(data.units[1])<length(data.units[0]));
  statusPanel();
}
function commuterIndex(direction){
  return createApproachCheck.commuterIndex(frame.id,frame.ids,frame.directions,direction);
}
function menu(){
  const select=$('#target');
  select.hidden=respond||!frame?.ids.length;
  $('#selector').hidden=select.hidden;
  if(select.hidden)return;
  if(chosenDirection){
    const i=commuterIndex(chosenDirection);
    chosen=i<0?null:frame.ids[i];
  }
  const key=frame.id+'|'+frame.ids.join(',')+frame.directions.join('');
  if(key!==roster){
    roster=key;
    select.replaceChildren(new Option('Follow nearest ambulance',''));
    for(const dir of Object.keys(carRoutes)){
      const index=commuterIndex(dir);
      if(index>=0)select.append(new Option(roadNames[dir]+' · '+directions[dir],frame.ids[index]));
    }
  }
  const value=String(chosen??'');
  if(select.value!==value)select.value=value;
}
$('#target').onchange=e=>{
  chosen=e.target.value===''?null:Number(e.target.value);
  chosenDirection=frame.directions[carIndex()]||null;
  viewIdle=true;recenter();
};
function vibrateAlert(on){
  if(window.Trip?.vibrateAlert)window.Trip.vibrateAlert(on);
  else navigator.vibrate?.(on?[150,100,150]:0);
}
function statusPanel(){
  menu();
  const ci=carIndex(), tracking=ci>=0;
  $('#drive').setAttribute('aria-pressed',!respond);
  $('#respond').setAttribute('aria-pressed',respond);
  $('#focus').hidden=!frame && !manual;
  $('#switch').hidden=!respond||frame?.units.length!==2||!!pendingUntil;
  $('#player').hidden=!replay;
  const focusLabel=manual?'Recenter':following && (frame?.active || viewIdle)?'Overview':'Follow';
  setText('#focus span',focusLabel);
  $('#focus').setAttribute('aria-label',focusLabel);
  $('#demo').hidden=!!pendingUntil || (!replay && !!frame?.active);
  if(!frame)return;
  const {active,units,priority,id,leg}=frame;
  const paused=frame.paused || replay?.paused;
  const dir=frame.directions[ci];
  const here=tracking?frame.cars[ci]:[0,0];
  const gaps=units.map(p=>length(sub(p,here)));
  const match=tracking && approach({...frame.geo,car:frame.geo.cars[ci],direction:dir});
  const closest=tracking ? (gaps[1]<gaps[0]?1:0) : selected;
  const nearest=match?.warn ? match.index : closest;
  const path=itinerary(nearest),meters=Math.round(gaps[nearest]);
  const road=tracking?carRoutes[dir]:path;
  const passed=tracking ? match?.passed : (path===east?units[nearest][0]>20:path===north && units[nearest][1]<-25);
  const near=!paused && Boolean(match?.warn);
  if(near!==alerting)vibrateAlert(near);
  alerting=near;
  approachingUnit=near?nearest:null;
  $('footer').classList.toggle('urgent',near);
  icon('#stateIcon use',near?'alert':paused?'pause':passed && active?'check':respond?'medic':'radar');
  setText('#link',(replay?'Replay':'Live')+' · 0'+id);
  $('#link').className=replay?'badge replay':'badge live';
  const pt=tracking?here:units[nearest];
  $('#road').textContent=road===diversion?['M.G. Road','Kamaraj Road','Cubbon Road','Central Street','M.G. Road'][leg]:
    road===north||road===south?(pt[1]>0?'Brigade Road':'Kamaraj Road'):'M.G. Road';
  $('#direction').textContent=tracking?'Car '+chosen+' · '+directions[dir]:active?meters+' m from Brigade junction':'Brigade junction · Bengaluru';
  const label=nearest?'Unit B':'Unit A';
  setText('#switch',selected?'Unit B ⇄':'Unit A ⇄');
  $('#phase').textContent='Simulation · '+(paused?'Paused':!active?'Standby':['','Priority','Handoff','Dual response'][id]);
  const stage=({eastGreen:'Eastbound priority',eastClearance:'Clearing junction',northGreen:'Northbound priority',clear:'Junction cleared'})[frame.phase];
  let title=paused?'Simulation paused':!active?'Corridor on standby':passed?'Junction cleared':near?'Ambulance nearby':stage|| (tracking?'Car '+chosen+' · '+directions[dir]:label+' · '+meters+' m');
  let detail=!active?'Waiting for a dispatch from the dashboard.':tracking?label+' · '+meters+' m from your car':passed?'The ambulance has passed Brigade junction.':(road===diversion?'Detour · Leg '+(leg+1)+' of 5':priority?'Signal priority active':'Monitoring junction');
  if(!respond && !tracking && frame.ids.length && !paused && !passed){
    detail='Choose a car above to get alerts when an ambulance approaches from behind.';
  }
  if(!respond && active && !paused){
    if(near){
      title='Ambulance behind you';
      detail=meters+' m from your car · Give way when safe. Keep the junction clear.';
    }else if(passed){
      title='Ambulance passed';
      detail='Watch for other units and follow the signal.';
    }else if(tracking){
      title=directions[dir]+' · Monitoring';
      detail='Nearest ambulance · '+meters+' m away';
    }
  }
  if(respond && trip && trip.started && selected===trip.unit){
    const approach=id===3?(selected?'w':'n'):(selected?'n':'e');
    const lamp=frame.signals?.['enws'.indexOf(approach)];
    const signal=({G:'Green',R:'Red',Y:'Yellow'})[lamp];
    detail=trip.registration+' · '+trip.hospital+' · '+(road===diversion && leg>0?'Detour':signal?'Brigade signal · '+signal:'Monitoring');
  }
  if(respond && !active){
    title=pendingUntil?'Awaiting dashboard approval':'Ready to respond';
    detail=pendingUntil?'Choose Approve start on the dashboard.':startError||'Tap Respond to enter trip details.';
  }
  setText('h1',title);
  setText('#detail',detail);
}
function receive(data){
  liveFrame=data;last=Date.now();
  if(replay && !data.active)return;
  if(replay){
    clearTrip();stopDemo();
    selected=0;following=true;manual=false;
  }
  update(decode(data));
}
function waiting(){
  if(replay||liveFrame)return;
  setText('#link','Standby');
  $('h1').textContent='Waiting for dashboard';
  $('#detail').textContent='Open the dashboard on your Mac to connect.';
}
function disconnect(){
  liveFrame=null;
  if(replay)return;
  clearTrip();
  if(alerting)vibrateAlert(false);
  samples.length=0;previous=null;
  frame=null;viewIdle=false;chosen=null;alerting=false;approachingUnit=null;
  $('footer').classList.remove('urgent');
  $('#link').className='badge';setText('#link','Offline');
  setText('#road','M.G. Road');
  icon('#stateIcon use','radar');
  $('#phase').textContent='SEMTOS · Offline';
  $('#direction').textContent='Brigade junction · Bengaluru';
  $('h1').textContent='Waiting for dashboard';
  $('#detail').textContent='Alerts paused. Check Wi-Fi or open Demos to practice offline.';
  statusPanel();
}
setInterval(()=>{if(liveFrame && Date.now()-last>3500)disconnect();},500);
function clearTrip(){
  trip=null;pendingUntil=0;
}
function requestFailed(){
  if(!pendingUntil)return;
  clearTrip();
  startError='Start not confirmed. Check the dashboard and tap Respond to retry.';
  statusPanel();
}
setInterval(()=>{if(pendingUntil && Date.now()>pendingUntil)requestFailed();},500);
$('#link').onclick=()=>{
  $('#connectionText').textContent=replay?'You’re watching a recorded simulation. Close the replay to return to the dashboard.':
    liveFrame?'Connected to the dashboard. The map shows simulated vehicles and signals.':'Searching for a dashboard. Live alerts are paused.';
  $('#connection').showModal();
};
$('#dismiss').onclick=()=>$('#connection').close();
let intakeCase, practice;
function intake(id, offline){
  $('#trip').reset();
  setText('#sample span','Fill demo details');
  intakeCase=id;practice=offline;
  $('#tripError').hidden=true;
  $('#unitField').hidden=id===1;
  $('#trip').elements.unit.value=String(id===1 || offline?0:selected);
  $('#tripRoute').textContent=(offline?'Practice':'Live')+' · '+['','Ambulance priority','Priority handoff','Dual response'][id];
  $('#begin').textContent=offline?'Start practice trip':'Request live start';
  $('#intake').showModal();
  $('#intake').scrollTop=0;
}
$('#sample').onclick=()=>{
  const fields=$('#trip').elements;
  const northbound=intakeCase===3 ? fields.unit.value==='0' : intakeCase===2 && fields.unit.value==='1';
  const example={driver:'Asha Rao',registration:'KA 01 AB 1080',pickup:northbound?'Brigade Road':'M.G. Road',hospital:'Demo General Hospital',condition:'2',priority:'3',reason:'Emergency response'};
  for(const [name,value] of Object.entries(example))if(!fields[name].value.trim())fields[name].value=value;
  setText('#sample span','Demo details filled');
  $('#begin').scrollIntoView({block:'nearest'});
};
$('#cancelTrip').onclick=()=>$('#intake').close();
$('#intake').onclose=()=>$('#trip').reset();
$('#trip').onsubmit=event=>{
  event.preventDefault();
  const fields=Object.fromEntries(new FormData(event.target));
  if(liveFrame?.active || (!practice && liveFrame?.id!==intakeCase)){
    $('#tripError').hidden=false;
    setText('#tripError',!liveFrame?'Connection lost. Your details are still here. Retry when connected.':'The dashboard switched trips. Close this form and recheck the active case.');
    $('#tripError').scrollIntoView({block:'center'});
    return;
  }
  startError='';
  $('#intake').close();
  selected=Number(fields.unit);
  trip={...fields,id:intakeCase,unit:selected,started:practice};
  if(practice){play(intakeCase);return;}
  recenter();
  pendingUntil=Date.now()+31000;
  statusPanel();
  const report=String(trip.unit)+fields.condition+fields.priority;
  if(window.Trip){
    if(!window.Trip.request(intakeCase,report))requestFailed();
  }else{
    fetch('/request-start',{method:'POST',headers:{'X-Semtos-Case':String(intakeCase),'X-Semtos-Report':report}})
      .then(response=>{if(!response.ok)requestFailed();}).catch(requestFailed);
  }
};
$('#drive').onclick=()=>{
  localStorage.role='drive';respond=false;selected=0;recenter();
};
$('#respond').onclick=()=>{
  localStorage.role='respond';respond=true;chosen=null;
  if(trip)selected=trip.unit;
  recenter();
  if(liveFrame?.active || pendingUntil)return;
  if(replay || !liveFrame)intake(frame?.id||1,true);
  else intake(liveFrame.id,false);
};
$('#switch').onclick=()=>{selected=1-selected;recenter();};
function recenter(){
  following=true;manual=false;northUp=false;targetZoom=2.05;
  $('#compass').setAttribute('aria-pressed','false');statusPanel();
}
$('#focus').onclick=()=>{
  if(!manual && following && (frame?.active || viewIdle)){following=false;viewIdle=false;statusPanel();}
  else {viewIdle=!!frame && !frame.active;recenter();}
};
$('#compass').onclick=()=>{
  northUp=!northUp;
  if(manual && northUp)rotation=0;
  $('#compass').setAttribute('aria-pressed',String(northUp));
};
const limit=z=>Math.min(6,Math.max(.45,z));
function magnify(factor){
  if(!following || !frame?.active || alerting)manual=true;
  targetZoom=limit((manual?zoom:targetZoom)*factor);
  statusPanel();
}
$('#plus').onclick=()=>magnify(1.4);
$('#minus').onclick=()=>magnify(.71);
canvas.onwheel=e=>{e.preventDefault();magnify(Math.exp(-e.deltaY*.002));};
const pointers=new Map();
canvas.onpointerdown=e=>{
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId,[e.clientX,e.clientY]);
};
canvas.onpointerup=canvas.onpointercancel=e=>pointers.delete(e.pointerId);
canvas.onpointermove=e=>{
  const old=pointers.get(e.pointerId);
  if(!old)return;
  const point=[e.clientX,e.clientY], [dx,dy]=sub(point,old);
  if(!manual && pointers.size===1 && Math.hypot(dx,dy)<3)return;
  pointers.set(e.pointerId,point);
  if(!manual){manual=true;targetZoom=zoom;statusPanel();}
  if(pointers.size===2){
    const other=[...pointers.values()].find(v=>v!==point);
    targetZoom=limit(targetZoom*length(sub(other,point))/Math.max(1,length(sub(other,old))));
  }else{
    center[0]-=(dx*Math.cos(rotation)+dy*Math.sin(rotation))/zoom;
    center[1]-=(dy*Math.cos(rotation)-dx*Math.sin(rotation))/zoom;
  }
};

function stopDemo(){
  samples.length=0;
  replay=null;frame=null;previous=null;chosen=null;
  $('#player').hidden=true;
}
function returnToFeed(){
  clearTrip();stopDemo();
  selected=0;viewIdle=false;manual=false;following=true;
  if(liveFrame)receive(liveFrame);else disconnect();
}
$('#demo').onclick=()=>{
  $('#picker button[value="stop"]').hidden=!replay;
  $('#picker').returnValue='';
  $('#picker').showModal();
};
$('#picker').onclose=()=>{
  const choice=$('#picker').returnValue;
  if(!choice)return;
  if(choice==='stop'||liveFrame?.active){returnToFeed();return;}
  if(respond){intake(Number(choice),true);return;}
  clearTrip();
  play(Number(choice));
};
// Captured dashboard packets already include the simulation pacing.
function timestamp(seconds){
  const s=Math.floor(seconds);
  return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
}
function play(choice){
  stopDemo();
  const packets=runs[choice-1];
  replay={packets,start:performance.now(),index:-1,paused:false,time:0,duration:packets.at(-1).time+1100};
  selected=trip?.unit??0;
  viewIdle=false;recenter();
  $('#seek').max=replay.duration/1000;
  $('#toggle').setAttribute('aria-label','Pause replay');
  icon('#toggle use','pause');
  demo(replay.start);
}
$('#stopReplay').onclick=returnToFeed;
$('#toggle').onclick=()=>{
  if(!replay)return;
  replay.paused=!replay.paused;
  replay.start=performance.now()-replay.time;
  $('#toggle').setAttribute('aria-label',replay.paused?'Resume replay':'Pause replay');
  icon('#toggle use',replay.paused?'play':'pause');
  statusPanel();
};
$('#seek').oninput=e=>{
  if(!replay)return;
  replay.time=Math.min(replay.duration-1,e.target.valueAsNumber*1000);
  replay.start=performance.now()-replay.time;
  replay.index=-1;
  demo(replay.start+replay.time);
};
function demo(now){
  const {packets,start,duration}=replay;
  const played=replay.paused?replay.time:Math.max(0,now-start);
  if(trip && played>=duration){returnToFeed();return;}
  const elapsed=replay.time=played%duration;
  let i=replay.index;
  if(i<0||elapsed<packets[i].time)i=0;
  while(i+1<packets.length && packets[i+1].time<=elapsed)i++;
  if(i!==replay.index){
    replay.index=i;
    // Use the current packet for alerts. Only rendering looks ahead.
    frame=previous=decode(packets[i]);
    replay.next=decode(packets[Math.min(i+1,packets.length-1)]);
    interval=Math.max(1,replay.next.time-frame.time);
    if(!respond && frame.units.length===2)selected=Number(length(frame.units[1])<length(frame.units[0]));
    statusPanel();
  }
  received=now-(elapsed-previous.time);
  const seconds=elapsed/1000;
  if(Math.abs($('#seek').valueAsNumber-seconds)>.09)$('#seek').value=seconds;
  setText('#elapsed',timestamp(seconds)+' / '+timestamp(duration/1000));
}
canvas.addEventListener('click',e=>{
  const p=[e.clientX,e.clientY];
  const nearest=markers.map(m=>({...m,d:length(sub(m.pt,p))})).sort((a,b)=>a.d-b.d)[0];
  if(!nearest || nearest.d>22)return;
  respond=nearest.unit!=null;
  selected=nearest.unit??0;chosen=nearest.car??null;viewIdle=true;
  if(!respond)chosenDirection=frame.directions[carIndex()];
  recenter();
});
let previousTime=0;
function animate(now){
  const dt=Math.min(100,now-previousTime);previousTime=now;
  if(replay)demo(now);
  let target=replay?.next||frame;
  let t=Math.min(1,Math.max(0,(now-received)/interval));
  if(!replay && frame && samples.length){
    displayTime=Math.min(frame.time,Math.max(displayTime,now-clockOffset-140));
    while(samples.length>1 && samples[1].time<=displayTime)samples.shift();
    previous=samples[0];
    target=samples[1]||previous;
    t=target===previous?1:Math.max(0,(displayTime-previous.time)/(target.time-previous.time));
  }
  function motion(p,i,key){
    const car=key==='cars', headings=car?'headings':'unitHeadings';
    const from=car?previous?.ids.indexOf(frame.ids[i]):i;
    const to=car?target.ids.indexOf(frame.ids[i]):i;
    const a=previous?.[key]?.[from],b=target?.[key]?.[to]||p;
    const start=previous?.[headings]?.[from],end=target?.[headings]?.[to];
    const smooth=a && length(sub(b,a))<100;
    return {
      point:smooth?lerp(a,b,t):b,
      heading:end==null?null:smooth && start!=null?turn(radians(start),radians(end),t):radians(end)
    };
  }
  const movingUnits=frame?.units.map((p,i)=>motion(p,i,'units'))||[];
  const units=movingUnits.map(u=>u.point);
  const cars=frame?.cars.map((p,i)=>motion(p,i,'cars'))||[];
  const ci=carIndex();
  const path=ci>=0?carRoutes[frame.directions[ci]]:itinerary(selected);
  const unit=ci>=0?cars[ci].point:units[selected]||[0,0];
  const m=path.nearest(unit);
  markers=[];
  const active=following && (frame?.active || viewIdle);
  if(manual)zoom=mix(zoom,targetZoom,1-Math.exp(-dt/105));
  else{
    const lookahead=Math.min(36,viewHeight*.10/targetZoom);
    let focus=active?[unit[0]+lookahead*Math.cos(path.heading(m)),unit[1]+lookahead*Math.sin(path.heading(m))]:[0,0];
    const fit=frame?.active?Math.min(1.65,...[...units,unit].map(([x,y])=>Math.min((viewWidth*.46-16)/(Math.abs(x)+1),Math.max(36,viewHeight*.46-20)/(Math.abs(y)+1)))):1.6;
    let level=active?targetZoom:fit;
    // Frame both ends of a rear approach while keeping manual pan available.
    if(active && ci>=0 && approachingUnit!=null && units[approachingUnit]){
      const rear=units[approachingUnit];
      const distance=length(sub(rear,unit));
      const usable=northUp?Math.min(viewWidth-90,viewHeight-100):viewHeight-100;
      level=Math.min(targetZoom,Math.max(.45,usable/Math.max(1,distance)));
      focus=lerp(unit,rear,.5);
    }
    center=lerp(center,focus,1-Math.exp(-dt/135));
    zoom=mix(zoom,level,1-Math.exp(-dt/210));
    rotation=turn(rotation,active&&!northUp?-Math.PI/2-path.heading(m):0,1-Math.exp(-dt/240));
  }
  $('#compass svg').style.transform='rotate('+rotation+'rad)';
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle='#e9edf1';ctx.fillRect(0,0,w,h);
  ctx.save();ctx.translate(anchorX,anchorY);ctx.rotate(rotation);ctx.scale(zoom,zoom);
  ctx.drawImage(atlas,-1250-center[0],-1040-center[1],2400,1900);ctx.restore();
  const [jx,jy]=screen([0,0]);
  if(frame?.active)highlight(path,m);
  const blocked=[[jx,jy,92,37],...units.map(p=>[...screen(p),34,38])];
  if(active)blocked.push([anchorX,anchorY-viewHeight/4,7,viewHeight/4]);
  streetNames(blocked);
  circle(jx,jy,10,'white');circle(jx,jy,7,frame?.priority?'#009c74':'#224162');circle(jx,jy,3,'white');
  if(jy<anchorY+viewHeight/2-39 && !units.some(p=>length(p)*zoom<41) && (ci<0 || length(unit)*zoom>65))text('Brigade junction',jx,jy-23,0,'#233c57',14);
  if(frame?.signals && zoom>1){
    [east,north,west,south].forEach((r,i)=>{
      const [x,y]=screen(r.at(r.nearest([0,0])-32));
      circle(x,y,6,'#193044');
      circle(x,y,4,({G:'#31ef96',Y:'#ffca50',R:'#ff625c'})[frame.signals[i]]);
    });
  }
  frame?.cars.forEach((p,i)=>{
    const pt=cars[i].point;
    const car=frame.ids[i];
    if(commuterIndex(frame.directions[i])===i)markers.push({pt:screen(pt),car});
    const route=carRoutes[frame.directions[i]];
    const heading=cars[i].heading??route?.heading(route.nearest(pt))??0;
    if(i===ci){
      const [x,y]=screen(pt);
      circle(x,y,22,'#287aff42');circle(x,y,13,'#166ade');circle(x,y,10,'white');
    }
    vehicle(pt,heading,car??i,false,now);
  });
  units.forEach((p,i)=>{
    if(frame.phase==='complete')return;
    const r=itinerary(i);
    const heading=movingUnits[i].heading??r.heading(r.nearest(p));
    vehicle(p,heading,i,true,now);
    const [x,y]=screen(p);
    markers.push({pt:[x,y],unit:i});
    if(units.length>1)text(i?'B':'A',x+21,y-15,0,'#193653',15);
  });
  if(ci>=0){
    const [x,y]=screen(unit);
    if(!units.some(p=>length(sub(p,unit))*zoom<50))text('Car '+chosen,x,y+29,0,'#114999',14);
  }
  requestAnimationFrame(animate);
}
statusPanel();requestAnimationFrame(animate);
if(location.protocol==='http:' || location.protocol==='https:'){
  const stream=new EventSource('/events');
  stream.onopen=waiting;
  stream.onmessage=e=>receive(JSON.parse(e.data));
  stream.onerror=disconnect;
}
