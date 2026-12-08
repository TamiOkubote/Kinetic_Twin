from types import SimpleNamespace
import numpy as np
from kinetic_twin.source import CameraSource, DemoSource, camera_device
from kinetic_twin.core import assign_hands, demo_hands


def fake_cv2():
    return SimpleNamespace(flip=lambda a,b:a,cvtColor=lambda a,b:a,COLOR_BGR2RGB=1,IMWRITE_JPEG_QUALITY=1,
                           resize=lambda a,size:a,imencode=lambda ext,a,params:(True,np.frombuffer(b'jpeg',np.uint8)))


def landmarks(x):
    return [SimpleNamespace(x=x,y=.2,z=.3) for _ in range(21)]


def test_camera_two_hands_timestamp_preview_and_release(monkeypatch):
    seen=[]
    class Detector:
        def detect_for_video(self,image,t):
            seen.append(t)
            return SimpleNamespace(hand_landmarks=[landmarks(.7),landmarks(.3)],
                hand_world_landmarks=[landmarks(.7),landmarks(.3)],
                handedness=[[SimpleNamespace(category_name='Left',score=.9)],[SimpleNamespace(category_name='Right',score=.8)]])
        def close(self): self.closed=True
    class Capture:
        def read(self): return True,np.zeros((2,2,3),dtype=np.uint8)
        def release(self): self.closed=True
    source=CameraSource.__new__(CameraSource)
    source.cap=Capture();source.detector=Detector();source.last_ms=-1
    source.cv2=fake_cv2()
    source.mp=SimpleNamespace(Image=lambda **kwargs:kwargs,ImageFormat=SimpleNamespace(SRGB=1))
    monkeypatch.setattr('kinetic_twin.source.time.perf_counter',lambda:1.)
    source.start()
    r=source.read();source.read()
    # Mirrored selfie view: MediaPipe calls the hand at large x "Left", but it is the user's right hand.
    assert [(h['handedness'],h['image'][0][0]) for h in r['hands']]==[('Left',.3),('Right',.7)]
    assert all(len(h['world'])==21 and len(h['image'])==21 for h in r['hands'])
    assert r['preview']==b'jpeg'
    assert seen==[1000,1001]
    source.preview=False
    assert 'preview' not in source.read()
    source.close()
    assert source.cap.closed and source.detector.closed


def test_camera_no_hand():
    source=CameraSource.__new__(CameraSource)
    source.cap=SimpleNamespace(read=lambda:(True,np.zeros((2,2,3),dtype=np.uint8)),release=lambda:None)
    source.detector=SimpleNamespace(detect_for_video=lambda *args:SimpleNamespace(hand_landmarks=[],hand_world_landmarks=[],handedness=[]),close=lambda:None)
    source.cv2=fake_cv2()
    source.mp=SimpleNamespace(Image=lambda **kwargs:kwargs,ImageFormat=SimpleNamespace(SRGB=1))
    source.last_ms=-1
    source.start()
    assert source.read()['hands']==[]
    source.close()


def test_camera_read_failure_is_reported():
    import pytest
    source=CameraSource.__new__(CameraSource)
    source.cap=SimpleNamespace(read=lambda:(False,None),release=lambda:None)
    source.start()
    with pytest.raises(RuntimeError):source.read()
    source.close()


def hand(label,x,score=.9):
    image=[[x+.01*(i%5),.5+.01*(i//5),0] for i in range(21)]
    return dict(handedness=label,score=score,world=[[0,0,0]]*21,image=image)


def test_assign_hands_breaks_duplicate_labels_by_position():
    out=assign_hands([hand('Left',.8),hand('Left',.2)])
    assert [(h['handedness'],h['image'][0][0]) for h in out]==[('Left',.2),('Right',.8)]
    assert [h['handedness'] for h in assign_hands([hand('Right',.5)])]==['Right']


def test_demo_two_hands_and_camera_device():
    hands=DemoSource().read()['hands']
    assert [h['handedness'] for h in hands]==['Left','Right']
    assert camera_device('1')==1 and camera_device('clip.mp4')=='clip.mp4'


def test_assign_hands_drops_duplicate_detection_of_one_hand():
    out=assign_hands([hand('Left',.40,.7),hand('Right',.41,.95)])
    assert [(h['handedness'],h['score']) for h in out]==[('Right',.95)]


def test_assign_hands_keeps_crossing_hands():
    t=np.linspace(0,.3,21)
    a=dict(handedness='Left',score=.9,world=[[0,0,0]]*21,image=[[.3+v,.3+v,0] for v in t])
    b=dict(handedness='Right',score=.8,world=[[0,0,0]]*21,image=[[.3+v,.6-v,0] for v in t])
    assert [h['handedness'] for h in assign_hands([a,b])]==['Left','Right']


def test_assign_hands_keeps_adjacent_hands():
    def bar(label,x,score):
        image=[[x+.01*(i%2),.4+.005*i,0] for i in range(21)]
        return dict(handedness=label,score=score,world=[[0,0,0]]*21,image=image)
    assert [h['handedness'] for h in assign_hands([bar('Left',.30,.9),bar('Right',.32,.8)])]==['Left','Right']


def test_demo_right_index_reaches_a_reaction_target():
    tips=[np.array(next(h for h in demo_hands(t) if h['handedness']=='Right')['image'][8][:2]) for t in np.linspace(0,20,2000)]
    assert min(np.linalg.norm(p-[.8,.25]) for p in tips) <= .045
