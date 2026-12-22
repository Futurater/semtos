// Used by the commuter page and bundled into the Android WebView by build.sh.
// Project onto the same directed road so a bend doesn't look like a lane change.
function createApproachCheck(roads) {
  const metres = ([lng,lat]) => [(lng-77.6079337)*108480, (12.9750849-lat)*111320];
  const paths = {
    E: [...roads.eastIn,...roads.eastOut],
    N: [...roads.brigadeIn,...roads.northOut],
    W: [...roads.westIn,...roads.westOut,...roads.westExit],
    C: roads.cubbon,
  };
  for (const key of Object.keys(paths)) paths[key] = paths[key].map(metres);

  function project(points,[x,y]) {
    let progress=0, best=null;
    for (let i=1; i<points.length; i++) {
      const [a,b]=points[i-1], dx=points[i][0]-a, dy=points[i][1]-b;
      const len=Math.hypot(dx,dy);
      if (!len) continue;
      const along=Math.max(0,Math.min(len,((x-a)*dx+(y-b)*dy)/len));
      const gap=Math.hypot(x-a-along*dx/len,y-b-along*dy/len);
      if (!best || gap<best.gap) best={gap, at:progress+along, side:((y-b)*dx-(x-a)*dy)/len};
      progress+=len;
    }
    return best;
  }

  return function approach({id,leg=0,car,direction,units,active,paused}) {
    if (!car || !active || paused) return null;
    // The detour only shares these specific legs with ordinary traffic.
    const routes=id===1 ? ['E'] : id===2 ? ['E','N'] : ['N',['W','N','C',null,'W'][leg]];
    let match=null;
    for (let i=0;i<units.length;i++) {
      if (!paths[direction] || routes[i]!==direction) continue;
      const point=metres(car), ambulance=metres(units[i]);
      const a=project(paths[direction],point), b=project(paths[direction],ambulance);
      if (!a || !b || a.gap>4 || b.gap>4 || Math.abs(a.side-b.side)>2) continue;
      const delta=a.at-b.at;
      const distance=Math.hypot(point[0]-ambulance[0],point[1]-ambulance[1]);
      // Allow for vehicle length. A unit alongside or already past cannot trigger an alert.
      const warn=delta>4 && delta<=180 && distance<=180;
      if (!match || (warn && !match.warn) || (warn===match.warn && distance<match.distance)) {
        match={index:i, distance, warn, passed:delta< -4};
      }
    }
    return match;
  };
}
// Pick one stable car per approach. The leaders of the eastbound (1) and
// northbound (3) queues leave the scene and respawn before the pass.
// Use cars in the yielding rows so their entire encounter is visible.
createApproachCheck.commuterIndex = function(id, ids, directions, direction) {
  const preferred = id === 1 && direction === 'E' ? 20 : id === 3 && direction === 'N' ? 3 : null;
  const index = preferred == null ? -1 : ids.indexOf(preferred);
  return index >= 0 && directions[index] === direction ? index : directions.indexOf(direction);
};

if (typeof module !== 'undefined') module.exports=createApproachCheck;
