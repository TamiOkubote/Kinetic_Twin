import { useEffect } from 'react';
import { Panel, SceneTitle, NextScene, FocusSwitch } from '../components/ui.jsx';
import { drawTarget } from '../engine/render.js';
import { cancelTrial, startTrial, state, useCanvasLoop, useEngine } from '../engine/store.js';

export default function Reflex({go, index, next}) {
  const s = useEngine();
  const ref = useCanvasLoop((canvas, t) => drawTarget(canvas, state, t));
  useEffect(() => cancelTrial, []);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => { state.targetVisible = e.intersectionRatio >= .9; }, {threshold: [0, .9, 1]});
    io.observe(ref.current);
    return () => { io.disconnect(); state.targetVisible = false; };
  }, [ref]);
  const start = () => {
    ref.current.scrollIntoView({block: 'center', behavior: 'smooth'});
    startTrial();
  };
  return (
    <div className="scene">
      <SceneTitle index={index} title="ReflexAI" tag="Spatial target" />
      <div className="grid">
        <Panel>
          <canvas id="target" ref={ref} width="600" height="400" aria-label="Index fingertip reaction target" />
        </Panel>
        <Panel>
          <div className="title"><span>Focus hand</span><FocusSwitch /></div>
          <button id="trial" className="primary" disabled={!s.connected || s.trialPending} onClick={start}>Start reaction trial</button>
          <p className="hint">Keep the focus hand's index tip still, then move to the target. Demo movement is synthetic and is not a human result.</p>
          <pre id="reaction">{s.reaction}</pre>
        </Panel>
      </div>
      <NextScene scene={next} go={go} />
    </div>
  );
}
