import { createPoseTrack, detourPose } from './motion';
import { createPortal } from 'react-dom';
import React, { Suspense, useRef, useState, useEffect, useMemo, useCallback } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html, useProgress, PointerLockControls, TransformControls, useGLTF, Center, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { CityScene } from './CityScene';
import { Ambulance3D } from './Ambulance3D';
import { TrafficManager } from './TrafficManager';
import { ComputerVisionOverlay, TrackingContext } from './ComputerVisionOverlay';
import { CASE2_EAST_YIELD_RADIUS } from './case2Simulation';

function Loader() {
  const { progress } = useProgress();
  return (
    <Html center zIndexRange={[100, 0]}>
      <div className="flex flex-col items-center justify-center p-8 bg-slate-900/90 border border-emerald-500/50 rounded-lg shadow-2xl backdrop-blur-xl w-72">
        <div className="w-12 h-12 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin mb-6"></div>
        <div className="text-emerald-400 font-mono font-bold tracking-widest text-sm text-center">
          LOADING DIGITAL TWIN
        </div>
        <div className="text-slate-300 font-mono text-xl mt-3 font-bold">
          {progress.toFixed(0)}%
        </div>
      </div>
    </Html>
  );
}

function CameraTrackerBridge({ textRef }) {
  const lastUpdate = useRef(-1);
  useFrame((state) => {
    if (textRef?.current && !textRef.current.closest('[hidden]') && state.clock.elapsedTime - lastUpdate.current > .1) {
      lastUpdate.current = state.clock.elapsedTime;
      const { x, y, z } = state.camera.position;
      
      const vector = new THREE.Vector3(0, 0, -1);
      vector.applyQuaternion(state.camera.quaternion);
      
      let heading = "";
      if (Math.abs(vector.x) > Math.abs(vector.z)) {
          heading = vector.x > 0 ? "EAST (+X)" : "WEST (-X)";
      } else {
          heading = vector.z > 0 ? "SOUTH (+Z)" : "NORTH (-Z)";
      }

      textRef.current.textContent = `X: ${x.toFixed(2)} | Y: ${y.toFixed(2)} | Z: ${z.toFixed(2)} | FACING: ${heading}`;
    }
  });

  return null;
}

export function captureFreeRoamMouse(canvas) {
  if (!canvas || document.pointerLockElement === canvas) return;
  try {
    canvas.requestPointerLock?.()?.catch(() => {});
  } catch (_) {}
}

export function FreeRoamFlightCamera({ editing = false } = {}) {
  const { camera, gl } = useThree();
  const keys = useRef({ w: false, a: false, s: false, d: false, space: false, shift: false });
  const isDragging = useRef(false);
  const prevMouse = useRef({ x: 0, y: 0 });
  const euler = useRef(new THREE.Euler(0, 0, 0, 'YXZ'));

  useEffect(() => {
    const dom = gl.domElement;
    euler.current.setFromQuaternion(camera.quaternion);

    if (!editing) captureFreeRoamMouse(dom);

    const onKeyDown = (e) => {
      if (e.target?.closest?.('input,select,textarea,[contenteditable]')) return;
      if (e.key === 'Control' || e.code === 'ControlLeft' || e.code === 'ControlRight' || e.code === 'Escape') {
        if (document.pointerLockElement) {
          document.exitPointerLock?.();
        }
        return;
      }

      if (e.code === 'KeyW' || e.code === 'ArrowUp') keys.current.w = true;
      if (e.code === 'KeyS' || e.code === 'ArrowDown') keys.current.s = true;
      if (e.code === 'KeyA' || e.code === 'ArrowLeft') keys.current.a = true;
      if (e.code === 'KeyD' || e.code === 'ArrowRight') keys.current.d = true;
      if (e.code === 'Space') keys.current.space = true;
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyQ') keys.current.shift = true;
    };

    const onKeyUp = (e) => {
      if (e.code === 'KeyW' || e.code === 'ArrowUp') keys.current.w = false;
      if (e.code === 'KeyS' || e.code === 'ArrowDown') keys.current.s = false;
      if (e.code === 'KeyA' || e.code === 'ArrowLeft') keys.current.a = false;
      if (e.code === 'KeyD' || e.code === 'ArrowRight') keys.current.d = false;
      if (e.code === 'Space' || e.code === 'KeyE') keys.current.space = false;
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyQ') keys.current.shift = false;
    };

    const onClick = () => {
      if (!editing) captureFreeRoamMouse(dom);
    };

    const onMouseDown = (e) => {
      if (editing && e.button !== 2) return;
      isDragging.current = true;
      prevMouse.current = { x: e.clientX, y: e.clientY };
    };

    const onMouseMove = (e) => {
      euler.current.setFromQuaternion(camera.quaternion);

      if (document.pointerLockElement === dom) {
        const movementX = e.movementX || 0;
        const movementY = e.movementY || 0;

        euler.current.y -= movementX * 0.0025;
        euler.current.x -= movementY * 0.0025;
        euler.current.x = Math.max(-Math.PI / 2 + 0.05, Math.min(Math.PI / 2 - 0.05, euler.current.x));
        camera.quaternion.setFromEuler(euler.current);
        return;
      }

      if (isDragging.current) {
        const dx = e.clientX - prevMouse.current.x;
        const dy = e.clientY - prevMouse.current.y;
        prevMouse.current = { x: e.clientX, y: e.clientY };

        euler.current.y -= dx * 0.003;
        euler.current.x -= dy * 0.003;
        euler.current.x = Math.max(-Math.PI / 2 + 0.05, Math.min(Math.PI / 2 - 0.05, euler.current.x));
        camera.quaternion.setFromEuler(euler.current);
      }
    };

    const onMouseUp = () => {
      isDragging.current = false;
    };
    const onContextMenu = (e) => { if (editing) e.preventDefault(); };

    const onWheel = (e) => {
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      camera.position.addScaledVector(forward, -e.deltaY * 0.03);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    dom.addEventListener('click', onClick);
    dom.addEventListener('mousedown', onMouseDown);
    dom.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    dom.addEventListener('wheel', onWheel, { passive: true });

    return () => {
      if (document.pointerLockElement === dom) {
        document.exitPointerLock?.();
      }
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      dom.removeEventListener('click', onClick);
      dom.removeEventListener('mousedown', onMouseDown);
      dom.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      dom.removeEventListener('wheel', onWheel);
    };
  }, [camera, gl, editing]);

  useFrame((_, delta) => {
    const moveSpeed = (keys.current.shift ? 45 : 30) * delta;
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0);

    if (keys.current.w) camera.position.addScaledVector(forward, moveSpeed);
    if (keys.current.s) camera.position.addScaledVector(forward, -moveSpeed);
    if (keys.current.d) camera.position.addScaledVector(right, moveSpeed);
    if (keys.current.a) camera.position.addScaledVector(right, -moveSpeed);
    if (keys.current.space) camera.position.addScaledVector(up, moveSpeed);
    if (keys.current.shift && !keys.current.w) camera.position.addScaledVector(up, -moveSpeed);
  }, -0.5);

  return null;
}

