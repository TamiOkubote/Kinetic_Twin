const $ = id => document.getElementById(id);
const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
socket.binaryType = 'blob';

const COLORS = {Left: '#4fe3ff', Right: '#ffc72c'};
const INK = '#0b1a52', PAPER = '#1a3a9c', LINE = '#e9eefb', AMBER = '#ff6a2b';
const FONT = 'Graduate, "Arial Black", sans-serif';
const PALM = [0, 1, 5, 9, 13, 17];
const KNUCKLES = [[5, 9], [9, 13], [13, 17]];
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + .5) / 16);

let edges = [], target = null, trialTimer = null, frame = null, mode = 'demo';
let feed = null, feedAt = 0, decoding = false, fps = 0, lastStamp = null;
let feedStyle = localStorage.getItem('kt-feed') || 'raw';
const lastHands = {};

const send = (command, extra = {}) => {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({command, ...extra}));
};

// ---------- controls ----------
document.querySelectorAll('[data-command]').forEach(b => b.onclick = () => send(b.dataset.command));
document.querySelectorAll('[data-focus]').forEach(b => b.onclick = () => send('focus', {hand: b.dataset.focus}));
document.querySelectorAll('[data-feed]').forEach(b => b.onclick = () => setFeed(b.dataset.feed));
function setFeed(style) {
  feedStyle = style;
  localStorage.setItem('kt-feed', style);
  document.querySelectorAll('[data-feed]').forEach(b => b.setAttribute('aria-pressed', b.dataset.feed === style));
  send('preview', {enabled: style !== 'off'});
  if (style === 'off') feed = null;
}
$('trial').onclick = () => {
  target = null;
  $('trial').disabled = true;
  $('reaction').textContent = 'Hold still. Wait for the target…';
  trialTimer = setTimeout(() => { send('trial'); $('trial').disabled = false; }, 1000 + Math.random() * 2000);
};
$('rotation').oninput = () => drawTwin(performance.now() / 1000);
socket.onopen = () => setFeed(feedStyle);
let fatal = false;
socket.onclose = () => {
  if (!fatal) $('status').textContent = 'Disconnected — refresh to reconnect';
  clearTimeout(trialTimer);
  document.querySelectorAll('button').forEach(b => b.disabled = true);
};
socket.onerror = () => { $('status').textContent = 'Connection error'; };

// ---------- geometry helpers ----------
function idleHand(t, side) {
  // Static open-hand template (same proportions as the server demo) used before any hand is seen.
  const p = Array.from({length: 21}, () => [0, 0, 0]);
  [[1, -.055, .065], [5, -.035, .13], [9, 0, .145], [13, .03, .13], [17, .055, .105]].forEach(([b, x, h], f) => {
    for (let j = 0; j < 4; j++) {
      const curl = .5 + .5 * Math.sin(t * 1.3 + f * .6 + (side === 'Left' ? 1.4 : 0));
      p[b + j] = [x * (.7 + j * .1) * (side === 'Left' ? -1 : 1), -.035 - h * j / 3 * (1 - .18 * curl), .012 * curl * j];
    }
  });
  return p;
}
function centred(points) {
  const m = [0, 1, 2].map(k => points.reduce((sum, p) => sum + p[k], 0) / points.length);
  return points.map(p => [p[0] - m[0], p[1] - m[1], p[2] - m[2]]);
}
function rotateY(p, a) { return [p[0] * Math.cos(a) + p[2] * Math.sin(a), p[1], -p[0] * Math.sin(a) + p[2] * Math.cos(a)]; }

// ---------- halftone renderer ----------
const mask = document.createElement('canvas');
const maskCtx = mask.getContext('2d', {willReadFrequently: true});

const tile = document.createElement('canvas');
const tileCtx = tile.getContext('2d');

