import React, { createContext, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Box3, Matrix4, Vector3 } from 'three';

export const TrackingContext = createContext(null);

// Cache the model's local bounds once, excluding badges, beacons and range rings.
export function TrackedBody({ name, emergency = false, children }) {
  const registry = useContext(TrackingContext);
  const ref = useRef();
  useLayoutEffect(() => {
    const root = ref.current;
    if (!registry || !root) return;
    root.updateWorldMatrix(true, true);
    const inverse = new Matrix4().copy(root.matrixWorld).invert();
    const bounds = new Box3();
    root.traverseVisible(node => {
      if (!node.isMesh) return;
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
      const matrix = new Matrix4().multiplyMatrices(inverse, node.matrixWorld);
      bounds.union(node.geometry.boundingBox.clone().applyMatrix4(matrix));
    });
    if (bounds.isEmpty()) return;
    const corners = [];
    for (const x of [bounds.min.x, bounds.max.x])
      for (const y of [bounds.min.y, bounds.max.y])
        for (const z of [bounds.min.z, bounds.max.z]) corners.push(new Vector3(x,y,z));
    registry.set(root,{corners,name,emergency});
    return () => registry.delete(root);
  }, [registry, name, emergency, children.props.object]);
  return <group ref={ref}>{children}</group>;
}

export function ComputerVisionOverlay({ canvasRef, isPreempted, isActive }) {
  const registry = useContext(TrackingContext);
  const scratch = useMemo(() => ({ vp:new Matrix4(), mvp:new Matrix4(), point:new Vector3() }), []);
  useFrame(({ camera, size }) => {
    const canvas = canvasRef.current;
    if (!isActive || !canvas || !registry) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const {width,height} = size;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width*dpr)) canvas.width = Math.round(width*dpr);
    if (canvas.height !== Math.round(height*dpr)) canvas.height = Math.round(height*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,width,height);
    camera.updateMatrixWorld();
    const {vp,mvp,point} = scratch;
    vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    const boxes = [];
    for (const [root,body] of registry) {
      root.updateWorldMatrix(true,false);
      mvp.multiplyMatrices(vp,root.matrixWorld);
      let left=Infinity, right=-Infinity, top=Infinity, bottom=-Infinity;
      for (const corner of body.corners) {
        point.copy(corner).applyMatrix4(mvp);
        if (point.z < -1 || point.z > 1) continue;
        const x=(point.x+1)*width/2, y=(1-point.y)*height/2;
        left=Math.min(left,x); right=Math.max(right,x);
        top=Math.min(top,y); bottom=Math.max(bottom,y);
      }
      if (right<0 || left>width || bottom<0 || top>height || right-left<(body.emergency?6:14)) continue;
      boxes.push({...body,left:left-3,top:top-3,w:right-left+6,h:bottom-top+6});
    }

    // Reserve label space for the ambulances first and avoid a wall of overlapping tags.
    boxes.sort((a,b)=>Number(b.emergency)-Number(a.emergency)||b.w-a.w);
    const occupied=[];
    ctx.font='600 11px system-ui';
    for (const {left,top,w,h,name,emergency} of boxes) {
      const color=emergency?'#58e7ff':'#a5f3d3';
      const tick=Math.min(10,w/3,h/3);
      ctx.strokeStyle=color;
      ctx.lineWidth=emergency?2.5:1.4;
      ctx.beginPath();
      for (const dx of [0,1]) for (const dy of [0,1]) {
        const x=left+dx*w, y=top+dy*h;
        ctx.moveTo(x+(dx?-tick:tick),y); ctx.lineTo(x,y); ctx.lineTo(x,y+(dy?-tick:tick));
      }
      ctx.stroke();
      if (!emergency && w<48) continue;
      const labelWidth=ctx.measureText(name).width+16;
      const x=Math.max(3, Math.min(width-labelWidth-3,left)), y=top-24;
      if (y<42 || occupied.some(r=>Math.abs(y-r.y)<23 && x<r.end && x+labelWidth>r.x)) continue;
      occupied.push({x,y,end:x+labelWidth});
      ctx.fillStyle='#09191ee8';
      ctx.fillRect(x,y,labelWidth,20);
      ctx.fillStyle=color;
      ctx.fillText(name,x+8,y+14);
    }
    const title='Road camera  ·  '+boxes.length+' in view  ·  '+(isPreempted?'Priority':'Monitoring');
    const w=ctx.measureText(title).width+28;
    ctx.fillStyle='#09191ee8';
    ctx.fillRect((width-w)/2,10,w,26);
    ctx.fillStyle='#e6fff7';
    ctx.fillText(title,(width-w)/2+14,27);
  });
  return null;
}
