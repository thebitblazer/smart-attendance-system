# Demonstration Guide

A 10–12 minute walkthrough for a placement interview or project demo.

## Before the demo

1. Start `MySQL80` and run `start-project.bat`.
2. Check the active teacher profile under Settings.
3. Have 2–3 students ready to appear in front of the camera, or use a prepared class with registered faces.
4. Close other apps that may use the camera.
5. Have one student without a face registration to demonstrate the manual alternative.
6. Keep [Known Limitations](LIMITATIONS.md) in mind so you can speak about them honestly.

## Demo script

### 1. Dashboard (1 minute)

- Open <http://localhost:3000>. Explain the local access setting and optional sign-in.
- Show the dashboard cards and recent sessions.
- Say: "React calls an Express REST API; all database access happens on the server."

### 2. Students and classes (1–2 minutes)

- **Students** → add a student (name, USN, department, semester, section). Show the face status column.
- **Classes & Subjects** → show a class, its subjects, and enrolled students. Explain that a class is a semester/section group and a subject is assigned to a teacher.
- Point out that only active students enrolled in the class will be compared during recognition.

### 3. Face registration (2 minutes)

- **Face Registration** → select a student, tick consent, click **Start camera & capture**.
- The Python camera window opens automatically. Capture three samples with `SPACE` (slight angle changes). Cancel with `ESC` if needed.
- Show the job progress and status. Explain:
  - Three 128-number encodings are produced by `face_recognition`.
  - They are encrypted with AES-256-GCM before being stored in MySQL.
  - Raw images/video are never saved.
  - A student who does not consent can be marked manually later.

### 4. Start attendance (1 minute)

- **Attendance** → choose semester, section, class, subject, camera → **Start Attendance**.
- The Python window opens automatically; the page switches to live monitoring.
- Mention: Node used `spawn` (not `exec`), passed a one-time token through the environment, and Python fetched only this class's consented templates.

### 5. Live recognition (2–3 minutes)

- Have two registered students stand in front of the camera, and optionally an unregistered person.
- Show:
  - Present students appear with name, USN, time and source.
  - Unknown faces are labelled "Unknown" and ignored.
  - A student outside the class is ignored because their encoding was never sent to Python.
  - Present/pending counts and the percentage update every 2 seconds.
- Explain the matching rules: best distance under threshold, at least 0.05 better than the second-best student, confirmed across 3 processed frames, duplicate posts ignored by the database unique key.
- Have a non-consenting student marked with **Mark present** and a reason.
- Click **Stop Attendance** → confirm. The camera closes and remaining pending students become Absent.
- Mention Q/ESC/window close also stop; a crash or camera loss instead creates an Interrupted session and never silently marks absent.

### 6. Reports and corrections (2 minutes)

- **History & reports** → view the session report.
- **Student summaries** → show student summary (total, attended, missed, percentage), filters, and the records tab.
- Click **Correct** on an Absent record, change it to Present with a reason, save. Show the reason in the record.
- Click **Export CSV** on either report tab to download.
- Explain: every correction is transactional and stored in `attendance_corrections` with the teacher, old status, new status and reason.

### 7. Architecture close (1 minute)

Show the flow:

```text
React → Express REST → spawn Python → OpenCV/face_recognition
                  ↑                         │
                  └── token-protected POST ─┘
                            │
                          MySQL
```

Key points to state:

- Backend owns all database logic; Python never touches MySQL.
- `UNIQUE(session_id, student_id)` prevents duplicate attendance.
- Finalization is a transaction; `SELECT ... FOR UPDATE` + `INSERT IGNORE`.
- Face templates are encrypted at rest; the key is only in `.env`.
- Limitations: no anti-spoofing, one webcam cannot cover a large hall reliably, lighting/occlusion/distance matter.
