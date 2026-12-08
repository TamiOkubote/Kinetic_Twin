import numpy as np
import pytest
from kinetic_twin.core import Twin, demo, lengths, angles
from kinetic_twin.analysis import analyze, Reaction


def test_calibration_and_prediction_bones():
    twin=Twin()
    for i in range(60):
        p,_=demo(i/30)
        result=twin.update(p,i/30)
    assert result['calibrated']
    assert np.allclose(lengths(np.array(result['skeleton'])),twin.bones)
    assert np.allclose(lengths(np.array(result['ghost'])),twin.bones)


def test_prediction_and_gap_reset():
    twin=Twin(); p,_=demo(0)
    twin.update(p,0)
    r=twin.update(p+[.01,0,0],.1)
    actual=np.array(r['skeleton']); ghost=np.array(r['ghost'])
    assert np.allclose(ghost-actual, actual-p)
    r=twin.update(p,1)
    assert np.allclose(r['ghost'],r['skeleton'])


@pytest.mark.parametrize('bad',[np.zeros((21,3)),np.full((21,3),np.nan),np.zeros((20,3))])
def test_invalid_landmarks(bad):
    with pytest.raises(ValueError): Twin().update(bad,0)


def test_timestamp_and_angles():
    p,_=demo(0); twin=Twin(); twin.update(p,1)
    with pytest.raises(ValueError): twin.update(p,1)
    p=np.array([[i,0,0] for i in range(21)])
    assert angles(p)['index_2']==180


def rows():
    result=[]
    for t in np.arange(0,8,1/60):
        p,_=demo(0); p[8,2]=.003*np.sin(2*np.pi*6*t)
        p[4]=p[8]+[.01+.045*(1+np.cos(2*np.pi*2*t))/2,0,0]
        result.append(dict(timestamp=float(t),world=p.tolist()))
    return result


def test_known_frequency_and_taps():
    r=analyze(rows()); assert r['valid']
    assert abs(r['peak_hz']-6)<.3
    assert 15<=r['tap_count']<=16
    assert abs(r['tap_rate_hz']-2)<.05


def test_quality_rejections():
    assert not analyze([])['valid']
    assert not analyze(rows()[:30])['valid']
    assert not analyze(rows()[::10])['valid']  # 6 Hz is too sparse to analyse
    data=rows()
    for row in data: row['timestamp']*=.2  # 1.6 s long
    assert not analyze(data)['valid']


def test_imperfect_captures_are_analysed_with_warnings():
    data=rows();data[50]['timestamp']=data[49]['timestamp']
    assert analyze(data)['valid']
    data=rows()
    for row in data[200:]:row['timestamp']+=.3
    r=analyze(data); assert r['valid'] and any('dropout' in w for w in r['warnings'])
    r=analyze(rows()[::4]); assert r['valid'] and r['sample_rate_hz']==pytest.approx(15) and r['warnings']
    assert analyze(rows())['warnings']==[]


def test_reaction_timestamps_efficiency():
    r=Reaction([.8,.5],0,[.2,.5])
    for i in range(1,31):
        t=i/30; x=.2 if i<7 else min(.8,.2+(i-6)*.03)
        r.update(t,[x,.5])
    result=r.result()
    assert result['status']=='complete'
    assert 200<result['reaction_ms']<300
    assert result['movement_ms']>0
    assert result['path_efficiency']==pytest.approx(1)


def test_reaction_missing_and_timeout():
    r=Reaction([.8,.5],0,[.2,.5]);r.update(.2,None)
    assert r.status=='invalid_tracking_gap'
    r=Reaction([.8,.5],0,[.2,.5])
    for t in np.arange(.03,10.1,.03):r.update(t,[.2,.5])
    assert r.status=='timeout'


def test_capture_analyzes_both_hands_and_compares_them():
    from kinetic_twin.core import demo_hands
    from kinetic_twin.analysis import analyze_capture
    rows = []
    for i in range(300):
        hands = [{k: h[k] for k in ("handedness", "world", "image")} for h in demo_hands(i/30)]
        rows.append({"timestamp": i/30, "handedness": "Right", "world": hands[-1]["world"], "hands": hands})
    result = analyze_capture(rows, "Right")
    assert result["hand"] == "Right" and result["valid"]
    for side in ("Left", "Right"):
        hand = result["hands"][side]
        assert hand["valid"] and abs(hand["tap_rate_hz"]-2) < .2 and abs(hand["peak_hz"]-6) < .5
        assert abs(sum(hand["band_fractions"].values())-1) < .05 and hand["band_fractions"]["4-8 Hz"] > .9
        assert hand["pca_components_90"] >= 1 and abs(sum(hand["pose_states"]["occupancy"])-1) < 1e-9
        assert hand["smoothness_ldlj"] < 0 and hand["oscillation_rms_mm"] > 0
    bilateral = result["bilateral"]
    assert bilateral["symmetry_pct"]["tap_rate_hz"] < 5 and -1 <= bilateral["correlation"] <= 1 and 0 <= bilateral["coherence"] <= 1


