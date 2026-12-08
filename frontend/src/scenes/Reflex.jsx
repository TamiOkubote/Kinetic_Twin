import { useEffect } from 'react';
import { Panel, SceneTitle, NextScene, FocusSwitch } from '../components/ui.jsx';
import { Stat, fmt } from '../components/analytics.jsx';
import { drawReactionHistory, drawSpeed, drawTarget } from '../engine/render.js';
import { cancelTrial, startTrial, state, useCanvasLoop, useEngine } from '../engine/store.js';

const STATUS = {complete: 'Hit', timeout: 'Timed out', cancelled: 'Cancelled', invalid_tracking_gap: 'Tracking lost', invalid_hand_changed: 'Focus changed'};

function HandSummary({side, st, stamp}) {
  if (!st) return <div className={`hand-col ${side.toLowerCase()}`}><h3>{side} hand</h3><p className="hint">No completed trials yet.</p></div>;
  const trend = st.trend_ms_per_trial === null ? 'needs ≥3 trials' : `${st.trend_ms_per_trial < 0 ? 'faster' : 'slower'} ${fmt(Math.abs(st.trend_ms_per_trial), 0)} ms/trial (p=${fmt(st.trend_p, 2)})`;
  return (
    <div className={`hand-col ${side.toLowerCase()}`}>
      <h3>{side} hand <small>{st.n} hit{st.n === 1 ? '' : 's'}</small></h3>
      <div className="metrics">
        <Stat label="Median reaction" value={st.reaction_median} unit="ms" sub={`IQR ${fmt(st.reaction_iqr, 0)} ms`} stamp={stamp} />
        <Stat label="Mean ± SD" value={st.reaction_mean} unit="ms" sub={st.reaction_sd === null ? 'SD needs 2 trials' : `± ${fmt(st.reaction_sd, 0)} ms · CV ${fmt(st.reaction_cv * 100, 0)}%`} stamp={stamp} />
        <Stat label="95% bootstrap CI" value={st.reaction_ci ? st.reaction_ci[1] - st.reaction_ci[0] : null} unit="ms wide" sub={st.reaction_ci ? `${fmt(st.reaction_ci[0], 0)}–${fmt(st.reaction_ci[1], 0)} ms` : 'needs ≥3 trials'} stamp={stamp} />
        <Stat label="Movement" value={st.movement_mean} unit="ms" sub={`efficiency ${fmt(st.efficiency_mean * 100, 0)}%`} stamp={stamp} />
        <Stat label="Throughput" value={st.throughput_mean} unit="bit/s" decimals={2} sub={st.fitts ? `Fitts: MT = ${fmt(st.fitts.a_ms, 0)} + ${fmt(st.fitts.b_ms_per_bit, 0)}·ID (R² ${fmt(st.fitts.r2, 2)})` : 'Fitts fit needs ≥3 varied trials'} stamp={stamp} />
        <Stat label="Learning trend" value={st.trend_ms_per_trial === null ? null : Math.abs(st.trend_ms_per_trial)} unit="ms/trial" sub={`${trend}${st.outliers.length ? ` · outliers: #${st.outliers.join(', #')}` : ''}`} stamp={stamp} />
      </div>
    </div>
  );
}

export default function Reflex({go, index, next}) {
  const s = useEngine(), t = s.lastTrial, sum = s.trialSummary, stamp = s.trialAt;
  const ref = useCanvasLoop((canvas, time) => drawTarget(canvas, state, time));
  const speed = useCanvasLoop(canvas => drawSpeed(canvas, state.lastTrial, (performance.now() - state.trialAt) / 1600));
  const history = useCanvasLoop(canvas => drawReactionHistory(canvas, state.trialSummary, (performance.now() - state.trialAt) / 1800));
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
  const live = s.frame && s.frame.trial && s.frame.trial.status === 'active';
  const status = s.trialPending || s.awaitingTarget ? 'Hold still — target coming…' : live ? 'Go! Move to the target' : s.reaction.startsWith('{') ? (t ? `Last: ${STATUS[t.status] || t.status}` : 'Ready') : s.reaction;
  return (
    <div className="scene">
      <SceneTitle index={index} title="ReflexAI" tag="Spatial target · kinematics · session stats" />
      <div className="grid">
        <Panel>
          <canvas id="target" ref={ref} width="600" height="400" aria-label="Index fingertip reaction target and replay of the last trial's path" />
        </Panel>
        <Panel>
          <div className="title"><span>Playing hand</span><FocusSwitch /></div>
          <button id="trial" className="primary" disabled={!s.connected || s.trialPending} onClick={start}>Start reaction trial</button>
          <p className={`trial-status ${live ? 'go' : ''}`} aria-live="polite">{status}</p>
          <div className="metrics">
            <Stat label="Reaction" value={t && t.reaction_ms} unit="ms" stamp={stamp} />
            <Stat label="Movement" value={t && t.movement_ms} unit="ms" stamp={stamp} />
            <Stat label="Path efficiency" value={t && t.path_efficiency !== null ? t.path_efficiency * 100 : null} unit="%" stamp={stamp} />
            <Stat label="Peak speed" value={t && t.peak_speed} unit="u/s" decimals={2} sub={t && t.time_to_peak_ms !== undefined ? `${fmt(t.time_to_peak_ms, 0)} ms after onset` : ''} stamp={stamp} />
            <Stat label="Sub-movements" value={t && t.submovements} sub="speed peaks ≥20% of max" stamp={stamp} />
            <Stat label="Fitts ID" value={t && t.fitts_id_bits} unit="bits" decimals={2} sub={t && t.throughput_bits_s ? `${fmt(t.throughput_bits_s, 2)} bit/s` : ''} stamp={stamp} />
          </div>
          <canvas id="speed" ref={speed} width="600" height="120" aria-label="Fingertip speed profile of the last trial" />
          <p className="hint">Pick Left or Right: only that hand's index tip is shown, scored and traced. Hold it still, then move to the target. Software timing estimates; demo movement is synthetic and not a human result.</p>
        </Panel>
      </div>
      <Panel wide>
        <div className="title"><span>Session analytics</span><span>{sum ? `${sum.completed}/${sum.total} trials hit` : 'no trials yet'}</span></div>
        <canvas id="history" ref={history} width="1200" height="200" aria-label="Reaction time per trial" />
        <div className="analytics-grid">
          {['Left', 'Right'].map(side => <HandSummary key={side} side={side} st={sum && sum.hands[side]} stamp={stamp} />)}
        </div>
        <details className="raw"><summary>Raw trial data</summary><pre id="reaction">{t ? JSON.stringify({...t, trajectory: `${t.trajectory.length} points`, speed: undefined}, null, 2) : s.reaction}</pre></details>
      </Panel>
      <NextScene scene={next} go={go} />
    </div>
  );
}
