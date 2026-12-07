// Canvas renderers. Pure drawing helpers: every function takes the canvas/context it paints into.
export const COLORS = {Left: '#4fe3ff', Right: '#ffc72c'};
export const INK = '#0b1a52', PAPER = '#1a3a9c', LINE = '#e9eefb', AMBER = '#ff6a2b';
export const FONT = 'Graduate, "Arial Black", sans-serif';
const PALM = [0, 1, 5, 9, 13, 17];
const KNUCKLES = [[5, 9], [9, 13], [13, 17]];
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + .5) / 16);
export const HAND_EDGES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16], [0, 17], [17, 18], [18, 19], [19, 20]];

// ---------- geometry ----------
/** Open-hand template (same proportions as the server demo) animated by time only — never by camera input. */
export function idleHand(t, side) {
  const p = Array.from({length: 21}, () => [0, 0, 0]);
  [[1, -.055, .065], [5, -.035, .13], [9, 0, .145], [13, .03, .13], [17, .055, .105]].forEach(([b, x, h], f) => {
    for (let j = 0; j < 4; j++) {
      const curl = .5 + .5 * Math.sin(t * 1.3 + f * .6 + (side === 'Left' ? 1.4 : 0));
      p[b + j] = [x * (.7 + j * .1) * (side === 'Left' ? -1 : 1), -.035 - h * j / 3 * (1 - .18 * curl), .012 * curl * j];
    }
  });
  return p;
}
export const centroid = points => [0, 1, 2].map(k => points.reduce((sum, p) => sum + p[k], 0) / points.length);
export function centred(points) {
  const m = centroid(points);
  return points.map(p => [p[0] - m[0], p[1] - m[1], p[2] - m[2]]);
}
export const rotateY = (p, a) => [p[0] * Math.cos(a) + p[2] * Math.sin(a), p[1], -p[0] * Math.sin(a) + p[2] * Math.cos(a)];
const rotateX = (p, a) => [p[0], p[1] * Math.cos(a) - p[2] * Math.sin(a), p[1] * Math.sin(a) + p[2] * Math.cos(a)];

// ---------- halftone / dither ----------
const mask = document.createElement('canvas');
const maskCtx = mask.getContext('2d', {willReadFrequently: true});
const tile = document.createElement('canvas');
const tileCtx = tile.getContext('2d');

/** Rasterise hands (canvas-space 2D points) into a soft tone map, then print it in white as halftone dots or ordered dither. */
export function halftoneHands(ctx, hands, {cell, t, edges = HAND_EDGES, dither = false, thickness = .6}) {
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

/** Blueprint sheet: fine grid every `cell` px, heavier rule every 5 cells. `fill=false` keeps it transparent. */
export function dotPaper(ctx, cell = 14, alpha = .08, fill = true) {
  const {width: W, height: H} = ctx.canvas;
  if (fill) { ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H); } else ctx.clearRect(0, 0, W, H);
  [[cell, alpha * .9], [cell * 5, alpha * 2.4]].forEach(([step, a]) => {
    ctx.strokeStyle = `rgba(233,238,251,${a})`; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = .5; x < W; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = .5; y < H; y += step) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
  });
}

function scanline(ctx, t) {
  const {width: W, height: H} = ctx.canvas, y = (t * 90) % (H + 160) - 80;
  const g = ctx.createLinearGradient(0, y - 60, 0, y + 6);
  g.addColorStop(0, 'rgba(233,238,251,0)'); g.addColorStop(1, 'rgba(233,238,251,.09)');
  ctx.fillStyle = g; ctx.fillRect(0, y - 60, W, 66);
}

// ---------- hero ----------
/**
 * Opening hologram. Both hands are synthetic (`idleHand`) so a hand shown to the camera can never
 * distort them; only the pointer adds a gentle parallax tilt.
 */
