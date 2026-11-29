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
            frame=until(ws,'frame');assert len(frame['world'])==21
            ws.send_json({'command':'record'})
            for _ in range(5):until(ws,'frame')
            ws.send_json({'command':'stop'})
            ws.send_json({'command':'export'})
            data=until(ws,'export');assert len(data['rows'])>=4
            assert 'skeleton' not in data['rows'][0]
            ws.send_json({'command':'analyze'})
            assert not until(ws,'analysis')['valid']


def test_cross_origin_rejected():
    import pytest
    from starlette.websockets import WebSocketDisconnect
    with TestClient(create_app()) as client:
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect('/ws',headers={'origin':'https://untrusted.example'}):pass
