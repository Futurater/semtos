"use client";

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useV2XBroadcaster } from '../../hooks/useV2XSync';
import { useTrafficStream } from '../../hooks/useTrafficStream';
import { useTrafficSignal } from '../../hooks/useTrafficSignal';
import { useCase3TrafficStream } from '../../hooks/useCase3TrafficStream';
import { useHardwareSerial } from '../../hooks/useHardwareSerial';
import { useHardwareWifi } from '../../hooks/useHardwareWifi';
import { SignalDesk, TripSummary, useSignalDesk } from '../../components/SignalDesk';
import CoordinationQueue from '../../components/CoordinationQueue';
import OperationsHeader from '../../components/OperationsHeader';
import { PanelRight, ArrowLeft, ArrowUpRight, Route, GitBranch, Timer, SlidersHorizontal, MapPin, Smartphone, Radio, Cable, Play, Ambulance } from 'lucide-react';
import { Canvas3D } from '../../components/Canvas3D';
import { case2TrafficSignal, createCase2Simulation, stepCase2 } from '../../components/case2Simulation';
import { junctionLayout } from '../../components/case4';
import { ScenarioWorkbench } from '../../components/ScenarioWorkbench';
import { HEADINGS, prepareImportedScenario, scenarioVehicle } from '../../components/scenarioTraffic';

function Case2HUD({ signals, simulation, frozen, dispatch, toggleFreeze, onReset }) {
  const { phase, northStatus } = simulation;
  const { eGreen: eastGreen, nGreen: northGreen, eYellow, nYellow } = signals;
  const active = phase !== 'ready' && phase !== 'complete';
  const eastStatus = {
    ready: 'Ready',
    approach: 'Approaching the junction',
    eastGreen: eastGreen ? 'Priority · green corridor' : 'Signal held',
    eastClearance: 'Junction traffic clearing',
  }[phase] || 'Junction clear · hospital-bound';

  return (
    <section aria-label="Case 2 controls" className="twin-card twin-instrument text-xs">
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="font-bold text-blue-300">CASE 02 · DUAL AMBULANCE</span>
        {phase !== 'ready' && <button onClick={onReset} className="rounded bg-slate-800 px-2 py-1 text-slate-200">Reset</button>}
      </div>
      <div className="mb-4 flex gap-2">
        <button onClick={dispatch} disabled={active} className="instrument-dispatch !m-0 flex-1 rounded bg-blue-300 px-2 py-2 font-bold text-slate-950 disabled:bg-slate-800 disabled:text-slate-300">
          {phase === 'ready' ? 'Run simulation [Enter]' : phase === 'complete' ? 'Run again [Enter]' : 'Simulation running'}
        </button>
        {active && (
          <button onClick={toggleFreeze} className="rounded bg-slate-800 px-2 py-2 text-slate-100">
            {frozen ? 'Resume [F]' : 'Pause [F]'}
          </button>
        )}
      </div>
      <div aria-live="polite" className="space-y-3">
        {[
          { direction: 'Eastbound', green: eastGreen, yellow: eYellow, status: eastStatus },
          { direction: 'Northbound', green: northGreen, yellow: nYellow, status: signals.signalPhase === 'MANUAL' ? 'Sequence held' : northStatus },
        ].map(({ direction, green, yellow, status }) => (
          <div key={direction} className="border-t border-slate-700 pt-2">
            <div className="flex items-center justify-between font-bold text-slate-100">
              {direction}
              <span className={green ? 'text-green-400' : yellow ? 'text-amber-300' : 'text-red-400'}>{green ? 'GREEN' : yellow ? 'YELLOW' : 'RED'}</span>
            </div>
            <div className="mt-1 text-slate-300">{status}</div>
          </div>
        ))}
      </div>
      {simulation.traffic && <p className="mt-2 text-emerald-300">Normal traffic cycle</p>}
    </section>
  );
}

function TwinPanel({ id, title, children }) {
  return <aside className="twin-card twin-instrument">
    <small>Scenarios · Case 0{id}</small><h1>{title}</h1>{children}
  </aside>;
}

function ArmSignals({ signals }) {
  return <div className="instrument-signals">{[['North','s'],['East','w'],['South','n'],['West','e']].map(([label, arm]) => {
    const phase = signals[arm + 'Green'] ? 'Open' : signals[arm + 'Yellow'] ? 'Changing' : 'Hold';
    return <div key={label}><span>{label}</span><b data-phase={phase}>{phase}</b></div>;
  })}</div>;
}

