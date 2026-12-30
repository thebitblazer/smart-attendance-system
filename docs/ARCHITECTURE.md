# System Architecture

## 1. Components

| Component | Responsibility |
|---|---|
| **React frontend** (`frontend/`, port 3000) | Teacher UI. Sends REST requests through the CRA dev proxy to `/api`; polls the live session every 2 seconds. |
| **Express API** (`backend/`, port 5000, bound to `127.0.0.1`) | Authentication, validation, SQL, attendance rules, reports, CSV export, Python process management, camera locking. |
| **Python recognition process** (`ai-model/`) | Opens the camera, captures face encodings, matches faces, confirms matches across frames, and reports candidate matches to the API. It never connects to MySQL. |
| **MySQL 8** (`smart_attendance`) | Single source of truth for teachers, students, classes, subjects, enrollments, encrypted face templates, sessions, attendance records, corrections and settings. |
| **Local backup storage** (`database/backups/`, gitignored) | Validated logical database backups. |

Local development on loopback uses the first active teacher by default. Set `LOCAL_ACCESS=false` to require teacher authentication.

The backend is the only component that reads or writes the database. Python receives exactly the data it needs for one session through an authenticated internal API.

## 2. Request flow

```mermaid
sequenceDiagram
  participant T as Teacher (React)
  participant E as Express API
  participant P as Python process
  participant M as MySQL

  T->>E: POST /api/sessions {subject_id, camera_index}
  E->>M: Validate subject, class, enrollments, faces; insert session (starting) + token hash
  E->>P: spawn with SA_SESSION_ID, SA_RECOGNITION_TOKEN, SA_API_URL
  P->>E: GET /api/internal/recognition/sessions/:id/context
  E->>M: Read enrolled, consented students + encrypted templates
  E-->>P: Session settings + decrypted encodings (localhost only)
  P->>P: Open camera, emit EVENT:READY
  P-->>E: EVENT:READY (stdout)
  E->>M: status = active, started_at = NOW()
  E-->>T: 201 session detail
  loop every 2 seconds
    T->>E: GET /api/sessions/:id
    E->>M: Session + present/pending students
    E-->>T: Live dashboard data
  end
  P->>P: Detect faces, match, confirm across frames
  P->>E: POST .../recognitions {student_id, match_distance, confirmed_frames}
  E->>M: Re-validate; INSERT IGNORE attendance_records
  E-->>P: 201 marked / 200 already_present
  T->>E: POST /api/sessions/:id/stop
  E->>P: write "STOP\n" to stdin
  P->>P: Release camera, destroy window, exit
  E->>M: Transaction: insert Absent rows for remaining students, status = completed
  E-->>T: Final session report
```

## 3. Session state machine

```mermaid
stateDiagram-v2
  [*] --> starting: teacher starts session
  starting --> active: Python emits READY
  starting --> failed: camera error / timeout
  active --> completed: Stop button / Q / ESC / window close
  active --> interrupted: crash / camera lost / backend restart
  interrupted --> active: Resume Camera
  interrupted --> completed: Finalize Session
  completed --> [*]
  failed --> [*]
```

- **starting** — row exists, Python is opening the camera. A unique generated column on `attendance_sessions` prevents two starting/active sessions from using the same camera.
- **active** — recognition is running; recognized students are inserted as `present`; everyone else is derived as `pending`.
- **interrupted** — the camera process stopped unexpectedly or the backend restarted. **No student is marked Absent automatically.** The teacher can resume (same session, new token) or explicitly finalize.
- **completed** — a transaction inserts `absent` rows for every active enrolled student without a record, sets `end_at`, clears the token, and makes the report immutable except through audited corrections.
- **failed** — the camera could not start. The camera lock is released and the teacher sees the error.

`POST /api/sessions/:id/stop` and `/finalize` are idempotent: finalization locks the session row with `SELECT ... FOR UPDATE`, uses `INSERT IGNORE` with `UNIQUE(session_id, student_id)`, and returns the completed session if called again.

## 4. Python process protocol

Node starts Python with `child_process.spawn` (no shell), passing:

| Channel | Value |
|---|---|
| Args | `--session-id`, `--camera-index` (registration also gets `--student-id`, `--samples`) |
| Environment | `SA_SESSION_ID`, `SA_RECOGNITION_TOKEN`, `SA_API_URL`, `SA_CAMERA_INDEX` |
| stdin | `STOP\n` to request a graceful stop; EOF also stops |
| stdout | Machine-readable lines: `EVENT:READY`, `EVENT:CAPTURE:1/3`, `EVENT:MATCHED:<id>`, `EVENT:STOPPED:<reason>`, `EVENT:ERROR:<code>:<message>`, `EVENT:CAMERA_LOST`, `RESULT:{...}` |
| stderr | Human-readable logs (forwarded to the backend console) |

Exit reasons:

