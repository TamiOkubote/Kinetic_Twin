import { Panel, SceneTitle, NextScene, FocusSwitch } from '../components/ui.jsx';
import { drawLive } from '../engine/render.js';
import { send, setFeed, state, useCanvasLoop, useEngine } from '../engine/store.js';

const FEEDS = [['raw', 'Raw feed'], ['halftone', 'Halftone'], ['off', 'Landmarks only']];

export default function Live({go, index, next}) {
  const s = useEngine();
  const ref = useCanvasLoop((canvas, t) => drawLive(canvas, state, t));
  const hands = s.frame ? s.frame.hands : [];
  const calibration = ['Left', 'Right'].map(side => {
    const h = s.lastHands[side];
    return `${side[0]} ${!h ? '—' : h.calibrated ? 'locked' : `${h.calibration_frames}/30`}`;
  }).join(' · ');
  return (
    <div className="scene">
      <SceneTitle index={index} title="Hand reconstruction" tag="Camera · landmarks · bounding boxes" />
      <Panel wide>
        <div className="title"><span>{hands.length} hand{hands.length === 1 ? '' : 's'} · {(s.frame ? s.frame.source : s.mode)} · {s.fps.toFixed(1)} fps</span><span id="calibration">{calibration}</span></div>
        <canvas id="live-canvas" ref={ref} width="1280" height="720" aria-label="Camera feed with hand landmarks overlaid on each tracked hand" />
        <div className="controls">
          <div className="segmented" role="group" aria-label="Camera feed style">
            {FEEDS.map(([id, label]) => <button key={id} aria-pressed={s.feedStyle === id} disabled={!s.connected} onClick={() => setFeed(id)}>{label}</button>)}
          </div>
          <button disabled={!s.connected} onClick={() => send('calibrate')}>Recalibrate both hands</button>
          <FocusSwitch />
          <div className="legend"><span className="left">● Left hand</span><span className="right">● Right hand</span></div>
        </div>
        <p className="hint">Show one or two open hands and hold them steady for 30 frames to lock bone lengths. Camera frames are streamed to this page over localhost only and are never saved.</p>
      </Panel>
      <NextScene scene={next} go={go} />
    </div>
  );
}
