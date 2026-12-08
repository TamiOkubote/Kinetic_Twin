"""Raw-data analytics with explicit sampling-quality rejection."""
import numpy as np
from scipy.signal import butter, coherence, filtfilt, find_peaks, welch
from scipy.integrate import trapezoid
from scipy.stats import linregress

BANDS = {"1-4 Hz": (1, 4), "4-8 Hz": (4, 8), "8-12 Hz": (8, 12)}
FITTS_WIDTH = .09  # target diameter in normalized image units (hit radius .045)


MIN_SAMPLES, MIN_SECONDS, MIN_RATE_HZ = 40, 2., 8.


def analyze(rows):
    """Exploratory measures for one hand. Only data too short or too sparse to analyse is rejected;
    imperfect captures (slow camera, short dropouts, jitter) are analysed and flagged in `warnings`."""
    rows = [r for r in rows if r.get("world") is not None and np.isfinite(r["timestamp"])
            and np.isfinite(np.asarray(r["world"], float)).all()]
    rows.sort(key=lambda r: r["timestamp"])
    rows = [r for i, r in enumerate(rows) if i == 0 or r["timestamp"] > rows[i-1]["timestamp"]]
    if len(rows) < MIN_SAMPLES:
        return {"valid": False, "samples": len(rows),
                "issues": [f"Only {len(rows)} samples of this hand; keep it in view for a few seconds"]}
    t = np.array([r["timestamp"] for r in rows])
    p = np.array([r["world"] for r in rows], float)
    dt = np.diff(t)
    fs = float(1/np.median(dt))
    if t[-1]-t[0] < MIN_SECONDS:
        return {"valid": False, "samples": len(rows), "sample_rate_hz": fs,
                "issues": [f"Captured {t[-1]-t[0]:.1f} s; record at least {MIN_SECONDS:.0f} s"]}
    if fs < MIN_RATE_HZ:
        return {"valid": False, "samples": len(rows), "sample_rate_hz": fs,
                "issues": [f"Tracking at {fs:.1f} Hz; need at least {MIN_RATE_HZ:.0f} Hz"]}
    warnings = []
    if fs < 20: warnings.append(f"Sampled at {fs:.0f} Hz, so frequencies above {fs/2:.0f} Hz are not measured")
    gaps = dt > .25
    if gaps.any(): warnings.append(f"{int(gaps.sum())} tracking dropout{'s' if gaps.sum() > 1 else ''} "
                                   f"(longest {dt.max()*1000:.0f} ms) bridged by interpolation")
    jitter = float(np.std(dt)/np.mean(dt))
    if jitter > .3: warnings.append(f"Uneven frame timing ({jitter*100:.0f}% jitter), resampled to {fs:.0f} Hz")
    grid = np.arange(t[0], t[-1], 1/fs)
    # Raw wrist-relative index-tip z, not the smoothed/predicted skeleton.
    signal = np.interp(grid, t, p[:,8,2]-p[:,0,2])
    f, power = welch(signal, fs=fs, nperseg=min(256,len(signal)), detrend="linear")
    band = (f >= 1) & (f <= min(12, fs/2))
    peak = float(f[band][np.argmax(power[band])]) if np.var(signal) > 1e-12 else None
    scale = np.linalg.norm(p[:,5]-p[:,17], axis=1)
    if np.any(scale < .001):
        return {"valid": False, "issues": ["Degenerate palm scale"]}
    distance = np.linalg.norm(p[:,4]-p[:,8], axis=1)/scale
    armed, taps = False, []
    for stamp, d in zip(t, distance):
        if d > .55: armed = True
        if armed and d < .3 and (not taps or stamp-taps[-1] > .15):
            taps.append(float(stamp)); armed = False
    intervals = np.diff(taps)
    return {"valid": True, "issues": [], "warnings": warnings, "sample_rate_hz": float(fs), "jitter_cv": jitter,
            "duration_s": float(t[-1]-t[0]), "samples": len(rows),
            "peak_hz": peak, "frequencies": f.tolist(), "power": power.tolist(),
            "tap_count": len(taps), "tap_timestamps": taps,
            "tap_rate_hz": float(1/np.mean(intervals)) if len(intervals) else None,
            "tap_interval_cv": float(np.std(intervals)/np.mean(intervals)) if len(intervals)>1 else None,
            **_spectral(f, power, signal, fs, peak), **_tap_stats(t, distance, taps),
            "smoothness_ldlj": _ldlj(grid, np.stack([np.interp(grid, t, p[:,8,k]-p[:,0,k]) for k in range(3)], 1)),
            **_postures(p, scale, distance, t)}