export function CinematicCamera({ ambulancePosition, isSimulationRunning }) {
  const currentLookAt = useRef(new THREE.Vector3(0, 3, 0));
  const started = useRef(false);

  useFrame((state, delta) => {
    const targetPosition = new THREE.Vector3();
    const targetLookAt = new THREE.Vector3();

    if (!isSimulationRunning) {
      targetPosition.set(-13, 48, 19);
      targetLookAt.set(0, 0, 0);
    } else {
      const { x, z } = ambulancePosition;
      const follow = THREE.MathUtils.smoothstep(x, -96, -72);
      const approach = THREE.MathUtils.smoothstep(x, -38, -14);
      const overview = THREE.MathUtils.smoothstep(x, 4, 29);
      targetPosition.set(
        THREE.MathUtils.lerp(-100, x-18, follow), 9, -3.2
      );
      targetLookAt.set(x + 8*follow, 1.6, z);
      targetPosition.lerp(new THREE.Vector3(-25, 10, -2.89), approach);
      targetLookAt.x -= 8*approach;
      targetPosition.lerp(new THREE.Vector3(.03, 80.57, 1), overview);
      targetLookAt.lerp(new THREE.Vector3(.03, 0, -1.22), overview);
    }

    // Start inside the avenue instead of flying through the perimeter buildings.
    if (isSimulationRunning && !started.current) {
      state.camera.position.copy(targetPosition);
      currentLookAt.current.copy(targetLookAt);
    }
    started.current = isSimulationRunning;
    state.camera.position.lerp(targetPosition, 1 - Math.exp(-delta * 2));
    // The first camera is close to the van. Track tightly until it passes the lens.
    const aimRate = isSimulationRunning ? 10 - 7.5*THREE.MathUtils.smoothstep(ambulancePosition.x,-98,-78) : 2.5;
    currentLookAt.current.lerp(targetLookAt, 1 - Math.exp(-delta * aimRate));
    state.camera.lookAt(currentLookAt.current);
  }, -0.5);

  return null;
}

