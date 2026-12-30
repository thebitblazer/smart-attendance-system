# Windows Installation Guide

Tested environment: Windows 11, Node.js 24, npm 11, Python 3.10.11, standalone MySQL Server 8.0 (`MySQL80` service), VS Code.

## 1. Prerequisites

- **Node.js** (LTS or newer) with npm.
- **Python 3.10.11** installed and available as `py -3.10` (or `python`).
- **MySQL Server 8.0** installed as the Windows service **`MySQL80`** on port 3306. Do not use the XAMPP MySQL service for this project.
- A webcam (laptop camera, USB camera, or iVCam virtual camera).

Check:

```bat
node --version
npm --version
py -3.10 --version
sc query MySQL80
```

`sc query MySQL80` should show `STATE : 4 RUNNING`. If it is stopped, run `net start MySQL80` from an elevated Command Prompt.

## 2. Python packages

Install the packages from the repository root.

```bat
py -3.10 -m pip install -r ai-model\requirements.txt
```

Verify:

```bat
py -3.10 -c "import cv2, face_recognition, numpy, requests; print('Python packages OK')"
```

## 3. Backend environment

Copy `frontend/.env.example` to `frontend/.env.development` to bind React to loopback. Copy `backend/.env.example` to `backend/.env` and fill in your MySQL credentials.

```ini
DB_HOST=localhost
DB_PORT=3306
DB_USER=smart_attendance_app
DB_PASSWORD=
DB_NAME=smart_attendance
```

Then, from `backend/`:

```bat
node scripts/setup-env.js
```

This adds any missing keys without overwriting existing ones, including:

- `JWT_SECRET` — random 32-byte hex secret for login tokens.
- `ENCODING_ENCRYPTION_KEY` — random 32-byte hex key for AES-256-GCM face-template encryption.
- `HOST=127.0.0.1`, `PORT=5000`, `CLIENT_ORIGIN=http://localhost:3000`.
- `PYTHON_EXECUTABLE=py`, `PYTHON_ARGS=-3.10` (Windows defaults).
- `COOKIE_SECURE=false` for local HTTP.

Never commit `.env`. Keep `ENCODING_ENCRYPTION_KEY` safe: if it is lost or changed, existing face templates cannot be decrypted and students must re-register.

## 4. Install Node dependencies

```bat
cd backend
npm install
cd ..\frontend
npm install
```

## 5. Create or upgrade the database

From `backend/`:

```bat
npm run migrate
```

This creates the `smart_attendance` database if needed and applies `database/migrations/*.sql` once each.

Create the first administrator:

```bat
npm run create-teacher -- --role admin
```

To avoid putting the password in command history, set `TEACHER_PASSWORD` in the shell or omit `--password` to be prompted. Use `--update` to reset an existing account:

```bat
npm run create-teacher -- --name "Admin Teacher" --email admin@example.org --role admin --update
```

Additional teachers can be created with `--role teacher`. Only administrators can change global recognition settings and view all teachers' reports; teachers manage their own subjects and sessions.

## 6. Start the application

Double-click **`start-project.bat`** in the project root. It:

1. Checks the `MySQL80` service and starts it if needed (never XAMPP MySQL).
2. Checks Node.js, Python 3.10 and the Python packages.
3. Checks `backend/.env` and verifies the database connection.
4. Installs missing `node_modules`.
5. Starts backend and frontend in separate terminal windows if they are not already running.
6. Waits for the API health check and frontend, then opens <http://localhost:3000>.

The Python recognition module is **not** started at application startup. It is launched by the backend only when a teacher starts a session or registers a face.

Manual start (two terminals):

```bat
cd backend
npm start
```

```bat
cd frontend
npm start
```

## 7. Stop the application

Run **`stop-project.bat`** in the project root. It stops the project's Node processes on ports 3000 and 5000 and any Python process running `ai-model\recognize_face.py` or `register_face.py`. It leaves `MySQL80` running.

If a session was active when the backend was force-stopped, the session becomes `interrupted` the next time the backend starts; no students are marked Absent automatically.

## 8. First-use checklist

1. Open <http://localhost:3000>. Local development opens the first active teacher profile. Set `LOCAL_ACCESS=false` and restart to require login.
2. Add students in **Students**.
3. Create a class, add a subject assigned to you, and enroll students in **Classes & Subjects**.
4. Register faces in **Face Registration** (consent required; three `SPACE` captures).
5. Start a session in **Attendance**. Allow camera access if Windows asks.
6. Review the live session, then stop the session.
7. Review **History & reports**.

## 9. Backups

From `backend/`:

```bat
npm run backup
```

This writes a full SQL dump to `database/backups/`, restores it into a temporary database, compares row counts and table checksums, and removes the temporary database. Backups are gitignored.

## 10. Production notes

For a real deployment:

- Serve the built frontend over HTTPS, set `COOKIE_SECURE=true`, and use a strong MySQL password.
- Keep the backend bound to `127.0.0.1` unless remote access is intentionally configured with TLS and firewall rules.
- Store `backend/.env` and `ENCODING_ENCRYPTION_KEY` securely; back up the key separately from the database.
- Enable MySQL disk encryption or OS-level disk encryption for data-at-rest protection beyond the application-level encoding encryption.
- Take regular backups and test restores.
