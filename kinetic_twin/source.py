import random
import time
from pathlib import Path
from .core import assign_hands, demo_hands


class DemoSource:
    """Synthetic hands. `reach` makes one index tip perform a minimum-jerk pointing movement."""
    def __init__(self):
        self.motion, self.offset = None, (0., 0.)

    def reach(self, target, hand):
        t = time.perf_counter()
        delay, duration = random.uniform(.2, .4), random.uniform(.4, .75)
        origin = self.offset if self.motion and self.motion["hand"] == hand else (0., 0.)
        self.motion = dict(target=target[:2], hand=hand, origin=origin, start=t+delay, end=t+delay+duration)

    def read(self):
        t = time.perf_counter()
        hands = demo_hands(t)
        m = self.motion
        if m:
            tau = min(1, max(0, (t-m["start"])/(m["end"]-m["start"])))
            blend = 10*tau**3-15*tau**4+6*tau**5
            hold = t-m["end"]
            fade = max(0, 1-(hold-.6)/.6) if hold > .6 else 1
            if hold > 1.2: self.motion = None
            for h in hands:
                if h["handedness"] == m["hand"]:
                    dx, dy = (fade*((1-blend)*m["origin"][i]+blend*(m["target"][i]-h["image"][8][i])) for i in range(2))
                    self.offset = (dx, dy)
                    h["image"] = [[x+dx, y+dy, z] for x, y, z in h["image"]]
        else: self.offset = (0., 0.)
        return dict(timestamp=t, hands=hands, source="demo")

    def close(self): pass


def camera_device(value):
    """Webcam index ("0", "1") or a video file path for repeatable offline checks."""
    text = str(value)
    return int(text) if text.isdigit() else text


class CameraSource:
    max_inference_width = 640
    preview_width = 640
    preview = True
    loop = False

    def __init__(self, model, camera=0, num_hands=2):
        import cv2
        import mediapipe as mp
        from mediapipe.tasks import python
        from mediapipe.tasks.python import vision
        if not Path(model).is_file():
            raise RuntimeError("Model missing. Run python -m kinetic_twin.download_model")
        self.cv2, self.mp = cv2, mp
        self.detector = vision.HandLandmarker.create_from_options(vision.HandLandmarkerOptions(
            base_options=python.BaseOptions(model_asset_path=str(model)),
            running_mode=vision.RunningMode.VIDEO, num_hands=num_hands,
            min_hand_detection_confidence=.6, min_hand_presence_confidence=.6,
            min_tracking_confidence=.6))
        device = camera_device(camera)
        self.loop = isinstance(device, str)
        self.cap = cv2.VideoCapture(device)
        if not self.cap.isOpened():
            self.close()
            raise RuntimeError(f"Cannot open camera {camera}. Check Windows camera permissions, "
                               "close other camera apps, or use demo mode.")
        self.cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
        self.cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
        self.last_ms = -1

    def resize(self, frame, width):
        h, w = frame.shape[:2]
        if w <= width: return frame
        return self.cv2.resize(frame, (width, max(1, round(h*width/w))))

    def read(self):
        ok, frame = self.cap.read()
        if not ok and self.loop:
            self.cap.set(self.cv2.CAP_PROP_POS_FRAMES, 0)
            ok, frame = self.cap.read()
        t = time.perf_counter()
        if not ok: raise RuntimeError("Webcam read failed")
        mirrored = self.cv2.flip(frame, 1)
        rgb = self.cv2.cvtColor(self.resize(mirrored, self.max_inference_width), self.cv2.COLOR_BGR2RGB)
        stamp = max(self.last_ms+1, int(t*1000)); self.last_ms = stamp
        result = self.detector.detect_for_video(self.mp.Image(image_format=self.mp.ImageFormat.SRGB, data=rgb), stamp)
        out = dict(timestamp=t, source="camera", hands=[])
        if self.preview:
            ok, jpeg = self.cv2.imencode(".jpg", self.resize(mirrored, self.preview_width),
                                         [self.cv2.IMWRITE_JPEG_QUALITY, 70])
            if ok: out["preview"] = jpeg.tobytes()
        xyz = lambda points: [[p.x, p.y, p.z] for p in points]
        out["hands"] = assign_hands(
            dict(handedness=label[0].category_name, score=float(label[0].score), world=xyz(world), image=xyz(image))
            for image, world, label in zip(result.hand_landmarks or [], result.hand_world_landmarks or [],
                                           result.handedness or []))
        return out

    def close(self):
        if hasattr(self,"cap"): self.cap.release()
        if hasattr(self,"detector"): self.detector.close()