/** Rasterise hands (canvas-space 2D points) into a soft tone map, then print it in white as halftone dots or ordered dither. */
function halftoneHands(ctx, hands, {cell, t, dither = false, thickness = .6}) {
  const W = ctx.canvas.width, H = ctx.canvas.height, cols = Math.ceil(W / cell), rows = Math.ceil(H / cell);
  mask.width = cols; mask.height = rows;
  maskCtx.clearRect(0, 0, cols, rows);
  maskCtx.fillStyle = maskCtx.strokeStyle = '#fff';
  maskCtx.lineCap = maskCtx.lineJoin = 'round';
  hands.forEach(({pts, scale}) => {
    const q = pts.map(p => [p[0] / cell, p[1] / cell]);
    const w = scale * thickness / cell;
    maskCtx.filter = `blur(${Math.max(.5, w * .3)}px)`;
    maskCtx.globalAlpha = .72;
    maskCtx.beginPath();
    PALM.forEach((i, k) => k ? maskCtx.lineTo(...q[i]) : maskCtx.moveTo(...q[i]));
    maskCtx.closePath(); maskCtx.fill();
    maskCtx.globalAlpha = 1;
    maskCtx.lineWidth = w * 1.4; maskCtx.stroke();
    edges.forEach(([a, b]) => {
      maskCtx.lineWidth = w * (b % 4 === 0 ? .8 : 1);
      maskCtx.beginPath(); maskCtx.moveTo(...q[a]); maskCtx.lineTo(...q[b]); maskCtx.stroke();
    });
  });
  maskCtx.filter = 'none';
  const data = maskCtx.getImageData(0, 0, cols, rows).data;
  const tone = (x, y, cx, cy) => {
    const a = data[(y * cols + x) * 4 + 3] / 255;
    return a < .04 ? 0 : a * (.68 + .32 * Math.sin((cx * .6 - cy) * .012 - t * 1.4)) * (1 - .25 * cy / H);
  };
  if (dither) {
    tile.width = cols; tile.height = rows;
    const out = tileCtx.createImageData(cols, rows), px = out.data;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (tone(x, y, x * cell, y * cell) <= BAYER[(y & 3) * 4 + (x & 3)]) continue;
      const i = (y * cols + x) * 4;
      px[i] = 233; px[i + 1] = 238; px[i + 2] = 251; px[i + 3] = 255;
    }
    tileCtx.putImageData(out, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tile, 0, 0, cols * cell, rows * cell);
    ctx.imageSmoothingEnabled = true;
    return;
  }
  ctx.fillStyle = LINE; ctx.beginPath();
  for (let y = 0; y < rows; y++) {
    const glitch = Math.sin(y * .9 + t * 7) > .985 ? cell * .6 : 0;
    for (let x = 0; x < cols; x++) {
      const cx = x * cell + cell / 2 + glitch, cy = y * cell + cell / 2;
      const r = cell * .58 * Math.sqrt(tone(x, y, cx, cy));
      if (r < .35) continue;
      ctx.moveTo(cx + r, cy); ctx.arc(cx, cy, r, 0, 6.2832);
    }
  }
  ctx.fill();
}

/** Blueprint sheet: fine grid every `cell` px, heavier rule every 5 cells. */
function dotPaper(ctx, cell = 14, alpha = .08) {
  const {width: W, height: H} = ctx.canvas;
  ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
  [[cell, alpha * .9], [cell * 5, alpha * 2.4]].forEach(([step, a]) => {
    ctx.strokeStyle = `rgba(233,238,251,${a})`; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = .5; x < W; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = .5; y < H; y += step) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
  });
}

// ---------- hero: white halftone hands ----------
function heroHands(t) {
  const c = $('hero'), W = c.width, H = c.height, scale = H * .6 / .19, half = .11 * scale;
  const hands = (frame && frame.hands && frame.hands.length) ? frame.hands : null;
  return ['Left', 'Right'].map(side => {
    const hand = hands ? hands.find(h => h.handedness === side) : null;
    if (hands && !hand) return null;
    const world = hand ? hand.skeleton : idleHand(t, side);
    const drift = hand ? (hand.image[0][0] - (side === 'Left' ? .3 : .7)) * W * .25 : 0;
    const cx = Math.max(W * .5 + half, Math.min(W - half, W * (side === 'Left' ? .64 : .85) + drift)), a = Math.sin(t * .4 + (side === 'Left' ? 0 : 1)) * .45;
    return {pts: centred(world).map(p => { const r = rotateY(p, a); return [cx + r[0] * scale, H * .44 + r[1] * scale]; }), scale: scale * .022};
  }).filter(Boolean);
}
function drawHero(t) {
  const c = $('hero'), ctx = c.getContext('2d');
  dotPaper(ctx, 28, .1);
  halftoneHands(ctx, heroHands(t), {cell: 9, t});
}

