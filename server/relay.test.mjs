import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { relay, mobileFrame } from './relay.mjs';

const east={lngLat:[77.61,12.97]}, north={lngLat:[77.60,12.98]};
const snapshot={
  selectedCase:1, case1:{ambulanceLngLat:east.lngLat,isSimulationRunning:true},
  case2:{east,north,phase:'eastGreen',isFrozen:true},
  case3:{ambulanceA:east,ambulanceB:north,trafficCycleActive:true,isSimulationRunning:true},
  signals:{isPreempted:true}, vehicles:[east], hardware:{espIp:'private'},dispatch:{id:'private'}
};
test('all standard scenarios project only simulated telemetry',()=>{
  const frames=[1,2,3].map(selectedCase=>mobileFrame({...snapshot,selectedCase}));
  assert.equal(frames[0].active,true);
  assert.equal(frames[1].paused,true);
  assert.deepEqual(frames[1].units,[east.lngLat,north.lngLat]);
  assert.equal(frames[2].active,false);
  assert.ok(!JSON.stringify(frames).includes('private'));
  assert.throws(()=>mobileFrame({...snapshot,vehicles:[{}]}));
});
test('authenticated publisher, concurrent readers and late join',async t=>{
  const server=relay('test');
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const base='http://127.0.0.1:'+server.address().port;
  const publish=token=>fetch(base+'/publish',{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify(snapshot)});
  assert.equal((await publish('invalid')).status,403);
  async function join(){
    const stream=await fetch(base+'/events',{signal:AbortSignal.timeout(4000)});
    return stream.body.pipeThrough(new TextDecoderStream()).getReader();
  }
  const a=await join(), b=await join();
  for(const client of [a,b]) assert.match((await client.read()).value,/connected/);
  assert.deepEqual(await (await publish('test')).json(),{phones:2});
  for(const client of [a,b,await join()]){
    const frame=(await client.read()).value;
    assert.deepEqual(JSON.parse(frame.slice(6)),mobileFrame(snapshot));
    await client.cancel();
  }
});

test('stable car IDs, approach and heading survive packet reordering',()=>{
  const cars=[{...east,id:13,type:'E',bearing:102},{...north,id:1,type:'N',bearing:17}];
  for(const vehicles of [cars,[...cars].reverse()]){
    const f=mobileFrame({...snapshot,vehicles,timestamp:123});
    const i=f.ids.indexOf(13);
    assert.equal(f.time,123);
    assert.equal(f.headings[i],102);
    assert.equal(f.directions[i],'E');
    assert.deepEqual(f.cars[i],east.lngLat);
  }
});

test('bundled 3D runs preserve the fleet, handoff order and five detour legs',async()=>{
  const {readFileSync}=await import('node:fs');
  const runs=JSON.parse(readFileSync(new URL('../android/assets/runs.js',import.meta.url),'utf8').trim().slice('const runs='.length,-1));
  for(const [index,run] of runs.entries()){
    const expected=index===2?34:38;
    assert.equal(run.at(-1).ids.length,expected);
    for(const [i,f] of run.entries()){
      assert.equal(f.id,index+1);
      assert.equal(f.units.length,index===0?1:2);
      assert.equal(f.cars.length,new Set(f.ids).size);
      assert.equal(f.headings.length,f.cars.length);
      if(i)assert.ok(f.time>run[i-1].time);
      if(f.ids.length)assert.equal(new Set(f.directions).size,4);
    }
  }
  const phases=runs[1].map(f=>f.phase);
  assert.ok(phases.indexOf('eastGreen')>=0 && phases.indexOf('eastGreen')<phases.indexOf('northGreen'));
  assert.deepEqual([...new Set(runs[2].map(f=>f.leg))],[0,1,2,3,4]);
});

test('a phone can only request the idle case and only the publisher receives the request',async t=>{
  const server=relay('test');
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const base='http://127.0.0.1:'+server.address().port;
  const request=(id,report='023')=>fetch(base+'/request-start',{method:'POST',headers:{'X-Semtos-Case':String(id),'X-Semtos-Report':report}});
  const publish=async active=>(await fetch(base+'/publish',{method:'POST',
    headers:{authorization:'Bearer test'},
    body:JSON.stringify({...snapshot,case1:{...snapshot.case1,isSimulationRunning:active}})
  })).json();
  await publish(true);
  assert.equal((await request(1)).status,409);
  await publish(false);
  assert.equal((await request(2)).status,409);
  assert.equal((await request(1,'private')).status,400);
  assert.equal((await request(1,'123')).status,400);
  assert.equal((await request(1)).status,202);
  assert.deepEqual(await publish(false),{phones:0,requestedCase:1,report:{unit:0,condition:'Deteriorating',priority:'Critical'}});
  assert.deepEqual(await publish(false),{phones:0});
});

import createApproachCheck from '../hooks/approach.cjs';

const point=(x,y=0)=>[77.6079337+x/108480,12.9750849-y/111320];
const approach=createApproachCheck({
  eastIn:[point(-250),point(0)],eastOut:[point(0),point(250)],
  brigadeIn:[point(0,250),point(0)],northOut:[point(0),point(0,-250)],
  westIn:[point(250),point(0)],westOut:[point(0),point(-250)],westExit:[],cubbon:[]
});
const trip={id:1,active:true,direction:'E',car:point(0),units:[point(-100)]};

test('only an ambulance behind the selected car in the same lane triggers a warning',()=>{
  assert.equal(approach(trip).warn,true);
  for(const patch of [
    {units:[point(15)]},{units:[point(0)]},{units:[point(-3)]},
    {units:[point(-181)]},{units:[point(-60,3)]},
    {direction:'W'},{direction:'N'},{direction:'S'},
    {car:null},{paused:true},{active:false}
  ]) assert.ok(!approach({...trip,...patch})?.warn,JSON.stringify(patch));
});

test('an unrelated closer ambulance cannot mask the unit behind the car',()=>{
  const units=[point(-90),point(0,20)];
  assert.equal(approach({...trip,id:2,units}).index,0);
  assert.equal(approach({...trip,id:2,units:[point(-8),point(0,70)],direction:'N'}).index,1);
  assert.equal(approach({...trip,id:3,leg:0,units:[point(0,80),point(20)],direction:'W'}).warn,true);
  assert.ok(!approach({...trip,id:3,leg:2,units:[point(0,80),point(20)],direction:'W'})?.warn);
});
