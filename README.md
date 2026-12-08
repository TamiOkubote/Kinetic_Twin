# KineticTwin

A standalone, local-first hand motion lab: a calibrated geometric twin, 100 ms ghost prediction, raw motion analysis and a spatial reaction task. Python + MediaPipe + OpenCV + FastAPI/WebSocket, with a dependency-free blueprint-grid Canvas interface with varsity lettering and white halftone and dithered hands. It tracks up to **two hands**, overlays landmarks on the live camera feed and rotates projected 3D skeletons of both hands.

**Engineering MVP, not a medical device.** No diagnosis, neurological inference, clinical scoring, trained motion predictor or physics simulation is claimed. MediaPipe itself uses pretrained computer vision models; the downstream twin and analytics are deterministic.

## Windows quick start

Use **Python 3.12** (tested), Git, and a current Chrome/Edge browser. Python 3.15 is not supported by this package. PowerShell commands from the repository root:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[test]"
.\.venv\Scripts\python.exe -m kinetic_twin --mode demo
```

Open http://127.0.0.1:8000. No webcam, model download, API key, frontend build, CDN or paid service is needed for demo mode. Stop the server with Ctrl+C. Using the full interpreter path avoids PowerShell activation-policy issues.

If Python 3.12 is not installed, install it from python.org, or use `uv python install 3.12` and `uv venv --python 3.12 .venv` with an existing uv installation.

### Webcam mode

```powershell
.\.venv\Scripts\python.exe -m pip install -e ".[camera,test]"
.\.venv\Scripts\python.exe -m kinetic_twin.download_model
.\.venv\Scripts\python.exe -m kinetic_twin --mode camera --camera 0
```

The explicit model command downloads Google's version-1 hand landmarker bundle once into ignored `models/`. Subsequent sessions work offline. Use `--camera 1` for another device, `--camera path/to/video.mp4` to replay a recorded video (useful for repeatable checks without a webcam), or `--model PATH` for an existing bundle. Enable Windows **Settings → Privacy & security → Camera → Let desktop apps access your camera** if necessary. Close other apps holding the camera. Camera errors appear in the dashboard; restart the server after fixing them.

The downloader verifies a pinned SHA-256 checksum. Webcam dependencies are deliberately pinned to MediaPipe 0.10.21 and OpenCV-contrib 4.11.0.86: a smoke test of MediaPipe 0.10.35 emitted a Clearcut telemetry attempt. The pinned version did not emit that message during verification. This is not a network audit of third-party binaries; use an offline environment when strict network isolation is required. See the [upstream telemetry issue](https://github.com/google-ai-edge/mediapipe/issues/6291).

Track **up to two hands**. Frames are mirrored for intuitive pointing, and MediaPipe's handedness labels are swapped to match, so your left hand is shown as Left. Webcams are opened in MJPG at 1280×720/30 FPS on a capture thread; the live FPS is shown on the camera canvas, the Live panel and the header. Each hand (Left/Right slot) has its own twin: hold open hands steady during the first 30 valid frames; use **Recalibrate both hands** after changing setup. This estimates personal bone lengths from MediaPipe output, not physical ground truth. When MediaPipe labels both hands the same, image position assigns the slots; overlapping detections of one physical hand are merged. There is no stable person identity tracking; recalibrate manually if a different hand enters view.

The **Hand reconstruction** panel shows the camera with each hand's skeleton, landmarks and bounding box drawn on top. Choose **Raw feed**, **Halftone** (dot-screen camera) or **Landmarks only** (no image). Preview JPEG frames are streamed only over the localhost WebSocket and are never saved. The **Focus hand** selector picks which hand drives ReflexAI, joint angles and NeuroHand analysis; switching it stops capture and invalidates an active trial. Captures record the focus hand plus a `hands` array with both hands' raw landmarks.

## What is implemented

| Module | MVP behavior |
|---|---|
| Tracking | 21 image and estimated world landmarks, handedness, monotonic capture timestamps; up to two hands with Left/Right slot assignment and duplicate suppression |
| Twin | Median length calibration across 30 frames; 20 tree-bone constraints; 15 geometric interior angles |
| Filtering | Time-aware exponential smoothing with 45 ms time constant; resets after gaps over 250 ms |
| Ghost | Constant velocity extrapolation by 100 ms, then bone constraint projection |
| NeuroHand | Opt-in in-memory raw landmark capture of both hands, JSON export; per-hand Welch PSD with band-power shares (1–4/4–8/8–12 Hz), spectral entropy and peak prominence, 4–12 Hz oscillation RMS (mm), log dimensionless jerk smoothness, tap rate with 95% bootstrap CI, rhythm CV and tap-amplitude trend, PCA posture synergies and k-means pose states; bilateral asymmetry, cross-correlation/lag and coherence; live joint angles and session range of motion for both hands |
| ReflexAI | Random foreperiod, target display acknowledgement, onset/arrival times, response and movement durations, path efficiency, peak speed, sub-movements, Fitts' index of difficulty and throughput, path replay and speed profile; per-hand session median/mean/SD/IQR, bootstrap CI, learning trend, IQR outliers and Fitts' law fit (R²); tracking-gap invalidation, timeout and cancellation |
| Interface | React scene app (Home, Live, Twin, Reflex, Capture) with GSAP blueprint-wipe transitions, Vanta NET background, Lenis smooth scrolling and React Bits text/cursor effects; blueprint-grid theme with varsity (jersey-style) lettering and white halftone and dithered hands, camera feed with landmark overlay (raw/halftone/landmarks-only), rotatable two-hand 3D projection, predicted ghosts, live angles, image-space target, spectral plot and quality messages |

### Capture and analysis

Click **Start capture**, keep one or both hands in view for about 5–15 seconds (at least 2 seconds and 40 samples per hand), then **Stop & analyze**. **Analyze so far** works mid-capture, and switching focus does not interrupt it. Start capture clears the previous capture. **Export JSON** saves only raw landmarks and metadata to your browser's download folder. Capture stops at 18,000 tracked samples. Closing the session discards its in-memory data. No raw frames are transmitted to the browser or saved to disk.

Each raw row has `timestamp` (server `perf_counter` seconds), `source`, `handedness`, `world` and `image` (21×3 each). Timestamps are session-local monotonic values, not UTC dates. Image x/y are normalized; world coordinates are MediaPipe's estimated metres relative to the hand. They do not give absolute room position or calibrated depth accuracy. Smoothed and predicted landmarks are deliberately excluded from raw exports and PSD input.

PSD uses wrist-relative index-tip **z**, linear detrending and SciPy Welch with up to 256 samples per segment. Mild timestamp irregularity is resampled onto a uniform grid. Non-finite and duplicate samples are dropped. A hand is only rejected with fewer than 40 samples, under two seconds or below 8 Hz; slower-than-20 Hz sampling, dropouts over 250 ms (interpolated) and timing jitter above 30% are reported as warnings beside the results. Left–right correlation and coherence use the longest stretch where both hands were tracked without a dropout over 250 ms. Peak selection is restricted to 1–12 Hz, bounded by Nyquist. Still signals report no peak. A peak is a signal characteristic, not a tremor diagnosis; rotation, tracking noise, lighting and voluntary motion affect it.

Taps use raw thumb–index distance normalized by palm width (index-to-little MCP). Hysteresis arms above 0.55 and counts a closing crossing below 0.30, with a 150 ms refractory interval. Incomplete initial pinches are not counted. These heuristic thresholds need validation for any specific application. Demo deliberately includes approximately 2 Hz pinches and a 6 Hz depth oscillation.

### Reaction task and timing limitations

All analytics are exploratory signal and kinematic descriptions computed locally with NumPy/SciPy (deterministic seeds for bootstrap and k-means); they are not clinical scores. In demo mode the synthetic Right hand performs a minimum-jerk reach to each target so the analytics can be previewed; it is not a human result.

Choose the playing hand (Left or Right); only its index tip is drawn, with a glowing trail, and scored. Keep it still and click **Start reaction trial**. After a random 1–3 second wait, move the green cursor to the amber circle. The browser acknowledges target display after two animation callbacks. The server records acknowledgement receipt as `stimulus_timestamp`, movement onset after two consecutive samples above 0.12 normalized units/s and 0.015 displacement, and first target entry within radius 0.045 as arrival. Reaction latency = onset − stimulus; movement duration = arrival − onset. Path efficiency = endpoint displacement / accumulated path from stimulus, bounded to [0,1]. The task times out after ten seconds, invalidates on tracking loss or a gap above 350 ms, and is cancelled when you leave the Reflex scene. The target is only shown (and timed) while it is fully on screen.

These are **software timing estimates**. Acknowledgement receipt is a display proxy, not measured photon onset; camera exposure, inference, sampling, display refresh and local transport add uncertainty. No human cognitive latency is isolated. Targets use normalized 2D image space; this MVP does not test absolute 3D reaching. Synthetic demo movement may miss targets and time out; its outputs are not human results.

## Architecture

```text
OpenCV webcam/video → MediaPipe Tasks (2 hands) → timestamped 21-point hands + JPEG preview
Synthetic two-hand demo ─────────────────────────────┘
                         ├─ Twin per hand: calibration → smoothing → fixed bones → ghost
                         ├─ Capture: raw arrays → quality → Welch / tapping
                         └─ ReflexAI: image fingertip → event timestamps / path
                              FastAPI WebSocket → local React + Canvas scene app