function Case1SignalHUD({ signals, stream, start, dispatch, demoMode, onToggleDemo, onRunDemo, onResetDemo }) {
  const phase = signals.phase.replaceAll('_', ' ').toLowerCase();
  return <TwinPanel id={1} title="Ambulance priority">
    <p className="instrument-note">M.G. Road · west approach</p>
    {demoMode ? (
      <div className="instrument-demo-controls">
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={onRunDemo} disabled={stream.isSimulationRunning} className="instrument-dispatch !m-0 flex-1">
            <span>{stream.isSimulationRunning ? 'Demo running' : 'Run demo'}</span><kbd>Enter</kbd>
          </button>
          {stream.isSimulationRunning && (
            <button type="button" onClick={stream.toggleFreeze} className="px-2 py-2 text-xs">
              {stream.isFrozen ? 'Resume [F]' : 'Pause [F]'}
            </button>
          )}
          {(stream.isSimulationRunning || signals.phase !== 'ALL_RED') && (
            <button type="button" onClick={onResetDemo} className="px-2 py-2 text-xs">Reset</button>
          )}
        </div>
      </div>
    ) : (
      <CoordinationQueue className="instrument-dispatch" start={start} currentDispatchId={dispatch?.id} busy={stream.isSimulationRunning}/>
    )}
    <div className="instrument-stat">
      <span>Demo mode</span>
      <button type="button" aria-pressed={demoMode} onClick={() => onToggleDemo(!demoMode)} className="px-2 py-1 text-[11px]">
        {demoMode ? 'On · skip intake' : 'Off · hospital queue'}
      </button>
    </div>
    <div className="instrument-stat"><span>Signal phase</span><strong>{phase}</strong></div>
    <ArmSignals signals={signals}/>
    {signals.phase.includes('RELEASE') && <div className="instrument-stat"><span>Next phase</span><strong>{signals.timeRemaining} s</strong></div>}
  </TwinPanel>;
}

function Case3TelemetryHUD({ case3, start, dispatch, demoMode, onToggleDemo, onRunDemo, onResetDemo }) {
  const { ambulanceA, ambulanceB, trafficCycleActive, signals, metrics } = case3;
  const activeDispatch = case3.isSimulationRunning && !trafficCycleActive;
  return <TwinPanel id={3} title="Dual response">
    <p className="instrument-note">Brigade corridor · Cubbon detour</p>
    {demoMode ? (
      <div className="instrument-demo-controls">
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={onRunDemo} disabled={activeDispatch} className="instrument-dispatch !m-0 flex-1">
            <span>{activeDispatch ? 'Demo running' : trafficCycleActive ? 'Run demo again' : 'Run demo'}</span><kbd>Enter</kbd>
          </button>
          {case3.isSimulationRunning && (
            <button type="button" onClick={case3.toggleFreeze} className="px-2 py-2 text-xs">
              {case3.isFrozen ? 'Resume [F]' : 'Pause [F]'}
            </button>
          )}
          {case3.isSimulationRunning && (
            <button type="button" onClick={onResetDemo} className="px-2 py-2 text-xs">Reset</button>
          )}
        </div>
      </div>
    ) : (
      <CoordinationQueue className="instrument-dispatch" start={start} currentDispatchId={dispatch?.id} busy={activeDispatch}/>
    )}
    <div className="instrument-stat">
      <span>Demo mode</span>
      <button type="button" aria-pressed={demoMode} onClick={() => onToggleDemo(!demoMode)} className="px-2 py-1 text-[11px]">
        {demoMode ? 'On · skip intake' : 'Off · hospital queue'}
      </button>
    </div>
    {trafficCycleActive ? <><div className="instrument-stat"><span>Both units delivered</span><strong>{signals.timeRemaining} s</strong></div><p>{signals.phaseLabel}</p><ArmSignals signals={signals}/></> :
      [ambulanceA, ambulanceB].map((unit, i) => <section className="instrument-unit" key={unit.id}>
        <div><strong>{i ? 'Unit B · Trauma' : 'Unit A · Cardiac'}</strong><small>{unit.status.replaceAll('_',' ').toLowerCase()}</small></div>
        <p>{i ? unit.waypointName : 'Brigade Road · south approach'}</p>
        <small>X {unit.position.x.toFixed(1)}　Z {unit.position.z.toFixed(1)}{i ? '　Leg ' + (unit.currentWaypointIdx + 1) + ' / 5' : ''}</small>
      </section>)}
    <details className="instrument-details"><summary>Unit B detour</summary>
      {[['Route length', metrics.distanceMetres + ' m'],['Estimated duration', metrics.macroDetourDurationSec + ' s'],['Cruising speed', metrics.cruiseKmh + ' km/h']].map(([label,value]) =>
        <div className="instrument-stat" key={label}><span>{label}</span><strong>{value}</strong></div>)}</details>
  </TwinPanel>;
}

