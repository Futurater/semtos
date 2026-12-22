// Case 4 only. The two directions share a moving passage on one carriageway.
// All distances here use the same scene units as the editor's footprints.
import { TRAFFIC_ROAD_EDGES as edges } from './standardTraffic.js';
import { HEADINGS, footprint, intersects, onRoad } from './scenarioTraffic.js';

const direction = v => HEADINGS[v.heading].x;
const distanceAhead = (v, other) => (other.x - v.x) * direction(v);
const bounded = (delta, max) => Math.max(-max, Math.min(max, delta));
const fits = (pose, vehicles) => onRoad(pose) &&
  !vehicles.some(o => !o.done && o.id !== pose.id && intersects(pose, o));

const carSize = footprint({kind:'car', rotation:HEADINGS.E.rotation});
const unitSize = footprint({kind:'ambulance', rotation:HEADINGS.W.rotation});
const clearance = .20;
const maxCarSlope = .94;
const maxUnitSlope = 1.25;

function choosePassage(unit, cars, low, high) {
  // Leave an existing gap alone. Otherwise fit a row on each side and
  // a second row on the wider side, keeping steering costs low up front.
  if (cars.every(car => Math.abs(car.z - unit.z) > 1.97)) return null;
  const left = low + carSize.z + .22;
  const right = high - carSize.z - .22;
  let best;
  for (const center of [left + 2.16, right - 2.16]) {
    const lanes = [left, right];
    if (center - left >= 3.96) lanes.push(center - 2.06);
    if (right - center >= 3.96) lanes.push(center + 2.06);
    let cost = Math.abs(center - unit.z) * 5;
    for (const car of cars) {
      const shift = Math.min(...lanes.map(z => Math.abs(z - car.z)));
      cost += shift / (1 + Math.max(0, distanceAhead(unit, car)) * .06);
    }
    if (!best || cost < best.cost) best = {center, lanes, cost, nextSlot:0};
  }
  return best;
}

function laneFor(car, lanes, leaders) {
  let best;
  for (const lane of lanes) {
    let cost = Math.abs(car.z - lane);
    for (const leader of leaders) {
      const gap = distanceAhead(car, leader);
      if (gap > 8) continue;
      if (leader.brain.slot === lane) cost += Math.max(0, 5 - Math.abs(gap)) * .5;
      // Don't cross the path of a car alongside to take an empty slot.
      if (gap < 3.8 && (leader.z - car.z) * (leader.brain.slot - lane) < 0) cost += 20;
    }
    if (!best || cost < best.cost) best = {lane, cost};
  }
  return best.lane;
}

export function reservePassages(active, vehicles) {
  const plans = new Map();
  for (const unit of active) {
    if (unit.kind !== 'ambulance' || !direction(unit)) continue;
    const [low, high] = unit.z < 0 ? [edges.top, edges.bottom] : [edges.westBottom, edges.westTop];
    if (unit.z < low || unit.z > high) continue;
    const strip = vehicles.filter(o => o !== unit && !o.done && o.z >= low && o.z <= high &&
      distanceAhead(unit, o) > -5 && distanceAhead(unit, o) < 52);
    // Keep fixed obstacles and intersecting emergency routes with the general planner.
    if (strip.some(o => o.parked || o.kind === 'ambulance')) continue;
    const cars = strip.filter(o => direction(o) === -direction(unit) && !plans.has(o))
      .sort((a,b) => distanceAhead(unit, a) - distanceAhead(unit, b) || a.z - b.z);
    if (!cars.length) continue;
    const route = unit.brain.passage ??= choosePassage(unit, cars, low, high);
    if (!route) {
      for (const car of cars) plans.set(car, {target:car.z, unit});
      plans.set(unit, {target:unit.z, unit});
      continue;
    }

    // On a nearly level row let the cars already outside the passage lead.
    // Keep this order until everyone has passed to avoid switching sides.
    const order = car => distanceAhead(unit, car) + (Math.abs(car.z - route.center) < .45 ? 1.5 : 0);
    cars.sort((a,b) => order(a) - order(b) || Math.abs(b.z - route.center) - Math.abs(a.z - route.center));
    const leaders = [];
    for (const car of cars) {
      const b = car.brain;
      if (b.route !== route) {
        b.route = route;
        b.slot = laneFor(car, route.lanes, leaders);
        b.priority = route.nextSlot++;
      }
      leaders.push(car);
    }
    for (const car of cars.sort((a,b) => a.brain.priority - b.brain.priority)) {
      plans.set(car, {target:car.brain.slot, unit});
    }
    plans.set(unit, {target:route.center, unit});
  }
  return plans;
}

