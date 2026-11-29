"""Independent geometric reconstruction; no upstream implementation copied."""
import numpy as np

EDGES = [(0, b) if j == 0 else (b+j-1, b+j)
         for b in (1, 5, 9, 13, 17) for j in range(4)]


def landmarks(value):
    p = np.asarray(value, dtype=float)
    if p.shape != (21, 3) or not np.isfinite(p).all():
        raise ValueError("Expected 21 finite xyz landmarks")
    return p


def lengths(p):
    return np.array([np.linalg.norm(p[b]-p[a]) for a, b in EDGES])


def angles(p):
    result = {}
    for base, name in zip((1, 5, 9, 13, 17), ("thumb", "index", "middle", "ring", "little")):
        chain = [0, *range(base, base+4)]
        for i in range(1, 4):
            u, v = p[chain[i-1]]-p[chain[i]], p[chain[i+1]]-p[chain[i]]
            denom = np.linalg.norm(u)*np.linalg.norm(v)
            result[f"{name}_{i}"] = float(np.degrees(np.arccos(np.clip(u@v/denom, -1, 1)))) if denom > 1e-10 else None
    return result


class Twin:
    def __init__(self):
        self.samples = []
        self.bones = None
        self.previous = None
        self.time = None

    def constrain(self, p):
        out = p.copy()
        for i, (a, b) in enumerate(EDGES):
            d = p[b]-p[a]
            n = np.linalg.norm(d)
            if n < 1e-9:
                raise ValueError("Collapsed bone; hold an open hand for calibration")
            out[b] = out[a]+d/n*self.bones[i]
        return out

    def update(self, raw, t):
        p = landmarks(raw)
        if not np.isfinite(t) or (self.time is not None and t <= self.time):
            raise ValueError("Timestamps must increase")
        if np.min(lengths(p)) < 1e-6:
            raise ValueError("Collapsed landmarks")
        if self.bones is None:
            self.samples.append(lengths(p))
            if len(self.samples) >= 30:
                self.bones = np.median(self.samples, axis=0)
        dt = t-self.time if self.time is not None else 0
        reset = self.previous is None or dt > .25
        smooth = p.copy() if reset else self.previous + (1-np.exp(-dt/.045))*(p-self.previous)
        if self.bones is not None:
            smooth = self.constrain(smooth)
        velocity = np.zeros_like(p) if reset else (smooth-self.previous)/dt
        ghost = smooth + .1*velocity
        if self.bones is not None:
            ghost = self.constrain(ghost)
        self.previous, self.time = smooth.copy(), t
        return dict(skeleton=smooth.tolist(), ghost=ghost.tolist(), angles=angles(smooth),
                    calibrated=self.bones is not None, calibration_frames=len(self.samples))


def demo(t):
    p = np.zeros((21, 3))
    for base, x, height in ((1,-.055,.065),(5,-.035,.13),(9,0,.145),(13,.03,.13),(17,.055,.105)):
        for j in range(4):
            p[base+j] = [x*(.7+j*.1), -.035-height*j/3, .008*np.sin(t*2+j)]
    # Synthetic pinch cycles and a small 6 Hz component for signal demonstrations.
    p[4] = p[8] + [.008+.045*(1+np.cos(2*np.pi*2*t))/2, 0, 0]
    p[8, 2] += .001*np.sin(2*np.pi*6*t)
    image = p*2.5 + [.5+.18*np.sin(t*.7), .7, 0]
    return p, image
