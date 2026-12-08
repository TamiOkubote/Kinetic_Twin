// One WebSocket session shared by every scene. Canvases read `state` directly each animation frame;
// React components subscribe to a throttled version counter for text/UI updates.
import { useEffect, useRef, useSyncExternalStore } from 'react';

export const state = {
  edges: [], target: null, frame: null, mode: 'demo', feed: null, feedAt: 0, fps: 0,
  feedStyle: localStorage.getItem('kt-feed') || 'raw', status: 'Connecting…', connected: false, fatal: false,
  analysis: null, reaction: 'Ready for a trial', trialPending: false, awaitingTarget: false, targetVisible: false, lastHands: {},
  analysisAt: 0, lastTrial: null, trialSummary: null, trialAt: 0, rom: {Left: {}, Right: {}}, lastSeen: {},
  trail: [], trailHold: false,
};
const TRAIL_TAIL_S = .6;

let socket = null, version = 0, queued = false, decoding = false, lastStamp = null, trialTimer = null;
const listeners = new Set();
function emit() {
  if (queued) return;
  queued = true;
  setTimeout(() => { queued = false; version++; listeners.forEach(l => l()); }, 100);
}
const subscribe = l => { listeners.add(l); return () => listeners.delete(l); };
export function useEngine() {
  useSyncExternalStore(subscribe, () => version);
  return state;
}

export function send(command, extra = {}) {
  if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({command, ...extra}));
}
export function setFeed(style) {
  state.feedStyle = style;
  localStorage.setItem('kt-feed', style);
  send('preview', {enabled: style !== 'off'});
  if (style === 'off') state.feed = null;
  emit();
}
export function startTrial() {
  state.target = null;
  state.trialPending = true;
  state.reaction = 'Hold still — target coming…';
  emit();
  trialTimer = setTimeout(() => {
    state.trialPending = false;
    if (state.targetVisible) {
      // Frames already in flight still carry the previous result; hold the status until the target arrives.
      state.awaitingTarget = true;
      send('trial');
      trialTimer = setTimeout(() => { state.awaitingTarget = false; emit(); }, 1500);
    }
    else state.reaction = 'Trial cancelled: keep the target area fully on screen';
    emit();
  }, 1000 + Math.random() * 2000);
}
export function resetRom() { state.rom = {Left: {}, Right: {}}; emit(); }
function clearTrail(hold) { state.trail = []; state.trailHold = hold; }
export function cancelTrial() {
  const active = state.trialPending || state.awaitingTarget || state.target;
  clearTimeout(trialTimer);
  send('cancel');
  if (!active) return;
  state.trialPending = state.awaitingTarget = false;
  state.target = null;
  clearTrail(false);
  state.reaction = 'Trial cancelled — scene changed';
  emit();
}

function onFrame(m) {
  state.frame = m;
  if (m.fps) state.fps = m.fps;
  else if (lastStamp !== null && m.timestamp > lastStamp) {
    const current = 1 / (m.timestamp - lastStamp);
    state.fps = state.fps ? .9 * state.fps + .1 * current : current;
  }
  lastStamp = m.timestamp;
  // Glowing ReflexAI trail of the playing (focus) hand's index tip; `null` marks a tracking break.
  const tip = m.hands.find(h => h.handedness === m.focus);
  if (state.trail.length && state.trail.at(-1) && state.trail.at(-1).hand !== m.focus) clearTrail(state.trailHold);
  if (tip) state.trail.push({x: tip.image[8][0], y: tip.image[8][1], t: m.timestamp, hand: m.focus});
  else if (state.trail.length && state.trail.at(-1)) state.trail.push(null);
  if (!state.trailHold) {
    const first = state.trail.findIndex(p => p && p.t >= m.timestamp - TRAIL_TAIL_S);
    state.trail = first < 0 ? [] : state.trail.slice(first);
  } else if (state.trail.length > 900) state.trail = state.trail.slice(-900);
  m.hands.forEach(h => {
    state.lastHands[h.handedness] = h;
    state.lastSeen[h.handedness] = m.timestamp;
    const rom = state.rom[h.handedness];
    if (rom) Object.entries(h.angles || {}).forEach(([k, v]) => {
      if (v === null) return;
      const r = rom[k];
      rom[k] = r ? [Math.min(r[0], v), Math.max(r[1], v)] : [v, v];
    });
  });
  if (!state.fatal) {
    const names = m.hands.map(h => h.handedness).join(' + ');
    state.status = m.missing ? 'Tracking lost — show one or two hands' : `${m.source.toUpperCase()} · ${names} · ${state.fps.toFixed(0)} FPS`;
  }
  if (m.trial && !state.trialPending && !state.awaitingTarget) {
    state.reaction = JSON.stringify(m.trial, null, 2);
    if (m.trial.status !== 'active') { state.target = null; if (state.trailHold) clearTrail(false); }
  }
  emit();
}

export function connect() {
  if (socket) return;
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  socket.binaryType = 'blob';
  socket.onopen = () => { state.connected = true; setFeed(state.feedStyle); };
  socket.onclose = () => {
    state.connected = false;
    if (!state.fatal) state.status = 'Disconnected — refresh to reconnect';
    clearTimeout(trialTimer);
    state.awaitingTarget = false;
    emit();
  };
  socket.onerror = () => { state.status = 'Connection error'; emit(); };
  socket.onmessage = e => {
    if (e.data instanceof Blob) {
      if (decoding) return;
      decoding = true;
      createImageBitmap(e.data).then(bitmap => {
        if (state.feed && state.feed.close) state.feed.close();
        state.feed = bitmap; state.feedAt = performance.now();
      }).catch(() => {}).finally(() => { decoding = false; });
      return;
    }
    const m = JSON.parse(e.data);
    if (m.error) { state.fatal = true; state.status = m.error; emit(); return; }
    if (m.type === 'hello') { state.edges = m.edges; state.mode = m.mode; emit(); }
    if (m.type === 'trial_rejected') {
      clearTimeout(trialTimer);
      state.trialPending = state.awaitingTarget = false;
      state.target = null; clearTrail(false);
      state.reaction = m.reason; emit();
    }
    if (m.type === 'target') {
      state.target = m.target;
      clearTrail(true);
      state.awaitingTarget = false;
      clearTimeout(trialTimer);
      // The Reflex scene paints every animation frame; confirm only after the target has been painted on screen.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (state.targetVisible && document.visibilityState === 'visible') send('displayed', {id: m.id});
        else { state.target = null; state.reaction = 'Trial not started: the target area was not fully on screen'; emit(); }
      }));
    }
    if (m.type === 'frame') onFrame(m);
    if (m.type === 'analysis') { state.analysis = m; state.analysisAt = performance.now(); emit(); }
    if (m.type === 'trial_summary') {
      state.lastTrial = m.result; state.trialSummary = m.summary; state.trialAt = performance.now();
      state.target = null; clearTrail(false); emit();
    }
    if (m.type === 'export') {
      const url = URL.createObjectURL(new Blob([JSON.stringify(m, null, 2)], {type: 'application/json'})), a = document.createElement('a');
      a.href = url; a.download = 'kinetic-twin-landmarks.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };
}

/** Repaint a canvas every animation frame while mounted. `draw(canvas, t)` reads the latest state. */
export function useCanvasLoop(draw) {
  const ref = useRef(null), drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => {
    let id;
    const tick = now => { if (ref.current) drawRef.current(ref.current, now / 1000); id = requestAnimationFrame(tick); };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, []);
  return ref;
}
