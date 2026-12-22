import { reservePassages, advancePassage } from './oncoming.js';
import { HEADINGS, footprint, intersects, onRoad, scenarioVehicle } from './scenarioTraffic.js';
import { scenarioRoadHeight } from './case2Simulation.js';

export const profiles = {
  Normal: { cruise: 5.5, headway: .83, reaction: .24 },
  Cautious: { cruise: 4.4, headway: 1.2, reaction: .34 },
  Cooperative: { cruise: 5, headway: .9, reaction: .16 },
  Assertive: { cruise: 6.2, headway: .65, reaction: .2 },
};
const emergency = { cruise: 8, headway: .65, reaction: .12 };
const unit = v => v.kind === 'ambulance';
const horizontal = v => !!HEADINGS[v.heading].x;
const along = (v,p=v) => horizontal(v) ? HEADINGS[v.heading].x*p.x : HEADINGS[v.heading].z*p.z;
const side = (v,p=v) => horizontal(v) ? p.z : p.x;
const clamp = (n,a,b) => Math.max(a,Math.min(b,n));
const entry = v => horizontal(v) ? -8.8 : -12.5;
const exit = { E:90, W:93, N:69, S:64 };
const inBox = v => along(v)>entry(v) && along(v)<-entry(v);
const axis = v => horizontal(v) ? 'EW' : 'NS';

export function junctionLayout() {
  const cars = [];
  const lane = (heading, offset, start, count) => {
    const f = HEADINGS[heading];
    for (let i=0;i<count;i++) {
      const d = start-i*5.3;
      cars.push(scenarioVehicle('Car '+(cars.length+1),'car', f.x ? d*f.x : offset,
        f.z ? d*f.z : offset,heading,cars.length%3));
    }
  };
  lane('E',-7,-6,3);
  lane('E',-3.6,-6,6);
  lane('W',3.6,-7,5);
  lane('W',7,-7,6);
  lane('N',2.45,-4,5);
  lane('N',.65,-13,4);
  lane('S',-2.6,-4,5);
  lane('S',-.8,-13,4);
  return [scenarioVehicle('Ambulance 1','ambulance',-24,-7,'E'), ...cars];
}

// A run owns its agents. No shared clocks, plans or references to the editor.
export function createWorld(layout) {
  const vehicles = layout.map(v => ({...v, speed:0, status:v.parked?'Parked obstacle':'Ready',
    brain:{ home:side(v), wait:0, next:0, target:side(v), reason:v.parked?'Fixed in the editor':'Checking the road',
      style:unit(v)?emergency:profiles[v.profile] || profiles.Normal, attempts:0 }
  }));
  return { vehicles, time:0, phase:null, since:0, control:'Auto', blocked:0 };
}

// A single reservation for crossing flows. Stop new entrants while an occupied
// junction drains. A waiting emergency unit takes priority at the next handoff.
function reserve(world, active) {
  const inside = active.filter(inBox);
  const queue = active.filter(v=>along(v)<=entry(v) && along(v)>entry(v)-32);
  const priority = queue.filter(unit).sort((a,b)=>b.brain.wait-a.brain.wait || along(b)-along(a) || a.id.localeCompare(b.id));
  let next = world.phase;
  if (world.control!=='Auto') next=world.control;
  else if (inside.some(unit)) next=axis(inside.find(unit));
  else if (priority.length) next=axis(priority[0]);
  else if (!next || next==='Hold' || !queue.some(v=>axis(v)===next) || world.time-world.since>7) {
    const other = queue.find(v=>axis(v)!==next);
    next=other ? axis(other) : next || 'EW';
  }
  if (next!==world.phase) { world.phase=next; world.since=world.time; }
  // An edited layout may already contain crossing traffic in the box.
  // Let the most advanced stream leave before the other noses further in.
  const lead=inside.sort((a,b)=>along(b)/-entry(b)-along(a)/-entry(a))[0];
  world.drain=lead && axis(lead);
  world.open=inside.some(v=>axis(v)!==next) ? 'Hold' : next;
}

