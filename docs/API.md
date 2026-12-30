# API Reference

Base URL: `http://localhost:5000` (the frontend calls `/api` through the CRA proxy). All request and response bodies are JSON unless noted. With sign-in enabled, authentication uses the httpOnly cookie `sa_token`. Local development uses the first active teacher on loopback unless `LOCAL_ACCESS=false`.

## Conventions

- Errors: `{ "error": "Human readable message", "code": "MACHINE_CODE" }`.
- Common status codes: `400` validation, `401` not logged in / invalid recognition token, `403` forbidden, `404` not found, `409` conflict (duplicate, camera busy, open session), `410` recognition session no longer active, `422` camera start failure / low confidence, `503` database unavailable.
- Teacher-scoped resources: teachers see only their own subjects, sessions and reports; administrators see everything.

## System

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/system/health` | Public | `{status:'ok', database:'connected', timestamp}` |
| GET | `/api/system/cameras` | Teacher | Camera indices 0–3 with `in_use` flags |
| GET | `/api/system/teachers` | Admin | List teachers |

## Authentication

| Method | Path | Auth | Body | Description |
|---|---|---|---|---|
| POST | `/api/auth/login` | Public | `{email, password}` | Sets `sa_token` cookie; returns `{teacher}` |
| POST | `/api/auth/logout` | Public | — | Clears cookie |
| GET | `/api/auth/me` | Teacher | — | Current teacher |
| PATCH | `/api/auth/password` | Teacher | `{current_password, new_password}` | New password min 8 characters |

## Students

| Method | Path | Auth | Body / query | Description |
|---|---|---|---|---|
| GET | `/api/students` | Teacher | `search`, `semester`, `section`, `class_id`, `status=active|inactive` | List students with `face_registered`, `consent_given`, `sample_count` |
| POST | `/api/students` | Teacher | `{name, usn, department, semester, section}` | Create student |
| GET | `/api/students/:id` | Teacher | — | One student |
| PATCH | `/api/students/:id` | Teacher | Any of the create fields | Update student |
| DELETE | `/api/students/:id` | Teacher | — | Deactivate: delete face template + enrollments, keep history |
| POST | `/api/students/:id/activate` | Teacher | — | Reactivate (re-enroll and re-register face) |

## Classes and enrollment

| Method | Path | Auth | Body | Description |
|---|---|---|---|---|
| GET | `/api/classes` | Teacher | `semester`, `section` query | List classes with counts |
| POST | `/api/classes` | Teacher | `{name?, department, semester, section}` | Create class; name auto-generated if omitted |
| GET | `/api/classes/:id` | Teacher | — | One class |
| PATCH | `/api/classes/:id` | Creator/Admin | Partial fields | Update class |
| DELETE | `/api/classes/:id` | Creator/Admin | — | Delete only when no subjects, enrollments or history |
| GET | `/api/classes/:id/students` | Teacher | — | Enrolled students with face status |
| POST | `/api/classes/:id/students` | Teacher | `{student_ids:[...]}` or `{student_id}` | Enroll active students |
| DELETE | `/api/classes/:id/students/:studentId` | Teacher | — | Remove enrollment (blocked while a session is open) |

## Subjects

| Method | Path | Auth | Body / query | Description |
|---|---|---|---|---|
| GET | `/api/subjects` | Teacher | `class_id`, `semester`, `section` | Teachers get own subjects; admin gets all |
| POST | `/api/subjects` | Teacher | `{class_id, subject_code, subject_name, teacher_id?}` | `teacher_id` only assignable by admin |
| PATCH | `/api/subjects/:id` | Owner/Admin | `{subject_code?, subject_name?, teacher_id?}` | Update subject |
| DELETE | `/api/subjects/:id` | Owner/Admin | — | Delete only if no sessions exist |

## Face registration

| Method | Path | Auth | Body | Description |
|---|---|---|---|---|
| POST | `/api/face/registrations` | Teacher | `{student_id, camera_index, consent_given:true}` | Start job; returns `202 {job}`; camera window opens |
| GET | `/api/face/registrations/jobs/:jobId` | Owner/Admin | — | Job status: `starting`, `ready`, `capturing`, `saving`, `completed`, `cancelled`, `failed` |
| POST | `/api/face/registrations/jobs/:jobId/cancel` | Owner/Admin | — | Send STOP to registration camera process |
| DELETE | `/api/face/students/:id` | Teacher | — | Delete face registration (blocked while student has an open session) |
| POST | `/api/face/students/:id/confirm-consent` | Teacher | `{consent_given:true}` | Record consent for an existing template |

## Attendance sessions

| Method | Path | Auth | Body | Description |
|---|---|---|---|---|
| POST | `/api/sessions` | Teacher | `{subject_id, camera_index}` | Validate, create session, spawn Python, wait for READY, return `201 {session, students}` |
| GET | `/api/sessions/current` | Teacher | — | Latest `starting`/`active`/`interrupted` session for the logged-in teacher, or `{session:null, students:[]}` |
| GET | `/api/sessions` | Teacher | `status=completed|all|...`, `date_from`, `date_to`, `semester`, `section`, `class_id`, `subject_id`, `student_id`, `limit`, `offset` | Session history (default `completed`) |
| GET | `/api/sessions/:id` | Owner/Admin | — | Session summary + student rows (`present`, `pending`, `absent`) |
| POST | `/api/sessions/:id/stop` | Owner/Admin | — | Active: graceful STOP, then finalize. Interrupted: finalize. Idempotent for completed |
| POST | `/api/sessions/:id/finalize` | Owner/Admin | — | Alias of `/stop` for interrupted sessions |
| POST | `/api/sessions/:id/resume` | Owner/Admin | — | Interrupted only: new token, restart camera, status active |
| POST | `/api/sessions/:id/manual-present` | Owner/Admin | `{student_id, reason}` | Alternative attendance with required reason; active/interrupted only |

Session response fields include: `status`, `subject_code`, `subject_name`, `class_name`, `department`, `semester`, `section`, `teacher_name`, `session_date`, `started_at`, `end_at`, `camera_index`, `error_code`, `error_message`, `total_students`, `present_count`, `pending_count`, `absent_count`, `attendance_percentage`, `duration_seconds`.

Start-session errors: `409 EMPTY_CLASS`, `409 NO_REGISTERED_FACES`, `409 CAMERA_BUSY`, `409 SESSION_ALREADY_OPEN`, `422 CAMERA_UNAVAILABLE` / other camera-start errors, `504 CAMERA_START_TIMEOUT`.

## Internal recognition API (Python only)

These routes require header `X-Recognition-Token` and are not used by the React app.

| Method | Path | Description |
|---|---|---|
| GET | `/api/internal/recognition/sessions/:sessionId/context` | Returns session info, recognition settings, eligible students with decrypted encodings, and `already_present` IDs. `starting`/`active` only; `410` otherwise. |
| POST | `/api/internal/recognition/sessions/:sessionId/recognitions` | Body `{student_id, match_distance, confirmed_frames}`. Validates active session, class enrollment, consent, threshold and confirmation count. Returns `201 {status:'marked'}`, `200 {status:'already_present'}`, `403 NOT_IN_CLASS`, `422 LOW_CONFIDENCE|NOT_CONFIRMED`, `409 SESSION_NOT_ACTIVE`. |

## Reports and corrections

| Method | Path | Auth | Query / body | Description |
|---|---|---|---|---|
| GET | `/api/reports/summary` | Teacher | `date_from`, `date_to`, `semester`, `section`, `class_id`, `subject_id`, `student_id`, `student` | Per-student `total_classes`, `attended_classes`, `missed_classes`, `percentage` |
| GET | `/api/reports/records` | Teacher | Same filters + `status=present|absent`, `limit` (max 1000), `offset` | Detailed attendance records |
| GET | `/api/reports/export.csv` | Teacher | Same filters + `type=summary|records` | CSV download with UTF-8 BOM and formula-injection escaping |
| POST | `/api/attendance/records/:recordId/correct` | Owner/Admin | `{status:'present'|'absent', reason}` | Correct a completed session record; reason required; audit row inserted |
| GET | `/api/attendance/records/:recordId/corrections` | Owner/Admin | — | Correction history for a record |

Only completed sessions are included in reports. Percentages are calculated as `attended / total_classes × 100`, rounded to two decimals; no records gives `0`.

## Settings

| Method | Path | Auth | Body | Description |
|---|---|---|---|---|
| GET | `/api/settings` | Teacher | — | `{settings, can_edit}` |
| PATCH | `/api/settings` | Admin | `{face_match_threshold?, confirm_frames?, frame_skip?}` | Update recognition settings (ranges validated) |