export function AmbulanceApproachCamera({ ambulancePosition, isSimulationRunning = false }) {
  const currentLookAt = useRef(new THREE.Vector3(-30.0, 1.2, -6.0));

  useFrame((state, delta) => {
    // Overhead CCTV gantry camera position
    const targetPosition = new THREE.Vector3(2.5, 8.5, -5.5);
    
    // Focus down the open avenue to watch the flush and ambulance approach
    let targetLookAt;
    const ambPos = ambulancePosition || { x: 0, z: 0 };
    if (!isSimulationRunning || ambPos.x <= -85) {
      targetLookAt = new THREE.Vector3(-30.0, 1.2, -6.0);
    } else {
      targetLookAt = new THREE.Vector3(ambPos.x, 1.5, ambPos.z);
    }

    state.camera.position.lerp(targetPosition, 1 - Math.exp(-delta * 3.0));
    currentLookAt.current.lerp(targetLookAt, 1 - Math.exp(-delta * 3.5));
    state.camera.lookAt(currentLookAt.current);
  }, -0.5);

  return null;
}

// ──────────────────────────────────────────────────────────────────────────────
// Case 3 Specialized Cameras
// ──────────────────────────────────────────────────────────────────────────────
export function Case3DetourCamera({ ambulanceB }) {
  const currentLookAt = useRef(new THREE.Vector3(47, 2, -10));
  const lastX = useRef(null);

  useFrame((state, delta) => {
    if (!ambulanceB || !ambulanceB.position) return;
    const dt = Math.min(delta, 0.05);
    const { x, y, z } = ambulanceB.position;
    const targetPosition = new THREE.Vector3();
    const targetLookAt = new THREE.Vector3(x, y + 1.6, z);

    // Follow the actual heading through bends, avoiding a 90-degree camera jump.
    const yaw = ambulanceB.position.rotation;
    targetPosition.set(Math.min(x + 13*Math.sin(yaw), 87), y + 6, z + 13*Math.cos(yaw));
    // Pass under the gantry on the approach to the first turn.
    const clearance = THREE.MathUtils.smoothstep(Math.hypot(x-47,z+2.89), 9, 23);
    targetPosition.y = y + THREE.MathUtils.lerp(3.2, 6, clearance);
    if (x > 70) {
      // Keep a lateral sightline when the van passes the perimeter wall.
      const edge = THREE.MathUtils.smoothstep(x,70,85);
      targetPosition.z += 7*edge;
      targetPosition.y += 3*edge;
    }

    if (lastX.current === null || Math.abs(x-lastX.current)>30) {
      state.camera.position.copy(targetPosition);
      currentLookAt.current.copy(targetLookAt);
    }
    lastX.current=x;
    state.camera.position.x = THREE.MathUtils.damp(state.camera.position.x, targetPosition.x, 3.5, dt);
    state.camera.position.y = THREE.MathUtils.damp(state.camera.position.y, targetPosition.y, 3.5, dt);
    state.camera.position.z = THREE.MathUtils.damp(state.camera.position.z, targetPosition.z, 3.5, dt);

    currentLookAt.current.x = THREE.MathUtils.damp(currentLookAt.current.x, targetLookAt.x, 4.0, dt);
    currentLookAt.current.y = THREE.MathUtils.damp(currentLookAt.current.y, targetLookAt.y, 4.0, dt);
    currentLookAt.current.z = THREE.MathUtils.damp(currentLookAt.current.z, targetLookAt.z, 4.0, dt);
    state.camera.lookAt(currentLookAt.current);
  }, -0.5);

  return null;
}

export function Case3CorridorCamera({ ambulanceA }) {
  const currentLookAt = useRef(new THREE.Vector3(2.2, 2, 0));

  useFrame((state, delta) => {
    if (!ambulanceA || !ambulanceA.position) return;
    const dt = Math.min(delta, 0.05);
    const { x, y, z } = ambulanceA.position;
    // Clamped to 87.0 so camera never clips into perimeter bridge / wall behind Z = 90
    const targetPosition = new THREE.Vector3(x, y + 6.0, Math.min(z + 10.0, 87.0));
    const targetLookAt = new THREE.Vector3(x, y + 1.8, z - 12.0);

    state.camera.position.x = THREE.MathUtils.damp(state.camera.position.x, targetPosition.x, 3.5, dt);
    state.camera.position.y = THREE.MathUtils.damp(state.camera.position.y, targetPosition.y, 3.5, dt);
    state.camera.position.z = THREE.MathUtils.damp(state.camera.position.z, targetPosition.z, 3.5, dt);

    currentLookAt.current.x = THREE.MathUtils.damp(currentLookAt.current.x, targetLookAt.x, 4.0, dt);
    currentLookAt.current.y = THREE.MathUtils.damp(currentLookAt.current.y, targetLookAt.y, 4.0, dt);
    currentLookAt.current.z = THREE.MathUtils.damp(currentLookAt.current.z, targetLookAt.z, 4.0, dt);
    state.camera.lookAt(currentLookAt.current);
  }, -0.5);

  return null;
}

