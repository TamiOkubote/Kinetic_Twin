import random
import threading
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
    """Webcam (or looping video file) + MediaPipe. A capture thread keeps grabbing frames so camera I/O
    overlaps with inference instead of adding to it; `read` processes the newest frame only."""
    max_inference_width = 640
    preview_width = 640
    preview = True
    loop = False
    file_period = 0
    interval = 0  # read() already blocks on the next camera frame; the server loop shouldn't add a sleep
    # MediaPipe Tasks labels handedness for an un-mirrored view; frames are mirrored for the selfie
    # display, so the raw labels come out swapped (user's left hand reported as "Right").
    swap_handedness = True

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
        if not self.loop:
            # Uncompressed 720p is limited to ~5-10 FPS on many USB webcams; MJPG keeps 30 FPS.
            self.cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
            self.cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
            self.cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
            self.cap.set(cv2.CAP_PROP_FPS, 30)
            self.cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        fps = self.cap.get(cv2.CAP_PROP_FPS)
        self.file_period = 1/fps if self.loop and 1 <= fps <= 240 else 0
        self.last_ms = -1
        self.start()

    def start(self):
        self.frame, self.frame_t, self.seq, self.used, self.error = None, 0., 0, 0, None
        self.ready, self.running = threading.Condition(), True
        self.thread = threading.Thread(target=self.grab, daemon=True)
        self.thread.start()

    def grab(self):
        try: self.grab_frames()
        finally: self.cap.release()  # released here so close() never frees the backend mid-read

    def grab_frames(self):
        while self.running:
            start = time.perf_counter()
            ok, frame = self.cap.read()
            if not ok and self.loop:
                self.cap.set(self.cv2.CAP_PROP_POS_FRAMES, 0)
                ok, frame = self.cap.read()
            with self.ready:
                if ok: self.frame, self.frame_t, self.seq = frame, time.perf_counter(), self.seq+1
                else: self.error, self.running = "Webcam read failed", False
                self.ready.notify_all()
            if self.file_period: time.sleep(max(0, self.file_period-(time.perf_counter()-start)))

    def resize(self, frame, width):
        h, w = frame.shape[:2]
        if w <= width: return frame
        return self.cv2.resize(frame, (width, max(1, round(h*width/w))))

    def read(self):
        with self.ready:
            if not self.ready.wait_for(lambda: self.seq > self.used or self.error, timeout=2):
                raise RuntimeError("Webcam stopped delivering frames")
            if self.error: raise RuntimeError(self.error)
            frame, t, self.used = self.frame, self.frame_t, self.seq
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
            dict(handedness=self.label(label[0].category_name), score=float(label[0].score), world=xyz(world), image=xyz(image))
            for image, world, label in zip(result.hand_landmarks or [], result.hand_world_landmarks or [],
                                           result.handedness or []))
        return out

    def label(self, name):
        return {"Left":"Right", "Right":"Left"}.get(name, name) if self.swap_handedness else name

    def close(self):
        self.running = False
        if hasattr(self,"thread"): self.thread.join(timeout=1)
        elif hasattr(self,"cap"): self.cap.release()
        if hasattr(self,"detector"): self.detector.close()