function pose(v, distance, target, span) {
  const f=HEADINGS[v.heading], t=clamp(distance/span,0,1);
  const delta=target-side(v);
  const shift=delta*t*t*(3-2*t);
  const slope=delta*6*t*(1-t)/span;
  return {kind:v.kind,heading:v.heading,
    x:v.x+f.x*distance+(f.z?shift:0), z:v.z+f.z*distance+(f.x?shift:0),
    rotation:f.rotation+Math.atan(slope)*(f.z||-f.x)};
}

function startPath(v,target,span) {
  return { origin:{x:v.x,z:v.z,kind:v.kind,heading:v.heading}, target, span };
}
function at(v,path,d) {
  return pose(path.origin,along(v)-along(v,path.origin)+d,path.target,path.span);
}

// Sample the swept path, predicting where nearby drivers will be on arrival.
// The final integration pass independently checks actual occupancy every tick.
function look(v,path,near) {
  const speed=Math.max(3,v.speed);
  for (let d=.3;d<=19;d+=.45) {
    const p=at(v,path,d);
    if (!onRoad(p)) return {gap:d-.3, blocker:'Road edge'};
    const size=footprint(p);
    const t=Math.min(1.6,d/speed);
    for (const o of near) {
      if (Math.abs(p.x-o.x-o.dx*t)<size.x+o.size.x+.25 &&
          Math.abs(p.z-o.z-o.dz*t)<size.z+o.size.z+.25) {
        return {gap:d-.3, blocker:o.id};
      }
    }
  }
  return {gap:19};
}

// A parked obstruction can require a longer run-up. Only back up if the
// entire retreat and a forward path beyond the obstruction both fit.
function detourRoom(v, near, obstacle) {
  const lane=side(v);
  for (let back=.5; back<=7; back+=.5) {
    const start={...pose(v,-back,lane,1), speed:0};
    if (!onRoad(start) || near.some(o=>intersects(start,o,.3))) break;
    const beyond=along(v,obstacle)-along(v,start)+4.5;
    for (const shift of [1.8,-1.8,2.3,-2.3,3,-3,4,-4]) {
      if (horizontal(v) && lane*(lane+shift)<0) continue;
      const path=startPath(start,lane+shift,Math.abs(shift)*2.7);
      if (look(start,path,near).gap>=Math.max(path.span+.5,beyond)) return back;
    }
  }
  return 0;
}