export function Case3OverviewCamera() {
  const currentLookAt = useRef(new THREE.Vector3(-10, 0, -32));

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const targetPosition = new THREE.Vector3(-10, 115, -32);
    const targetLookAt = new THREE.Vector3(-10, 0, -33);

    state.camera.position.x = THREE.MathUtils.damp(state.camera.position.x, targetPosition.x, 2.5, dt);
    state.camera.position.y = THREE.MathUtils.damp(state.camera.position.y, targetPosition.y, 2.5, dt);
    state.camera.position.z = THREE.MathUtils.damp(state.camera.position.z, targetPosition.z, 2.5, dt);

    currentLookAt.current.x = THREE.MathUtils.damp(currentLookAt.current.x, targetLookAt.x, 3.0, dt);
    currentLookAt.current.y = THREE.MathUtils.damp(currentLookAt.current.y, targetLookAt.y, 3.0, dt);
    currentLookAt.current.z = THREE.MathUtils.damp(currentLookAt.current.z, targetLookAt.z, 3.0, dt);
    state.camera.lookAt(currentLookAt.current);
  }, -0.5);

  return null;
}

function Case2CinematicCamera({ simulation }) {
  const view = useMemo(() => ({
    position: new THREE.Vector3(), target: new THREE.Vector3(),
    lookAt: new THREE.Vector3(), previousX:null,
  }), []);

  useFrame(({ camera }, delta) => {
    const { east, north } = simulation;
    const { position, target, lookAt } = view;
    // Rise out of the narrow entry street, then widen to include both approaches.
    const open = THREE.MathUtils.smoothstep(east.x,-108,-86);
    const handoff = THREE.MathUtils.smoothstep(east.x,-30,10);
    const mix = THREE.MathUtils.lerp;
    position.set(
      mix(Math.max(-101,east.x+12),-8,handoff),
      mix(3.5+8.5*open,49,handoff),
      mix(-7.1+12.3*open,19,handoff)
    );
    target.set(mix(east.x+.5,0,handoff), (east.y+1.3)*(1-handoff),
      mix(east.z,THREE.MathUtils.clamp(north.z*.5,-8,10),handoff));
    if (view.previousX===null || east.x<view.previousX-5) {
      camera.position.copy(position);
      lookAt.copy(target);
    } else {
      const blend = 1 - Math.exp(-4 * delta);
      camera.position.lerp(position, blend);
      lookAt.lerp(target, blend);
    }
    view.previousX = east.x;
    camera.lookAt(lookAt);
  }, -0.5);

  return null;
}

function NeonDetourSegment({ position, rotation, length, width = 1.9, baseTexture }) {
  const tex = React.useMemo(() => {
    if (!baseTexture) return null;
    const t = baseTexture.clone();
    t.needsUpdate = true;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1, Math.max(1, Math.round(length / 4.2)));
    return t;
  }, [baseTexture, length]);

  useEffect(() => () => { tex?.dispose(); }, [tex]);

  useFrame((_, delta) => {
    if (tex) {
      tex.offset.y -= delta * 1.5;
    }
  });

  if (!tex) return null;

  return (
    <mesh position={position} rotation={rotation}>
      <planeGeometry args={[width, length]} />
      <meshBasicMaterial map={tex} transparent opacity={0.92} side={THREE.DoubleSide} depthWrite={false} />
    </mesh>
  );
}

