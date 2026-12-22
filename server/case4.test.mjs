import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, junctionLayout, placementError, stepWorld } from '../components/case4.js';
import { createSavedDenseFlowScenario, createLaneChangeScenario, intersects, onRoad, scenarioVehicle } from '../components/scenarioTraffic.js';
import { TRAVEL_RATE } from '../components/motion.js';

const dt=.04*TRAVEL_RATE;
function run(world,frames,check) {
  const actions=new Set();
  for (let i=0;i<frames;i++) {
    const before=world.vehicles.map(({x,z})=>({x,z}));
    stepWorld(world,dt);
    check?.(world,i);
    const live=world.vehicles.filter(v=>!v.done);
    for (const [index,v] of world.vehicles.entries()) {
      actions.add(v.status);
      assert.ok(onRoad(v),v.id+' left the road');
      assert.ok(Math.hypot(v.x-before[index].x,v.z-before[index].z)<.27,v.id+' jumped');
    }
    for (let j=0;j<live.length;j++) for (let k=0;k<j;k++) {
      if (intersects(live[j],live[k])) assert.fail(live[j].id+' overlaps '+live[k].id);
    }
    if (live.every(v=>v.parked)) break;
  }
  return actions;
}

test('Case 4 drains the edited 38-car queue, preserving the initial layout',()=>{
  const layout=junctionLayout();
  const original=structuredClone(layout);
  assert.equal(placementError(layout),'');
  const world=createWorld(layout);
  assert.equal(new Set(world.vehicles.map(v=>v.brain)).size,39);
  const actions=run(world,2500);
  assert.ok(actions.has('Holding corridor'));
  assert.ok(actions.has('Clearing junction'));
  assert.ok(world.vehicles.every(v=>v.done));
  assert.deepEqual(layout,original);
});

test('Case 4 dense opposing traffic makes space for an ambulance',()=>{
  const world=createWorld(createSavedDenseFlowScenario());
  const actions=run(world,3000);
  assert.ok(actions.has('Following corridor'));
  assert.ok(actions.has('Pulling aside'));
  assert.ok(world.vehicles.every(v=>v.brain.attempts===0));
  assert.ok(world.vehicles.every(v=>v.done));
});

test('Case 4 finds a way around parked cars, then reports an impassable road',()=>{
  const layout=createLaneChangeScenario(1,{roadBlocked:true});
  const world=createWorld(layout);
  const actions=run(world,2200);
  assert.ok(actions.has('Changing lane'));
  assert.ok(!actions.has('Reversing for space'), 'A full road closure has no detour');
  assert.equal(world.blocked,1);
  const ambulance=world.vehicles.at(-1);
  assert.ok(ambulance.x>-58 && ambulance.x<-41);
  for (const v of world.vehicles.filter(v=>v.parked)) {
    const original=layout.find(o=>o.id===v.id);
    assert.deepEqual([v.x,v.z],[original.x,original.z]);
  }
  world.vehicles=world.vehicles.filter(v=>v.x!==-58);
  run(world,600);
  assert.ok(ambulance.done);
});

test('Case 4 manual all-red and automatic release with four ambulance approaches',()=>{
  const world=createWorld(['N','S','E','W'].map((h,i)=>scenarioVehicle('Unit '+i,'ambulance',
    [1,-1,-35,35][i],[35,-35,-5,5][i],h)));
  world.control='Hold';
  run(world,350);
  assert.ok(world.vehicles.every(v=>Math.max(Math.abs(v.x),Math.abs(v.z))>=8.8));
  world.control='Auto';
  run(world,1600);
  assert.ok(world.vehicles.every(v=>v.done));
});

test('Case 4 supports car-only layouts and individual reactions',()=>{
  const car=scenarioVehicle('Car 1','car',-42,-7,'E');
  const other=scenarioVehicle('Car 2','car',-42,-3,'E');
  assert.equal(placementError([car,other]),'');
  assert.match(placementError([car,{...other,z:-7}]),/space/);
  assert.match(placementError([{...car,z:0}]),/road/);
  const world=createWorld([{...car,profile:'Cautious'},{...other,profile:'Assertive'}]);
  run(world,130);
  assert.ok(world.vehicles[0].x<world.vehicles[1].x);
  run(world,1600);
  assert.ok(world.vehicles.every(v=>v.done));
});

