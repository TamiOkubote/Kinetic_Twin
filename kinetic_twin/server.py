import asyncio
import os
import secrets
import time
from collections import deque
from pathlib import Path
from urllib.parse import urlparse
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware
from .core import Twin, EDGES
from .analysis import analyze, Reaction
from .source import DemoSource, CameraSource

STATIC = Path(__file__).parent / "static"


def create_app(source_factory=None):
    app = FastAPI()
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"])
    app.mount("/static", StaticFiles(directory=STATIC), name="static")
    busy = asyncio.Lock()

    @app.get("/")
    async def home(): return FileResponse(STATIC/"index.html")

    @app.get("/health")
    async def health(): return {"status":"ok", "mode":os.getenv("KT_MODE","demo")}

    @app.websocket("/ws")
    async def stream(ws: WebSocket):
        origin = ws.headers.get("origin")
        if origin and urlparse(origin).netloc != ws.headers.get("host"):
            await ws.close(code=1008); return
        await ws.accept()
        if busy.locked():
            await ws.send_json({"error":"One session at a time. Close the other dashboard."})
            await ws.close(); return
        async with busy:
            source = None
            receiver = None
            try:
                factory = source_factory or (DemoSource if os.getenv("KT_MODE","demo") == "demo" else
                    lambda: CameraSource(os.getenv("KT_MODEL","models/hand_landmarker.task"), int(os.getenv("KT_CAMERA","0"))))
                source = await asyncio.to_thread(factory)
                twin, rows = Twin(), deque(maxlen=18000)
                recording, trial, pending, last, identity = False, None, None, None, None
                commands = asyncio.Queue(maxsize=64)
                async def receive_commands():
                    try:
                        while True:
                            await commands.put(await ws.receive_json())
                    except WebSocketDisconnect:
                        await commands.put({"command":"disconnect"})
                receiver = asyncio.create_task(receive_commands())
                await ws.send_json({"type":"hello", "edges":EDGES})
                while True:
                    try:
                        msg = commands.get_nowait()
                    except asyncio.QueueEmpty: msg = {}
                    command = msg.get("command")
                    if command == "disconnect": break
                    if command == "calibrate": twin = Twin()
                    elif command == "record": rows.clear(); recording = True
                    elif command == "stop": recording = False
                    elif command == "export":
                        await ws.send_json({"type":"export", "schema_version":1, "clock":"server perf_counter seconds", "rows":list(rows)})
                    elif command == "analyze":
                        await ws.send_json({"type":"analysis", **analyze(list(rows))})
                    elif command == "trial" and last is not None:
                        target = [secrets.choice([.2,.8]), secrets.choice([.25,.65])]
                        if sum((target[i]-last["image"][8][i])**2 for i in range(2)) > .04:
                            pending = {"id":secrets.token_hex(8), "target":target, "sent":time.perf_counter()}
                            trial = None
                            await ws.send_json({"type":"target", **pending})
                    elif command == "displayed" and pending and msg.get("id") == pending["id"] and last:
                        now = time.perf_counter()
                        if now-pending["sent"] < 1 and now-last["timestamp"] < .15:
                            trial = Reaction(pending["target"], now, last["image"][8][:2])
                        pending = None
                    raw = await asyncio.to_thread(source.read)
                    stamp = raw["timestamp"]
                    if raw.get("missing"):
                        last = None
                        if trial: trial.update(stamp,None)
                        await ws.send_json({"type":"frame", "missing":True,"trial":trial.result() if trial else None})
                    else:
                        if identity is not None and identity != raw["handedness"]:
                            twin = Twin()
                            if trial: trial.status = "invalid_hand_changed"
                            if recording: recording = False
                        identity = raw["handedness"]
                        last = raw
                        if recording:
                            if len(rows) < rows.maxlen: rows.append(raw)
                            else: recording = False
                        if trial: trial.update(stamp, raw["image"][8][:2])
                        await ws.send_json({"type":"frame", **raw, **twin.update(raw["world"],stamp),
                                            "recording":recording, "samples":len(rows),
                                            "trial":trial.result() if trial else None})
                    await asyncio.sleep(1/30)
            except WebSocketDisconnect: pass
            except Exception as exc:
                try: await ws.send_json({"error":str(exc)})
                except Exception: pass
            finally:
                if receiver:
                    receiver.cancel()
                    await asyncio.gather(receiver, return_exceptions=True)
                if source: await asyncio.to_thread(source.close)
    return app


app = create_app()
