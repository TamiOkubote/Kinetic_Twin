import time
from pathlib import Path
from .core import demo


class DemoSource:
    def read(self):
        t = time.perf_counter()
        world, image = demo(t)
        return dict(timestamp=t, world=world.tolist(), image=image.tolist(), handedness="Right", source="demo")

    def close(self): pass


class CameraSource:
    def __init__(self, model, camera=0):
        import cv2
        import mediapipe as mp
        from mediapipe.tasks import python
        from mediapipe.tasks.python import vision
        if not Path(model).is_file():
            raise RuntimeError("Model missing. Run python -m kinetic_twin.download_model")
        self.cv2, self.mp = cv2, mp
        self.detector = vision.HandLandmarker.create_from_options(vision.HandLandmarkerOptions(
            base_options=python.BaseOptions(model_asset_path=str(model)),
            running_mode=vision.RunningMode.VIDEO, num_hands=1,
            min_hand_detection_confidence=.6, min_hand_presence_confidence=.6,
            min_tracking_confidence=.6))
        self.cap = cv2.VideoCapture(camera)
        if not self.cap.isOpened():
            self.close()
            raise RuntimeError("Cannot open webcam. Check Windows camera permissions or use demo mode.")
        self.last_ms = -1

    def read(self):
        ok, frame = self.cap.read()
        t = time.perf_counter()
        if not ok: raise RuntimeError("Webcam read failed")
        rgb = self.cv2.cvtColor(self.cv2.flip(frame, 1), self.cv2.COLOR_BGR2RGB)
        stamp = max(self.last_ms+1, int(t*1000)); self.last_ms = stamp
        result = self.detector.detect_for_video(self.mp.Image(image_format=self.mp.ImageFormat.SRGB, data=rgb), stamp)
        if not result.hand_landmarks: return dict(timestamp=t, missing=True, source="camera")
        xyz = lambda points: [[p.x,p.y,p.z] for p in points]
        return dict(timestamp=t, world=xyz(result.hand_world_landmarks[0]),
                    image=xyz(result.hand_landmarks[0]), handedness=result.handedness[0][0].category_name,
                    source="camera")

    def close(self):
        if hasattr(self,"cap"): self.cap.release()
        if hasattr(self,"detector"): self.detector.close()
