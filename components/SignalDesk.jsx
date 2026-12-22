import { useEffect, useState } from 'react';
import { haversineMeters, twinToRoadGeo, vehicleToRoadGeo } from '../hooks/useV2XSync';

const arms = { e: 'Eastbound', n: 'Northbound', w: 'Westbound', s: 'Southbound' };

export function useSignalDesk(enabled, scenario, handoff) {
  const [choice, choose] = useState(null);
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    choose(null);
  }, [enabled, scenario, handoff]);
  useEffect(() => {
    if (!choice) return;
    const tick = () => {
      const left = Math.ceil((choice.end - Date.now()) / 1000);
      if (left <= 0) choose(null);
      setRemaining(left);
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [choice]);

  const target = enabled && choice?.scenario === scenario ? choice.target : null;
  const active = target && (remaining > 15 ? 'hold' : target);
  const override = active && { phase: active === 'hold' ? 'ALL_RED' : active.toUpperCase() + '_GREEN',
    signalPhase: 'MANUAL', phaseLabel: 'Manual control', timeRemaining: remaining, isPreempted: false };
  if (override) for (const key of Object.keys(arms)) {
    override[key+'Green'] = key === active;
    override[key+'Yellow'] = false;
  }
  function change(next) {
    choose(next ? { target: next, scenario, end: Date.now() + (next === 'hold' ? 15000 : 17000) } : null);
    setRemaining(next === 'hold' ? 15 : 17);
  }
  return { enabled, active, target, override, remaining, change, handoff };
}

export function TripSummary({ report, scenario, case1, case2, case3 }) {
  const second = report.unit === 1;
  const unit = second ? case3.ambulanceB : case3.ambulanceA;
  const pos = scenario === 1 ? case1.ambulancePosition : scenario === 2 ? (second ? case2.north : case2.east) : unit.position;
  const direction = scenario === 3 ? (second ? 'w' : 'n') : (second ? 'n' : 'e');
  const geo = scenario === 2 ? vehicleToRoadGeo(pos.x,pos.z,direction.toUpperCase(),2)
    : twinToRoadGeo(pos.x,pos.z,{ ambId: scenario===1 ? 'AMB_1' : second ? 'AMB_B' : 'AMB_A', wpIdx: unit.currentWaypointIdx });
  const distance = Math.round(haversineMeters(geo.lngLat, [77.6079337,12.9750849]));
  const passed = direction === 'e' ? pos.x > 10 : pos.z < -10;
  const status = direction === 'w' ? 'Cubbon detour' : passed ? 'Junction cleared' :
    (distance <= 180 ? 'Near junction' : 'Approaching') + ' · ' + distance + ' m';
  return <section className="trip-summary" data-priority={report.priority}>
    <small>Unit {second?'B':'A'} · {report.priority} priority</small>
    <strong>Reported condition · {report.condition}</strong>
    <span>{arms[direction]} · {status}</span>
  </section>;
}

export function SignalDesk({ desk, signals }) {
  return <section className="studio-tools">
    <small>Brigade junction · Simulation</small>
    <strong>{desk.active ? (desk.active === 'hold' ? 'All red' : arms[desk.active] + ' green') + ' · ' + desk.remaining + ' s' : 'Automatic control'}</strong>
    {Object.entries(arms).map(([key,label]) => {
      const lamp = signals[key+'Green'] ? 'Green' : signals[key+'Yellow'] ? 'Yellow' : 'Red';
      return <button key={key} disabled={!desk.enabled || desk.handoff} aria-pressed={desk.target === key}
        onClick={() => desk.change(key)}>{label}<b data-lamp={lamp}>{lamp}</b></button>;
    })}
    <div className="signal-tests">
      <button disabled={!desk.enabled} aria-pressed={desk.target === 'hold'} onClick={() => desk.change('hold')}>Hold all red</button>
      <button disabled={!desk.target} onClick={() => desk.change(null)}>Resume auto</button>
    </div>
    <p>{!desk.enabled ? 'Disconnect hardware to use simulation controls.' : desk.handoff ?
      'The handoff keeps its eastbound and northbound order. Hold or resume the sequence here.' :
      'Choose a direction for 15 seconds of green after a 2-second all-red interval. Automatic control resumes when the timer ends.'}</p>
  </section>;
}
