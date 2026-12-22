import test from 'node:test';
import assert from 'node:assert/strict';
import { createPoseTrack, detourPose } from '../components/motion.js';

const sample=(time,x=time*.0078,rotation=0)=>({x,y:.5,z:-6,rotation,time});
test('20 Hz samples produce continuous motion at different display refresh rates',()=>{
  for(const hz of [30,60,90,120]){
    const track=createPoseTrack();
    track.sample({x:0,y:.5,z:-6,rotation:0},0,false);
    let tick=0;
    for(let i=0;i<hz*2;i++){
      const now=i*1000/hz;
      if(now>=tick+50)tick+=50;
      track.sample(sample(tick),now,true);
      if(now>=75)assert.ok(Math.abs(track.pose.x-(now-75)*.0078)<.00001);
    }
  }
});
test('pause, restart and large time gaps do not replay stale positions',()=>{
  const track=createPoseTrack();
  track.sample(sample(0),0,true);
  track.sample(sample(50),50,true);
  track.sample(sample(50),60,false);
  assert.equal(track.pose.x,sample(50).x);
  track.sample(sample(1100,3),1100,true);
  assert.equal(track.pose.x,3);
  track.sample(sample(1150,-120),1150,true);
  assert.equal(track.pose.x,-120);
});
test('yaw follows the short arc around the angle boundary',()=>{
  const track=createPoseTrack();
  track.sample(sample(0,0,3.12),0,true);
  track.sample(sample(50,0,-3.12),100,true);
  assert.ok(Math.abs(track.pose.rotation-Math.PI)<1e-6);
});
test('each detour corner has a continuous position and tangent across its waypoint',()=>{
  for(const [i,[x,z]] of [[47,-2.89],[47,-60],[-87,-60],[-87,-2.89]].entries()){
    const a=detourPose({x,z},i), b=detourPose({x,z},i+1);
    assert.deepEqual(a,b);
    assert.ok(Math.hypot(a.x-x,a.z-z)<2);
    assert.ok(Number.isFinite(a.rotation));
  }
});
