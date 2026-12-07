import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import NET from 'vanta/dist/vanta.net.min';

/** Faint white Vanta NET over the blueprint grid; nodes drift and reach toward the pointer. */
export default function VantaNet() {
  const ref = useRef(null);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    let effect;
    try {
      effect = NET({
        el: ref.current, THREE, mouseControls: true, touchControls: true, gyroControls: false,
        color: 0xe9eefb, backgroundColor: 0x1a3a9c, backgroundAlpha: 0, points: 9, maxDistance: 21, spacing: 19, showDots: true,
      });
    } catch { return undefined; }  // no WebGL: the CSS grid alone still renders
    return () => effect && effect.destroy();
  }, []);
  return <div className="vanta-layer" ref={ref} aria-hidden="true" />;
}