function NeonDetourRibbon() {
  // Create high-res glowing cyan arrow ribbon texture with animated forward chevrons
  const baseTexture = React.useMemo(() => {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');

    // Translucent electric cyan core fill
    ctx.fillStyle = 'rgba(0, 195, 255, 0.45)';
    ctx.fillRect(6, 0, 116, 256);

    // Glowing outer laser borders
    ctx.fillStyle = '#00f5ff';
    ctx.fillRect(4, 0, 7, 256);
    ctx.fillRect(117, 0, 7, 256);

    // High-contrast white/cyan chevrons pointing along +Y
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = '#00f5ff';
    ctx.shadowBlur = 18;

    [64, 192].forEach((cy) => {
      ctx.beginPath();
      ctx.moveTo(26, cy + 30);
      ctx.lineTo(64, cy - 24);
      ctx.lineTo(102, cy + 30);
      ctx.stroke();
    });

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }, []);

  useEffect(() => () => { baseTexture?.dispose(); }, [baseTexture]);

  if (!baseTexture) return null;

  // Detour Segments (Matching the 5 legs of the North Block bypass):
  // 1. East Approach: X: 90 -> 47 (L=43), Y=0.04, Z=-2.89, heading West (-X)
  // 2. North Side Street: Z: -2.89 -> -60.0 (L=57.11), sloped Y: 0.04 -> 2.04, X=47, heading North (-Z)
  // 3. Parallel West Avenue: X: 47 -> -87 (L=134), Y=2.04, Z=-60.0, heading West (-X)
  // 4. South Return Street: Z: -60.0 -> -2.89 (L=57.11), sloped Y: 2.04 -> 0.04, X=-87, heading South (+Z)
  // 5. Main Avenue Rejoin/Departure: X: -87 -> -135 (L=48), Y=0.04, Z=-2.89, heading West (-X)

  const Y_MAIN = 0.20;
  const Y_ELEVATED = 2.05;
  const pitchAngle = Math.atan2(Y_ELEVATED - Y_MAIN, 57.11);
  const width = 1.9;

  return (
    <group>
      {/* ── Segment 1: East Approach heading West (-X) ── */}
      <NeonDetourSegment
        position={[(90 + 47) / 2, Y_MAIN, -2.89]}
        rotation={[-Math.PI / 2, 0, Math.PI / 2]}
        length={43}
        width={width}
        baseTexture={baseTexture}
      />

      {/* ── Segment 2: North Side Street heading North (-Z) (slopes up from 0.20 to Y = 2.05) ── */}
      <NeonDetourSegment
        position={[47, (Y_MAIN + Y_ELEVATED) / 2, (-2.89 - 60) / 2]}
        rotation={[-Math.PI / 2 + pitchAngle, 0, 0]}
        length={57.11}
        width={width}
        baseTexture={baseTexture}
      />

      {/* ── Segment 3: Parallel West Avenue heading West (-X) (elevated at Y = 2.05) ── */}
      <NeonDetourSegment
        position={[(47 - 87) / 2, Y_ELEVATED, -60.0]}
        rotation={[-Math.PI / 2, 0, Math.PI / 2]}
        length={134}
        width={width}
        baseTexture={baseTexture}
      />

      {/* ── Segment 4: South Return Street heading South (+Z) (slopes down from 2.05 to Y = 0.20) ── */}
      <NeonDetourSegment
        position={[-87, (Y_ELEVATED + Y_MAIN) / 2, (-60 - 2.89) / 2]}
        rotation={[-Math.PI / 2 + pitchAngle, 0, Math.PI]}
        length={57.11}
        width={width}
        baseTexture={baseTexture}
      />

      {/* ── Segment 5: Main Avenue Westbound Departure (-X) ── */}
      <NeonDetourSegment
        position={[(-87 - 135) / 2, Y_MAIN, -2.89]}
        rotation={[-Math.PI / 2, 0, Math.PI / 2]}
        length={48}
        width={width}
        baseTexture={baseTexture}
      />

      {/* ── Pulsing Waypoint Beacons (Turn 1 & Branch Points matching reference screenshot) ── */}
      {/* Turn 1 Branch Point: X: 47, Z: -2.89 (Amber outer ring, cyan inner core) */}
      <mesh position={[47.0, 0.22, -2.89]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.2, 1.8, 32]} />
        <meshBasicMaterial color="#f59e0b" transparent opacity={0.8} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <mesh position={[47.0, 0.22, -2.89]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.2, 0.9, 32]} />
        <meshBasicMaterial color="#00f5ff" transparent opacity={0.7} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>

      {/* Turn 2: X: 47, Z: -60.0 */}
      <mesh position={[47.0, 2.06, -60.0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.0, 1.6, 32]} />
        <meshBasicMaterial color="#00f5ff" transparent opacity={0.75} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>

      {/* Turn 3: X: -87, Z: -60.0 */}
      <mesh position={[-87.0, 2.06, -60.0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.0, 1.6, 32]} />
        <meshBasicMaterial color="#00f5ff" transparent opacity={0.75} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>

      {/* Turn 4 Rejoin: X: -87, Z: -2.89 */}
      <mesh position={[-87.0, 0.22, -2.89]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.0, 1.6, 32]} />
        <meshBasicMaterial color="#10b981" transparent opacity={0.75} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
    </group>
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// Traffic Light Overlay – 4 poles, one per road arm, real R/Y/G state
// Positions sit at the four corners facing oncoming traffic.
// ──────────────────────────────────────────────────────────────────────────────
function TrafficLightPole({ position, rotation, nsGreen, nsYellow, ewGreen, ewYellow, isNS }) {
  const gap = 0.22;
  const green  = isNS ? nsGreen  : ewGreen;
  const yellow = isNS ? nsYellow : ewYellow;
  const red    = !green && !yellow;

  const redCol    = red    ? '#ef4444' : '#2d1515';
  const yellowCol = yellow ? '#facc15' : '#2d2510';
  const greenCol  = green  ? '#22c55e' : '#0d2010';

  return (
    <group position={position} rotation={rotation}>
      {/* Pole */}
      <mesh position={[0, -1.2, 0]}>
        <cylinderGeometry args={[0.04, 0.04, 2.4, 8]} />
        <meshStandardMaterial color="#334155" />
      </mesh>
      {/* Housing */}
      <mesh position={[0, 0, 0]}>
        <boxGeometry args={[0.22, 0.75, 0.18]} />
        <meshStandardMaterial color="#1e293b" />
      </mesh>
      {/* RED bulb */}
      <mesh position={[0, gap, 0]}>
        <sphereGeometry args={[0.08, 16, 16]} />
        <meshBasicMaterial color={redCol} />
      </mesh>
      {/* Point light for active bulb */}
      {red && <pointLight color="#ef4444" intensity={8} distance={12} />}
      {/* YELLOW bulb */}
      <mesh position={[0, 0, 0]}>
        <sphereGeometry args={[0.08, 16, 16]} />
        <meshBasicMaterial color={yellowCol} />
      </mesh>
      {yellow && <pointLight color="#facc15" intensity={6} distance={10} />}
      {/* GREEN bulb */}
      <mesh position={[0, -gap, 0]}>
        <sphereGeometry args={[0.08, 16, 16]} />
        <meshBasicMaterial color={greenCol} />
      </mesh>
      {green && <pointLight color="#22c55e" intensity={14} distance={18} />}
    </group>
  );
}