```

`core.py` contains geometry; `analysis.py` contains signal/reaction algorithms; `source.py` isolates webcam access; `server.py` owns a single bounded session. Camera work runs off the async event loop. The CLI binds only to `127.0.0.1`; Host and WebSocket Origin checks restrict browser access. Do not expose this unauthenticated development server publicly or run multiple workers. One dashboard session is supported at a time.

## Scenes and animation

The dashboard is a single-page React app split into five scenes instead of one long scroll: **01 Home** (opening hologram), **02 Live** (hand reconstruction), **03 Twin** (projection), **04 Reflex** and **05 Capture** (NeuroHand + joint angles). Switch with the top nav, the scene cards, the *Next scene* buttons, the bottom dock, the arrow keys or keys 1–5; each scene has its own URL hash (`#/live`, …) so browser back/forward works.

- **GSAP** drives the blueprint wipe between scenes, the staggered scene entrances and Twin view presets.
- **Vanta.js** (NET) draws a faint white node network over the blueprint grid that reacts to the pointer.
- **Lenis** smooth-scrolls scenes taller than the window.
- **React Bits** components (SplitText, DecryptedText, CountUp, Magnet, SpotlightCard, ClickSpark) animate titles, labels, numbers, buttons, panels and clicks. They are vendored in `frontend/src/bits/` under their MIT + Commons Clause license.

