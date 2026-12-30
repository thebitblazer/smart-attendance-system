"""Test-only stand-in for register_face.py. It never opens a camera."""
import argparse
import json
import os
import sys
import time

parser = argparse.ArgumentParser()
parser.add_argument("--student-id", required=True)
parser.add_argument("--camera-index", type=int, default=0)
parser.add_argument("--samples", type=int, default=3)
args = parser.parse_args()

print("EVENT:READY", flush=True)

if os.environ.get("FAKE_REGISTER_MODE") == "slow":
    for line in sys.stdin:
        if line.strip().upper() in ("STOP", "QUIT"):
            print("EVENT:STOPPED:backend", flush=True)
            break
    print("RESULT:" + json.dumps({"status": "cancelled"}), flush=True)
    sys.exit(0)

samples = max(1, args.samples)
encodings = []
for index in range(samples):
    time.sleep(0.05)
    print(f"EVENT:CAPTURE:{index + 1}/{samples}", flush=True)
    encodings.append([round(((index * 37 + j) % 100) / 100.0, 4) for j in range(128)])

print(
    "RESULT:" + json.dumps({"status": "ok", "encodings": encodings, "sample_count": samples}),
    flush=True,
)
sys.exit(0)
