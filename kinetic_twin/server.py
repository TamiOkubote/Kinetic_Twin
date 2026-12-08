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
from .core import Twin, EDGES, HANDS
from .analysis import analyze_capture, summarize_trials, Reaction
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
        for _ in range(30):  # let a just-reloaded dashboard release the camera first
            if not busy.locked(): break
            await asyncio.sleep(.1)
        if busy.locked():
            await ws.send_json({"error":"One session at a time. Close the other dashboard."})
            await ws.close(); return
        async with busy:
            source = None
            receiver = None
            try:
                factory = source_factory or (DemoSource if os.getenv("KT_MODE","demo") == "demo" else
                    lambda: CameraSource(os.getenv("KT_MODEL","models/hand_landmarker.task"), os.getenv("KT_CAMERA","0")))
                source = await asyncio.to_thread(factory)
                twins, rows = {hand: Twin() for hand in HANDS}, deque(maxlen=18000)
                recording, trial, pending, last, focus = False, None, None, None, None
                history, reported, trial_count = [], True, 0
                interval, fps, previous_stamp, per_hand = getattr(source, "interval", 1/30), 0., None, {}
                commands = asyncio.Queue(maxsize=64)
                async def receive_commands():
                    try:
                        while True:
                            await commands.put(await ws.receive_json())
                    except WebSocketDisconnect:
                        await commands.put({"command":"disconnect"})
                receiver = asyncio.create_task(receive_commands())
                await ws.send_json({"type":"hello", "edges":EDGES, "hands":list(HANDS),
                                    "mode":os.getenv("KT_MODE","demo") if source_factory is None else "custom"})
                while True:
                    try:
                        msg = commands.get_nowait()
                    except asyncio.QueueEmpty: msg = {}
                    command = msg.get("command")
                    if command == "disconnect": break
                    if command == "calibrate":
                        for hand in ([msg["hand"]] if msg.get("hand") in HANDS else HANDS): twins[hand] = Twin()
                    elif command == "focus" and msg.get("hand") in HANDS and msg["hand"] != focus:
                        focus, pending = msg["hand"], None  # capture keeps both hands, so recording continues
                        if trial and trial.status == "active": trial.status = "invalid_hand_changed"
                    elif command == "cancel":
                        pending = None
                        if trial and trial.status == "active": trial.status = "cancelled"
                        elif reported: trial = None
                    elif command == "preview" and hasattr(source, "preview"):
                        source.preview = bool(msg.get("enabled"))
                    elif command == "record": rows.clear(); per_hand.clear(); recording = True
                    elif command == "stop": recording = False
                    elif command == "export":
                        await ws.send_json({"type":"export", "schema_version":2, "clock":"server perf_counter seconds",
                                            "focus":rows[0]["handedness"] if rows else focus, "rows":list(rows)})
                    elif command == "analyze":
                        await ws.send_json({"type":"analysis",
                                            **analyze_capture(list(rows), rows[0]["handedness"] if rows else focus)})
                    elif command == "trial":
                        if last is None:
                            await ws.send_json({"type":"trial_rejected",
                                                "reason":f"Show your {(focus or 'focus').lower()} hand to the camera, then start again"})
                        else:
                            # Any fingertip position is at least 0.36 from the opposite corner, so a target always exists.
                            corners = [[x, y] for x in (.2, .8) for y in (.25, .65)
                                       if sum(([x, y][i]-last["image"][8][i])**2 for i in range(2)) > .04]
                            pending = {"id":secrets.token_hex(8), "target":secrets.choice(corners), "sent":time.perf_counter()}
                            trial = None
                            await ws.send_json({"type":"target", **pending})
                    elif command == "displayed" and pending and msg.get("id") == pending["id"]:
                        now = time.perf_counter()
                        if last and now-pending["sent"] < 1.5 and now-last["timestamp"] < .35:
                            trial, trial_hand, reported = Reaction(pending["target"], now, last["image"][8][:2], last["timestamp"]), focus, False
                            if hasattr(source, "reach"): source.reach(pending["target"], focus)
                        else:
                            await ws.send_json({"type":"trial_rejected", "reason":"Lost the hand just as the target appeared, try again"})
                        pending = None
                    tick = time.perf_counter()
                    raw = await asyncio.to_thread(source.read)
                    stamp = raw["timestamp"]
                    if previous_stamp is not None and stamp > previous_stamp:
                        fps = 1/(stamp-previous_stamp) if not fps else .9*fps+.1/(stamp-previous_stamp)
                    previous_stamp = stamp
                    preview = raw.pop("preview", None)
                    if preview: await ws.send_bytes(preview)
                    hands, warnings = [], []
                    for hand in raw.get("hands", []):
                        try:
                            hands.append({**hand, **twins[hand["handedness"]].update(hand["world"], stamp)})
                        except (KeyError, ValueError) as exc:
                            warnings.append(f"{hand.get('handedness','Unknown')} hand skipped: {exc}")
                    if focus is None and hands:
                        focus = "Right" if any(h["handedness"] == "Right" for h in hands) else hands[0]["handedness"]
                    primary = next((h for h in hands if h["handedness"] == focus), None)
                    if primary is None:
                        last = None
                        if trial: trial.update(stamp, None)
                    else:
                        last = dict(timestamp=stamp, source=raw["source"], handedness=focus,
                                    world=primary["world"], image=primary["image"])
                        if trial: trial.update(stamp, primary["image"][8][:2])
                    if recording and hands:
                        # Keep recording the other hand while the focus hand is out of view (focus fields are null).
                        if len(rows) < rows.maxlen:
                            for h in hands: per_hand[h["handedness"]] = per_hand.get(h["handedness"], 0)+1
                            rows.append({"timestamp":stamp, "source":raw["source"], "handedness":focus,
                                         "world":primary["world"] if primary else None,
                                         "image":primary["image"] if primary else None,
                                         "hands":[{k: h[k] for k in ("handedness","world","image")} for h in hands]})
                        else: recording = False
                    if trial and not reported and trial.status != "active":
                        reported = True
                        trial_count += 1
                        detail = {**trial.detail(), "hand":trial_hand, "trial":trial_count}
                        history.append(detail)
                        if len(history) > 200: history.pop(0)
                        await ws.send_json({"type":"trial_summary", "result":detail, "summary":summarize_trials(history)})
                    await ws.send_json({"type":"frame", "timestamp":stamp, "source":raw["source"],
                                        "missing":not hands, "hands":hands, "focus":focus,
                                        "focus_tracked":primary is not None, "warnings":warnings,
                                        "recording":recording, "samples":len(rows), "samples_by_hand":per_hand,
                                        "fps":round(fps, 1),
                                        "trial":trial.result() if trial else None})
                    await asyncio.sleep(max(0, interval-(time.perf_counter()-tick)))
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
