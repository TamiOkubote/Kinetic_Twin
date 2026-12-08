from fastapi.testclient import TestClient
from kinetic_twin.server import create_app


def until(ws,kind):
    for _ in range(100):
        msg=ws.receive_json()
        if msg.get('type')==kind:return msg
    raise AssertionError(kind)


def test_demo_capture_export_analysis():
    with TestClient(create_app()) as client:
        assert client.get('/health').status_code==200
        assert 'KineticTwin' in client.get('/').text
        with client.websocket_connect('/ws') as ws:
            assert ws.receive_json()['type']=='hello'
            frame=until(ws,'frame')
            assert [h['handedness'] for h in frame['hands']]==['Left','Right']
            assert all(len(h['skeleton'])==21 and len(h['ghost'])==21 for h in frame['hands'])
            assert frame['focus']=='Right' and 'fps' in frame
            ws.send_json({'command':'record'})
            for _ in range(5):until(ws,'frame')
            ws.send_json({'command':'stop'})
            ws.send_json({'command':'export'})
            frame=until(ws,'frame');assert frame['samples_by_hand']['Left']>=4
            data=until(ws,'export');assert len(data['rows'])>=4
            row=data['rows'][0]
            assert 'skeleton' not in row and row['handedness']=='Right' and len(row['hands'])==2
            ws.send_json({'command':'analyze'})
            assert not until(ws,'analysis')['valid']
            ws.send_json({'command':'focus','hand':'Left'})
            for _ in range(3):frame=until(ws,'frame')
            assert frame['focus']=='Left' and frame['focus_tracked'] and not frame['recording']
            ws.send_json({'command':'export'})
            assert until(ws,'export')['focus']=='Right'
            ws.send_json({'command':'analyze'})
            assert until(ws,'analysis')['hand']=='Right'


def test_camera_preview_sent_as_binary():
    class Source:
        preview=True
        def read(self):
            import time
            return dict(timestamp=time.perf_counter(),source='camera',hands=[],preview=b'jpeg')
        def close(self):pass
    with TestClient(create_app(Source)) as client:
        with client.websocket_connect('/ws') as ws:
            assert ws.receive_json()['type']=='hello'
            assert ws.receive_bytes()==b'jpeg'
            frame=ws.receive_json();assert frame['missing'] and frame['hands']==[]


def test_cross_origin_rejected():
    import pytest
    from starlette.websockets import WebSocketDisconnect
    with TestClient(create_app()) as client:
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect('/ws',headers={'origin':'https://untrusted.example'}):pass


def test_home_serves_built_scene_app_and_its_assets():
    import re
    with TestClient(create_app()) as client:
        html = client.get("/").text
        assets = re.findall(r'(?:src|href)="(/static/assets/[^"]+)"', html)
        assert any(a.endswith(".js") for a in assets) and any(a.endswith(".css") for a in assets)
        for a in assets:
            assert client.get(a).status_code == 200
        assert client.get("/static/fonts/Graduate-Regular.ttf").status_code == 200


def test_cancel_ends_active_reaction_trial():
    with TestClient(create_app()) as client:
        with client.websocket_connect('/ws') as ws:
            assert ws.receive_json()['type']=='hello'
            ws.send_json({'command':'cancel'})
            until(ws,'frame')
            msg={}
            for _ in range(20):
                ws.send_json({'command':'trial'})
                for _ in range(4):
                    msg=ws.receive_json()
                    if msg.get('type')=='target':break
                if msg.get('type')=='target':break
            else:raise AssertionError('no target')
            ws.send_json({'command':'displayed','id':msg['id']})
            for _ in range(10):
                frame=until(ws,'frame')
                if frame['trial']:break
            assert frame['trial']['status']=='active'
            ws.send_json({'command':'cancel'})
            for _ in range(3):frame=until(ws,'frame')
            assert frame['trial']['status']=='cancelled'


def test_demo_trial_completes_and_reports_session_summary():
    with TestClient(create_app()) as client:
        with client.websocket_connect('/ws') as ws:
            assert ws.receive_json()['type']=='hello'
            until(ws,'frame')
            for _ in range(20):
                ws.send_json({'command':'trial'})
                msg={}
                for _ in range(4):
                    msg=ws.receive_json()
                    if msg.get('type')=='target': break
                if msg.get('type')=='target': break
            else: raise AssertionError('no target')
            ws.send_json({'command':'displayed','id':msg['id']})
            summary=until(ws,'trial_summary')
            result=summary['result']
            assert result['status']=='complete' and result['hand']=='Right' and result['trial']==1
            assert 100 < result['reaction_ms'] < 1000 and result['submovements'] >= 1 and len(result['speed'])==len(result['trajectory'])
            assert summary['summary']['completed']==1 and summary['summary']['hands']['Right']['n']==1
            ws.send_json({'command':'cancel'})
            for _ in range(3): frame=until(ws,'frame')
            assert frame['trial'] is None


def test_trial_rejected_without_a_hand():
    class Source:
        def read(self):
            import time
            return dict(timestamp=time.perf_counter(),source='camera',hands=[])
        def close(self):pass
    with TestClient(create_app(Source)) as client:
        with client.websocket_connect('/ws') as ws:
            until(ws,'frame')
            ws.send_json({'command':'trial'})
            assert 'Show your' in until(ws,'trial_rejected')['reason']
