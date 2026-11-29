# Validation record

Verified on Windows with Python 3.12.14 during the 2026-11-28 build session.

## Automated checks

- `python -m pytest -q`: **14 passed**. One dependency deprecation warning: Starlette currently recommends httpx2 instead of httpx for TestClient. No failed tests.
- `node --check kinetic_twin/static/app.js`: passed.
- Editable package install with camera/test extras: passed, including after downloading the model (explicit package discovery prevents packaging the model directory).
- MediaPipe 0.10.21 loaded the pinned official hand-landmarker model and processed a synthetic blank frame, returning zero hands as expected.
- Actual webcam: ten frames captured and processed successfully, then camera released. No hand was present/detected in those frames. **Real-hand tracking accuracy and latency are not verified.** No camera frames were saved.

## Browser checks

- Local FastAPI dashboard served and connected over WebSocket.
- Synthetic skeleton and ghost rendered; 30-frame calibration reached “Bone lengths locked”; joint angles updated.
- Capture → Stop → Analyze produced 378 raw samples, a 5.965 Hz spectral peak and 1.9997 Hz tapping rate, matching the demo's intended 6 Hz and 2 Hz signals.
- Reaction trial displayed a target, recorded stimulus and movement onset timestamps, then correctly timed out when the synthetic trajectory missed the target. Successful arrival and path efficiency are covered by deterministic unit tests.
- Narrow-window layout inspected; no third-party frontend assets are required.

## Scope limits

These checks establish executable MVP behavior, not measurement validity on human subjects. Physical scale, hand identity, camera/display latency, real-world tapping thresholds, all webcam models and all operating systems remain unvalidated. GitHub CI is supplied but has not been run remotely until publication. ML motion prediction, anatomical physics and clinical assessment are future work.
