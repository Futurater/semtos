import {mobileFrame} from '../server/relay.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const runs=[1,2,3].map(id=>{
  const samples=JSON.parse(fs.readFileSync('build/run'+id+'.json'));
  // A cold 3D load may publish several empty fleet frames. Start at the
  // first complete sample so a direction can be selected immediately.
  const first=samples.findIndex(s=>s.vehicles.length);
  assert.ok(first>=0);
  const start=samples[first].timestamp;
  const frames=samples.slice(first).map(s=>{
    const f=mobileFrame(s);
    f.time-=start;
    assert.equal(f.id,id);
    assert.equal(new Set(f.ids).size,f.ids.length);
    return f;
  });
  assert.ok(frames.at(-1).time>10000);
  if(id===2)for(const phase of ['eastGreen','northGreen'])assert.ok(frames.some(f=>f.phase===phase));
  if(id===3)assert.equal(frames.at(-1).leg,4);
  console.log(id,frames.length,frames.at(-1).time,Math.max(...frames.map(f=>f.ids.length)));
  return frames;
});
fs.writeFileSync('android/assets/runs.js','const runs='+JSON.stringify(runs,(_,v)=>typeof v==='number'?+v.toFixed(7):v)+';\n');
