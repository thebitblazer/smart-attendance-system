"""Test-only stand-in for recognize_face.py. It uses the same token/context API as the real script."""
import json
import os
import sys
import time
import urllib.error
import urllib.request

SESSION_ID = os.environ["SA_SESSION_ID"]
TOKEN = os.environ["SA_RECOGNITION_TOKEN"]
API_URL = os.environ.get("SA_API_URL", "http://127.0.0.1:5000").rstrip("/")
MODE = os.environ.get("FAKE_RECOGNIZER_MODE", "normal")
COUNT = int(os.environ.get("FAKE_RECOGNIZER_COUNT", "1"))
FORCE_ID = os.environ.get("FAKE_RECOGNIZER_FORCE_ID", "")
HEADERS = {"X-Recognition-Token": TOKEN, "Content-Type": "application/json"}


def event(name):
    print(f"EVENT:{name}", flush=True)


def request_json(method, path, body=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    request = urllib.request.Request(API_URL + path, data=data, headers=HEADERS, method=method)
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status, json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        try:
            payload = json.loads(error.read().decode("utf-8"))
        except Exception:
            payload = {}
        return error.code, payload


if MODE == "camera_error":
    print("EVENT:ERROR:CAMERA_UNAVAILABLE:Simulated camera failure", flush=True)
    sys.exit(1)

try:
    status, context = request_json("GET", f"/api/internal/recognition/sessions/{SESSION_ID}/context")
except Exception as error:
    print(f"EVENT:ERROR:CONTEXT_FAILED:{error}", flush=True)
    sys.exit(1)

if status != 200:
    print(f"EVENT:ERROR:CONTEXT_FAILED:HTTP {status}", flush=True)
    sys.exit(1)

event("READY")
time.sleep(0.25)

students = context.get("students", [])
if FORCE_ID:
    targets = [int(FORCE_ID)]
elif MODE == "duplicate" and students:
    targets = [int(students[0]["student_id"]), int(students[0]["student_id"])]
else:
    targets = [int(student["student_id"]) for student in students[:COUNT]]

for student_id in targets:
    for _ in range(25):
        code, _body = request_json(
            "POST",
            f"/api/internal/recognition/sessions/{SESSION_ID}/recognitions",
            {"student_id": student_id, "match_distance": 0.2, "confirmed_frames": 3},
        )
        if code != 409:
            print(f"EVENT:FAKE_POST_STATUS:{student_id}:{code}", flush=True)
            break
        time.sleep(0.1)

if MODE == "crash":
    print("EVENT:ERROR:PROCESS_EXITED:Simulated crash", flush=True)
    sys.exit(2)

if MODE == "camera_lost":
    event("CAMERA_LOST")
    sys.exit(2)

if MODE == "user_stop":
    print("EVENT:STOPPED:user", flush=True)
    sys.exit(0)

for line in sys.stdin:
    if line.strip().upper() in ("STOP", "QUIT"):
        break
print("EVENT:STOPPED:backend", flush=True)
sys.exit(0)