function decide(v, traffic, world) {
  const b=v.brain;
  const near=traffic.filter(o=>o.id!==v.id && Math.abs(o.x-v.x)<36 && Math.abs(o.z-v.z)<36);
  const rear=!unit(v) && near.filter(o=>unit(o) && o.heading===v.heading &&
    along(v)-along(v,o)>(b.yielding===o.id?-4:0) && along(v)-along(v,o)<(v.profile==='Cooperative'?34:26) &&
    Math.abs(side(v,o)-side(v))<4.4).sort((a,c)=>along(v,c)-along(v,a))[0];
  b.yielding=rear?.id;
  const meeting=!unit(v) && near.find(o=>unit(o) && horizontal(o)===horizontal(v) &&
    o.heading!==v.heading && along(v,o)>along(v)-3 && Math.abs(side(v,o)-side(v))<4.5);
  const request=rear || meeting;
  const approach=entry(v)-along(v);
  const red=approach>=0 && world.open!==axis(v);
  const stop=red ? approach : Infinity;
  const crossing=inBox(v);
  const yieldTo=request && !crossing && (approach>2 || approach<0 || meeting);
  const lane=side(v);
  const center=request && side(v,request);
  const needsGap=yieldTo && Math.abs(lane-center)<2.05;
  const straight=startPath(v,lane,1);
  const ahead=look(v,straight,near);
  const options=[straight];
  const drain=crossing && world.drain!==axis(v) && along(v)<-2;
  const bypass=!horizontal(v) && along(v)<-3 && along(v)>-18;
  const preferred=bypass ? (v.heading==='S' ? (unit(v)?-2.63:-2.72) : 2.3) : b.home;
  if (b.path && Math.abs(b.target-lane)>.025) options.push(b.path);
  if (bypass || ahead.gap<15 || needsGap || Math.abs(lane-b.home)>.1) {
    const targets=new Set([preferred]);
    if (yieldTo) { targets.add(center-2.25); targets.add(center+2.25); }
    for (const d of [.9,1.8,2.3,3,4,5]) for (const sign of [-1,1]) targets.add(lane+d*sign);
    for (const target of targets) {
      const shift=Math.abs(target-lane);
      if (!horizontal(v) && (Math.abs(target)>2.8 || (along(v)>0 && lane*target<0))) continue;
      if (bypass && Math.abs(target-preferred)>.4) continue;
      if (shift<.08 || (horizontal(v) && target*lane<0)) continue;
      const span=Math.max(bypass?(unit(v)?8.3:6):3.6,shift*2.7);
      if (onRoad(pose(v,span,target,span))) options.push(startPath(v,target,span));
    }
  }
  let best;
  for (const path of options) {
    const view=path===straight?ahead:look(v,path,near);
    const shift=Math.abs(path.target-lane);
    const clearance=Math.abs(path.target-center);
    const remaining=path.span-(along(v)-along(v,path.origin));
    if (shift && view.gap<remaining+.25) continue;
    const score=Math.min(view.gap,16)-shift*.65-Math.abs(path.target-preferred)*(bypass?3:.42)
      +(path===b.path?1.6:0) + (yieldTo?Math.min(2.15,clearance)*5:0);
    if (!best || score>best.score) best={path,view,score};
  }
  const {path,view}=best;
  b.path=path;
  b.target=path.target;
  const changing=Math.abs(b.target-lane)>.04;
  const gap=Math.max(0,Math.min(stop,view.gap-.12));
  const safeSpeed=Math.sqrt((4*b.style.headway)**2+8*gap)-4*b.style.headway;
  b.wanted=Math.min(safeSpeed,b.style.cruise,changing?4:Infinity);
  b.reason='Clear route to the '+v.heading+' exit';
  b.action='Cruising';
  if (changing) {
    b.action=yieldTo?'Pulling aside':Math.abs(b.target-b.home)<.05?'Returning to lane':'Changing lane';
    b.reason=yieldTo?request.id+' approaching':ahead.blocker?'Avoiding '+ahead.blocker:'Returning to the original route';
  } else if (yieldTo && !needsGap) {
    b.action='Holding corridor';
    b.reason='Keeping space for '+request.id;
    if (!meeting) b.wanted=Math.min(.45,b.wanted);
  } else if (stop<view.gap) {
    b.action='Waiting for signal';
    b.reason=world.open==='Hold'?'Junction on hold':'Cross traffic has priority';
  } else if (view.blocker) {
    b.action=gap<1?'Waiting for a gap':'Slowing down';
    b.reason=view.blocker+' ahead';
  } else if (crossing) b.action='Clearing junction';
  else if (needsGap) { b.action='Making room'; b.reason='Moving ahead for '+request.id; }

  if (bypass && Math.abs(lane-preferred)>.4 && !changing && along(v)>-13 && view.blocker) {
    b.wanted=0;
    b.action='Waiting to merge';
    b.reason='Single lane around the island';
    return;
  }
  if (drain || (red && approach<.5)) {
    b.action='Waiting for signal';
    b.reason=drain?'Letting the leading stream clear':'Junction reserved';
    b.wanted=0;
    return;
  }

  if (!red && !rear && !meeting && !changing && b.wait>.4 && view.gap<1 &&
      view.blocker && view.blocker!==b.lastObstacle) {
    const obstacle=near.find(o=>o.id===view.blocker && o.parked);
    if (obstacle) {
      b.reverse=detourRoom(v,near,obstacle);
      if (b.reverse) {
        b.lastObstacle=obstacle.id;
        b.attempts++;
      }
    }
  }
}

