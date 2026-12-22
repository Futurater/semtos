// Street geometry © OpenStreetMap contributors, ODbL 1.0. See public/maps/NOTICE.txt.
import { RESPONSE_MPS, ROAD_METRES_PER_UNIT } from '../components/motion.js';
import paths from './corridor-paths.json';
import lanes from './corridor-lanes.json';

const rad = Math.PI / 180;
export function computeBearing(a, b) {
  return (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * rad), b[1] - a[1]) / rad + 360) % 360;
}
export function offsetLngLatPerp([lng, lat], bearing, meters) {
  return [lng + meters * Math.cos(bearing * rad) / (111320 * Math.cos(lat * rad)),
    lat - meters * Math.sin(bearing * rad) / 111320];
}

// Distances along each recorded carriageway. Simulation axes are linear in metres along the path.
const routes = Object.fromEntries(Object.entries(paths).map(([name, points]) => {
  const distances = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    distances.push(distances[i - 1] + Math.hypot((b[0] - a[0]) * 108480, (b[1] - a[1]) * 111320));
  }
  return [name, { points, distances, length: distances.at(-1) }];
}));

function sample(name, progress, offset) {
  const { points, distances, length } = routes[name];
  const d = Math.max(0, Math.min(1, progress)) * length;
  let i = 1;
  while (i < distances.length - 1 && distances[i] < d) i++;
  const a = points[i - 1], b = points[i];
  const span = distances[i] - distances[i - 1];
  const t = span ? (d - distances[i - 1]) / span : 0;
  const bearing = computeBearing(a, b);
  const point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const laneCenter = lanes[name][i - 1] % 2 === 0 ? -1.5 : 0;
  return { lngLat: offsetLngLatPerp(point, bearing, offset ?? laneCenter), bearing };
}

// Anchor both fleets at the junction. Stretching each short approach over
// an entire map polyline made the apparent speed change at every junction.
function street(inbound, outbound, coordinate, offset) {
  const distance = coordinate * ROAD_METRES_PER_UNIT;
  return distance < 0
    ? sample(inbound, 1 + distance / routes[inbound].length, offset)
    : sample(outbound, distance / routes[outbound].length, offset);
}
function avenue(x, east, offset = 0) {
  return east ? street('eastIn', 'eastOut', x, offset) : street('westIn', 'westOut', -x, offset);
}
function crossStreet(z, north, offset = 0) {
  // Ease the shared Brigade carriageway offset away across the junction.
  const lateral = offset - 1.55 * Math.max(0, Math.min(1, z / 8));
  return north ? street('brigadeIn', 'northOut', -z, lateral) : street('southIn', 'brigadeOut', z, lateral);
}
export function vehicleToRoadGeo(x = 0, z = 0, type = 'E', caseId = 1) {
  const eastWest = type === 'E' || type === 'W';
  // Lane spacing is simulated within each mapped carriageway. The Brigade approach is shared.
  const laneMidpoint = caseId === 3 ? 3 : 6;
  const lateral = eastWest ? laneMidpoint - Math.abs(z) : (2.2 - Math.abs(x)) * 0.95;
  const offset = Math.max(-3, Math.min(3, lateral));
  return eastWest ? avenue(x, type === 'E', offset) : crossStreet(z, type === 'N', offset);
}

// Unit B turns before the gridlock. Keep the inner three streets intact
// so each turn joins the next one at the exact same map point.
const detour = [
  ['westIn', 'x', 90, 47, 120], ['northOut', 'z', -2.89, -60],
  ['cubbon', 'x', 47, -87], ['central', 'z', -60, -2.89], ['westExit', 'x', -87, -135, 96],
].map(([road, axis, start, end, metres = routes[road].length], index) => ({
  road, axis, start, end, metres, offset: index === 0 ? routes[road].length - metres : 0,
}));

const turnSpeed = 6, acceleration = 2;
const turnDistance = (RESPONSE_MPS ** 2 - turnSpeed ** 2) / (2 * acceleration);
const detourMetres = detour.reduce((total, leg) => total + leg.metres, 0);
// Each corner has one braking and one acceleration segment.
export const detourMetrics = {
  distanceMetres: Math.round(detourMetres),
  macroDetourDurationSec: Math.round(detourMetres / RESPONSE_MPS + 2 * (detour.length - 1) *
    ((RESPONSE_MPS - turnSpeed) / acceleration - turnDistance / RESPONSE_MPS)),
  cruiseKmh: Math.round(RESPONSE_MPS * 3.6),
};

