import { Panel, SceneTitle, NextScene, FocusSwitch } from '../components/ui.jsx';
import { Bar, Gauge, Stat, fmt } from '../components/analytics.jsx';
import { drawPoseRibbon, drawSpectra } from '../engine/render.js';
import { resetRom, send, state, useCanvasLoop, useEngine } from '../engine/store.js';

const SIDES = ['Left', 'Right'];
const progress = () => (performance.now() - state.analysisAt) / 1400;

function HandAnalytics({side, h, stamp}) {
  if (!h) return <div className={`hand-col ${side.toLowerCase()}`}><h3>{side} hand</h3><p className="hint">Not captured — keep this hand in view while recording.</p></div>;
  if (!h.valid) return <div className={`hand-col ${side.toLowerCase()}`}><h3>{side} hand</h3><ul className="issues">{h.issues.map(i => <li key={i}>{i}</li>)}</ul></div>;
  const warnings = h.warnings && h.warnings.length ? <ul className="issues soft">{h.warnings.map(w => <li key={w}>{w}</li>)}</ul> : null;
  const ci = h.tap_rate_ci ? `95% CI ${fmt(h.tap_rate_ci[0], 2)}–${fmt(h.tap_rate_ci[1], 2)} Hz` : 'need ≥4 taps for CI';
  return (
    <div className={`hand-col ${side.toLowerCase()}`}>
      <h3>{side} hand <small>{h.samples} samples · {fmt(h.duration_s, 1)} s · {fmt(h.sample_rate_hz, 0)} Hz</small></h3>
      {warnings}
      <div className="metrics">
        <Stat label="Dominant freq" value={h.peak_hz} unit="Hz" decimals={1} sub={h.peak_prominence_db ? `${fmt(h.peak_prominence_db, 0)} dB above median` : 'no clear peak'} stamp={stamp} />
        <Stat label="Oscillation RMS" value={h.oscillation_rms_mm} unit="mm" decimals={2} sub="4–12 Hz band-pass" stamp={stamp} />
        <Stat label="Smoothness" value={h.smoothness_ldlj} decimals={1} sub="log dimensionless jerk" stamp={stamp} />
        <Stat label="Tap rate" value={h.tap_rate_hz} unit="Hz" decimals={2} sub={ci} stamp={stamp} />
        <Stat label="Taps" value={h.tap_count} sub={h.tap_interval_cv !== null ? `rhythm CV ${fmt(h.tap_interval_cv * 100, 0)}%` : 'rhythm CV —'} stamp={stamp} />
        <Stat label="Tap size trend" value={h.tap_amplitude_trend_pct} unit="%/tap" decimals={1} sub="linear fit of opening size" stamp={stamp} />
      </div>
      <h4>Spectral power share · entropy {fmt(h.spectral_entropy, 2)}</h4>
      {Object.entries(h.band_fractions).map(([b, v]) => <Bar key={b} label={b} value={v} text={`${fmt(v * 100, 0)}%`} side={side} stamp={stamp} />)}
      <h4>PCA posture synergies · {h.pca_components_90} for 90% variance</h4>
      {h.pca_explained.slice(0, 4).map((v, i) => <Bar key={i} label={`PC${i + 1}`} value={v} text={`${fmt(v * 100, 0)}%`} side={side} stamp={stamp} />)}
      <h4>k-means pose states · {fmt(h.pose_states.transitions_per_s, 1)} changes/s</h4>
      <div className="chips">{h.pose_states.names.map((n, i) => <span key={n} className={`chip s${i}`}>{n} {fmt(h.pose_states.occupancy[i] * 100, 0)}%</span>)}</div>
    </div>
  );
}

function Bilateral({b, stamp}) {
  if (!b) return <p className="hint">Capture both hands (valid) to compare them.</p>;
  const names = {tap_rate_hz: 'Tap rate', peak_hz: 'Dominant freq', oscillation_rms_mm: 'Oscillation', smoothness_ldlj: 'Smoothness'};
  return (
    <>
      <div className="metrics three">
        <Stat label="Cross-correlation" value={b.correlation === null ? null : Math.abs(b.correlation)} decimals={2} sub={b.correlation === null ? 'needs overlapping samples' : `${b.correlation < 0 ? 'anti-phase' : 'in-phase'} at ${fmt(b.lag_ms, 0)} ms lag`} stamp={stamp} />
        <Stat label="Coherence 1–12 Hz" value={b.coherence} decimals={2} sub="0 independent · 1 locked" stamp={stamp} />
        <Stat label="Mean asymmetry" value={(() => { const v = Object.values(b.symmetry_pct).filter(x => x !== null); return v.length ? v.reduce((a, c) => a + c, 0) / v.length : null; })()} unit="%" decimals={0} sub="|L−R| ÷ mean" stamp={stamp} />
      </div>
      <h4>Left–right asymmetry index</h4>
      {Object.entries(b.symmetry_pct).map(([k, v]) => <Bar key={k} label={names[k]} value={v} max={100} text={v === null ? '—' : `${fmt(v, 0)}%`} stamp={stamp} />)}
    </>
  );
}