export default function Dashboard() {
  const [started, setStarted] = useState(false);
  const [selectedCase, setSelectedCase] = useState(1);
  const [dispatch, setDispatch] = useState(null);
  const [demoMode, setDemoMode] = useState(false);
  const lastDispatchId = useRef(null);
  const [editor, setEditor] = useState(null);
  const scenarioLayouts = useRef({});

  useEffect(() => {
    try {
      setDemoMode(window.localStorage.getItem('SEMTOS_DEMO_MODE_V1') === '1');
    } catch (_) {}
  }, []);

  const updateDemoMode = useCallback((nextValue) => {
    setDemoMode(prev => {
      const next = typeof nextValue === 'function' ? Boolean(nextValue(prev)) : Boolean(nextValue);
      try {
        window.localStorage.setItem('SEMTOS_DEMO_MODE_V1', next ? '1' : '0');
      } catch (_) {}
      return next;
    });
  }, []);

  const manual = useRef(null);
  const [activeReport, setActiveReport] = useState(null);
  // Case 1 Hooks
  const case1Stream = useTrafficStream(started && selectedCase === 1 && !editor, manual);
  const case1Signal = useTrafficSignal();

  // Case 3 Hook
  const case3 = useCase3TrafficStream(started && selectedCase === 3 && !editor, manual);
  const [case2, setCase2] = useState(createCase2Simulation);
  const [case2Frozen, setCase2Frozen] = useState(false);
  const [, setCase2Revision] = useState(0);
  const lastCase2FrameRef = useRef(0);
  const onCase2Change = useCallback((shouldRender = true) => {
    lastCase2FrameRef.current = performance.now();
    if (shouldRender) setCase2Revision(value => value + 1);
  }, []);
  const dispatchCase2 = useCallback(() => {
    setCase2Frozen(false);
    lastCase2FrameRef.current = performance.now();
    setCase2(current => {
      if (current.phase !== 'ready' && current.phase !== 'complete') return current;
      return { ...createCase2Simulation(), phase: 'approach', northStatus: 'Approaching the junction' };
    });
  }, []);
  const toggleCase2Freeze = useCallback(() => setCase2Frozen(frozen => !frozen), []);
  const resetCase2 = useCallback(() => {
    setCase2(createCase2Simulation());
    setCase2Frozen(false);
  }, []);

  const dispatchDemo = useCallback((requestedCase) => {
    if (editor) return;
    const target = [1, 2, 3].includes(requestedCase) ? requestedCase : selectedCase === 4 ? 1 : selectedCase;
    lastDispatchId.current = null;
    setDispatch(null);
    case1Stream.resetCase1();
    case1Signal.resetSignals();
    setCase2(createCase2Simulation());
    setCase2Frozen(false);
    case3.resetCase3();
    setEditor(null);
    setSelectedCase(target);
    setStarted(true);
    if (target === 1) {
      case1Stream.dispatchCase1();
    } else if (target === 2) {
      lastCase2FrameRef.current = performance.now();
      setCase2({ ...createCase2Simulation(), phase: 'approach', northStatus: 'Approaching the junction' });
    } else if (target === 3) {
      case3.dispatchCase3();
    }
  }, [editor, selectedCase, case1Stream, case1Signal, case3]);

  const resetDemo = useCallback((requestedCase) => {
    const target = [1, 2, 3].includes(requestedCase) ? requestedCase : selectedCase;
    lastDispatchId.current = null;
    setDispatch(null);
    case1Stream.resetCase1();
    case1Signal.resetSignals();
    setCase2(createCase2Simulation());
    setCase2Frozen(false);
    case3.resetCase3();
    if ([1, 2, 3].includes(target)) {
      setEditor(null);
      setSelectedCase(target);
      setStarted(true);
    }
  }, [selectedCase, case1Stream, case1Signal, case3]);

  useEffect(() => {
    if (!started || editor || !demoMode || (selectedCase !== 1 && selectedCase !== 3)) return;
    const onDemoKeyDown = (event) => {
      if (event.repeat || event.target?.closest?.('input,textarea,select,dialog,[contenteditable],button')) return;
      if (event.code !== 'Enter') return;
      if (selectedCase === 1 && !case1Stream.isSimulationRunning) {
        event.preventDefault();
        dispatchDemo(1);
      } else if (selectedCase === 3 && (!case3.isSimulationRunning || case3.trafficCycleActive)) {
        event.preventDefault();
        dispatchDemo(3);
      }
    };
    window.addEventListener('keydown', onDemoKeyDown);
    return () => window.removeEventListener('keydown', onDemoKeyDown);
  }, [started, editor, demoMode, selectedCase, case1Stream.isSimulationRunning, case3.isSimulationRunning, case3.trafficCycleActive, dispatchDemo]);

  // Keep Case 2 progressing smoothly even when `/` is a background tab (e.g. while viewing /ambulance)
  useEffect(() => {
    if (!started || selectedCase !== 2 || editor || case2Frozen) return;
    if (case2.phase === 'ready' || case2.phase === 'complete') return;

    let lastStep = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      if (now - lastCase2FrameRef.current < 250) {
        lastStep = now;
        return;
      }
      let remaining = Math.min(0.2, Math.max(0, (now - lastStep) / 1000));
      lastStep = now;
      while (remaining > 0) {
        const step = Math.min(remaining, 0.05);
        stepCase2(case2, step, manual.current);
        remaining -= step;
      }
      setCase2Revision(value => value + 1);
    }, 100);

    return () => clearInterval(timer);
  }, [started, selectedCase, editor, case2, case2Frozen, case2.phase]);

  useEffect(() => {
    if (!started || selectedCase !== 2 || editor) return;
    const onKeyDown = (event) => {
      if (event.repeat || event.target?.closest?.('input,textarea,select,dialog,[contenteditable]')) return;
      if (event.code === 'Enter') {
        if (event.target?.closest?.('button')) return;
        event.preventDefault();
        dispatchCase2();
      } else if (event.code === 'KeyF' && case2.phase !== 'ready') {
        toggleCase2Freeze();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [started, selectedCase, editor, case2, dispatchCase2, toggleCase2Freeze]);

  const vehiclesRef = useRef([]);

  const beginEdit = useCallback(() => {
    const saved = scenarioLayouts.current[selectedCase];
    if (saved) {
      setEditor({ vehicles: saved, resume: false });
      return;
    }
    const traffic = (selectedCase === 2 ? case2.cars : vehiclesRef.current).map(car =>
      scenarioVehicle(`Car ${car.id}`, 'car', car.pos.x, car.pos.z, car.type, car.modelIdx, car.pos.y)
    );
    const ambulances = selectedCase === 1 ? [case1Stream.ambulancePosition]
      : selectedCase === 2 ? [case2.east, case2.north] : [case3.ambulanceA.position, case3.ambulanceB.position];
    for (const [index, position] of ambulances.entries()) {
      const heading = Object.keys(HEADINGS).reduce((best, direction) =>
        Math.cos(position.rotation - HEADINGS[direction].rotation) > Math.cos(position.rotation - HEADINGS[best].rotation)
          ? direction : best, 'N');
      traffic.push(scenarioVehicle(`Ambulance ${index + 1}`, 'ambulance', position.x, position.z, heading, 0, position.y));
    }
    const running = selectedCase === 1 ? case1Stream.isSimulationRunning && !case1Stream.isFrozen
      : selectedCase === 2 ? case2.phase !== 'ready' && case2.phase !== 'complete' && !case2Frozen
      : case3.isSimulationRunning && !case3.isFrozen;
    setEditor({ ...prepareImportedScenario(traffic), resume: running });
  }, [selectedCase, case1Stream, case2, case2Frozen, case3]);

  const backToOverview = useCallback(() => {
    if (case1Stream.isSimulationRunning || case1Signal.phase !== 'ALL_RED') {
      case1Stream.resetCase1();
      case1Signal.resetSignals();
      if (dispatch?.caseId === 1) {
        lastDispatchId.current = null;
        setDispatch(null);
      }
    }
    if (case3.isSimulationRunning) {
      case3.resetCase3();
      if (dispatch?.caseId === 3) {
        lastDispatchId.current = null;
        setDispatch(null);
      }
    }
    if (case2.phase !== 'ready') {
      setCase2(createCase2Simulation());
      setCase2Frozen(false);
    }
    setEditor(null);
    setStarted(false);
    if (selectedCase === 4) setSelectedCase(1);
  }, [case1Stream, case1Signal, case3, case2.phase, dispatch?.caseId, selectedCase]);

  const switchCase = useCallback((nextCase) => {
    if (nextCase !== 1 && (case1Stream.isSimulationRunning || case1Signal.phase !== 'ALL_RED')) {
      case1Stream.resetCase1();
      case1Signal.resetSignals();
      if (dispatch?.caseId === 1) {
        lastDispatchId.current = null;
        setDispatch(null);
      }
    }
    if (nextCase !== 2 && case2.phase !== 'ready') {
      setCase2(createCase2Simulation());
      setCase2Frozen(false);
    }
    if (nextCase !== 3 && case3.isSimulationRunning) {
      case3.resetCase3();
      if (dispatch?.caseId === 3) {
        lastDispatchId.current = null;
        setDispatch(null);
      }
    }
    setEditor(null);
    setSelectedCase(nextCase);
    setStarted(true);
  }, [case1Stream, case1Signal, case2.phase, case3, dispatch?.caseId]);

  const startDispatch = useCallback(record => {
    if (lastDispatchId.current === record.id) return;
    if (editor) throw new Error('Leave the scenario editor before starting coordination.');
    const active = case1Stream.isSimulationRunning ||
      (case2.phase !== 'ready' && case2.phase !== 'complete') ||
      (case3.isSimulationRunning && !case3.trafficCycleActive);
    if (active) throw new Error('A dispatch is already active in this scenario.');
    if (record.caseId === 1) {
      case3.resetCase3();
      setCase2(createCase2Simulation());
      setCase2Frozen(false);
    } else {
      case1Stream.resetCase1();
      case1Signal.resetSignals();
      setCase2(createCase2Simulation());
      setCase2Frozen(false);
    }
    lastDispatchId.current = record.id;
    setDispatch(record);
    setSelectedCase(record.caseId);
    setStarted(true);
    if (record.caseId === 1) case1Stream.dispatchCase1();
    else case3.dispatchCase3();
  }, [case1Stream, case1Signal, case2.phase, case3, editor]);

  const [phoneRequest, setPhoneRequest] = useState(null);
  useEffect(() => {
    if (!phoneRequest) return;
    const timeout = setTimeout(() => setPhoneRequest(null), Math.max(0, phoneRequest.time + 30000 - Date.now()));
    return () => clearTimeout(timeout);
  }, [phoneRequest]);

  const handleRemoteCommand = useCallback((command, payload = {}) => {
    if (command === 'SET_DEMO_MODE') {
      updateDemoMode(Boolean(payload.enabled));
    } else if ((command === 'SWITCH_CASE' || command === 'SET_CASE') && (payload.caseId || payload.caseNumber)) {
      const number = Number(payload.caseId || payload.caseNumber);
      if (![1, 2, 3, 4].includes(number)) return;
      switchCase(number);
    } else if (editor || (started && selectedCase === 4)) {
      return;
    } else if (command === 'DISPATCH_CASE2') {
      if (selectedCase !== 2 || case2.phase === 'ready' || case2.phase === 'complete') {
        dispatchDemo(2);
      }
    } else if (command === 'DISPATCH_DEMO') {
      dispatchDemo(Number(payload.caseId) || undefined);
    } else if (command === 'RESET_DEMO') {
      resetDemo(Number(payload.caseId) || undefined);
    } else if (command === 'DISPATCH' && payload.dispatch) {
      try { startDispatch(payload.dispatch); } catch (error) { console.warn(error.message); }
    } else if (command === 'NORMAL_CYCLE') {
      if (selectedCase === 1) {
        case1Signal.onNormalCycle?.();
      }
    } else if (command === 'FREEZE') {
      if (selectedCase === 1) {
        case1Stream.toggleFreeze?.();
      } else if (selectedCase === 2) {
        toggleCase2Freeze();
      } else {
        case3.toggleFreeze();
      }
    }
  }, [started, selectedCase, editor, case1Stream, case1Signal, case2.phase, case3, startDispatch, switchCase, toggleCase2Freeze, updateDemoMode, dispatchDemo, resetDemo]);

  // ESP32 Web Serial Hardware Synchronization (Zero-Fail Fallback)
  const {
    isConnected: isSerialConnected,
    portName: serialPortName,
    lastByteSent: serialLastByte,
    connectESP32,
    disconnectESP32,
    sendByteCommand,
  } = useHardwareSerial();

  // ESP32 Wi-Fi V2I HTTP Actuation (Wireless Hotspot Demo)
  const {
    espIp,
    updateEspIp,
    isWifiEnabled,
    toggleWifi,
    lastWifiByteSent,
    wifiStatus,
    lastResponseTime,
    isConnecting: isWifiConnecting,
    lastError: wifiLastError,
    linkSuccess: wifiLinkSuccess,
    saveAndLink,
    sendWifiCommand,
    testPing,
  } = useHardwareWifi();

  const [controlsOpen, setControlsOpen] = useState(true);
  const [panel, setPanel] = useState('Simulation');
  const [cameraHost, setCameraHost] = useState(null);
  useEffect(() => {
    if (!started) {
      setPanel('Simulation');
      setControlsOpen(true);
    }
  }, [started]);
  const [link, setLink] = useState({phones:null, cloud:false});
  const lastRequest = useRef(0);
  const onLink = useCallback((phones, cloud, request) => {
    if (request && request.time > lastRequest.current) {
      lastRequest.current = request.time;
      setPhoneRequest(request);
    }
    setLink(old => old.phones === phones && old.cloud === cloud ? old : {phones,cloud});
  }, []);
  const phoneLabel = link.phones == null ? 'Relay offline' :
    link.phones + (link.phones === 1 ? ' phone' : ' phones');

  const desk = useSignalDesk(started && !editor && !isSerialConnected && !isWifiEnabled,
    selectedCase, selectedCase === 2 && !case2.traffic);
  manual.current = desk.active;

  // Live 20Hz V2X Telemetry Broadcaster to /ambulance and /driver dashboards
  useV2XBroadcaster({
    studioOpen: started,
    approvedAt: activeReport?.time,
    override: desk.override,
    onLink,
    selectedCase: editor ? 4 : (!started && selectedCase === 4) ? 1 : selectedCase,
    case1Stream,
    case1Signal,
    case2,
    case2Frozen,
    readCase2Signals: case2TrafficSignal,
    case3,
    vehiclesRef,
    espIp,
    isWifiEnabled,
    lastWifiByteSent,
    serialLastByte,
    isSerialConnected,
    onRemoteCommand: handleRemoteCommand,
    dispatch: dispatch?.caseId === selectedCase ? dispatch : null,
    demoMode,
  });
  const [tempIp, setTempIp] = useState(espIp);

  useEffect(() => {
    setTempIp(espIp);
  }, [espIp]);

  const { registerCallbacks } = case1Stream;
  const { onAmbulanceOnAvenue, onAmbulanceCleared, onNormalCycle } = case1Signal;
  useEffect(() => {
    if (selectedCase === 1) {
      registerCallbacks(onAmbulanceOnAvenue, onAmbulanceCleared, onNormalCycle);
    }
  }, [selectedCase, registerCallbacks, onAmbulanceOnAvenue, onAmbulanceCleared, onNormalCycle]);

  // Synchronize simulation signal states in real-time to physical ESP32
  useEffect(() => {
    let targetByte = 'R';

    if (started && !editor && selectedCase === 1) {
      // ── In CASE 01 (West Approach Monitoring): ──────────────────────────
      // - If signalPhase === 'W_GREEN' or signalPhase === 'E_RESUME': send 'P'.
      // - If signalPhase === 'W_RELEASE': send 'G'.
      // - If transitioning from West Green (Yellow phase): send 'Y'.
      // - For all other phases (ALL_RED, N_RELEASE, S_RELEASE, E_RELEASE): send 'R'.
      const phase = case1Signal.phase;
      const signalPhase = case1Signal.signalPhase;

      if (phase === 'W_GREEN' || phase === 'E_RESUME' || (signalPhase === 'W_GREEN' && phase !== 'NORMAL_CYCLE')) {
        targetByte = 'P';
      } else if (case1Signal.wYellow) {
        targetByte = 'Y';
      } else if (phase === 'W_RELEASE' || signalPhase === 'W_RELEASE' || (phase === 'NORMAL_CYCLE' && case1Signal.wGreen)) {
        targetByte = 'G';
      } else {
        targetByte = 'R';
      }
    } else if (started && !editor && selectedCase === 2) {
      const c2Sig = case2TrafficSignal(case2);
      if (case2.phase === 'eastGreen' || case2.phase === 'northGreen') {
        targetByte = 'P';
      } else if (c2Sig.eYellow) {
        targetByte = 'Y';
      } else if (c2Sig.eGreen) {
        targetByte = 'G';
      } else {
        targetByte = 'R';
      }
    } else if (started && !editor && selectedCase === 3) {
      // ── In CASE 03 (Ambulance A South Corridor & Post-Clearance Cycle): ──
      // - Before dispatch (IDLE_STANDBY / ALL_RED): send 'R'.
      // - Upon [ENTER] dispatch while Ambulance A's corridor is flushing: send 'P'.
      // - During Post-Clearance Normal Traffic Orchestration:
      //   - When monitored approach is Green: send 'G'.
      //   - During Yellow transition: send 'Y'.
      //   - When Red: send 'R'.
      if (!case3.isSimulationRunning || case3.signals.phase === 'ALL_RED') {
        targetByte = 'R';
      } else if (!case3.trafficCycleActive) {
        targetByte = 'P';
      } else {
        // Monitored approach is South approach corridor
        if (case3.signals.nYellow) {
          targetByte = 'Y';
        } else if (case3.signals.nGreen) {
          targetByte = 'G';
        } else {
          targetByte = 'R';
        }
      }
    }

    sendByteCommand(targetByte);
    sendWifiCommand(targetByte);
  }, [
    started,
    selectedCase,
    editor,
    isSerialConnected,
    isWifiEnabled,
    case1Signal.phase,
    case1Signal.signalPhase,
    case1Signal.wGreen,
    case1Signal.wYellow,
    case2,
    case2.phase,
    case2.traffic?.index,
    case2.traffic?.stage,
    case3.isSimulationRunning,
    case3.trafficCycleActive,
    case3.signals.phase,
    case3.signals.nGreen,
    case3.signals.nYellow,
    sendByteCommand,
    sendWifiCommand
  ]);

  const busy = case1Stream.isSimulationRunning || (case3.isSimulationRunning && !case3.trafficCycleActive)
    || !['ready','complete'].includes(case2.phase);
  useEffect(() => { setPhoneRequest(null); }, [busy, selectedCase, editor]);
  useEffect(() => {
    if (!busy || !started) setActiveReport(null);
  }, [busy, started, selectedCase]);
  const phonePrompt = phoneRequest && !busy && !editor && phoneRequest.id === (!started && selectedCase === 4 ? 1 : selectedCase) && (
    <div className="phone-request" role="status">
      <span>Unit {phoneRequest.report?.unit ? 'B' : 'A'} · {phoneRequest.report?.condition || 'Unknown'} · {phoneRequest.report?.priority || 'Unspecified'} priority</span>
      <button disabled={isSerialConnected || isWifiEnabled} onClick={() => {
        setPhoneRequest(null);
        setActiveReport(phoneRequest);
        setControlsOpen(true);
        setPanel('Signals');
        updateDemoMode(true);
        dispatchDemo(phoneRequest.id);
      }}>{isSerialConnected || isWifiEnabled ? 'Disconnect hardware first' : 'Approve start'}</button>
      <button onClick={() => setPhoneRequest(null)}>Dismiss</button>
    </div>
  );

  if (!started) {
    const cases = [
      { id: 1, icon: Route, title: 'Ambulance priority', description: 'Clear the M.G. Road approach for a single emergency vehicle.' },
      { id: 2, icon: Timer, title: 'Priority handoff', description: 'Clear the eastbound unit first, then release the northbound approach.' },
      { id: 3, icon: GitBranch, title: 'Dual ambulance response', description: 'Give one unit priority and route the second through Cubbon Road.' },
      { id: 4, icon: SlidersHorizontal, title: 'Traffic sandbox', description: 'Edit the junction, run traffic and inspect each driver’s decisions.' },
    ];
    return <main className="operations overview">
      <OperationsHeader/>
      <div className="overview-content">
        {phonePrompt}
        <section className="atlas-hero"><div className="atlas-copy">
          <span className="kicker"><span className="index-rule"/> Bengaluru · M.G. Road</span>
          <h1>Command centre</h1>
          <p>Simulate an emergency response across the Bengaluru corridor.</p>
          <button className="hero-link" onClick={() => { updateDemoMode(true); dispatchDemo(1); }}>
            <Play size={16} fill="currentColor"/> Run priority demo
          </button>
        </div><figure className="atlas-map"><img src="/maps/corridor-atlas.svg" alt="Corridor map linking Brigade junction, Kamaraj Road and Central Street"/>
          <figcaption><MapPin size={13}/> Central Bengaluru <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a></figcaption></figure></section>
        <section className="connections" aria-label="System connections">
          <div><Radio/><span>Telemetry<strong>{link.phones == null ? 'Connecting…' : link.cloud ? 'Cloud relay' : 'Local relay'}</strong></span></div>
          <div><Smartphone/><span>Android app<strong>{phoneLabel}</strong></span></div>
          <div><Cable/><span>Signal controller<strong>{isSerialConnected ? 'USB connected' : isWifiEnabled ? 'Wi-Fi enabled' : 'Simulation only'}</strong></span></div>
        </section>
        <div className="overview-grid"><section className="scenarios"><div className="section-heading"><h2>Scenarios</h2><span>Open in 3D</span></div>
          {cases.map(({ id, icon: Icon, title, description, pending }) => <button key={id} className="case-row" disabled={pending}
            onClick={() => {
              const layout = scenarioLayouts.current[id];
              setSelectedCase(id);
              setEditor(layout ? { vehicles: layout, resume: false } : null);
              setStarted(true);
            }}>
            <i className="case-symbol"><Icon size={22}/></i><span className="case-info"><small>Case 0{id}</small><strong>{title}</strong><span>{description}</span></span>
            {pending ? <small>Planned</small> : <ArrowUpRight size={19}/>}
          </button>)}</section>
          <section className="field-views"><div className="section-heading"><h2>Dispatch &amp; monitoring</h2></div>
            <div className="overview-queue">
              <button
                type="button"
                className="demo-toggle"
                style={{ width: '100%' }}
                aria-pressed={demoMode}
                onClick={() => updateDemoMode(v => !v)}
              >
                {demoMode ? 'Demo mode · Switch to hospital queue' : 'Hospital queue · Switch to demo mode'}
              </button>
              {demoMode ? (
                <div className="demo-grid">
                  {[1, 2, 3].map(caseNum => (
                    <button
                      key={caseNum}
                      type="button"
                      className="primary-action"
                      onClick={() => dispatchDemo(caseNum)}
                    >
                      Run 0{caseNum}
                    </button>
                  ))}
                </div>
              ) : (
                <CoordinationQueue className="primary-action overview-queue" start={startDispatch} currentDispatchId={dispatch?.id} busy={case1Stream.isSimulationRunning || (case3.isSimulationRunning && !case3.trafficCycleActive)}/>
              )}
            </div>
            <a href="/driver"><span><small>For commuters</small><strong>Live traffic map</strong></span><ArrowUpRight size={19}/></a>
            <a href="/ambulance"><span><small>For response units</small><strong>Ambulance desk</strong></span><ArrowUpRight size={19}/></a>
            <p className="connect-tip">{link.cloud ? 'Open the cloud build of SEMTOS to follow cases 01–03.' : 'Open SEMTOS on the same Wi-Fi to follow cases 01–03. Phones connect automatically.'}</p>
          </section></div>
      </div></main>;
  }

  if (editor || selectedCase === 4) {
    return (
      <ScenarioWorkbench
        key={selectedCase}
        caseNumber={selectedCase}
        initialVehicles={editor?.vehicles || scenarioLayouts.current[selectedCase] || (selectedCase === 4 ? junctionLayout() : [])}
        resumeOnEdit={editor?.resume ?? false}
        importAdjustments={editor?.adjusted ?? 0}
        onSave={vehicles => { scenarioLayouts.current[selectedCase] = vehicles; }}
        onMenu={backToOverview}
        onOriginal={selectedCase !== 4 ? () => setEditor(null) : undefined}
      />
    );
  }

  const case2Signals = case2TrafficSignal(case2);
  const automatic = selectedCase === 1 ? case1Signal : selectedCase === 2 ? case2Signals : case3.signals;
  const signals = desk.override || automatic;
  const summary = busy && activeReport?.id === selectedCase && activeReport.report && <TripSummary report={activeReport.report} scenario={selectedCase}
    case1={case1Stream} case2={case2} case3={case3}/>;

  return (
    <main className="twin-studio" data-expanded={controlsOpen}>
      <header className="studio-bar">
        <button onClick={backToOverview}><ArrowLeft size={15}/> Overview</button>
        <select aria-label="Switch case" value={selectedCase} onChange={event => {
          switchCase(Number(event.target.value));
          setPanel('Simulation');
        }}>
          {[1, 2, 3].map(id => <option key={id} value={id}>Case 0{id}</option>)}
        </select>
        {phonePrompt || <span className="studio-link"><Smartphone size={14}/>{phoneLabel}</span>}
        <button aria-expanded={controlsOpen} aria-controls="studio-controls" onClick={() => setControlsOpen(open => !open)}>
          <PanelRight size={15}/>{controlsOpen ? 'Hide' : 'Show'}<span> controls</span>
        </button>
      </header>
      <div className="twin-stage">
        <Canvas3D
          manual={desk.active}
          cameraHost={cameraHost}
          selectedCase={selectedCase}
          onEditScenario={beginEdit}
          vehiclesRef={vehiclesRef}
          ambulancePosition={case1Stream.ambulancePosition}
          ambulanceA={case3.ambulanceA}
          ambulanceB={case3.ambulanceB}
          case2={selectedCase === 2 ? case2 : null}
          onCase2Change={onCase2Change}
          activeCamFollow={case3.activeCamFollow}
          onSetCamFollow={case3.setCamFollow}
          isSimulationRunning={selectedCase === 1 ? case1Stream.isSimulationRunning : selectedCase === 2 ? case2.phase !== 'ready' && case2.phase !== 'complete' : case3.isSimulationRunning}
          isPreempted={selectedCase === 1 ? case1Signal.isPreempted : selectedCase === 2 ? case2.phase === 'eastGreen' || case2.phase === 'northGreen' : case3.deadlockDetected && !case3.trafficCycleActive}
          isFrozen={selectedCase === 1 ? case1Stream.isFrozen : selectedCase === 2 ? case2Frozen : case3.isFrozen}
          signalPhase={signals.signalPhase ?? signals.phase}
          nGreen={signals.nGreen} sGreen={signals.sGreen} eGreen={signals.eGreen} wGreen={signals.wGreen}
          nYellow={signals.nYellow} sYellow={signals.sYellow} eYellow={signals.eYellow} wYellow={signals.wYellow}
        />
      </div>

      <aside id="studio-controls" hidden={!controlsOpen} aria-label="Simulation controls">
        <div className="studio-tabs">
          {['Simulation', 'Signals', 'Camera', 'Devices'].map(name =>
            <button key={name} aria-pressed={panel === name} onClick={() => setPanel(name)}>{name}</button>
          )}
        </div>
        <div className="studio-content" hidden={panel !== 'Signals'}>
          {summary}
          <SignalDesk desk={desk} signals={signals}/>
        </div>
        <div className="studio-content" ref={setCameraHost} hidden={panel !== 'Camera'}/>
        <div className="studio-content" hidden={panel !== 'Devices'}>
          <div className="studio-tools">
            <small>Phone views · {phoneLabel}</small>
            <div>
              <a href="/ambulance" target="_blank" rel="noopener noreferrer"><Ambulance size={15}/> Ambulance ↗</a>
              <a href="/driver" target="_blank" rel="noopener noreferrer"><Smartphone size={15}/> Commuter ↗</a>
            </div>
            <small>Signal controller</small>
            <button aria-pressed={isSerialConnected} onClick={isSerialConnected ? disconnectESP32 : connectESP32}>
              <Cable size={15}/>{isSerialConnected ? 'Disconnect USB · ' + (serialLastByte || 'Ready') : 'Connect USB serial'}
            </button>
            <button aria-pressed={isWifiEnabled} onClick={() => toggleWifi(!isWifiEnabled)}>
              <Radio size={15}/>{isWifiEnabled ? 'Disable Wi-Fi' : 'Enable Wi-Fi'} · {wifiStatus}
            </button>
            {isWifiEnabled && <p>Last command {lastWifiByteSent || '—'} · {lastResponseTime ?? '—'} ms</p>}
            <label htmlFor="studio-ip">ESP32 IP address</label>
            <form onSubmit={event => { event.preventDefault(); saveAndLink(tempIp, 'R'); }}>
              <input id="studio-ip" value={tempIp} onChange={event => setTempIp(event.target.value)} placeholder="192.168.4.1"/>
              <button disabled={isWifiConnecting}>{isWifiConnecting ? 'Testing…' : 'Save & link'}</button>
            </form>
            <p>Target · http://{espIp}/signal</p>
            {wifiLinkSuccess && <p role="status">ESP32 connected</p>}
            {wifiStatus === 'ERROR' && wifiLastError && <p role="alert">{wifiLastError} Check the IP address and shared Wi-Fi network, or connect via USB.</p>}
            <small>Manual signal test</small>
            <div className="signal-tests">
              {Object.entries({ P: 'Priority', G: 'Green', Y: 'Yellow', R: 'Red' }).map(([byte, label]) =>
                <button key={byte} onClick={() => { sendByteCommand(byte); testPing(byte, tempIp); }}>{label}</button>
              )}
            </div>
          </div>
        </div>
        <div className="studio-content" hidden={panel !== 'Simulation'}>
          {summary}
          {selectedCase === 3 && (case3.deadlockDetected || case3.trafficCycleActive) &&
            <div role="status" className="twin-announcement">{case3.trafficCycleActive ?
              'Both units delivered · Normal signal cycle resumed' : 'Junction conflict · Unit B diverted via Cubbon Road'}</div>}

          {/* Primary HUD depending on selected case */}
          {selectedCase === 1 ? (
            <Case1SignalHUD
              signals={signals}
              stream={case1Stream}
              dispatch={dispatch}
              start={startDispatch}
              demoMode={demoMode}
              onToggleDemo={updateDemoMode}
              onRunDemo={() => dispatchDemo(1)}
              onResetDemo={() => resetDemo(1)}
            />
          ) : selectedCase === 2 ? (
            <Case2HUD
              signals={signals}
              simulation={case2}
              frozen={case2Frozen}
              dispatch={dispatchCase2}
              toggleFreeze={toggleCase2Freeze}
              onReset={resetCase2}
            />
          ) : (
            <Case3TelemetryHUD
              case3={{...case3,signals}}
              start={startDispatch}
              dispatch={dispatch?.caseId === 3 ? dispatch : null}
              demoMode={demoMode}
              onToggleDemo={updateDemoMode}
              onRunDemo={() => dispatchDemo(3)}
              onResetDemo={() => resetDemo(3)}
            />
          )}
        </div>
      </aside>
    </main>
  );
}
