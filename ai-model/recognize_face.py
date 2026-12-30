"""Runs live face recognition for one attendance session.

The Node backend spawns this script, passes a one-time session token through the
environment, and sends STOP through stdin to close the camera gracefully.
"""
import argparse
import os
import sys
import threading
import time

import cv2
import face_recognition
import numpy as np
import requests

from face_utils import (
    ConfirmationTracker,
    draw_banner,
    draw_face_box,
    emit_event,
    emit_result,
    log,
    match_face,
    open_camera,
    watch_stdin_for_stop,
    window_was_closed,
)

WINDOW_NAME = "Smart Attendance - Live Recognition"
PROCESS_SCALE = 0.5
MAX_CONSECUTIVE_READ_FAILURES = 30
MAX_CONSECUTIVE_API_FAILURES = 5


def emit_error(code, message):
    emit_event("ERROR", code, message)
    log(f"ERROR {code}: {message}")


def fetch_context(api_url, session_id, headers):
    url = f"{api_url}/api/internal/recognition/sessions/{session_id}/context"
    response = requests.get(url, headers=headers, timeout=10)
    if response.status_code != 200:
        try:
            detail = response.json().get("error", response.text)
        except ValueError:
            detail = response.text
        raise RuntimeError(f"Context request failed ({response.status_code}): {detail}")
    return response.json()


def post_recognition(api_url, session_id, headers, student_id, distance, confirmed_frames):
    url = f"{api_url}/api/internal/recognition/sessions/{session_id}/recognitions"
    return requests.post(
        url,
        headers=headers,
        json={
            "student_id": student_id,
            "match_distance": round(float(distance), 4),
            "confirmed_frames": int(confirmed_frames),
        },
        timeout=4,
    )


