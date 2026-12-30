# Entity-Relationship Diagram

```mermaid
erDiagram
  TEACHERS ||--o{ CLASSES : creates
  TEACHERS ||--o{ SUBJECTS : teaches
  TEACHERS ||--o{ FACE_REGISTRATIONS : registers
  TEACHERS ||--o{ ATTENDANCE_SESSIONS : starts
  TEACHERS ||--o{ ATTENDANCE_RECORDS : "manually marks"
  TEACHERS ||--o{ ATTENDANCE_CORRECTIONS : makes
  TEACHERS ||--o| APP_SETTINGS : updates

  CLASSES ||--o{ SUBJECTS : has
  CLASSES ||--o{ CLASS_ENROLLMENTS : has
  CLASSES ||--o{ ATTENDANCE_SESSIONS : "used in"

  STUDENTS ||--o{ CLASS_ENROLLMENTS : joins
  STUDENTS ||--o| FACE_REGISTRATIONS : has
  STUDENTS ||--o{ ATTENDANCE_RECORDS : receives

  SUBJECTS ||--o{ ATTENDANCE_SESSIONS : "attendance for"
  ATTENDANCE_SESSIONS ||--o{ ATTENDANCE_RECORDS : contains
  ATTENDANCE_RECORDS ||--o{ ATTENDANCE_CORRECTIONS : "audited by"

  TEACHERS {
    int teacher_id PK
    varchar full_name
    varchar email UK
    varchar password_hash
    enum role "teacher|admin"
    tinyint is_active
    timestamp created_at
    timestamp updated_at
  }

  STUDENTS {
    int student_id PK
    varchar name
    varchar usn UK
    varchar department
    tinyint semester "1..8"
    varchar section
    tinyint is_active
    timestamp created_at
    timestamp updated_at
  }

  CLASSES {
    int class_id PK
    varchar name
    varchar department
    tinyint semester "1..8"
    varchar section
    int created_by FK
    timestamp created_at
    timestamp updated_at
  }

  SUBJECTS {
    int subject_id PK
    int class_id FK
    varchar subject_code
    varchar subject_name
    int teacher_id FK
    timestamp created_at
    timestamp updated_at
  }

  CLASS_ENROLLMENTS {
    int class_id PK, FK
    int student_id PK, FK
    timestamp enrolled_at
  }

  FACE_REGISTRATIONS {
    int face_id PK
    int student_id FK, UK
    longtext encodings_encrypted
    tinyint sample_count
    tinyint consent_given
    datetime consent_at
    int registered_by FK
    timestamp created_at
    timestamp updated_at
  }

  ATTENDANCE_SESSIONS {
    int session_id PK
    int subject_id FK
    int class_id FK
    int teacher_id FK
    date session_date
    datetime started_at
    datetime end_at
    enum status "starting|active|interrupted|completed|failed"
    tinyint camera_index
    char recognition_token_hash
    varchar error_code
    varchar error_message
    tinyint active_camera "generated, unique"
    timestamp created_at
    timestamp updated_at
  }

  ATTENDANCE_RECORDS {
    int record_id PK
    int session_id FK
    int student_id FK
    enum status "present|absent"
    enum source "face|manual|system"
    decimal match_distance
    int marked_by FK
    varchar manual_note
    tinyint is_corrected
    datetime marked_at
    timestamp updated_at
  }

  ATTENDANCE_CORRECTIONS {
    int correction_id PK
    int record_id FK
    enum old_status "present|absent"
    enum new_status "present|absent"
    varchar reason
    int corrected_by FK
    timestamp corrected_at
  }

  APP_SETTINGS {
    tinyint setting_id PK "always 1"
    decimal face_match_threshold
    tinyint confirm_frames
    tinyint frame_skip
    int updated_by FK
    timestamp updated_at
  }
```

## Relationship notes

- A **class** is one department + semester + section group. `UNIQUE(department, semester, section)` prevents duplicate class groups.
- A **subject** belongs to one class and is assigned to one teacher. `UNIQUE(class_id, subject_code)` prevents duplicate subject codes in a class.
- **Enrollment** is many-to-many between students and classes. A student may appear in multiple class groups if needed.
- A **student** has at most one face registration (`student_id` is unique). Deleting a student row cascades to the face template; normal deactivation deletes the template explicitly and keeps the student row for history.
- An **attendance session** belongs to one subject, one class and one teacher. `active_camera` is a stored generated column equal to `camera_index` only while the session is `starting` or `active`; its unique index prevents two active sessions from sharing a camera.
- An **attendance record** is unique per `(session_id, student_id)`. `source` records how the initial status was created: `face` (recognized), `manual` (teacher marked during the session), or `system` (Absent written at finalization).
- **Corrections** are an audit trail: each row stores old status, new status, reason, teacher and timestamp. The original attendance record is updated in the same transaction.
- **app_settings** has exactly one row (`setting_id = 1`), enforced by a `CHECK` constraint.