def _spectral(f, power, signal, fs, peak):
    band = (f >= 1) & (f <= min(12, fs/2))
    # Each bin belongs to exactly one band (half-open, last band closed) so shares sum to 1.
    total = float(power[band].sum())
    top = max(hi for lo, hi in BANDS.values())
    fractions = {name: float(power[band & (f >= lo) & ((f < hi) | ((hi == top) & (f <= hi)))].sum()/total) if total > 0 else 0.
                 for name, (lo, hi) in BANDS.items()}
    q = power[band]/power[band].sum() if power[band].sum() > 0 else None
    entropy = float(-(q*np.log(q+1e-30)).sum()/np.log(len(q))) if q is not None and len(q) > 1 else None
    prominence = float(10*np.log10(power[band].max()/np.median(power[band]))) if peak is not None and np.median(power[band]) > 0 else None
    hi = min(12, fs/2*.9)
    amplitude = None
    if hi > 4.5 and len(signal) > 30:
        b, a = butter(2, [4/(fs/2), hi/(fs/2)], btype="band")
        amplitude = float(np.sqrt(np.mean(filtfilt(b, a, signal)**2))*1000)
    return {"band_fractions": fractions, "spectral_entropy": entropy, "peak_prominence_db": prominence,
            "oscillation_rms_mm": amplitude}


def _bootstrap(values, stat=np.mean, n=1000):
    values = np.asarray(values, float)
    if len(values) < 3: return None
    rng = np.random.default_rng(0)
    boot = [stat(rng.choice(values, len(values))) for _ in range(n)]
    return [float(np.percentile(boot, 2.5)), float(np.percentile(boot, 97.5))]


def _tap_stats(t, distance, taps):
    """Opening amplitude per tap and its linear trend (decrement) across the capture."""
    if len(taps) < 2: return {"tap_amplitudes": [], "tap_amplitude_trend_pct": None, "tap_rate_ci": None}
    amps = [float(distance[(t > a) & (t <= b)].max()) for a, b in zip(taps, taps[1:]) if ((t > a) & (t <= b)).any()]
    trend = None
    if len(amps) >= 3 and np.mean(amps) > 0:
        trend = float(linregress(np.arange(len(amps)), amps).slope/np.mean(amps)*100)
    ci = _bootstrap(np.diff(taps))
    return {"tap_amplitudes": amps, "tap_amplitude_trend_pct": trend,
            "tap_rate_ci": [1/ci[1], 1/ci[0]] if ci and ci[0] > 0 else None}


def _ldlj(grid, xyz):
    """Log dimensionless jerk (velocity-based). Closer to zero = smoother."""
    if len(grid) < 10: return None
    dt = grid[1]-grid[0]
    v = np.gradient(xyz, dt, axis=0)
    j = np.gradient(np.gradient(v, dt, axis=0), dt, axis=0)
    speed = np.linalg.norm(v, axis=1)
    duration, peak = grid[-1]-grid[0], speed.max()
    if peak <= 1e-9: return None
    return float(-np.log(duration**3/peak**2*np.sum(np.linalg.norm(j, axis=1)**2)*dt))


def _kmeans(x, k, iterations=60):
    rng = np.random.default_rng(0)
    centres = [x[rng.integers(len(x))]]
    for _ in range(1, k):
        d = np.min([((x-c)**2).sum(1) for c in centres], 0)
        centres.append(x[rng.choice(len(x), p=d/d.sum())] if d.sum() > 0 else x[rng.integers(len(x))])
    centres = np.array(centres)
    for _ in range(iterations):
        labels = np.argmin(((x[:, None]-centres[None])**2).sum(2), 1)
        new = np.array([x[labels == i].mean(0) if (labels == i).any() else centres[i] for i in range(k)])
        if np.allclose(new, centres): break
        centres = new
    return labels


