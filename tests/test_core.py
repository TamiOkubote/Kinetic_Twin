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
    data=rows();data[50]['timestamp']=data[49]['timestamp']
    assert not analyze(data)['valid']
    data=rows()
    for row in data[200:]:row['timestamp']+=.3
    assert not analyze(data)['valid']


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
