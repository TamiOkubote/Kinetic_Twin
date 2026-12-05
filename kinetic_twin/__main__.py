import argparse
import os


def main():
    p = argparse.ArgumentParser(description="Local KineticTwin dashboard")
    p.add_argument("--mode",choices=["demo","camera"],default="demo")
    p.add_argument("--camera",default="0",help="webcam index, or a video file path for offline checks")
    p.add_argument("--model",default="models/hand_landmarker.task")
    p.add_argument("--port",type=int,default=8000)
    a = p.parse_args()
    os.environ.update(KT_MODE=a.mode, KT_CAMERA=str(a.camera), KT_MODEL=a.model)
    import uvicorn
    uvicorn.run("kinetic_twin.server:app", host="127.0.0.1",port=a.port)


if __name__ == "__main__": main()