def _postures(p, scale, pinch, t):
    """PCA posture synergies and k-means pose states on wrist-relative, palm-scaled landmarks."""
    x = ((p-p[:, :1])/scale[:, None, None]).reshape(len(p), -1)
    x = x-x.mean(0)
    sv = np.linalg.svd(x, compute_uv=False)
    var = sv**2
    ratio = var/var.sum() if var.sum() > 0 else np.zeros_like(var)
    out = {"pca_explained": [float(r) for r in ratio[:5]],
           "pca_components_90": int(np.searchsorted(np.cumsum(ratio), .9)+1) if var.sum() > 0 else None}
    _, _, vt = np.linalg.svd(x, full_matrices=False)
    z = x@vt[:3].T
    k = 3 if len(z) >= 30 else 1
    labels = _kmeans(z, k) if k > 1 else np.zeros(len(z), int)
    order = np.argsort([pinch[labels == i].mean() if (labels == i).any() else 0 for i in range(k)])
    rank = np.empty(k, int); rank[order] = np.arange(k)
    labels = rank[labels]
    names = ["Pinch", "Mid", "Open"] if k == 3 else ["Pose"]
    step = max(1, len(labels)//240)
    return {**out, "pose_states": {"names": names, "labels": labels[::step].tolist(),
            "occupancy": [float((labels == i).mean()) for i in range(k)],
            "transitions_per_s": float(np.count_nonzero(np.diff(labels))/(t[-1]-t[0])) if t[-1] > t[0] else None}}


def analyze_capture(rows, focus):
    """Analyze every hand present in a capture plus left/right comparison."""
    per, series = {}, {}
    for side in ("Left", "Right"):
        sub = [{"timestamp": r["timestamp"], "world": h["world"]} for r in rows
               for h in r.get("hands", [r]) if h.get("handedness") == side]
        if sub:
            per[side] = analyze(sub)
            series[side] = {r["timestamp"]: h["world"] for r in rows for h in r.get("hands", [r]) if h.get("handedness") == side}
    primary = per.get(focus) or {"valid": False, "issues": ["No samples of this hand were captured"]}
    return {**primary, "hand": focus, "hands": per, "bilateral": _bilateral(per, series)}


def _symmetry(a, b):
    if a is None or b is None or abs(a)+abs(b) == 0: return None
    return float(abs(a-b)/((abs(a)+abs(b))/2)*100)


def _bilateral(per, series):
    left, right = per.get("Left"), per.get("Right")
    if not (left and right and left["valid"] and right["valid"]): return None
    out = {"symmetry_pct": {key: _symmetry(left.get(key), right.get(key))
                            for key in ("tap_rate_hz", "peak_hz", "oscillation_rms_mm", "smoothness_ldlj")}}
    common = sorted(set(series["Left"]) & set(series["Right"]))
    none = {**out, "correlation": None, "lag_ms": None, "coherence": None, "paired_samples": len(common)}
    if len(common) < MIN_SAMPLES: return none
    t = np.array(common)
    # Use the longest stretch where both hands were tracked together; never interpolate across a
    # dropout longer than 250 ms in either hand.
    breaks = np.flatnonzero(np.diff(t) > .25)
    starts, ends = np.r_[0, breaks+1], np.r_[breaks+1, len(t)]
    k = int(np.argmax(ends-starts))
    if ends[k]-starts[k] < MIN_SAMPLES: return none
    common = common[starts[k]:ends[k]]
    t = np.array(common)
    fs = 1/np.median(np.diff(t))
    grid = np.arange(t[0], t[-1], 1/fs)
    sig = []
    for side in ("Left", "Right"):
        w = np.array([series[side][s] for s in common])
        x = np.interp(grid, t, w[:, 8, 2]-w[:, 0, 2])
        x = x-np.polyval(np.polyfit(grid-grid[0], x, 1), grid-grid[0])
        sig.append(x/(x.std() or 1))
    n = len(grid)
    max_lag = min(int(.5*fs), n//4)
    lags = np.arange(-max_lag, max_lag+1)
    xc = [float(np.corrcoef(sig[0][max(0, -l):n-max(0, l)], sig[1][max(0, l):n-max(0, -l)])[0, 1]) for l in lags]
    xc = [0. if not np.isfinite(v) else v for v in xc]
    best = int(np.argmax(np.abs(xc)))
    # Several averaged segments; a single segment makes coherence identically 1.
    f, c = coherence(sig[0], sig[1], fs=fs, nperseg=max(16, min(128, n//4)))
    band = (f >= 1) & (f <= min(12, fs/2)) & np.isfinite(c)
    return {**out, "paired_samples": len(common), "correlation": xc[best], "lag_ms": float(lags[best]/fs*1000),
            "coherence": float(c[band].mean()) if band.any() else None}


class Reaction:
    """Normalized image-space task, server monotonic clock, display-acknowledged."""
    def __init__(self, target, t, start, start_t=None):
        self.target = np.asarray(target)
        self.start = np.asarray(start)
        self.previous = self.start.copy()
        self.stimulus = t
        self.last = t if start_t is None else min(t, start_t)  # when `start` was actually sampled
        self.onset = self.arrival = None
        self.path = 0.
        self.status = "active"
        self.fast_frames = 0
        self.candidate = None
        self.trajectory = [(float(self.last-t), *map(float, self.start))]

    def update(self, t, point):
        if self.status != "active": return
        if point is None or t-self.last > .35:
            self.status = "invalid_tracking_gap"; return
        if t-self.stimulus > 10:
            self.status = "timeout"; return
        p = np.asarray(point)
        dt = t-self.last
        if dt <= 0: return
        step = float(np.linalg.norm(p-self.previous))
        self.path += step
        if step/dt > .12 and np.linalg.norm(p-self.start) > .015:
            if self.fast_frames == 0: self.candidate = t
            self.fast_frames += 1
            if self.fast_frames >= 2 and self.onset is None: self.onset = self.candidate
        else: self.fast_frames = 0
        self.previous, self.last = p, t
        if len(self.trajectory) < 600: self.trajectory.append((float(t-self.stimulus), float(p[0]), float(p[1])))
        if self.onset is not None and np.linalg.norm(p-self.target) <= .045:
            self.arrival, self.status = t, "complete"

    def detail(self):
        """Completed-trial kinematics: speed profile, sub-movements and Fitts' law index."""
        out = {**self.result(), "start": self.start.tolist(), "trajectory": [list(p) for p in self.trajectory]}
        tr = np.array(self.trajectory)
        speed = np.r_[0, np.linalg.norm(np.diff(tr[:, 1:], axis=0), axis=1)/np.maximum(np.diff(tr[:, 0]), 1e-6)] if len(tr) > 1 else np.zeros(1)
        if len(speed) >= 5: speed = np.convolve(speed, np.ones(3)/3, mode="same")
        out["speed"] = speed.tolist()
        distance = float(np.linalg.norm(self.target-self.start))
        out["fitts_id_bits"] = float(np.log2(distance/FITTS_WIDTH+1))
        if self.arrival is not None:
            moving = tr[:, 0] >= self.onset-self.stimulus
            peak_i = int(np.argmax(np.where(moving, speed, -1)))
            out["peak_speed"] = float(speed[peak_i])
            out["time_to_peak_ms"] = float((tr[peak_i, 0]-(self.onset-self.stimulus))*1000)
            peaks, _ = find_peaks(np.where(moving, speed, 0), height=.2*speed[peak_i], prominence=.1*speed[peak_i])
            out["submovements"] = int(max(1, len(peaks)))
            mt = (self.arrival-self.onset)
            out["throughput_bits_s"] = float(out["fitts_id_bits"]/mt) if mt > 0 else None
        return out

    def result(self):
        return {"status": self.status, "target": self.target.tolist(), "stimulus_timestamp": self.stimulus,
                "onset_timestamp": self.onset, "arrival_timestamp": self.arrival,
                "reaction_ms": (self.onset-self.stimulus)*1000 if self.onset is not None else None,
                "movement_ms": (self.arrival-self.onset)*1000 if self.arrival is not None else None,
                "path_efficiency": float(min(1,np.linalg.norm(self.previous-self.start)/self.path)) if self.arrival is not None and self.path else None}


def summarize_trials(history):
    """Session statistics per hand over completed reaction trials."""
    hands = {}
    for side in ("Left", "Right"):
        done = [h for h in history if h["hand"] == side and h["status"] == "complete"]
        if not done: continue
        rt = np.array([h["reaction_ms"] for h in done]); mt = np.array([h["movement_ms"] for h in done])
        stats = {"n": len(done), "reaction_mean": float(rt.mean()), "reaction_median": float(np.median(rt)),
                 "reaction_sd": float(rt.std(ddof=1)) if len(rt) > 1 else None,
                 "reaction_cv": float(rt.std(ddof=1)/rt.mean()) if len(rt) > 1 and rt.mean() else None,
                 "reaction_iqr": float(np.subtract(*np.percentile(rt, [75, 25]))),
                 "reaction_ci": _bootstrap(rt), "movement_mean": float(mt.mean()),
                 "efficiency_mean": float(np.mean([h["path_efficiency"] for h in done])),
                 "throughput_mean": float(np.mean([h["throughput_bits_s"] for h in done if h.get("throughput_bits_s")] or [0])),
                 "trend_ms_per_trial": None, "trend_p": None, "outliers": [], "fitts": None}
        if len(rt) >= 3:
            fit = linregress(np.arange(len(rt)), rt)
            stats["trend_ms_per_trial"], stats["trend_p"] = float(fit.slope), float(fit.pvalue)
            mad = np.median(np.abs(rt-np.median(rt)))
            if mad > 0:
                stats["outliers"] = [done[i]["trial"] for i in np.flatnonzero(np.abs(.6745*(rt-np.median(rt))/mad) > 3.5)]
            ids = np.array([h["fitts_id_bits"] for h in done])
            if np.ptp(ids) > 1e-6:
                fit = linregress(ids, mt)
                stats["fitts"] = {"a_ms": float(fit.intercept), "b_ms_per_bit": float(fit.slope), "r2": float(fit.rvalue**2)}
        hands[side] = stats
    series = [{k: h.get(k) for k in ("trial", "hand", "status", "reaction_ms", "movement_ms", "fitts_id_bits", "path_efficiency")}
              for h in history]
    return {"hands": hands, "series": series, "total": len(history),
            "completed": sum(h["status"] == "complete" for h in history)}