export function heroHands(W, H, t, pointer = {x: 0, y: 0}, intro = 1) {
  const scale = H * .6 / .19, wide = W / H > 1.6;
  return ['Left', 'Right'].map((side, k) => {
    const cx = W * (wide ? (side === 'Left' ? .6 : .85) : (side === 'Left' ? .3 : .72));
    const a = Math.sin(t * .4 + k) * .45 + pointer.x * .5;
    const rise = (1 - intro) * H * (.5 + k * .15);
    return {
      pts: centred(idleHand(t, side)).map(p => {
        const r = rotateX(rotateY(p, a), pointer.y * .35);
        return [cx + r[0] * scale, H * .44 + r[1] * scale + rise];
      }),
      scale: scale * .022,
    };
  });
}
export function drawHero(canvas, t, pointer, intro) {
  const ctx = canvas.getContext('2d');
  dotPaper(ctx, 28, .1, false);
  halftoneHands(ctx, heroHands(canvas.width, canvas.height, t, pointer, intro), {cell: 9, t});
  scanline(ctx, t);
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
function drawFeed(ctx, s) {
  const {width: W, height: H} = ctx.canvas;
  const fresh = s.feed && s.feedStyle !== 'off' && performance.now() - s.feedAt < 1500;
  if (!fresh) {
    dotPaper(ctx, 16, .1);
    ctx.fillStyle = 'rgba(233,238,251,.6)'; ctx.font = `400 20px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(s.mode === 'camera' ? (s.feedStyle === 'off' ? 'Feed hidden — landmarks only' : 'Waiting for camera…') : 'Synthetic demo — no camera in demo mode', W / 2, H - 30);
    return;
  }
  if (s.feedStyle === 'raw') { ctx.drawImage(s.feed, 0, 0, W, H); return; }
  const cell = 9, cols = Math.ceil(W / cell), rows = Math.ceil(H / cell);
  mask.width = cols; mask.height = rows;
  maskCtx.drawImage(s.feed, 0, 0, cols, rows);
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
export function drawLive(canvas, s, t) {
  if (s.feed && s.feedStyle !== 'off') {
    const h = Math.round(1280 * s.feed.height / s.feed.width);
    if (canvas.width !== 1280 || canvas.height !== h) { canvas.width = 1280; canvas.height = h; }
  }
  const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height, edges = s.edges.length ? s.edges : HAND_EDGES;
  drawFeed(ctx, s);
  scanline(ctx, t);
  const frame = s.frame, hands = frame && frame.hands ? frame.hands : [];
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
/**
 * Each hand rotates about its own centroid and sits in its own fixed column (Left at 27 %, Right at
 * 73 % of the width), so the two twins never overlap whatever the camera positions or view angle.
 */
export function twinLayout(W, H, hands) {
  const two = hands.length > 1;
  const scale = Math.min(H * .62 / .19, W * (two ? .34 : .6) / .19);
  const columns = Object.fromEntries(hands.map(h => [h.handedness, two ? (h.handedness === 'Left' ? .27 : .73) : .5]));
  return {scale, columns};
}
export function drawTwin(canvas, s, t, rotation) {
  const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height, edges = s.edges.length ? s.edges : HAND_EDGES;
  dotPaper(ctx, 18, .09);
  const hands = s.frame && s.frame.hands ? s.frame.hands : [];
  const {scale, columns} = twinLayout(W, H, hands);
  const a = rotation * Math.PI / 180;
  const projector = h => {
    const m = centroid(h.skeleton), cx = W * columns[h.handedness];
    return p => { const r = rotateY([p[0] - m[0], p[1] - m[1], p[2] - m[2]], a); return [cx + r[0] * scale, H * .5 + r[1] * scale]; };
  };
  if (hands.length > 1) {
    ctx.strokeStyle = 'rgba(233,238,251,.25)'; ctx.setLineDash([4, 8]); ctx.beginPath();
    ctx.moveTo(W / 2, 24); ctx.lineTo(W / 2, H - 24); ctx.stroke(); ctx.setLineDash([]);
  }
  halftoneHands(ctx, hands.map(h => ({pts: h.skeleton.map(projector(h)), scale: scale * .02})), {cell: 3, t, edges, dither: true});
  hands.forEach(h => {
    const color = COLORS[h.handedness] || INK, project = projector(h);
    const draw = (pts, dashed) => {
      const q = pts.map(project);
      ctx.setLineDash(dashed ? [6, 6] : []);
      ctx.strokeStyle = dashed ? color : INK; ctx.lineWidth = dashed ? 2 : 1.5;
      ctx.beginPath(); edges.forEach(([i, j]) => { ctx.moveTo(...q[i]); ctx.lineTo(...q[j]); }); ctx.stroke();
      if (!dashed) { ctx.fillStyle = INK; q.forEach(p => { ctx.beginPath(); ctx.arc(...p, 3, 0, 6.2832); ctx.fill(); }); }
    };
    draw(h.ghost, true); draw(h.skeleton, false);
    ctx.setLineDash([]);
    const label = project(h.skeleton[0]);
    chip(ctx, h.handedness.toUpperCase(), label[0] - 40, Math.min(H - 40, label[1] + 8), color, 16);
  });
  if (!hands.length) {
    ctx.fillStyle = 'rgba(233,238,251,.6)'; ctx.font = `400 20px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('No hands in view', W / 2, H / 2);
  }
}

// ---------- reflex target ----------
export function drawTarget(canvas, s, t) {
  const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  dotPaper(ctx, 12, .1);
  if (s.target) {
    const [tx, ty] = [s.target[0] * W, s.target[1] * H];
    ctx.fillStyle = AMBER; ctx.beginPath();
    const cell = 6, RX = .045 * W, RY = .045 * H;  // same normalized radius as the server's hit test
    for (let y = -RY; y <= RY; y += cell) for (let x = -RX; x <= RX; x += cell) {
      const d = Math.hypot(x / RX, y / RY); if (d > 1) continue;
      const r = cell * .55 * (1 - d * .55);
      ctx.moveTo(tx + x + r, ty + y); ctx.arc(tx + x, ty + y, r, 0, 6.2832);
    }
    ctx.fill();
    const pulse = (t * 1.6) % 1;
    ctx.strokeStyle = `rgba(255,106,43,${1 - pulse})`; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(tx, ty, RX * (1 + pulse), RY * (1 + pulse), 0, 0, 6.2832); ctx.stroke();
  }
  const frame = s.frame;
  (frame && frame.hands ? frame.hands : []).forEach(h => {
    const focus = h.handedness === frame.focus;
    ctx.fillStyle = focus ? COLORS[h.handedness] : 'rgba(233,238,251,.35)';
    ctx.strokeStyle = INK; ctx.lineWidth = focus ? 2 : 0;
    ctx.beginPath(); ctx.arc(h.image[8][0] * W, h.image[8][1] * H, focus ? 8 : 5, 0, 6.2832); ctx.fill();
    if (focus) ctx.stroke();
  });
}

// ---------- spectrum ----------
export function drawSpectrum(canvas, m) {
  const ctx = canvas.getContext('2d');
  dotPaper(ctx, 10, .08);
  if (!m || !m.valid) return;
  const max = Math.max(...m.power, 1e-20);
  ctx.strokeStyle = COLORS.Right; ctx.lineWidth = 2; ctx.beginPath();
  m.power.forEach((v, i) => { const x = i / (m.power.length - 1) * canvas.width, y = canvas.height - 25 - v / max * (canvas.height - 45); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.stroke();
  ctx.fillStyle = LINE; ctx.font = `400 11px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(`0 Hz                     Welch PSD · ${m.hand || ''} hand                     ${m.frequencies.at(-1).toFixed(1)} Hz`, 10, canvas.height - 8);
}