// ---------- live camera overlay ----------
function chip(ctx, text, x, y, color, size = 22) {
  ctx.font = `400 ${size}px ${FONT}`;
  const w = ctx.measureText(text).width + size * 1.1, h = size * 1.7;
  x = Math.max(0, Math.min(x, ctx.canvas.width - w)); y = Math.max(0, Math.min(y, ctx.canvas.height - h));
  ctx.fillStyle = 'rgba(11,26,82,.88)'; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = color; ctx.fillRect(x, y, 4, h);
  ctx.fillStyle = LINE; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(text, x + size * .6, y + h / 2 + 1);
}
function drawFeed(ctx) {
  const {width: W, height: H} = ctx.canvas;
  const fresh = feed && feedStyle !== 'off' && performance.now() - feedAt < 1500;
  if (!fresh) {
    dotPaper(ctx, 16, .1);
    ctx.fillStyle = 'rgba(233,238,251,.6)'; ctx.font = `400 20px ${FONT}`; ctx.textAlign = 'center';
    ctx.fillText(mode === 'camera' ? (feedStyle === 'off' ? 'Feed hidden — landmarks only' : 'Waiting for camera…') : 'Synthetic demo — no camera in demo mode', W / 2, H - 30);
    return;
  }
  if (feedStyle === 'raw') { ctx.drawImage(feed, 0, 0, W, H); return; }
  const cell = 9, cols = Math.ceil(W / cell), rows = Math.ceil(H / cell);
  mask.width = cols; mask.height = rows;
  maskCtx.drawImage(feed, 0, 0, cols, rows);
  const d = maskCtx.getImageData(0, 0, cols, rows).data, lum = new Float32Array(cols * rows);
  let lo = 255, hi = 0;
  for (let i = 0; i < lum.length; i++) {
    lum[i] = .3 * d[i * 4] + .59 * d[i * 4 + 1] + .11 * d[i * 4 + 2];
    lo = Math.min(lo, lum[i]); hi = Math.max(hi, lum[i]);
  }
  const range = Math.max(40, hi - lo);
  ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = LINE; ctx.beginPath();
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const light = Math.min(1, (lum[y * cols + x] - lo) / range);
    const r = cell * .56 * Math.sqrt(light);
    if (r < .4) continue;
    const cx = x * cell + cell / 2, cy = y * cell + cell / 2;
    ctx.moveTo(cx + r, cy); ctx.arc(cx, cy, r, 0, 6.2832);
  }
  ctx.fill();
}
function drawLive() {
  const c = $('live-canvas'), ctx = c.getContext('2d'), W = c.width, H = c.height;
  drawFeed(ctx);
  const hands = frame && frame.hands ? frame.hands : [];
  chip(ctx, `HAND TRACKING  /  ${String(hands.length).padStart(2, '0')} HANDS  /  ${(frame ? frame.source : mode).toUpperCase()}`, 20, 20, INK, 20);
  chip(ctx, `${fps.toFixed(1).padStart(4, '0')} FPS`, W - 160, 20, INK, 20);
  hands.forEach(hand => {
    const color = COLORS[hand.handedness] || INK;
    const xy = hand.image.map(p => [p[0] * W, p[1] * H]);
    const xs = xy.map(p => p[0]), ys = xy.map(p => p[1]);
    const lo = [Math.max(3, Math.min(...xs) - 26), Math.max(3, Math.min(...ys) - 26)];
    const hi = [Math.min(W - 3, Math.max(...xs) + 26), Math.min(H - 3, Math.max(...ys) + 26)];
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.strokeRect(lo[0], lo[1], hi[0] - lo[0], hi[1] - lo[1]);
    ctx.lineWidth = 5;
    [[lo[0], lo[1], 1, 1], [hi[0], lo[1], -1, 1], [lo[0], hi[1], 1, -1], [hi[0], hi[1], -1, -1]].forEach(([x, y, dx, dy]) => {
      ctx.beginPath(); ctx.moveTo(x + dx * 24, y); ctx.lineTo(x, y); ctx.lineTo(x, y + dy * 24); ctx.stroke();
    });
    [[INK, 9], [color, 4]].forEach(([stroke, width]) => {
      ctx.strokeStyle = stroke; ctx.lineWidth = width;
      ctx.beginPath(); [...edges, ...KNUCKLES].forEach(([a, b]) => { ctx.moveTo(...xy[a]); ctx.lineTo(...xy[b]); }); ctx.stroke();
    });
    xy.forEach((p, i) => {
      const r = i % 4 === 0 && i ? 8 : 6;
      ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(...p, r + 2, 0, 6.2832); ctx.fill();
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(...p, r, 0, 6.2832); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(...p, 2, 0, 6.2832); ctx.fill();
    });
    const state = hand.calibrated ? 'locked' : `calibrating ${hand.calibration_frames}/30`;
    const focus = frame.focus === hand.handedness ? '  ·  focus' : '';
    chip(ctx, `${hand.handedness.toUpperCase()}  /  ${state}${focus}`, lo[0], lo[1] >= 70 ? lo[1] - 54 : hi[1] + 10, color);
  });
}