// Spend elapsed time in road metres, carrying fractions of a tick across
// corners. Both the main 3D scene and standalone web views use this integrator.
export function advanceDetour(x, z, leg, seconds) {
  const pose = { x, z, leg };
  while (seconds > 0) {
    const { axis, start, end, metres } = detour[pose.leg];
    const progress = (pose[axis] - start) / (end - start);
    const remaining = Math.max(0, (1 - progress) * metres);
    const corner = Math.min(pose.leg ? progress * metres : Infinity,
      pose.leg < detour.length - 1 ? remaining : Infinity);
    const speed = Math.min(RESPONSE_MPS, Math.sqrt(turnSpeed ** 2 + 2 * acceleration * Math.max(0, corner)));
    const dt = Math.min(seconds, 0.05);
    if (speed * dt < remaining) {
      pose[axis] += (end - start) * speed * dt / metres;
      seconds -= dt;
    } else {
      pose[axis] = end;
      if (pose.leg === detour.length - 1) break;
      seconds -= remaining / speed;
      pose.leg++;
    }
  }
  return pose;
}

export function twinToRoadGeo(x = 0, z = 0, { ambId, wpIdx = 0 } = {}) {
  if (ambId === 'AMB_A') return crossStreet(z, true);
  if (ambId !== 'AMB_B') return avenue(x, true);
  const {road, axis, start, end, offset, metres} = detour[Math.max(0, Math.min(4, wpIdx))];
  const t = ((axis === 'x' ? x : z) - start) / (end - start);
  return sample(road, (offset + t * metres) / routes[road].length, 0);
}

export const ROAD_NODES = {
  J0_BRIGADE: paths.brigadeIn.at(-1), CUBBON_KAM: paths.cubbon[0],
  CUBBON_CENT: paths.central[0], ANIL_KUMBLE: paths.westExit[0], MG_CARIAPPA: paths.westIn[0],
  BRIGADE_RES: paths.brigadeIn[0], BRIGADE_CHUR: sample('brigadeIn', 0.7).lngLat,
  KAMARAJ_M: sample('southIn', 0.54).lngLat, MG_METRO: avenue(-28, true, 0).lngLat,
  CUBBON_VEER: sample('cubbon', 42 / 134).lngLat,
};
export const [ORIGIN_LNG, ORIGIN_LAT] = ROAD_NODES.J0_BRIGADE;
export const signalArms = [
  ['W', 'eastIn'], ['E', 'westIn'], ['S', 'brigadeIn'], ['N', 'southIn'],
].map(([arm, name]) => ({ arm, lngLat: sample(name, 1 - 13 / routes[name].length, name === 'brigadeIn' ? -1.55 : 0).lngLat }));

const trafficColors = { open: '#138568', hold: '#bf5751', caution: '#d9901c', detour: '#36768d' };
const lineGeometry = Object.fromEntries(Object.entries(paths).map(([name, points]) => {
  const shared = name === 'brigadeIn' || name === 'brigadeOut';
  // Convert carriageway axes into modelled lane centres at a nominal 3 m spacing.
  // Join contiguous segments with the same mapped lane count to retain each bend.
  const coordinates = [];
  const bearings = points.map((p, i) => computeBearing(
    points[Math.max(0, i - 1)], points[Math.min(points.length - 1, i + 1)]));
  let start = 0;
  while (start < points.length - 1) {
    const count = shared ? 1 : lanes[name][start];
    let end = start + 1;
    while (end < points.length - 1 && (shared || lanes[name][end] === count)) end++;
    for (let lane = 0; lane < count; lane++) {
      const offset = shared ? -1.55 : (lane - (count - 1) / 2) * 3;
      coordinates.push(points.slice(start, end + 1).map((p, i) => offsetLngLatPerp(p, bearings[start + i], offset)));
    }
    start = end;
  }
  return [name, { type: 'MultiLineString', coordinates }];
}));
export function buildRoadTrafficLinesGeoJSON(state) {
  const sig = state?.signals || {};
  const directions = { eastIn: 'e', eastOut: 'e', westIn: 'w', westOut: 'w', westExit: 'w',
    brigadeIn: 'n', northOut: 'n', southIn: 's', brigadeOut: 's' };
  const features = Object.entries(directions).map(([name, arm]) => {
    const status = sig[arm + 'Green'] ? 'open' : sig[arm + 'Yellow'] ? 'caution' : 'hold';
    return { type: 'Feature', properties: { id: name, status, color: trafficColors[status] }, geometry: lineGeometry[name] };
  });
  if (state?.selectedCase === 3) {
    const active = state.case3?.isSimulationRunning && !state.case3?.trafficCycleActive;
    for (const name of ['westIn', 'northOut', 'cubbon', 'central', 'westExit']) {
      const feature = features.find(f => f.properties.id === name);
      const status = active ? 'open' : 'detour';
      if (feature) {
        if (active) Object.assign(feature.properties, { status, color: trafficColors[status] });
      } else features.push({ type: 'Feature', properties: { id: name, status, color: trafficColors[status] }, geometry: lineGeometry[name] });
    }
  }
  return { type: 'FeatureCollection', features };
}
