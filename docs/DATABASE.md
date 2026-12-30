# Database Guide

## 1. Overview

- DBMS: **MySQL 8.0** (tested on 8.0.46), InnoDB, `utf8mb4_0900_ai_ci`.
- Database name: `smart_attendance`.
- Access: `mysql2/promise` connection pool in `backend/config/db.js`; credentials come from `backend/.env` (never hardcoded).
- Schema source of truth: `database/migrations/` applied with `npm run migrate` from `backend/`.
- `database/schema.sql` is a structure-only export for reference or a brand-new database. **Do not run it on an existing database** — it contains `DROP TABLE IF EXISTS`. Use migrations on existing databases.

## 2. Tables

### `teachers`
Stores login accounts. `email` is unique, `password_hash` is bcrypt, `role` is `teacher` or `admin`, `is_active` blocks disabled accounts.

### `students`
`usn` is unique (stored uppercase), `semester` is constrained to 1–8, `section` is uppercase. `is_active = 0` means deactivated; deactivation deletes the face registration and enrollments but keeps attendance history.

### `classes`
A class group: `name`, `department`, `semester`, `section`, `created_by`. Unique key `(department, semester, section)`.

### `subjects`
`subject_code`, `subject_name`, `class_id`, `teacher_id`. Unique key `(class_id, subject_code)`. Index on `teacher_id` for teacher-scoped queries.

### `class_enrollments`
Composite primary key `(class_id, student_id)`; index on `student_id`. Foreign keys restrict deletion of classes/students that still have enrollments.

### `face_registrations`
One row per student (`UNIQUE(student_id)`). `encodings_encrypted` stores the AES-256-GCM payload of 1–10 128-number face encodings (normally 3 samples). `consent_given`, `consent_at`, `registered_by` record consent. `ON DELETE CASCADE` from `students` ensures biometric cleanup if a student row is ever hard-deleted.

### `attendance_sessions`
One row per attendance session. Important columns:

- `status`: `starting`, `active`, `interrupted`, `completed`, `failed`.
- `started_at` / `end_at`: set when active / finalized.
- `recognition_token_hash`: SHA-256 hex of the per-session Python token; set to `NULL` when not active.
- `active_camera`: stored generated column = `camera_index` when status is `starting` or `active`, else `NULL`; `UNIQUE` index enforces one open session per camera.
- Indexes: `(teacher_id, status)`, `(class_id, session_date)`, `(subject_id, session_date)`, `status`.

### `attendance_records`
- `status`: `present` or `absent`.
- `source`: `face`, `manual`, or `system` (Absent inserted at finalization).
- `match_distance`: face distance for recognized records.
- `marked_by`, `manual_note`: set for manual entries.
- `is_corrected`: set when a correction has been applied.
- **`UNIQUE(session_id, student_id)`** prevents duplicate attendance.
- Indexes: `(student_id, status)`, `(session_id, status)`, `marked_by`.

### `attendance_corrections`
Audit log: `record_id`, `old_status`, `new_status`, `reason`, `corrected_by`, `corrected_at`. Rows are never updated or deleted by the application.

### `app_settings`
Single row (`CHECK (setting_id = 1)`) with `face_match_threshold` (0.350–0.600), `confirm_frames` (2–5), `frame_skip` (1–5).

### `schema_migrations`
Tracks applied migration filenames. Managed by `backend/scripts/migrate.js`.

## 3. Normalization

The schema is in third normal form:

- Teachers, students, classes and subjects are separate entities; a subject does not repeat class or teacher details.
- Enrollment is a junction table instead of a list of students inside a class row.
- A session stores only references to subject/class/teacher; attendance rows store only per-student status.
- Corrections are separated from attendance records so the current state and the audit history do not duplicate each other.

## 4. Transactions and concurrency

| Operation | Protection |
|---|---|
| Start session | Application camera lock + DB check + unique `active_camera` index. |
| Recognition insert | Conditional `INSERT IGNORE ... SELECT` only while session status is `active`, plus unique `(session_id, student_id)`. |
| Finalize session | `SELECT ... FOR UPDATE` on the session row; `INSERT IGNORE` Absent rows for enrolled students without a record; status update to `completed`. Safe to retry. |
| Manual correction | Transaction locks the record, checks session is completed and status differs, updates the record, inserts an audit row. |
| Deactivate student | Transaction deletes face registration and enrollments, then sets `is_active = 0`. |

## 5. Migrations

Run from `backend/`:

```bat
npm run migrate
```

The runner creates the database if needed, creates `schema_migrations`, and applies each `database/migrations/*.sql` file once in filename order.

Current migrations:

1. `001_schema.sql` — fresh normalized schema.
2. `002_attendance_source_system.sql` — adds `system` to `attendance_records.source`.

To run against another database (for example the test database):

```bat
set DB_NAME=smart_attendance_test
npm run migrate
```

## 6. Backup and restore

Create and validate a backup:

```bat
cd backend
npm run backup
```

`scripts/backup-db.js` runs `mysqldump --single-transaction`, writes to `database/backups/`, restores it into a temporary database, compares row counts and `CHECKSUM TABLE` results, and then drops the temporary database. Backups contain real student data and are gitignored.

Restore example (only when you intend to replace the current database):

```bat
mysql -u root -p smart_attendance < ..\database\backups\smart_attendance_YYYYMMDDHHMMSS.sql
```

## 7. Resetting for a fresh start

This is destructive and should only be done after a validated backup:

```sql
DROP DATABASE smart_attendance;
CREATE DATABASE smart_attendance CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
```

Then run `npm run migrate` and create a teacher with `npm run create-teacher`. Never run reset commands against unrelated databases.