// ---------- twin projection ----------
function drawTwin(t) {
  const c = $('twin-canvas'), ctx = c.getContext('2d'), W = c.width, H = c.height;
  const a = +$('rotation').value * Math.PI / 180, scale = H * .62 / .19;
  dotPaper(ctx, 18, .09);
  const hands = frame && frame.hands ? frame.hands : [];
  const offset = Object.fromEntries(hands.map(h => {
    const m = [0, 1, 2].map(k => h.skeleton.reduce((sum, p) => sum + p[k], 0) / 21);
    const side = hands.length > 1 ? (h.handedness === 'Left' ? -.11 : .11) : 0;
    return [h.handedness, [side - m[0], -m[1], -m[2]]];
  }));
  const project = (p, side) => {
    const o = offset[side], r = rotateY([p[0] + o[0], p[1] + o[1], p[2] + o[2]], a);
    return [W / 2 + r[0] * scale, H * .52 + r[1] * scale];
  };
  halftoneHands(ctx, hands.map(h => ({pts: h.skeleton.map(p => project(p, h.handedness)), scale: scale * .02})), {cell: 3, t, dither: true});
  hands.forEach(h => {
    const color = COLORS[h.handedness] || INK;
    const draw = (pts, dashed) => {
      const q = pts.map(p => project(p, h.handedness));
      ctx.setLineDash(dashed ? [6, 6] : []);
      ctx.strokeStyle = dashed ? color : INK; ctx.lineWidth = dashed ? 2 : 1.5;
      ctx.beginPath(); edges.forEach(([i, j]) => { ctx.moveTo(...q[i]); ctx.lineTo(...q[j]); }); ctx.stroke();
      if (!dashed) { ctx.fillStyle = INK; q.forEach(p => { ctx.beginPath(); ctx.arc(...p, 3, 0, 6.2832); ctx.fill(); }); }
    };
    draw(h.ghost, true); draw(h.skeleton, false);
    ctx.setLineDash([]);
    const label = project(h.skeleton[0], h.handedness);
    chip(ctx, h.handedness.toUpperCase(), label[0] - 40, Math.min(H - 40, label[1] + 8), color, 16);
  });
}

// ---------- reflex target ----------
function drawTarget() {
  const c = $('target'), ctx = c.getContext('2d'), W = c.width, H = c.height;
  dotPaper(ctx, 12, .1);
  if (target) {
    ctx.fillStyle = AMBER; ctx.beginPath();
    const cell = 6, RX = .045 * W, RY = .045 * H;  // same normalized radius as the server's hit test
    for (let y = -RY; y <= RY; y += cell) for (let x = -RX; x <= RX; x += cell) {
      const d = Math.hypot(x / RX, y / RY); if (d > 1) continue;
      const r = cell * .55 * (1 - d * .55);
      ctx.moveTo(target[0] * W + x + r, target[1] * H + y); ctx.arc(target[0] * W + x, target[1] * H + y, r, 0, 6.2832);
    }
    ctx.fill();
  }
  (frame && frame.hands ? frame.hands : []).forEach(h => {
    const focus = h.handedness === frame.focus;
    ctx.fillStyle = focus ? COLORS[h.handedness] : 'rgba(233,238,251,.35)';
    ctx.strokeStyle = INK; ctx.lineWidth = focus ? 2 : 0;
    ctx.beginPath(); ctx.arc(h.image[8][0] * W, h.image[8][1] * H, focus ? 8 : 5, 0, 6.2832); ctx.fill();
    if (focus) ctx.stroke();
  });
}