export function TrafficLightOverlay({ nGreen=false, sGreen=false, eGreen=false, wGreen=false, nYellow=false, sYellow=false, eYellow=false, wYellow=false }) {
  // Signals facing each approach:
  // North approach pole (Z=-9.5) faces southbound traffic -> sGreen, sYellow
  // South approach pole (Z=9.5) faces northbound traffic -> nGreen, nYellow
  // East approach pole (X=12.0) faces westbound traffic -> wGreen, wYellow
  // West approach pole (X=-12.0) faces eastbound traffic -> eGreen, eYellow
  const nProps = { nsGreen: sGreen, nsYellow: sYellow, ewGreen: false,  ewYellow: false,  isNS: true  };
  const sProps = { nsGreen: nGreen, nsYellow: nYellow, ewGreen: false,  ewYellow: false,  isNS: true  };
  const eProps = { nsGreen: false,  nsYellow: false,   ewGreen: wGreen, ewYellow: wYellow, isNS: false };
  const wProps = { nsGreen: false,  nsYellow: false,   ewGreen: eGreen, ewYellow: eYellow, isNS: false };

  return (
    <group>
      {/* North arm – signal faces south-bound traffic */}
      <TrafficLightPole {...nProps} position={[-4.2, 4.2, -9.5]}  rotation={[0, 0, 0]} />
      {/* South arm – signal faces north-bound traffic */}
      <TrafficLightPole {...sProps} position={[3.8,  4.2,  9.5]}  rotation={[0, Math.PI, 0]} />
      {/* East arm – signal faces west-bound traffic */}
      <TrafficLightPole {...eProps} position={[12.0, 4.2, -1.5]}  rotation={[0, -Math.PI / 2, 0]} />
      {/* West arm – signal faces east-bound traffic (ambulance road) */}
      <TrafficLightPole {...wProps} position={[-12.0, 4.2, 7.5]}  rotation={[0, Math.PI / 2, 0]} />
    </group>
  );
}


export function CctvOverlay() {
  const { scene: cctvScene } = useGLTF('/cctv.glb');

  return (
    <group position={[-4.91, 3.65, -2.80]} rotation={[0, 26 * (Math.PI / 180), 0]}>
      <Center>
        <primitive object={cctvScene} scale={0.351} />
      </Center>
    </group>
  );
}

function SampleMotion({ tracks, primary, secondary, running }) {
  useFrame(() => {
    const now = performance.now();
    tracks.a.sample(primary, now, running);
    tracks.b?.sample(secondary, now, running);
  }, -2);
  return null;
}