function move(v,world,dt,plan) {
  const b=v.brain;
  const approach=entry(v)-along(v);
  const stop=approach>=0 && world.open!==axis(v) ? approach : Infinity;
  let p;
  if (plan) {
    p=advancePassage(v,plan,world.vehicles,dt,stop);
  } else {
    const goal=b.reverse>0 ? -1.2 : b.wanted;
    const speed=v.speed+clamp(goal-v.speed,-5*dt,3*dt);
    const step=Math.min(speed*dt,stop);
    p=b.reverse>0 ? pose(v,Math.max(step,-b.reverse),side(v),1) : at(v,b.path,step);
    p.rotation=v.rotation+clamp(p.rotation-v.rotation,-dt,dt);
  }
  const d=along(v,p)-along(v);
  const hit=world.vehicles.find(o=>o!==v && !o.done && intersects(p,o));
  if (hit || !onRoad(p)) {
    v.speed=0;
    b.reason=hit?'Blocked by '+hit.id:'Road edge';
    v.status='Waiting for clearance';
    b.reverse=0;
    b.next=Math.min(b.next,world.time+.1);
  } else {
    Object.assign(v,p);
    v.speed=d/dt;
    v.y=scenarioRoadHeight(v.x,v.z,v.heading);
    v.status=b.action;
    if (b.reverse>0) {
      v.status='Reversing for space';
      b.reason='Creating room to steer';
      b.reverse+=d;
      if (b.reverse<=.001) { b.reverse=0; b.next=0; v.speed=0; }
    }
  }
  b.wait=Math.abs(v.speed)<.12?b.wait+dt:0;
  if (b.wait>6 && b.action!=='Waiting for signal' && b.action!=='Holding corridor') v.status='Blocked · check route';
  if (along(v)>=exit[v.heading]) {v.done=true;v.speed=0;v.status='Exited';b.reason='Destination reached';}
}

export function stepWorld(world,dt) {
  world.time+=dt;
  const active=world.vehicles.filter(v=>!v.parked && !v.done);
  reserve(world,active);
  const traffic=world.vehicles.filter(v=>!v.done).map(v=>({
    id:v.id,x:v.x,z:v.z,kind:v.kind,heading:v.heading,rotation:v.rotation,parked:v.parked,size:footprint(v),
    dx:v.speed*HEADINGS[v.heading].x,dz:v.speed*HEADINGS[v.heading].z
  }));
  const plans=reservePassages(active,world.vehicles);
  // General drivers plan from the snapshot. Oncoming drivers keep their
  // reserved lanes and follow the current step of the driver ahead.
  for (const v of active) {
    const b=v.brain;
    if (plans.has(v)) {
      b.reverse=0; b.next=0; b.path=null;
      continue;
    }
    b.route=null;
    b.passage=null;
    b.slot=null;
    b.back=0;
    if (!b.reverse && world.time>=b.next) {
      decide(v,traffic,world);
      b.next=world.time+b.style.reaction;
    }
  }
  for (const v of active) if (!plans.has(v)) move(v,world,dt);
  for (const [v,plan] of plans) move(v,world,dt,plan);
  world.blocked=active.filter(v=>v.status.startsWith('Blocked')).length;
}

export function placementError(layout) {
  if (!layout.some(v=>!v.parked)) return 'Place at least one moving vehicle.';
  for (let i=0;i<layout.length;i++) {
    const v=layout[i];
    if (!onRoad(v)) return v.id+' needs a position fully on the road.';
    const conflict=layout.slice(0,i).find(o=>intersects(o,v));
    if (conflict) return 'Leave more space between '+conflict.id+' and '+v.id+'.';
  }
  return '';
}
