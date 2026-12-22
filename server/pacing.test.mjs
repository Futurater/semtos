import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createCase2Simulation, stepCase2 } from '../components/case2Simulation.js';
import createApproachCheck from '../hooks/approach.cjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const approach = createApproachCheck(JSON.parse(read('../hooks/corridor-paths.json')));
const runs = JSON.parse(read('../android/assets/runs.js').trim().slice('const runs='.length,-1));
const metres = (a,b) => Math.hypot((a[0]-b[0])*108480, (a[1]-b[1])*111320);

test('all five recorded ambulances keep a city pace across map joins', () => {
  for (const run of runs) {
    for (const unit of run[0].units.keys()) {
      const label = 'Case ' + run[0].id + ' unit ' + unit;
      let start = run[0], peak = 0;
      for (const [i, frame] of run.entries()) {
        if (i === 0) continue;
        // Check jumps separately from the average over each second of packets.
        assert.ok(metres(frame.units[unit], run[i-1].units[unit]) < 6, label);
        const dt = (frame.time - start.time) / 1000;
        if (dt < 1) continue;
        peak = Math.max(peak, metres(frame.units[unit], start.units[unit]) / dt);
        start = frame;
      }
      assert.ok(peak > 10 && peak < 15, label + ' peak ' + peak + ' m/s');
    }
  }
});

test('each selected commuter gets a sustained rear warning before the pass', () => {
  for (const [id, direction, unit] of [[1,'E',0],[2,'E',0],[2,'N',1],[3,'N',0],[3,'W',1]]) {
    let first, last, passed;
    const label = 'Case ' + id + ' ' + direction;
    for (const f of runs[id-1]) {
      const index = createApproachCheck.commuterIndex(id, f.ids, f.directions, direction);
      const m = approach({...f, direction, car:f.cars[index]});
      if (m?.index !== unit) continue;
      if (m.warn) {
        assert.equal(passed, undefined, label);
        first ??= f.time;
        last = f.time;
      }
      if (m.passed) passed ??= f.time;
    }
    assert.ok(last-first >= 4000 && passed-first >= 5000, label);
    if (id === 3 && direction === 'W') assert.ok(passed-first >= 6500, label);
  }
});

test('Case 2 clears the stopped eastbound queue and releases the northbound unit', () => {
  for (const fps of [20, 60, 144]) {
    const sim = createCase2Simulation();
    sim.phase = 'approach';
    const phases = new Set();
    for (let i=0; i<fps*50 && sim.phase!=='complete'; i++) {
      stepCase2(sim, 1/fps);
      phases.add(sim.phase);
    }
    assert.ok(phases.has('eastGreen') && phases.has('northGreen'));
    assert.equal(sim.phase, 'complete');
  }
});
