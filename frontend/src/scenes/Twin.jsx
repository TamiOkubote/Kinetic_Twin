import { useRef, useState } from 'react';
import { gsap } from 'gsap';
import { Panel, SceneTitle, NextScene } from '../components/ui.jsx';
import { drawTwin } from '../engine/render.js';
import { state, useCanvasLoop } from '../engine/store.js';

export default function Twin({go, index, next}) {
  const [rotation, setRotation] = useState(20);
  const [orbit, setOrbit] = useState(false);
  const view = useRef({angle: 20, orbit: false, drag: null});
  view.current.orbit = orbit;
  const ref = useCanvasLoop((canvas, t) => {
    const v = view.current;
    if (v.orbit && !v.drag) { v.angle = ((v.angle + 180 + .35) % 360) - 180; if (Math.round(v.angle) !== rotation) setRotation(Math.round(v.angle)); }
    drawTwin(canvas, state, t, v.angle);
  });
  const setAngle = a => { view.current.angle = a; setRotation(Math.round(a)); };
  const onDown = e => { view.current.drag = {x: e.clientX, a: view.current.angle}; e.currentTarget.setPointerCapture(e.pointerId); };
  const onMove = e => {
    const d = view.current.drag; if (!d) return;
    setAngle(Math.max(-180, Math.min(180, d.a + (e.clientX - d.x) * .6)));
  };
  const onUp = () => { view.current.drag = null; };
  const snap = a => gsap.to(view.current, {angle: a, duration: .9, ease: 'power3.inOut', onUpdate: () => setRotation(Math.round(view.current.angle))});
  return (
    <div className="scene">
      <SceneTitle index={index} title="Twin projection" tag="Dithered twins · +100 ms ghost" />
      <Panel wide>
        <canvas id="twin-canvas" className="draggable" ref={ref} width="1200" height="560" aria-label="Rotatable 3D dithered projection of both hands, drag to rotate"
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
        <label>View rotation <input id="rotation" type="range" min="-180" max="180" value={rotation} onChange={e => setAngle(+e.target.value)} /> <span className="deg">{rotation}°</span></label>
        <div className="controls">
          <div className="segmented" role="group" aria-label="View presets">
            {[['Front', 0], ['Three-quarter', 35], ['Side', 90]].map(([l, a]) => <button key={l} onClick={() => snap(a)}>{l}</button>)}
          </div>
          <button aria-pressed={orbit} onClick={() => setOrbit(o => !o)}>{orbit ? 'Stop orbit' : 'Auto orbit'}</button>
          <div className="legend"><span>● Current twin</span><span className="ghost">┄ +100 ms prediction</span></div>
        </div>
        <p className="hint">Drag the canvas to rotate. Each hand keeps its own column so the twins never overlap. Estimated hand-relative geometry; not calibrated room position.</p>
      </Panel>
      <NextScene scene={next} go={go} />
    </div>
  );
}
