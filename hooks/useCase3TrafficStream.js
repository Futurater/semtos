import { detourMetrics, advanceDetour } from './corridorGeometry';
import { RESPONSE_UNITS_PER_SECOND } from '../components/motion.js';
import { useState, useEffect, useRef, useCallback } from 'react';
import * as THREE from 'three';

// ── Case 3 Waypoint & Kinematics Configuration ──────────────────────────────
// Ambulance A (Main South Approach):
const AMB_A_START_Z = 90.0;
const AMB_A_LANE_X  = 2.2;
const AMB_A_END_Z   = -120.0;

// Ambulance B (East Approach & North Block Detour):
const AMB_B_START_X = 90.0;
const AMB_B_LANE_Z  = -2.89; // East approach westbound lane


const DETOUR_WAYPOINTS = [
  { name: 'North Side Street Turn', targetRot: 0 },
  { name: 'Parallel West Ave Turn', targetRot: Math.PI / 2 },
  { name: 'South Return Street Turn', targetRot: Math.PI },
  { name: 'Main Avenue Re-entry', targetRot: Math.PI / 2 },
];

export function useCase3TrafficStream(active = true, manual) {
  const [state, setState] = useState({
    ambulanceA: {
      id: 'AMB_A',
      name: 'Ambulance A (Cardiac - South)',
      priority: 'LEVEL 1 - CRITICAL',
      position: { x: AMB_A_LANE_X, y: 0.65, z: AMB_A_START_Z, rotation: 0 },
      distanceToJunction: 90.0,
      status: 'IDLE_STANDBY',
      etaToJunction: 7.5,
    },
    ambulanceB: {
      id: 'AMB_B',
      name: 'Ambulance B (Trauma - East)',
      priority: 'LEVEL 1 - CRITICAL',
      position: { x: AMB_B_START_X, y: 0.65, z: AMB_B_LANE_Z, rotation: Math.PI / 2 },
      distanceToJunction: 90.0,
      status: 'IDLE_STANDBY',
      currentWaypointIdx: 0,
      waypointName: 'Awaiting Dispatch',
      detourActive: false,
    },
    deadlockDetected: false,
    trafficCycleActive: false,
    isSimulationRunning: false,
    isFrozen: false,
    activeCamFollow: 'detour', // 'detour' (Amb B), 'corridor' (Amb A), 'overview'
    signals: {
      phase: 'ALL_RED',
      phaseLabel: 'STANDBY — ALL RED',
      sGreen: false,
      sYellow: false,
      nGreen: false,
      nYellow: false,
      eGreen: false,
      eYellow: false,
      wGreen: false,
      wYellow: false,
      timeRemaining: 15,
      activeArm: 'NONE',
    },
    metrics: detourMetrics,
    auditLogs: [],
  });

  const simRunningRef = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;
  const isFrozenRef   = useRef(false);
  const trafficCycleActiveRef = useRef(false);
  const cycleArmIndexRef = useRef(0);
  const cycleTimerRef = useRef(15.0);

  // Normal traffic orchestration arm sequence
  const CYCLE_SEQUENCE = [
    { arm: 'WEST',  phase: 'W_RELEASE', label: 'EAST APPROACH (WESTBOUND) GREEN — FLUSHING GRIDLOCK' },
    { arm: 'NORTH', phase: 'N_RELEASE', label: 'NORTH APPROACH (SOUTHBOUND) GREEN' },
    { arm: 'EAST',  phase: 'E_RELEASE', label: 'WEST APPROACH (EASTBOUND) GREEN' },
    { arm: 'SOUTH', phase: 'S_RELEASE', label: 'SOUTH APPROACH (NORTHBOUND) GREEN' },
  ];

  // Position & rotation refs for smooth tick updates
  const posARef = useRef({ x: AMB_A_LANE_X, y: 0.55, z: AMB_A_START_Z, rotation: 0 });
  const posBRef = useRef({ x: AMB_B_START_X, y: 0.55, z: AMB_B_LANE_Z, rotation: Math.PI / 2 });
  const wpIndexBRef = useRef(0);
  const lastTickRef = useRef(0);

  const addLog = useCallback((msg, type = 'info') => {
    setState(prev => {
      const logs = [...prev.auditLogs, {
        id: Date.now() + Math.random(),
        timestamp: '[' + new Date().toTimeString().split(' ')[0] + ']',
        message: msg,
        type,
      }];
      if (logs.length > 50) logs.shift();
      return { ...prev, auditLogs: logs };
    });
  }, []);

  const dispatchCase3 = useCallback(() => {
    if (simRunningRef.current && !trafficCycleActiveRef.current) return;
    simRunningRef.current = true;
    isFrozenRef.current = false;
    trafficCycleActiveRef.current = false;
    cycleArmIndexRef.current = 0;
    cycleTimerRef.current = 15.0;
    wpIndexBRef.current = 0;
    lastTickRef.current = performance.now();

    posARef.current = { x: AMB_A_LANE_X, y: 0.55, z: AMB_A_START_Z, rotation: 0 };
    posBRef.current = { x: AMB_B_START_X, y: 0.55, z: AMB_B_LANE_Z, rotation: Math.PI / 2 };

    addLog('Dual dispatch triggered: Ambulance A (South) & Ambulance B (East) en route.', 'warning');
    addLog('Two emergency units are approaching the junction.', 'danger');
    addLog('DEADLOCK RESOLVED: Ambulance A granted South Green Corridor. Ambulance B assigned Macro-Detour via North Block.', 'success');

    setState(prev => ({
      ...prev,
      trafficCycleActive: false,
      isSimulationRunning: true,
      isFrozen: false,
      deadlockDetected: true,
      signals: {
        phase: 'S_GREEN_CORRIDOR',
        phaseLabel: 'SOUTH CORRIDOR GREEN (AMBULANCE A)',
        sGreen: true,
        sYellow: false,
        nGreen: true,
        nYellow: false,
        eGreen: false,
        eYellow: false,
        wGreen: false,
        wYellow: false,
        timeRemaining: 15,
        activeArm: 'SOUTH',
      },
      ambulanceA: {
        ...prev.ambulanceA,
        status: 'CORRIDOR_ACTIVE',
        position: { ...posARef.current },
      },
      ambulanceB: {
        ...prev.ambulanceB,
        status: 'DETOUR_ACTIVE',
        detourActive: true,
        currentWaypointIdx: 0,
        waypointName: 'Leg 1: East Approach -> WP 1',
        position: { ...posBRef.current },
      },
    }));
  }, [addLog]);

  const toggleFreeze = useCallback(() => {
    isFrozenRef.current = !isFrozenRef.current;
    if (!isFrozenRef.current) lastTickRef.current = performance.now();
    setState(prev => ({ ...prev, isFrozen: isFrozenRef.current }));
    addLog(`System ${isFrozenRef.current ? 'PAUSED' : 'RESUMED'}.`);
  }, [addLog]);

  const resetCase3 = useCallback(() => {
    simRunningRef.current = false;
    isFrozenRef.current = false;
    trafficCycleActiveRef.current = false;
    cycleArmIndexRef.current = 0;
    cycleTimerRef.current = 15.0;
    wpIndexBRef.current = 0;
    lastTickRef.current = performance.now();
    posARef.current = { x: AMB_A_LANE_X, y: 0.55, z: AMB_A_START_Z, rotation: 0 };
    posBRef.current = { x: AMB_B_START_X, y: 0.55, z: AMB_B_LANE_Z, rotation: Math.PI / 2 };

    setState(prev => ({
      ...prev,
      deadlockDetected: false,
      trafficCycleActive: false,
      isSimulationRunning: false,
      isFrozen: false,
      signals: {
        phase: 'ALL_RED',
        phaseLabel: 'STANDBY — ALL RED',
        sGreen: false,
        sYellow: false,
        nGreen: false,
        nYellow: false,
        eGreen: false,
        eYellow: false,
        wGreen: false,
        wYellow: false,
        timeRemaining: 15,
        activeArm: 'NONE',
      },
      ambulanceA: {
        ...prev.ambulanceA,
        position: { x: AMB_A_LANE_X, y: 0.65, z: AMB_A_START_Z, rotation: 0 },
        distanceToJunction: 90.0,
        status: 'IDLE_STANDBY',
      },
      ambulanceB: {
        ...prev.ambulanceB,
        position: { x: AMB_B_START_X, y: 0.65, z: AMB_B_LANE_Z, rotation: Math.PI / 2 },
        distanceToJunction: 90.0,
        status: 'IDLE_STANDBY',
        currentWaypointIdx: 0,
        waypointName: 'Awaiting Dispatch',
        detourActive: false,
      },
    }));
  }, []);

  // Key listeners for Case 3
  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (e) => {
      if (e.target?.closest?.('input, textarea, select, dialog, [contenteditable]')) return;
      if (e.code === 'KeyF') {
        toggleFreeze();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [active, toggleFreeze]);

  // ── Main simulation tick loop (50ms physics, real-time dt substepped for background tab safety) ───────────
  useEffect(() => {
    lastTickRef.current = performance.now();
    addLog('Case 03 initialized. Complete ambulance intake to dispatch.');

    const interval = setInterval(() => {
      const now = performance.now();
      const elapsed = Math.min(0.2, Math.max(0, (now - (lastTickRef.current || now)) / 1000));
      lastTickRef.current = now;
      if (!activeRef.current || !simRunningRef.current || isFrozenRef.current) return;

      const steps = Math.max(1, Math.ceil(elapsed / 0.05));
      const dt = elapsed / steps;
      for (let stepIdx = 0; stepIdx < steps; stepIdx++) {
        // ──────────────────────────────────────────────────────────────────────
        // 0. Post-Clearance Normal Traffic Signal Orchestration (Case 1 Functionality)
        // ──────────────────────────────────────────────────────────────────────
        if (trafficCycleActiveRef.current) {
          cycleTimerRef.current -= dt;
          if (cycleTimerRef.current <= 0) {
            cycleArmIndexRef.current = (cycleArmIndexRef.current + 1) % CYCLE_SEQUENCE.length;
            cycleTimerRef.current = 15.0;
            const nextCycle = CYCLE_SEQUENCE[cycleArmIndexRef.current];
            addLog(`Signal phase transition: ${nextCycle.label}`, 'info');
          }
          continue;
        }

        // ──────────────────────────────────────────────────────────────────────
        // 1. Advance Ambulance A (South -> North along -Z)
        // ──────────────────────────────────────────────────────────────────────
        let currentZA = posARef.current.z;
        if (currentZA > AMB_A_END_Z) {
          const hold = manual?.current && manual.current !== 'n' && currentZA >= 12;
          currentZA = Math.max(hold ? 12 : AMB_A_END_Z, currentZA - RESPONSE_UNITS_PER_SECOND * dt);
        }

        let currentYA = 0.55;
        if (currentZA > 45) {
          const t = THREE.MathUtils.clamp((currentZA - 45) / 45, 0, 1);
          currentYA = THREE.MathUtils.lerp(0.55, 0.72, t);
        } else if (currentZA < -15) {
          const t = THREE.MathUtils.clamp((-15 - currentZA) / 35, 0, 1);
          currentYA = THREE.MathUtils.lerp(0.55, 0.75, t);
        }
        posARef.current = { time: now, x: AMB_A_LANE_X, y: currentYA, z: currentZA, rotation: 0 };

        // ──────────────────────────────────────────────────────────────────────
        // 2. Advance Ambulance B along Detour Waypoint Path
        // ──────────────────────────────────────────────────────────────────────
        const { x: currentXB, z: currentZB, leg: wpIdx } = advanceDetour(
          posBRef.current.x, posBRef.current.z, wpIndexBRef.current, dt);
        if (wpIdx !== wpIndexBRef.current) {
          wpIndexBRef.current = wpIdx;
          addLog(DETOUR_WAYPOINTS[wpIdx-1].name, wpIdx === 4 ? 'success' : 'info');
        }
        const rotB = wpIdx ? DETOUR_WAYPOINTS[wpIdx-1].targetRot : Math.PI/2;
        const currentYB = 0.55 + 1.5 * THREE.MathUtils.clamp((-2.89-currentZB)/57.11,0,1);
        posBRef.current = { time: now, x: currentXB, y: currentYB, z: currentZB, rotation: rotB };

        const ambACleared = currentZA <= -40.0;
        const ambBCleared = wpIdx === 4 && currentXB <= -135;
        if (ambACleared && ambBCleared && !trafficCycleActiveRef.current) {
          trafficCycleActiveRef.current = true;
          cycleArmIndexRef.current = 0;
          cycleTimerRef.current = 15.0;
          addLog('Dual emergency clearance confirmed: Ambulances delivered past junction.', 'success');
          addLog('Initiating Case 1 Normal Traffic Orchestration — Flushing queued East Approach traffic.', 'info');
        }
      }

      if (trafficCycleActiveRef.current) {
        const currentCycle = CYCLE_SEQUENCE[cycleArmIndexRef.current];
        const isYellow = cycleTimerRef.current <= 2.5;
        let nG = false, sG = false, eG = false, wG = false;
        let nY = false, sY = false, eY = false, wY = false;

        if (currentCycle.arm === 'WEST') { wG = !isYellow; wY = isYellow; }
        else if (currentCycle.arm === 'NORTH') { sG = !isYellow; sY = isYellow; }
        else if (currentCycle.arm === 'EAST') { eG = !isYellow; eY = isYellow; }
        else if (currentCycle.arm === 'SOUTH') { nG = !isYellow; nY = isYellow; }

        setState(prev => ({
          ...prev,
          deadlockDetected: false,
          trafficCycleActive: true,
          signals: {
            phase: currentCycle.phase,
            phaseLabel: currentCycle.label,
            timeRemaining: Math.ceil(cycleTimerRef.current),
            activeArm: currentCycle.arm,
            nGreen: nG, nYellow: nY,
            sGreen: sG, sYellow: sY,
            eGreen: eG, eYellow: eY,
            wGreen: wG, wYellow: wY,
          },
          ambulanceA: { ...prev.ambulanceA, status: 'DELIVERED', position: { ...posARef.current } },
          ambulanceB: { ...prev.ambulanceB, status: 'DELIVERED', position: { ...posBRef.current } },
        }));
        return;
      }

      const wpIdx = wpIndexBRef.current;
      const wpName = wpIdx === 0
        ? 'Leg 1: Westbound Approach -> Turn 1 (X: 47)'
        : wpIdx === 1
        ? 'Leg 2: North Side Street -> Turn 2 (Z: -60)'
        : wpIdx === 2
        ? 'Leg 3: Parallel West Avenue -> Turn 3 (X: -87)'
        : wpIdx === 3
        ? 'Leg 4: South Return Street -> Rejoining Main Ave'
        : 'Leg 5: Westbound Departure (Bypass Complete)';
      const distA = Math.max(0, posARef.current.z);
      const ambACleared = posARef.current.z <= -40.0;
      const ambBCleared = wpIdx === 4 && posBRef.current.x <= -135;

      // Smooth 50ms tick sync — matching Case 1 kinematics
      setState(prev => ({
        ...prev,
        ambulanceA: {
          ...prev.ambulanceA,
          position: { ...posARef.current },
          distanceToJunction: distA,
          status: ambACleared ? 'CLEARED' : 'CORRIDOR_ACTIVE',
        },
        ambulanceB: {
          ...prev.ambulanceB,
          position: { ...posBRef.current },
          currentWaypointIdx: wpIdx,
          waypointName: wpName,
          status: ambBCleared ? 'CLEARED' : 'DETOUR_ACTIVE',
        },
      }));
    }, 50);

    return () => clearInterval(interval);
  }, [addLog]);

  const setCamFollow = useCallback((camType) => {
    setState(prev => ({ ...prev, activeCamFollow: camType }));
  }, []);

  return {
    ...state,
    posARef,
    posBRef,
    dispatchCase3,
    toggleFreeze,
    resetCase3,
    setCamFollow,
  };
}

