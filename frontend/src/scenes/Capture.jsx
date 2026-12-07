import { useEffect, useRef } from 'react';
import { Panel, SceneTitle, NextScene, FocusSwitch } from '../components/ui.jsx';
import CountUp from '../bits/CountUp.jsx';
import { drawSpectrum } from '../engine/render.js';
import { send, useEngine } from '../engine/store.js';

const HIDDEN = ['frequencies', 'power', 'tap_timestamps', 'type'];

export default function Capture({go, index, next}) {
  const s = useEngine(), m = s.frame, spectrum = useRef(null);
  useEffect(() => { if (spectrum.current) drawSpectrum(spectrum.current, s.analysis); }, [s.analysis]);
  const focus = m && m.hands.find(h => h.handedness === m.focus);
  const analysis = s.analysis ? JSON.stringify(Object.fromEntries(Object.entries(s.analysis).filter(([k]) => !HIDDEN.includes(k))), null, 2) : 'Record at least 4 seconds (120 samples).';
  return (
    <div className="scene">
      <SceneTitle index={index} title="NeuroHand" tag="Capture · spectrum · joint angles" />
      <div className="grid">
        <Panel>
          <div className="title"><span>Raw landmarks of both hands</span><span id="samples">{m ? m.samples : 0} samples{m && m.recording ? ' · recording' : ''}</span></div>
          <p>Capture raw landmarks of both hands, then inspect the focus hand's wrist-relative index-tip depth and thumb–index taps.</p>
          <div className="buttons">
            {[['record', 'New capture'], ['stop', 'Stop'], ['analyze', 'Analyze'], ['export', 'Export JSON']].map(([c, l]) =>
              <button key={c} className={c === 'record' && m && m.recording ? 'recording' : ''} disabled={!s.connected} onClick={() => send(c)}>{l}</button>)}
          </div>
          <pre id="analysis" aria-live="polite">{analysis}</pre>
          <canvas id="spectrum" ref={spectrum} width="800" height="200" aria-label="Welch power spectrum" />
        </Panel>
        <Panel>
          <div className="title"><span id="angles-hand">{m && m.focus ? `${m.focus} hand${focus ? '' : ' · not in view'}` : '—'}</span><FocusSwitch /></div>
          <p className="hint">Interior angles in degrees; straight joint ≈ 180°. Geometric estimates.</p>
          <div id="angles" className="angles">
            {focus && Object.entries(focus.angles).map(([k, v]) => (
              <div className="angle" key={k}>{k.replace('_', ' ')}<strong>{v === null ? '—' : <><CountUp to={Math.round(v)} duration={.6} trigger="load" />°</>}</strong></div>
            ))}
          </div>
        </Panel>
      </div>
      <NextScene scene={next} go={go} />
    </div>
  );
}