def recognize(session_id, camera_index):
    token = os.environ.get("SA_RECOGNITION_TOKEN", "")
    api_url = os.environ.get("SA_API_URL", "http://127.0.0.1:5000").rstrip("/")
    if not token:
        emit_error("MISSING_TOKEN", "Recognition token was not provided.")
        return 1

    stop_event = threading.Event()
    watch_stdin_for_stop(stop_event)

    headers = {"X-Recognition-Token": token}
    try:
        context = fetch_context(api_url, session_id, headers)
    except Exception as error:
        emit_error("CONTEXT_FAILED", str(error))
        return 1

    settings = context.get("settings", {})
    threshold = float(settings.get("face_match_threshold", 0.48))
    confirm_frames = int(settings.get("confirm_frames", 3))
    frame_skip = max(1, int(settings.get("frame_skip", 2)))

    known_encodings = []
    known_owners = []
    student_names = {}
    for student in context.get("students", []):
        student_id = int(student["student_id"])
        student_names[student_id] = student.get("name") or f"Student {student_id}"
        for encoding in student.get("encodings", []):
            known_encodings.append(np.array(encoding, dtype=np.float64))
            known_owners.append(student_id)

    if not known_encodings:
        emit_error("NO_STUDENTS", "No eligible students with face registrations for this class.")
        return 1

    marked = {int(student_id) for student_id in context.get("already_present", [])}
    tracker = ConfirmationTracker(confirm_frames)
    log(
        f"Session {session_id}: {len(student_names)} student(s), {len(known_encodings)} sample(s), "
        f"threshold={threshold}, confirm_frames={confirm_frames}, frame_skip={frame_skip}"
    )

    cap = open_camera(camera_index)
    if cap is None:
        emit_error("CAMERA_UNAVAILABLE", f"Camera {camera_index} could not be opened. It may be in use by another app.")
        return 1

    emit_event("READY")
    log(f"Recognition camera ready (camera {camera_index}).")

    session = requests.Session()
    last_faces = []
    frame_number = 0
    processed_number = 0
    consecutive_read_failures = 0
    consecutive_api_failures = 0
    stop_reason = None
    exit_code = 0

    try:
        while True:
            if stop_event.is_set():
                stop_reason = "backend"
                break

            ok, frame = cap.read()
            if not ok or frame is None:
                consecutive_read_failures += 1
                if consecutive_read_failures >= MAX_CONSECUTIVE_READ_FAILURES:
                    emit_event("CAMERA_LOST")
                    emit_error("CAMERA_LOST", "Camera disconnected or stopped returning frames.")
                    stop_reason = "camera_lost"
                    exit_code = 2
                    break
                time.sleep(0.03)
                continue
            consecutive_read_failures = 0
            frame_number += 1

            if frame_number % frame_skip == 0:
                processed_number += 1
                small = cv2.resize(frame, (0, 0), fx=PROCESS_SCALE, fy=PROCESS_SCALE)
                rgb_small = np.ascontiguousarray(cv2.cvtColor(small, cv2.COLOR_BGR2RGB), dtype=np.uint8)
                face_locations = face_recognition.face_locations(rgb_small, model="hog")
                face_encodings = face_recognition.face_encodings(rgb_small, face_locations)

                current_faces = []
                for (top, right, bottom, left), face_encoding in zip(face_locations, face_encodings):
                    result = match_face(face_encoding, known_encodings, known_owners, threshold)
                    label = "Unknown"
                    color = (60, 60, 220)

                    if result["accepted"]:
                        student_id = int(result["student_id"])
                        name = student_names.get(student_id, f"Student {student_id}")

                        if student_id in marked:
                            label = f"{name} (Present)"
                            color = (40, 170, 60)
                        else:
                            count = tracker.add(student_id, processed_number)
                            if count >= confirm_frames:
                                try:
                                    response = session.post(
                                        f"{api_url}/api/internal/recognition/sessions/{session_id}/recognitions",
                                        headers=headers,
                                        json={
                                            "student_id": student_id,
                                            "match_distance": round(float(result["distance"]), 4),
                                            "confirmed_frames": count,
                                        },
                                        timeout=4,
                                    )
                                    consecutive_api_failures = 0
                                    if response.status_code in (200, 201):
                                        marked.add(student_id)
                                        tracker.clear(student_id)
                                        emit_event("MATCHED", str(student_id))
                                        label = f"{name} (Present)"
                                        color = (40, 170, 60)
                                        log(f"Marked student {student_id} present (distance {result['distance']:.3f})")
                                    elif response.status_code in (409, 410):
                                        emit_event("STOPPED", "backend")
                                        stop_event.set()
                                        stop_reason = "backend"
                                        break
                                    elif response.status_code == 422:
                                        tracker.clear(student_id)
                                        label = f"{name} (not accepted)"
                                        color = (0, 165, 255)
                                    else:
                                        tracker.clear(student_id)
                                        log(f"Backend rejected recognition ({response.status_code}): {response.text[:200]}")
                                except requests.RequestException as error:
                                    consecutive_api_failures += 1
                                    tracker.clear(student_id)
                                    log(f"Backend request failed ({consecutive_api_failures}/{MAX_CONSECUTIVE_API_FAILURES}): {error}")
                                    if consecutive_api_failures >= MAX_CONSECUTIVE_API_FAILURES:
                                        emit_error("BACKEND_UNREACHABLE", "Backend API is unreachable. Closing camera.")
                                        stop_reason = "backend_unreachable"
                                        exit_code = 3
                                        break
                            else:
                                label = f"{name} (confirming {count}/{confirm_frames})"
                                color = (0, 190, 255)

                    current_faces.append(((top, right, bottom, left), label, color))

                if exit_code != 0:
                    break
                last_faces = current_faces

            preview = frame.copy()
            for (top, right, bottom, left), label, color in last_faces:
                draw_face_box(
                    preview,
                    top * 2,
                    right * 2,
                    bottom * 2,
                    left * 2,
                    label,
                    color,
                )
            draw_banner(
                preview,
                [
                    f"Session {session_id} | Present: {len(marked)}/{len(student_names)}",
                    "Press Q or ESC (or close this window) to stop attendance",
                ],
            )

            cv2.imshow(WINDOW_NAME, preview)
            key = cv2.waitKey(1) & 0xFF
            if key in (27, ord("q"), ord("Q")) or window_was_closed(WINDOW_NAME):
                emit_event("STOPPED", "user")
                stop_reason = "user"
                break
    finally:
        cap.release()
        cv2.destroyAllWindows()

    if stop_reason == "backend" and exit_code == 0:
        emit_event("STOPPED", "backend")
    elif stop_reason == "camera_lost":
        pass
    elif stop_reason == "backend_unreachable":
        pass
    elif stop_reason == "user":
        pass
    else:
        emit_event("STOPPED", stop_reason or "unknown")

    emit_result({"status": "stopped", "reason": stop_reason, "present": sorted(marked)})
    log(f"Recognition stopped ({stop_reason}).")
    return exit_code


def main():
    parser = argparse.ArgumentParser(description="Run live face recognition for an attendance session.")
    parser.add_argument("--session-id", required=True)
    parser.add_argument("--camera-index", type=int, default=0)
    args = parser.parse_args()

    try:
        sys.exit(recognize(args.session_id, args.camera_index))
    except Exception as error:
        emit_error("RECOGNITION_CRASH", str(error))
        log("Unexpected recognition error:", repr(error))
        sys.exit(1)


if __name__ == "__main__":
    main()