// ---------- animation loop ----------
function loop(now) {
  const t = now / 1000;
  drawHero(t); drawLive(); drawTwin(t); drawTarget();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------- messages ----------
function onFrame(m) {
  frame = m;
  if (lastStamp !== null && m.timestamp > lastStamp) {
    const current = 1 / (m.timestamp - lastStamp);
    fps = fps ? .9 * fps + .1 * current : current;
  }
  lastStamp = m.timestamp;
  m.hands.forEach(h => lastHands[h.handedness] = h);
  document.querySelectorAll('[data-focus]').forEach(b => b.setAttribute('aria-pressed', b.dataset.focus === m.focus));
  const names = m.hands.map(h => h.handedness).join(' + ');
  $('status').textContent = m.missing ? 'Tracking lost — show one or two hands' : `${m.source.toUpperCase()} · ${names}`;
  $('hero-mode').textContent = m.missing ? 'No hands in view — idle hologram' : `${m.hands.length} hand${m.hands.length > 1 ? 's' : ''} live · ${m.source}`;
  $('calibration').textContent = ['Left', 'Right'].map(side => {
    const h = lastHands[side];
    return `${side[0]} ${!h ? '—' : h.calibrated ? 'locked' : `${h.calibration_frames}/30`}`;
  }).join(' · ');
  $('samples').textContent = `${m.samples} samples${m.recording ? ' · recording' : ''}`;
  const focus = m.hands.find(h => h.handedness === m.focus);
  $('angles-hand').textContent = m.focus ? `${m.focus} hand${focus ? '' : ' · not in view'}` : '—';
  if (focus) {
    $('angles').replaceChildren(...Object.entries(focus.angles).map(([k, v]) => {
      const el = document.createElement('div'); el.className = 'angle'; el.textContent = k.replace('_', ' ');
      const n = document.createElement('strong'); n.textContent = v === null ? '—' : `${v.toFixed(1)}°`;
      el.append(n); return el;
    }));
  }
  if (m.trial) {
    $('reaction').textContent = JSON.stringify(m.trial, null, 2);
    if (m.trial.status !== 'active') target = null;
  }
}
function onAnalysis(m) {
  $('analysis').textContent = JSON.stringify(Object.fromEntries(Object.entries(m).filter(([k]) => !['frequencies', 'power', 'tap_timestamps', 'type'].includes(k))), null, 2);
  const c = $('spectrum'), ctx = c.getContext('2d');
  dotPaper(ctx, 10, .08);
  if (!m.valid) return;
  const max = Math.max(...m.power, 1e-20);
  ctx.strokeStyle = COLORS.Right; ctx.lineWidth = 2; ctx.beginPath();
  m.power.forEach((v, i) => { const x = i / (m.power.length - 1) * c.width, y = c.height - 25 - v / max * (c.height - 45); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.stroke();
  ctx.fillStyle = LINE; ctx.font = `400 11px ${FONT}`; ctx.textAlign = 'left';
  ctx.fillText(`0 Hz                     Welch PSD · ${m.hand || ''} hand                     ${m.frequencies.at(-1).toFixed(1)} Hz`, 10, c.height - 8);
}
socket.onmessage = e => {
  if (e.data instanceof Blob) {
    if (decoding) return;
    decoding = true;
    createImageBitmap(e.data).then(bitmap => {
      const c = $('live-canvas'), h = Math.round(1280 * bitmap.height / bitmap.width);
      if (c.width !== 1280 || c.height !== h) { c.width = 1280; c.height = h; }
      if (feed && feed.close) feed.close();
      feed = bitmap; feedAt = performance.now();
    }).catch(() => {}).finally(() => { decoding = false; });
    return;
  }
  const m = JSON.parse(e.data);
  if (m.error) { fatal = true; $('status').textContent = m.error; return; }
  if (m.type === 'hello') { edges = m.edges; mode = m.mode; }
  if (m.type === 'target') { target = m.target; drawTarget(); requestAnimationFrame(() => requestAnimationFrame(() => send('displayed', {id: m.id}))); }
  if (m.type === 'frame') onFrame(m);
  if (m.type === 'analysis') onAnalysis(m);
  if (m.type === 'export') {
    const url = URL.createObjectURL(new Blob([JSON.stringify(m, null, 2)], {type: 'application/json'})), a = document.createElement('a');
    a.href = url; a.download = 'kinetic-twin-landmarks.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
};
