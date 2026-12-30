"""Shared helpers for the face registration and recognition scripts."""
import json
import os
import sys
import threading
import time

import cv2
import face_recognition
import numpy as np

ENCODING_LENGTH = 128
# The best match must be closer than the second-best student by at least this
# distance, otherwise the face is considered ambiguous and ignored.
MIN_MATCH_MARGIN = 0.05


def log(*args):
    """Logs go to stderr so stdout stays a clean JSON event channel for Node."""
    print(*args, file=sys.stderr, flush=True)


def emit_event(name, *parts):
    suffix = "".join(f":{part}" for part in parts)
    print(f"EVENT:{name}{suffix}", flush=True)


def emit_result(data):
    print("RESULT:" + json.dumps(data, separators=(",", ":")), flush=True)


def watch_stdin_for_stop(stop_event):
    """Node sends STOP through stdin, or closes the pipe if it exits."""
    def _reader():
        try:
            for line in sys.stdin:
                if line.strip().upper() in ("STOP", "QUIT"):
                    stop_event.set()
                    return
            # EOF: the parent process closed our stdin.
            stop_event.set()
        except Exception:
            stop_event.set()

    thread = threading.Thread(target=_reader, daemon=True)
    thread.start()
    return thread


def match_face(face_encoding, known_encodings, known_owners, threshold, margin=MIN_MATCH_MARGIN):
    """
    Compares one face against all known samples.

    Returns a dictionary:
      accepted      True only when the best student is within threshold and
                    clearly better than the second-best student.
      student_id    Best matching student when accepted, otherwise None.
      distance      Distance to the best student.
      margin        Gap to the second-best student (None if only one student).
      reason        'ok', 'no_known_faces', 'above_threshold' or 'ambiguous'.
    """
    if not known_encodings:
        return {"accepted": False, "student_id": None, "distance": None, "margin": None, "reason": "no_known_faces"}

    distances = face_recognition.face_distance(known_encodings, face_encoding)

    # Keep the closest sample for each student (students can have several samples).
    best_by_owner = {}
    for distance, owner in zip(distances, known_owners):
        distance = float(distance)
        if owner not in best_by_owner or distance < best_by_owner[owner]:
            best_by_owner[owner] = distance

    ranked = sorted(best_by_owner.items(), key=lambda item: item[1])
    best_student, best_distance = ranked[0]
    second_distance = ranked[1][1] if len(ranked) > 1 else None
    margin_value = None if second_distance is None else float(second_distance - best_distance)

    if best_distance > threshold:
        return {
            "accepted": False,
            "student_id": None,
            "best_student_id": best_student,
            "distance": best_distance,
            "margin": margin_value,
            "reason": "above_threshold",
        }

    if margin_value is not None and margin_value < margin:
        return {
            "accepted": False,
            "student_id": None,
            "best_student_id": best_student,
            "distance": best_distance,
            "margin": margin_value,
            "reason": "ambiguous",
        }

    return {
        "accepted": True,
        "student_id": best_student,
        "distance": best_distance,
        "margin": margin_value,
        "reason": "ok",
    }


class ConfirmationTracker:
    """Counts how many recent processed frames matched the same student."""

    def __init__(self, confirm_frames):
        self.confirm_frames = confirm_frames
        self.window = confirm_frames + 2
        self.matches = {}

    def add(self, student_id, processed_frame_number):
        history = self.matches.setdefault(student_id, [])
        if history and history[-1] == processed_frame_number:
            return len(history)
        history.append(processed_frame_number)
        cutoff = processed_frame_number - self.window
        self.matches[student_id] = [frame for frame in history if frame >= cutoff]
        return len(self.matches[student_id])

    def count(self, student_id):
        return len(self.matches.get(student_id, []))

    def clear(self, student_id):
        self.matches.pop(student_id, None)


def open_camera(camera_index):
    """Opens a camera and reads one test frame. Returns None if unavailable."""
    backends = [cv2.CAP_DSHOW, cv2.CAP_ANY] if os.name == "nt" else [cv2.CAP_ANY]
    for backend in backends:
        cap = cv2.VideoCapture(camera_index, backend)
        if cap.isOpened():
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
            cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
            ok, frame = cap.read()
            if ok and frame is not None:
                return cap
        cap.release()
    return None


def window_was_closed(window_name):
    try:
        return cv2.getWindowProperty(window_name, cv2.WND_PROP_VISIBLE) < 1
    except cv2.error:
        return True


def draw_face_box(frame, top, right, bottom, left, label, color):
    cv2.rectangle(frame, (left, top), (right, bottom), color, 2)
    label_top = max(0, bottom - 30)
    cv2.rectangle(frame, (left, label_top), (right, bottom), color, cv2.FILLED)
    cv2.putText(
        frame,
        label[:34],
        (left + 5, bottom - 8),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.5,
        (255, 255, 255),
        1,
        cv2.LINE_AA,
    )


def draw_banner(frame, lines, color=(20, 30, 60)):
    height = 26 * len(lines) + 12
    overlay = frame.copy()
    cv2.rectangle(overlay, (0, 0), (frame.shape[1], height), color, cv2.FILLED)
    cv2.addWeighted(overlay, 0.78, frame, 0.22, 0, frame)
    for index, line in enumerate(lines):
        cv2.putText(
            frame,
            line,
            (12, 24 + index * 24),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            (255, 255, 255),
            1,
            cv2.LINE_AA,
        )


def sleep_briefly(seconds):
    time.sleep(seconds)