export function Canvas3D({
  manual,
  cameraHost,
  selectedCase = 1,
  vehiclesRef: externalVehiclesRef,
  ambulancePosition,
  ambulanceA,
  ambulanceB,
  case2,
  onCase2Change,
  onEditScenario,
  activeCamFollow = 'detour',
  onSetCamFollow,
  isSimulationRunning = false,
  isPreempted,
  isFrozen,
  signalPhase,
  nGreen=false, sGreen=false, eGreen=false, wGreen=false,
  nYellow=false, sYellow=false, eYellow=false, wYellow=false
}) {
  const [isFreeRoam, setIsFreeRoam] = useState(false);
  const [boundaryMode, setBoundaryMode] = useState(false);
  const [isRoadCam, setIsRoadCam] = useState(false);
  const [localCamMode, setLocalCamMode] = useState(activeCamFollow || 'detour');

  const cvCanvasRef = useRef(null);
  const camTrackerTextRef = useRef(null);
  const localVehiclesRef = useRef([]);
  const vehiclesRef = externalVehiclesRef || localVehiclesRef;

  useEffect(() => {
    setLocalCamMode(activeCamFollow);
  }, [activeCamFollow]);

  const setCameraMode = useCallback((mode) => {
    setLocalCamMode(mode);
    setIsRoadCam(false);
    setIsFreeRoam(false);
    setBoundaryMode(false);
    if (onSetCamFollow) onSetCamFollow(mode);
  }, [onSetCamFollow]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.target?.closest?.('input, textarea, select, dialog, [contenteditable]')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'KeyV' || e.key === 'v' || e.key === 'V') {
        setIsRoadCam((prev) => !prev);
        setIsFreeRoam(false);
        setBoundaryMode(false);
      }
      if (e.code === 'KeyC' || e.key === 'c' || e.key === 'C') {
        setIsFreeRoam((prev) => !prev);
        setIsRoadCam(false);
      }
      if (e.code === 'Digit1') {
        setCameraMode('detour');
      }
      if (e.code === 'Digit2') {
        setCameraMode('corridor');
      }
      if (e.code === 'Digit3') {
        setCameraMode('overview');
      }
      if (e.code === 'KeyE' || e.key === 'e' || e.key === 'E') {
        if (!e.repeat) onEditScenario?.();
      }
      if (e.code === 'KeyB' || e.key === 'b' || e.key === 'B') {
        setBoundaryMode(prev => !prev);
        setIsRoadCam(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setCameraMode, onEditScenario]);

  const showOrbitControls = boundaryMode;

  const modeLabel = isFrozen
    ? 'FROZEN (Press F to Unfreeze)'
    : isRoadCam
    ? 'Road camera · Simulated vehicle tracking'
    : boundaryMode
    ? 'BOUNDARY MODE (Unlocked)'
    : isFreeRoam
    ? 'FREE ROAM ([WASD] Fly | [Mouse] Look | [Ctrl] Unlock Mouse | [C] Exit)'
    : case2
    ? 'CASE 02 JUNCTION OVERVIEW'
    : selectedCase === 3
    ? localCamMode === 'corridor'
      ? 'CAM: AMBULANCE A CORRIDOR (South)'
      : localCamMode === 'overview'
      ? 'CAM: TACTICAL TOP-DOWN OVERVIEW'
      : 'CAM: AMBULANCE B MACRO-DETOUR'
    : 'CINEMATIC';

  const primary = selectedCase === 3 ? ambulanceA?.position : ambulancePosition;
  const secondary = useMemo(() => selectedCase === 3 && ambulanceB?.position
    ? detourPose(ambulanceB.position, ambulanceB.currentWaypointIdx) : null,
    [selectedCase, ambulanceB?.position, ambulanceB?.currentWaypointIdx]);
  // Stable render poses are shared by the meshes, cameras and CV projection.
  const tracks = useMemo(() => ({
    a:createPoseTrack(), b:selectedCase === 3 ? createPoseTrack() : null
  }), [selectedCase]);
  const registry = useMemo(() => new Map(), []);
  const primaryAmbPos = case2 ? case2.east : tracks.a.pose;

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
      <Canvas
        dpr={case2 ? 1 : [1, 1.5]}
        gl={{ powerPreference: "high-performance", antialias: true, stencil: false }}
        shadows={{ type: THREE.PCFShadowMap }}
        camera={{ position: [0, 50, 150], fov: 45 }}
      >
        {!case2 && <SampleMotion tracks={tracks} primary={primary} secondary={secondary}
          running={isSimulationRunning && !isFrozen}/>}
        {/* Dark Mode Atmosphere */}
        <color attach="background" args={['#020617']} />
        <fog attach="fog" args={['#020617', 50, 400]} />
        
        {/* Adequate Lighting */}
        <ambientLight intensity={0.5} />
        
        {/* Main Directional Light with Shadows */}
        <directionalLight 
          position={[150, 200, 100]} 
          intensity={1.5} 
          castShadow 
          shadow-camera-left={-150}
          shadow-camera-right={150}
          shadow-camera-top={150}
          shadow-camera-bottom={-150}
          shadow-mapSize={[2048, 2048]} 
        />

        {/* Fill light */}
        <directionalLight position={[-100, 50, -100]} intensity={0.3} />

        <TrackingContext.Provider value={registry}>
        <Suspense fallback={<Loader />}>
          <CityScene isPreempted={isPreempted} />
          
          {case2 ? (
            <>
              {case2.phase !== 'complete' && <><Ambulance3D
                position={case2.east}
                trackingName="Eastbound ambulance"
                floatingLabel={!isRoadCam && case2.phase==='eastGreen' ? 'High priority' : null}
                corridorActive={case2.phase === 'eastGreen'}
                ringColor="#38bdf8"
                ringRadius={CASE2_EAST_YIELD_RADIUS}
                showRing={case2.phase === 'eastGreen'}
              />
              <Ambulance3D position={case2.north} trackingName="Northbound ambulance" showRing={false} /></>}
            </>
          ) : selectedCase === 3 ? (
            <>
              {/* Dual Ambulances for Case 3 */}
              <Ambulance3D position={primaryAmbPos} trackingName="Unit A" ringColor="#3b82f6" label="AMB A (PRIORITY)" />
              <Ambulance3D position={tracks.b.pose} trackingName="Unit B" ringColor="#f59e0b" label="AMB B (DETOUR)" />
              {/* Futuristic glowing cyan detour corridor with forward chevrons (shown when dispatched) */}
              {(isSimulationRunning || ambulanceB?.detourActive) && <NeonDetourRibbon />}
            </>
          ) : (
            /* Single Ambulance for Case 1 */
            <Ambulance3D position={primaryAmbPos} ringColor="#3b82f6" />
          )}

          <TrafficLightOverlay
            nGreen={nGreen} sGreen={sGreen} eGreen={eGreen} wGreen={wGreen}
            nYellow={nYellow} sYellow={sYellow} eYellow={eYellow} wYellow={wYellow}
          />
          <CctvOverlay />
          <TrafficManager manual={manual}
            selectedCase={selectedCase}
            ambulancePosition={primaryAmbPos}
            isPreempted={isPreempted}
            nGreen={nGreen} sGreen={sGreen} eGreen={eGreen} wGreen={wGreen}
            nYellow={nYellow} sYellow={sYellow} eYellow={eYellow} wYellow={wYellow}
            isFrozen={isFrozen}
            boundaryMode={boundaryMode}
            externalVehiclesRef={vehiclesRef}
            case2={case2}
            onCase2Change={onCase2Change}
          />
          <ComputerVisionOverlay canvasRef={cvCanvasRef} isPreempted={isPreempted} isActive={isRoadCam}/>
        </Suspense>
        </TrackingContext.Provider>

        {/* ── DEV TOOL: Click anywhere on the road to log exact 3D coordinates ── */}
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, 0.01, 0]}
          visible={false}
          onClick={(e) => {
            e.stopPropagation();
            const { x, y, z } = e.point;
            console.log(`ROAD POINT → X: ${x.toFixed(2)}, Y: ${y.toFixed(2)}, Z: ${z.toFixed(2)}`);
          }}
        >
          <planeGeometry args={[500, 500]} />
          <meshBasicMaterial transparent opacity={0} />
        </mesh>

        <CameraTrackerBridge textRef={camTrackerTextRef} />

        {/* Camera Selection */}
        {showOrbitControls ? (
          <OrbitControls makeDefault />
        ) : isFreeRoam ? (
          <FreeRoamFlightCamera />
        ) : isRoadCam ? (
          <AmbulanceApproachCamera ambulancePosition={primaryAmbPos} isSimulationRunning={isSimulationRunning} />
        ) : case2 ? (
          <Case2CinematicCamera simulation={case2} />
        ) : selectedCase === 3 ? (
          localCamMode === 'corridor' ? (
            <Case3CorridorCamera ambulanceA={{position:primaryAmbPos}} />
          ) : localCamMode === 'overview' ? (
            <Case3OverviewCamera />
          ) : (
            <Case3DetourCamera ambulanceB={{position:tracks.b.pose}} />
          )
        ) : (
          <CinematicCamera ambulancePosition={primaryAmbPos} isSimulationRunning={isSimulationRunning} />
        )}
      </Canvas>

      {cameraHost && createPortal(
        <div className="studio-tools">
          <small>Camera view</small>
          {selectedCase === 3 && Object.entries({ corridor: 'Unit A · corridor', detour: 'Unit B · detour', overview: 'Junction overview' }).map(([mode, label]) =>
            <button key={mode} aria-pressed={!isRoadCam && !isFreeRoam && localCamMode === mode}
              onClick={() => setCameraMode(mode)}>{label}</button>
          )}
          <button aria-pressed={isRoadCam} onClick={() => {
            setIsRoadCam(prev => !prev);
            setIsFreeRoam(false);
            setBoundaryMode(false);
          }}>Road camera <kbd>V</kbd></button>
          {!case2 && <>
            <button aria-pressed={isFreeRoam} onClick={() => setIsFreeRoam(prev => !prev)}>Free roam <kbd>C</kbd></button>
            <p>{modeLabel}</p>
            <code ref={camTrackerTextRef}>Loading…</code>
          </>}
          <small>Scenario</small>
          <button onClick={onEditScenario}>Edit scenario <kbd>E</kbd></button>
          <p>Press F to pause or resume.</p>
        </div>, cameraHost
      )}

      {/* ── 2D FULLSCREEN COMPUTER VISION CANVAS ── */}
      <canvas
        ref={cvCanvasRef}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          zIndex: 40,
          display: isRoadCam ? 'block' : 'none',
        }}
      />
    </div>
  );
}
