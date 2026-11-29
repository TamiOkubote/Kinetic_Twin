"""Explicit one-time model download. No network access during app sessions."""
from pathlib import Path
from urllib.request import urlretrieve
import hashlib

URL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"
SHA256 = "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1"


def main():
    path = Path("models/hand_landmarker.task")
    path.parent.mkdir(exist_ok=True)
    if not path.exists():
        temp = path.with_suffix(".download")
        urlretrieve(URL,temp)
        if hashlib.sha256(temp.read_bytes()).hexdigest() != SHA256:
            raise RuntimeError("Downloaded model checksum mismatch; model was not installed")
        temp.replace(path)
    if hashlib.sha256(path.read_bytes()).hexdigest() != SHA256:
        raise RuntimeError("Existing model differs from the pinned official version-1 model")
    print(f"Model: {path}; SHA256: {hashlib.sha256(path.read_bytes()).hexdigest()}")


if __name__ == "__main__": main()
