// Scale vehicle travel only. Rendering, alerts and signal clocks use wall time.
export const TRAVEL_RATE = 0.65;

// The city model uses roughly two road metres per scene unit. The longer
// detour streets use their individual measured lengths in corridorGeometry.
export const ROAD_METRES_PER_UNIT = 2;
export const RESPONSE_MPS = 12;
export const RESPONSE_UNITS_PER_SECOND = RESPONSE_MPS / ROAD_METRES_PER_UNIT;
export const HANDOFF_CRUISE = 9; // before the Case 2 physics clock multiplier

// Draw between timestamped physics samples. No prediction across stops or resets.
export function createPoseTrack() {
  const pose = {};
  const history = [];
  function sample(input, now, running) {
    if (!input) return;
    const last = history.at(-1);
    if (!running || !last || !Number.isFinite(last.time) || !Number.isFinite(input.time) || input.time < last.time || input.time - last.time > 300 ||
        Math.hypot(input.x-last.x,input.z-last.z)>8) {
      history.length = 0;
      history.push(input);
      Object.assign(pose,input);
      return;
    }
    if (last !== input && input.time > last.time) history.push(input);
    const time = now - 75;
    while (history.length > 1 && history[1].time <= time) history.shift();
    const [a,b] = history;
    if (!b) {
      Object.assign(pose,a);
      return;
    }
    const t = Math.max(0, (time-a.time)/(b.time-a.time));
    pose.x = a.x+(b.x-a.x)*t;
    pose.y = a.y+(b.y-a.y)*t;
    pose.z = a.z+(b.z-a.z)*t;
    const angle = b.rotation-a.rotation;
    pose.rotation = a.rotation + Math.atan2(Math.sin(angle),Math.cos(angle))*t;
  }
  return {pose,sample};
}

// Preserve waypoint timing for the maps. Ease the 3D chassis through each
// corner on a tangent arc, with its nose pointing along the direction of travel.
const corners = [
  [47,-2.89, -1,0, 0,-1], [47,-60, 0,-1, -1,0],
  [-87,-60, -1,0, 0,1], [-87,-2.89, 0,1, -1,0],
];
export function detourPose(input, leg) {
  const radius = 4;
  for (const index of [leg-1, leg]) {
    if (!corners[index]) continue;
    const [x,z,ax,az,bx,bz] = corners[index];
    const entering = index === leg;
    const d = (input.x-x)*(entering?ax:bx)+(input.z-z)*(entering?az:bz);
    if (Math.abs(d) >= radius) continue;
    const angle = (1+d/radius)*Math.PI/4;
    const s = Math.sin(angle), c = Math.cos(angle);
    return {...input,
      x:x+radius*((s-1)*ax+(1-c)*bx),
      z:z+radius*((s-1)*az+(1-c)*bz),
      rotation:Math.atan2(-ax*c-bx*s,-az*c-bz*s),
    };
  }
  return input;
}