| Situation | Python behaviour | Backend behaviour |
|---|---|---|
| Stop button clicked | stdin `STOP` → releases camera → `EVENT:STOPPED:backend`, exit 0 | Finalizes session |
| Q / ESC / window close | `EVENT:STOPPED:user`, exit 0 | Finalizes session (explicit user stop) |
| Camera open fails | `EVENT:ERROR:CAMERA_UNAVAILABLE`, exit 1 | Marks session `failed`; returns 422 |
| Camera stops returning frames | `EVENT:CAMERA_LOST`, exit 2 | Marks session `interrupted`; no absent rows |
| Python crashes | non-zero exit | Marks session `interrupted`; no absent rows |
| Backend exits / stdin closes | stop event set, releases camera, exit 0 | On next start, any open session becomes `interrupted` |
| Backend unreachable while running | 5 failed recognition POSTs → exit 3 | Session is marked `interrupted` on next backend start |
| Registration cancelled / closed | `RESULT:{status:'cancelled'}`, exit 0 | Job becomes `cancelled`; nothing saved |

### Camera locking

`backend/services/processManager.js` keeps an in-memory map of `cameraIndex → {type, id, teacherId}`. A camera cannot be used by two recognition sessions or by a registration job and a session at the same time. MySQL also enforces one starting/active session per camera through the stored generated column `active_camera` and its unique index. If an external application (for example iVCam or a video-call app) holds the camera, Python reports `CAMERA_UNAVAILABLE` and the teacher sees the message.

## 5. Face matching and confirmation

1. Registration captures three samples. Each sample must contain exactly one face, be at least 90 px, pass a blur check, and not be nearly identical to a previous sample.
2. Encodings are 128-dimensional vectors produced by `face_recognition` (dlib). They are stored as an array of three vectors, encrypted with AES-256-GCM.
3. For each detected face in a processed frame, Python computes the distance to every sample of every eligible student and keeps the closest sample per student.
4. A match is accepted only when:
   - `best_distance <= face_match_threshold` (default 0.48), and
   - the gap to the second-best student is at least `0.05` (ambiguous faces are ignored).
5. The same student must match in `confirm_frames` recent processed frames (default 3) before Python posts a recognition. Only every `frame_skip`-th frame is processed (default 2), at half resolution, which keeps CPU usage reasonable.
6. The backend re-validates everything: active session, valid token, student enrolled in the session's class, active student, consent given, distance within the configured threshold, enough confirmation frames. Only then does it insert the record.
7. Unknown faces and students from other classes are never posted and are drawn as "Unknown".

## 6. Authentication and authorization

- Passwords are hashed with `bcryptjs` (cost 12).
- Login returns a JWT in an httpOnly, SameSite=Lax cookie (`sa_token`), valid for 8 hours. In production set `COOKIE_SECURE=true` and serve over HTTPS.
- `requireAuth` verifies the JWT and reloads the active teacher from MySQL on each request.
- Teachers can manage students, classes, enrollments and faces; they can create subjects for themselves and start sessions only for subjects assigned to them. Session details, reports and corrections are scoped to the owning teacher.
- Administrators can view/manage all subjects, sessions and reports and can change global recognition settings.
- Internal recognition routes are not protected by the teacher cookie. They require `X-Recognition-Token`, a random 32-byte token generated per session and passed to Python only through its environment. Only its SHA-256 hash is stored in `attendance_sessions`; the token is cleared when the session stops.

## 7. Encryption at rest

`backend/utils/encodingCrypto.js` encrypts the JSON encoding array with AES-256-GCM:

- Key: 32 bytes from `ENCODING_ENCRYPTION_KEY` (64 hex characters) in `backend/.env`.
- Random 12-byte IV per encryption.
- Stored format: `v1:<iv base64>:<auth tag base64>:<ciphertext base64>`.
- Decryption happens only in the backend when Python requests session context.
- Losing or changing the key makes existing templates unreadable; affected students must re-register. The key must never be committed.

## 8. Failure handling summary

| Failure | Handling |
|---|---|
| Database unavailable at startup | Server exits with a clear message; `start-project.bat` reports it. |
| Database error during a request | Central error handler returns a generic message and logs details; no SQL text leaks. |
| Camera unavailable / in use | Python reports the error; session `failed`; HTTP 422 with a readable message. |
| Camera disconnects mid-session | Python exits with `CAMERA_LOST`; session `interrupted`; teacher can resume or finalize. |
| Python crash | Session `interrupted`; no absent rows; teacher decides. |
| Backend crash/restart | On startup, open sessions become `interrupted`; Python detects closed stdin/backend failure and releases the camera. |
| Duplicate recognition | `INSERT IGNORE` + unique key; Python also tracks marked students. |
| Duplicate finalization | Row lock + idempotent status check + unique key. |
| Empty class / no registered faces | Start is rejected with a specific error code. |
| Student outside class | Not included in context; backend also rejects with 403 `NOT_IN_CLASS`. |
| Invalid or missing session token | 401; inactive session returns 410. |
| Student deactivated during active session | Removed from enrollments; existing present records remain; not marked absent at finalization. |

## 9. Why these technologies

- **React** — component-based UI; simple state and polling are enough for a classroom dashboard.
- **Node.js + Express** — JavaScript on the server, easy REST APIs, and `child_process` manages the Python process cleanly.
- **MySQL** — relational data with clear relationships, foreign keys, unique constraints and transactions; ideal for attendance records.
- **Python + OpenCV + `face_recognition`** — existing working face pipeline; no paid API and no heavy deep-learning framework.
- **No Docker/Redis/queues** — unnecessary for a single-teacher local deployment and harder to explain.
