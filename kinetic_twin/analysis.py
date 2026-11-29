"""Raw-data analytics with explicit sampling-quality rejection."""
import numpy as np
from scipy.signal import welch


def analyze(rows):
    if len(rows) < 120:
        return {"valid": False, "issues": ["Need at least 120 tracked samples and 4 seconds"]}
    t = np.array([r["timestamp"] for r in rows])
    p = np.array([r["world"] for r in rows])
    dt = np.diff(t)
    issues = []
    if not np.isfinite(t).all() or not np.isfinite(p).all() or np.any(dt <= 0):
        return {"valid": False, "issues": ["Non-finite data or non-increasing timestamps"]}
    fs = 1/np.median(dt)
    if t[-1]-t[0] < 4: issues.append("Capture shorter than 4 seconds")
    if fs < 20: issues.append("Sampling below 20 Hz")
    if max(dt) > .15: issues.append("Tracking gap exceeds 150 ms")
    jitter = float(np.std(dt)/np.mean(dt))
    if jitter > .2: issues.append("Timing jitter exceeds 20%")
    if issues: return {"valid": False, "issues": issues, "sample_rate_hz": float(fs)}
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
    return {"valid": True, "issues": [], "sample_rate_hz": float(fs), "jitter_cv": jitter,
            "peak_hz": peak, "frequencies": f.tolist(), "power": power.tolist(),
            "tap_count": len(taps), "tap_timestamps": taps,
            "tap_rate_hz": float(1/np.mean(intervals)) if len(intervals) else None,
            "tap_interval_cv": float(np.std(intervals)/np.mean(intervals)) if len(intervals)>1 else None}


class Reaction:
    """Normalized image-space task, server monotonic clock, display-acknowledged."""
    def __init__(self, target, t, start):
        self.target = np.asarray(target)
        self.start = np.asarray(start)
        self.previous = self.start.copy()
        self.stimulus = self.last = t
        self.onset = self.arrival = None
        self.path = 0.
        self.status = "active"
        self.fast_frames = 0
        self.candidate = None

    def update(self, t, point):
        if self.status != "active": return
        if point is None or t-self.last > .15:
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
        if self.onset is not None and np.linalg.norm(p-self.target) <= .045:
            self.arrival, self.status = t, "complete"

    def result(self):
        return {"status": self.status, "target": self.target.tolist(), "stimulus_timestamp": self.stimulus,
                "onset_timestamp": self.onset, "arrival_timestamp": self.arrival,
                "reaction_ms": (self.onset-self.stimulus)*1000 if self.onset is not None else None,
                "movement_ms": (self.arrival-self.onset)*1000 if self.arrival is not None else None,
                "path_efficiency": float(min(1,np.linalg.norm(self.previous-self.start)/self.path)) if self.arrival is not None and self.path else None}
