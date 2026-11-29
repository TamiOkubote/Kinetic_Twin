import sys
from types import SimpleNamespace
import numpy as np
from kinetic_twin.source import CameraSource


def test_camera_conversion_timestamp_and_release(monkeypatch):
    points=[SimpleNamespace(x=.1,y=.2,z=.3) for _ in range(21)]
    seen=[]
    class Detector:
        def detect_for_video(self,image,t):
            seen.append(t)
            return SimpleNamespace(hand_landmarks=[points],hand_world_landmarks=[points],
                handedness=[[SimpleNamespace(category_name='Left')]])
        def close(self): self.closed=True
    class Capture:
        def read(self): return True,np.zeros((2,2,3),dtype=np.uint8)
        def release(self): self.closed=True
    source=CameraSource.__new__(CameraSource)
    source.cap=Capture();source.detector=Detector();source.last_ms=-1
    source.cv2=SimpleNamespace(flip=lambda a,b:a,cvtColor=lambda a,b:a,COLOR_BGR2RGB=1)
    source.mp=SimpleNamespace(Image=lambda **kwargs:kwargs,ImageFormat=SimpleNamespace(SRGB=1))
    monkeypatch.setattr('kinetic_twin.source.time.perf_counter',lambda:1.)
    r=source.read();source.read()
    assert len(r['world'])==21 and r['handedness']=='Left'
    assert seen==[1000,1001]
    source.close()
    assert source.cap.closed and source.detector.closed


def test_camera_no_hand():
    source=CameraSource.__new__(CameraSource)
    source.cap=SimpleNamespace(read=lambda:(True,np.zeros((2,2,3),dtype=np.uint8)))
    source.detector=SimpleNamespace(detect_for_video=lambda *args:SimpleNamespace(hand_landmarks=[]))
    source.cv2=SimpleNamespace(flip=lambda a,b:a,cvtColor=lambda a,b:a,COLOR_BGR2RGB=1)
    source.mp=SimpleNamespace(Image=lambda **kwargs:kwargs,ImageFormat=SimpleNamespace(SRGB=1))
    source.last_ms=-1
    assert source.read()['missing']