test('Case 4 drivers react to an approaching ambulance beyond the junction and resume',()=>{
  const car=scenarioVehicle('Car 1','car',27,-6,'E');
  const ambulance=scenarioVehicle('Unit 1','ambulance',18,-6,'E');
  const world=createWorld([car,ambulance]);
  const actions=run(world,1200);
  assert.ok(actions.has('Pulling aside'));
  assert.ok(world.vehicles.every(v=>v.done));
  const passed=createWorld([car,{...ambulance,x:36}]);
  run(passed,10);
  assert.equal(passed.vehicles[0].brain.yielding,undefined);
});


test('Case 4 oncoming clearance is quick and forward-only after editing or mirroring',()=>{
  for (const [sign,shift,z] of [[1,0,null],[-1,0,null],[1,-12,null],[1,0,-5.65]]) {
    const layout=createSavedDenseFlowScenario().map(v=>scenarioVehicle(v.id,v.kind,sign*v.x+shift,
      sign*(v.kind==='ambulance' && z!==null ? z : v.z),sign===1?v.heading:v.heading==='W'?'E':'W'));
    if (shift) layout.reverse();
    const world=createWorld(layout);
    const unit=world.vehicles.find(v=>v.kind==='ambulance');
    const cars=world.vehicles.filter(v=>v!==unit);
    let cleared,arrival;
    run(world,550,({vehicles},frame)=>{
      assert.ok(vehicles.every(v=>v.speed>=0));
      if (frame===24) {
        for (const car of cars) {
          const start=layout.find(v=>v.id===car.id);
          assert.ok(sign*(car.x-start.x)>.01,car.id+' failed to make early progress');
        }
      }
      if (cars.every(car=>sign*(car.x-unit.x)>4.1)) cleared??=(frame+1)*.04;
      if (unit.done) arrival??=(frame+1)*.04;
    });
    assert.ok(cleared<9,'Opposing queue should clear within nine seconds');
    assert.ok(arrival<22,'Ambulance should reach the exit within 22 seconds');
  }
});

test('Case 4 keeps clear lanes straight and respects the stop line',()=>{
  const world=createWorld([
    scenarioVehicle('Medic','ambulance',-30,-5.5,'W'),
    scenarioVehicle('Left','car',-46,-8,'E'),
    scenarioVehicle('Right','car',-46,-3,'E'),
  ]);
  world.control='Hold';
  run(world,80,({vehicles})=>{
    assert.deepEqual(vehicles.map(v=>v.z),[-5.5,-8,-3]);
    assert.ok(vehicles.every(v=>v.speed>0));
  });
  run(world,350);
  assert.ok(world.vehicles.slice(1).every(v=>v.x<=-8.8 && v.brain.attempts===0));
});

test('Case 4 checks for steering room before making a short retreat',()=>{
  for (const gap of [4.1,8]) {
    const world=createWorld([
      scenarioVehicle('Medic','ambulance',-15,-4.32,'W'),
      scenarioVehicle('Car','car',-15-gap,-4.32,'E')
    ]);
    const [unit,car]=world.vehicles;
    run(world,200,()=>{
      assert.ok(unit.x<=-12.5);
      assert.ok(car.speed>=0);
    });
    assert.equal(unit.brain.attempts,gap===4.1?1:0);
    assert.ok(unit.x<car.x-4.1);
  }
});

test('Case 4 only backs away from a parked obstacle if it unlocks a bypass',()=>{
  const world=createWorld([
    scenarioVehicle('Medic','ambulance',-15,-6,'W'),
    {...scenarioVehicle('Parked','car',-19.2,-6,'E'),parked:true}
  ]);
  run(world,850);
  assert.equal(world.vehicles[0].brain.attempts,1);
  assert.ok(world.vehicles[0].done);
});