def test_trial_summary_statistics_and_fitts_fit():
    from kinetic_twin.analysis import summarize_trials
    history = [{"trial": i+1, "hand": "Right", "status": "complete", "reaction_ms": 300+10*i, "movement_ms": 200+100*ID,
                "fitts_id_bits": ID, "path_efficiency": .9, "throughput_bits_s": ID/(.2+.1*ID)}
               for i, ID in enumerate([1, 2, 3, 1.5, 2.5])]
    history.append({"trial": 6, "hand": "Right", "status": "timeout", "reaction_ms": None, "movement_ms": None,
                    "fitts_id_bits": 2, "path_efficiency": None})
    s = summarize_trials(history)
    right = s["hands"]["Right"]
    assert s["total"] == 6 and s["completed"] == 5 and right["n"] == 5
    assert right["reaction_median"] == 320 and abs(right["trend_ms_per_trial"]-10) < 1e-9
    assert abs(right["fitts"]["b_ms_per_bit"]-100) < 1e-6 and right["fitts"]["r2"] > .999
    assert right["reaction_ci"][0] <= right["reaction_mean"] <= right["reaction_ci"][1]


def test_reaction_detail_has_kinematics():
    r = Reaction([.8, .25], 0., [.2, .25])
    for i in range(1, 30):
        r.update(i/30, [.2+.6*min(1, max(0, (i-5)/15)), .25])
    d = r.detail()
    assert d["status"] == "complete" and d["submovements"] >= 1 and d["peak_speed"] > 0
    assert abs(d["fitts_id_bits"]-np.log2(.6/.09+1)) < 1e-9 and d["throughput_bits_s"] > 0 and len(d["trajectory"]) > 5


def test_bilateral_coherence_is_low_for_independent_hands():
    from kinetic_twin.core import demo_hands
    from kinetic_twin.analysis import analyze_capture
    rng = np.random.default_rng(3)
    rows = []
    for i in range(300):
        hands = [{k: h[k] for k in ("handedness", "world", "image")} for h in demo_hands(i/30)]
        for h in hands:
            w = np.array(h["world"]); w[8, 2] += .02*rng.normal(); h["world"] = w.tolist()
        rows.append({"timestamp": i/30, "handedness": "Right", "world": hands[-1]["world"], "hands": hands})
    result = analyze_capture(rows, "Right")
    b = result["bilateral"]
    assert b["coherence"] < .5 and -1 <= b["correlation"] <= 1
    assert all(abs(sum(h["band_fractions"].values())-1) < 1e-9 for h in result["hands"].values())


def test_bilateral_uses_longest_continuous_stretch():
    from kinetic_twin.core import demo_hands
    from kinetic_twin.analysis import analyze_capture
    rows = []
    for i in range(300):
        hands = [{k: h[k] for k in ("handedness", "world", "image")} for h in demo_hands(i/30)]
        if 100 <= i < 115: hands = hands[1:]  # left hand drops out for 0.5 s
        rows.append({"timestamp": i/30, "hands": hands})
    result = analyze_capture(rows, "Right")
    assert result["hands"]["Left"]["valid"] and result["hands"]["Right"]["valid"]
    assert result["bilateral"]["paired_samples"] == 185 and result["bilateral"]["coherence"] is not None


def test_camera_labels_follow_the_users_hands():
    from kinetic_twin.source import CameraSource
    camera = CameraSource.__new__(CameraSource)
    assert camera.label("Left") == "Right" and camera.label("Right") == "Left"


def test_bilateral_short_high_rate_overlap():
    from kinetic_twin.core import demo_hands
    from kinetic_twin.analysis import analyze_capture
    rows = []
    for i in range(360):  # 3 s at 120 Hz; right hand only in 45-sample bursts with 0.3 s gaps
        hands = [{k: h[k] for k in ("handedness", "world", "image")} for h in demo_hands(i/120)]
        if i % 81 >= 45: hands = hands[:1]
        rows.append({"timestamp": i/120, "hands": hands})
    b = analyze_capture(rows, "Left")["bilateral"]
    assert b is None or b["paired_samples"] >= 40 and -1 <= b["correlation"] <= 1


def test_bilateral_flat_hand_is_json_safe():
    import json
    from kinetic_twin.core import demo_hands
    from kinetic_twin.analysis import _bilateral
    still = np.array(demo_hands(0)[1]["world"])
    series = {"Left": {i/30: np.array(demo_hands(i/30)[0]["world"]) for i in range(120)},
              "Right": {i/30: still for i in range(120)}}
    b = _bilateral({"Left": {"valid": True}, "Right": {"valid": True}}, series)
    json.dumps(b, allow_nan=False)