function speedFor(v, other, plan) {
  const {unit, target} = plan;
  const distance = distanceAhead(v, other);
  const b = v.brain;
  const merging = v !== unit && b.route && other.brain.route === b.route &&
    other.brain.slot === target && b.priority > other.brain.priority;
  if ((distance <= 0 && !merging) || distance > 19) return Infinity;
  const own = v === unit ? unitSize : carSize;
  const size = footprint(other);
  const margin = v.speed < .12 && other.speed < .12 ? clearance : .24;
  const width = own.z + size.z + margin;
  const line = v === unit ? target : v.z;
  const ahead = Math.min(line,v.z) - width < other.z && other.z < Math.max(line,v.z) + width;
  if (!ahead && !merging) return Infinity;

  const gap = Math.max(0, distance - own.x - size.x - .26);
  if (direction(other) === direction(v)) {
    // Move with the leader even as a gap opens beside us.
    return gap * 2 + Math.max(0, other.speed) * (ahead ? .40 : .13);
  }
  // Share the remaining forward space according to how far each still has
  // to steer. Leave enough room for the opposing vehicle to finish its turn.
  const otherTarget = v === unit ? other.brain.slot : other.brain.passage?.center;
  const turn = Math.abs((otherTarget ?? other.z) - other.z);
  const speed = v === unit ? (gap - turn * 1.25) * 1.6 : (gap - turn * .95) * 2.8;
  const change = Math.abs(target - v.z);
  const creep = change > .035 ? Math.min(.95, change * 6, gap * 1.8) : 0;
  return Math.max(speed, creep);
}

function offset(v, forward, shift, rotation = HEADINGS[v.heading].rotation) {
  return {id:v.id, kind:v.kind, x:v.x + direction(v) * forward, z:v.z + shift, rotation};
}

// In very close edited starts both vehicles can run out of steering room.
// Check the actual deficit and the full retreat before moving even one step.
function retreat(v, blocker, vehicles, change, dt) {
  const b = v.brain;
  if (!b.back && blocker && b.passage && blocker.brain.route === b.passage &&
      b.wait > .2 && blocker.brain.wait > .15 && b.retreatFor !== blocker.id) {
    const room = distanceAhead(v, blocker) - unitSize.x - carSize.x - clearance;
    const missing = unitSize.z + carSize.z + clearance + .08 - Math.abs(v.z - blocker.z);
    if (missing > Math.max(0, room) * maxUnitSlope) {
      const back = Math.min(2.5, missing / maxCarSlope + .32);
      for (let i = 1; i <= 12; i++) {
        const d = back * i / 12;
        if (!fits(offset(v, -d, bounded(change, d * .65)), vehicles)) return;
      }
      b.back = back;
      b.attempts++;
      b.retreatFor = blocker.id;
    }
  }
  if (!b.back) return;
  const step = Math.min(b.back, dt * 1.6);
  const pose = offset(v, -step, bounded(change, step * .65));
  if (!fits(pose, vehicles)) {
    b.back = 0;
    return;
  }
  b.action = 'Reversing for space';
  b.reason = 'Opening steering room for ' + b.retreatFor;
  b.back -= step;
  return pose;
}

export function advancePassage(v, plan, vehicles, dt, stop) {
  const {target, unit} = plan;
  const b = v.brain;
  const change = target - v.z;
  const steering = Math.abs(change) > .035;
  let speed = b.style.cruise;
  let blocker;
  for (const other of vehicles) {
    if (other === v || other.done) continue;
    const limit = speedFor(v, other, plan);
    if (limit < speed) {
      speed = limit;
      blocker = other;
    }
  }
  b.target = target;
  if (v === unit && stop === Infinity && (b.back || speed < .12)) {
    const back = retreat(v, blocker, vehicles, change, dt);
    if (back) return back;
  }
  const next = Math.min(Math.max(0, v.speed) + 3.8 * dt, speed, steering ? 4.7 : Infinity, Math.sqrt(8 * stop));
  const dx = Math.min(next * dt, stop);
  const shift = bounded(change, Math.min(2.4 * dt, dx * (v === unit ? maxUnitSlope : maxCarSlope)));
  const angle = HEADINGS[v.heading].rotation;
  const yaw = angle - direction(v) * Math.sign(change) * Math.min(.15, Math.abs(change) * .6, next * .08);
  const rotation = v.rotation + bounded(yaw - v.rotation, dt);
  b.reason = blocker ? 'Keeping clear of ' + blocker.id : v === unit ? 'Open passage ahead' : 'Making room for ' + unit.id;
  b.action = v === unit ? 'Following corridor' : steering ? 'Pulling aside' : 'Keeping lane';
  if (stop < .1) {
    b.action = 'Waiting for signal';
    b.reason = 'Junction reserved';
  } else if (next < .12 && blocker) b.action = 'Waiting for clearance';

  // A clipped steering arc must not prevent a safe straight advance.
  for (const pose of [offset(v, dx, shift, rotation), offset(v, dx, shift), offset(v, dx, 0)]) {
    if (fits(pose, vehicles)) return pose;
  }
  b.action = 'Waiting for clearance';
  b.reason = 'No clear forward step';
  return offset(v, 0, 0, v.rotation);
}