The Home hands are always synthetic, so showing your hands to the camera never distorts them (the pointer only tilts them). In Twin projection each hand rotates about its own centre in a fixed column, so the two twins stay apart at every angle; drag the canvas, use the slider/presets, or toggle **Auto orbit**. Animations are skipped when the OS requests reduced motion.

The built UI is committed in `kinetic_twin/static/`, so running KineticTwin needs only Python. To change the UI, install Node 20+ and run:

```bash
cd frontend
npm ci
npm run build   # writes kinetic_twin/static/
npm run dev     # optional: Vite dev server on :5173, proxying /ws to a running backend on :8000
```

## Tests

```powershell
.\.venv\Scripts\python.exe -m pytest -q
cd frontend; npm ci; npm run build  # frontend build check
```

The suite covers bone invariance, velocity extrapolation and gap reset, malformed landmarks and timestamps, joint angles, known-frequency PSD, tapping rates, quality rejection, reaction event timing/path/timeout, two-hand slot assignment and duplicate suppression, camera preview streaming, and integrated WebSocket capture/export and origin rejection. CI runs the camera-free suite on Windows and Linux. See `VALIDATION.md` for actual local verification and limits.

## License and provenance

Original KineticTwin code is MIT licensed. Inspiration: [chrisoh-zip/hand-tracking-model](https://github.com/chrisoh-zip/hand-tracking-model), specifically the hand tracking concept referenced in the project brief. The repository was inspected on 2026-11-28 and no license file was visible. **No source code or assets were copied from it.** Implementation uses the documented MediaPipe Tasks APIs independently. The Graduate varsity font is bundled under the SIL Open Font License (`frontend/public/fonts/OFL.txt`).

References: [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker/python), [SciPy Welch](https://docs.scipy.org/doc/scipy/reference/generated/scipy.signal.welch.html). Third-party dependencies and Google's separately downloaded model retain their own terms; this project's MIT license does not relicense them. The model is not bundled in this repository.

## Future work (not implemented)

- Measured-length calibration, robust anatomical joint limits and persistent hand identity tracking across occlusions.
- Timestamp instrumentation against external hardware and validated motion/quality thresholds.
- Offline capture replay, trial-history export, longer-session storage with explicit consent.
- Learned prediction evaluated against this constant-velocity baseline, uncertainty estimates, and physics-based constraints.
- Clinical validation would require a separate, appropriately governed research effort; this MVP makes no clinical claims.