export default function Capture({go, index, next}) {
  const s = useEngine(), m = s.frame, a = s.analysis;
  const spectra = useCanvasLoop(canvas => drawSpectra(canvas, state.analysis, progress()));
  const ribbon = useCanvasLoop(canvas => drawPoseRibbon(canvas, state.analysis, progress()));
  const stamp = s.analysisAt, recording = m && m.recording, counts = (m && m.samples_by_hand) || {};
  const toggle = () => { if (recording) { send('stop'); send('analyze'); } else send('record'); };
  const visible = side => {
    const h = m && m.hands.find(x => x.handedness === side);
    // Bridge brief detector dropouts so the gauges don't flicker to "not in view".
    return h || (m && s.lastSeen[side] !== undefined && m.timestamp - s.lastSeen[side] < .5 ? s.lastHands[side] : null);
  };
  return (
    <div className="scene">
      <SceneTitle index={index} title="NeuroHand" tag="Capture · spectra · ML posture analytics" />
      <Panel wide>
        <div className="title"><span>Joint angles · both hands · live</span><span className="title-tools"><button onClick={resetRom}>Reset range of motion</button><FocusSwitch /></span></div>
        <p className="hint">Both hands, live. Interior angles in degrees (straight ≈ 180°) on a 0–180° rail; the shaded band is the range of motion seen this session.</p>
        <div id="angles" className="analytics-grid">
          {SIDES.map(side => {
            const h = visible(side);
            return (
              <div key={side} className={`hand-col ${side.toLowerCase()}`}>
                <h3>{side} hand {!h && <small>not in view</small>}{m && m.focus === side && <small> · focus</small>}</h3>
                {h ? Object.entries(h.angles).map(([k, v]) => <Gauge key={k} name={k} value={v} rom={s.rom[side][k]} side={side} />) : <p className="hint">Show your {side.toLowerCase()} hand.</p>}
              </div>
            );
          })}
        </div>
      </Panel>
      <Panel wide>
        <div className="title"><span>Raw landmarks of both hands</span><span id="samples">{SIDES.map(side => `${side[0]} ${counts[side] || 0}`).join(' · ')} samples · {s.fps.toFixed(0)} Hz{recording ? ' · recording' : ''}</span></div>
        <div className="controls">
          <div className="buttons">
            <button className={recording ? 'recording' : ''} disabled={!s.connected} onClick={toggle}>{recording ? 'Stop & analyze' : 'Start capture'}</button>
            <button disabled={!s.connected || !m || !m.samples} onClick={() => send('analyze')}>{recording ? 'Analyze so far' : 'Analyze'}</button>
            <button disabled={!s.connected || !m || !m.samples} onClick={() => send('export')}>Export JSON</button>
          </div>
          <p className="hint">Start, keep one or both hands in view for about 5–15 s (2 s minimum), then stop; the analysis runs straight away. Switching focus doesn't interrupt the capture. Exploratory signal measures, not a diagnosis.</p>
        </div>
        <div className="analytics-grid">
          {SIDES.map(side => <HandAnalytics key={side} side={side} h={a && a.hands ? a.hands[side] : null} stamp={stamp} />)}
        </div>
        <div className="grid two-even">
          <div><h4>Overlaid spectra</h4><canvas id="spectrum" ref={spectra} width="800" height="220" aria-label="Welch power spectra of both hands" /></div>
          <div><h4>Pose-state timeline (k-means on PCA space)</h4><canvas id="ribbon" ref={ribbon} width="800" height="110" aria-label="Pose state timeline per hand" />
            <h4>Both hands</h4><Bilateral b={a && a.bilateral} stamp={stamp} /></div>
        </div>
        {a && <details className="raw"><summary>Raw analysis data</summary><pre id="analysis">{JSON.stringify(a, (k, v) => (['frequencies', 'power', 'labels', 'tap_timestamps'].includes(k) ? undefined : v), 2)}</pre></details>}
      </Panel>
      <NextScene scene={next} go={go} />
    </div>
  );
}
