"""Captures several face samples and returns their 128-number encodings as JSON."""
import argparse
import sys
import threading
import time

import cv2
import face_recognition

from face_utils import (
    emit_event,
    emit_result,
    log,
    open_camera,
    window_was_closed,
    watch_stdin_for_stop,
)

WINDOW_NAME = "Smart Attendance - Register Face"
MIN_FACE_SIZE = 90
MIN_BLUR_VARIANCE = 35.0
MIN_SAMPLE_DISTANCE = 0.08


def emit_error(code, message):
    emit_event("ERROR", code, message)
    log(f"ERROR {code}: {message}")


def capture_sample(frame, captured_encodings):
    rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
    locations = face_recognition.face_locations(rgb, model="hog")
    if len(locations) == 0:
        return None, "No face detected. Look straight at the camera and try again."
    if len(locations) > 1:
        return None, "Multiple faces detected. Only the student being registered should be visible."

    top, right, bottom, left = locations[0]
    if min(right - left, bottom - top) < MIN_FACE_SIZE:
        return None, "Face is too small. Move closer to the camera."

    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    blur_variance = cv2.Laplacian(gray, cv2.CV_64F).var()
    if blur_variance < MIN_BLUR_VARIANCE:
        return None, "Image is blurry. Hold still and try again."

    encoding = face_recognition.face_encodings(rgb, [locations[0]])[0]
    if captured_encodings:
        distances = face_recognition.face_distance(captured_encodings, encoding)
        if float(min(distances)) < MIN_SAMPLE_DISTANCE:
            return None, "This sample is almost identical to a previous one. Slightly turn your head."

    return encoding, "Sample captured."


def register_face(student_id, camera_index, required_samples):
    stop_event = threading.Event()
    watch_stdin_for_stop(stop_event)

    cap = open_camera(camera_index)
    if cap is None:
        emit_error("CAMERA_UNAVAILABLE", f"Camera {camera_index} could not be opened. It may be in use by another app.")
        return 1

    emit_event("READY")
    log(f"Registration camera ready for student {student_id} (camera {camera_index}).")

    captured = []
    message = "Look at the camera. Press SPACE to capture a sample. ESC or Q cancels."
    last_capture_at = 0.0
    consecutive_failures = 0
    exit_code = 0
    cancelled = False

    try:
        while True:
            if stop_event.is_set():
                cancelled = True
                break

            ok, frame = cap.read()
            if not ok or frame is None:
                consecutive_failures += 1
                if consecutive_failures >= 30:
                    emit_event("CAMERA_LOST")
                    emit_error("CAMERA_LOST", "Camera stopped returning frames.")
                    exit_code = 2
                    break
                continue
            consecutive_failures = 0

            preview = frame.copy()
            progress = f"Samples: {len(captured)}/{required_samples}"
            instructions = "SPACE: capture   ESC/Q: cancel"
            cv2.rectangle(preview, (0, 0), (preview.shape[1], 58), (20, 30, 60), cv2.FILLED)
            cv2.putText(preview, f"Register Face - Student {student_id}   {progress}", (12, 24),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 1, cv2.LINE_AA)
            cv2.putText(preview, message, (12, 48), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (190, 230, 255), 1, cv2.LINE_AA)
            cv2.putText(preview, instructions, (12, preview.shape[0] - 14), cv2.FONT_HERSHEY_SIMPLEX,
                        0.5, (230, 230, 230), 1, cv2.LINE_AA)

            cv2.imshow(WINDOW_NAME, preview)
            key = cv2.waitKey(1) & 0xFF

            if key in (27, ord("q"), ord("Q")) or window_was_closed(WINDOW_NAME):
                cancelled = True
                break

            if key == 32:  # SPACE
                if time.time() - last_capture_at < 0.3:
                    continue
                last_capture_at = time.time()
                encoding, message = capture_sample(frame, captured)
                if encoding is not None:
                    captured.append(encoding)
                    emit_event("CAPTURE", f"{len(captured)}/{required_samples}")
                    log(f"Captured sample {len(captured)}/{required_samples}")
                    if len(captured) >= required_samples:
                        break
    finally:
        cap.release()
        cv2.destroyAllWindows()

    if cancelled:
        emit_result({"status": "cancelled"})
        log("Registration cancelled.")
        return 0

    if exit_code != 0:
        return exit_code

    emit_result({
        "status": "ok",
        "encodings": [encoding.tolist() for encoding in captured],
        "sample_count": len(captured),
    })
    log(f"Registration complete with {len(captured)} samples.")
    return 0


def main():
    parser = argparse.ArgumentParser(description="Register a student's face samples.")
    parser.add_argument("--student-id", required=True)
    parser.add_argument("--camera-index", type=int, default=0)
    parser.add_argument("--samples", type=int, default=3)
    args = parser.parse_args()

    samples = max(1, min(args.samples, 10))
    try:
        sys.exit(register_face(args.student_id, args.camera_index, samples))
    except Exception as error:
        emit_error("REGISTRATION_CRASH", str(error))
        log("Unexpected registration error:", repr(error))
        sys.exit(1)


if __name__ == "__main__":
    main()
