# Smart Attendance System

A local classroom attendance application for teachers. A teacher selects a class and subject, starts the webcam, and reviews live attendance. Students without a face template can be marked present manually with a recorded reason.

[Setup](#installation-on-windows) · [Architecture](docs/ARCHITECTURE.md) · [API](docs/API.md) · [Database](docs/DATABASE.md) · [Limitations](docs/LIMITATIONS.md)

## Features

- **Class management** — Search students by name or university seat number (USN), manage subjects, assign teachers and enrol students.
- **Face registration** — Capture three samples with consent. Store encrypted face templates in MySQL and discard the camera frames.
- **Live attendance** — Match enrolled students across multiple frames, ignore uncertain matches and prevent duplicate records.
- **Session recovery** — Resume or explicitly finalize an interrupted session. A camera disconnect leaves pending students unmarked.
- **Reporting** — Filter session history, student summaries and detailed records. Export CSV files and record a reason for each correction.

## Architecture

```mermaid
flowchart LR
    A["React dashboard · 3000"] -->|REST /api| B["Express API · 5000"]
    B -->|SQL transactions| C[(MySQL 8)]
    B -->|Start and stop| D["Python recognition process"]
    D -->|Session token and matches| B
    E[Webcam] -->|Frames| D
```

Express controls the camera process and owns database access. Python requests the enrolled students' consented templates for one session. Express checks each match before writing attendance. A unique constraint on the session and student prevents duplicate marks. The dashboard polls every two seconds while a session is open.

| Layer | Technology |
| --- | --- |
| [Frontend](frontend/) | React 19, CSS, Axios |
| [Backend](backend/) | Node.js, Express 5, mysql2, bcryptjs, JWT |
| [Recognition](ai-model/) | Python 3.10, OpenCV, face_recognition, NumPy |
| [Storage](database/) | MySQL 8, versioned SQL migrations, AES-256-GCM for face templates |

## Prerequisites

The startup scripts target Windows. The tested setup uses Node.js 24 with npm, Python 3.10.11 with the Windows Python launcher, and standalone MySQL 8 running as `MySQL80` on port 3306. You also need Git and a webcam for live capture. If pip needs to compile dlib, install CMake and the Visual Studio C++ build tools.

Use a MySQL account with permission to create and migrate the project database. The backend tests and backup validation also create and remove temporary databases.

## Installation on Windows

Run these PowerShell commands for a **new installation**. Keep the existing environment files and encryption key when upgrading.

### 1. Clone and install dependencies

```powershell
git clone https://github.com/thebitblazer/smart-attendance-system.git
Set-Location smart-attendance-system
npm.cmd ci --prefix backend
npm.cmd ci --prefix frontend
py -3.10 -m pip install -r ai-model/requirements.txt
```

### 2. Configure local access

```powershell
Copy-Item backend/.env.example backend/.env
Copy-Item frontend/.env.example frontend/.env.development
npm.cmd run setup-env --prefix backend
```

Edit `backend/.env` and set `DB_USER` and `DB_PASSWORD` for your MySQL account. The setup command generates missing `JWT_SECRET` and `ENCODING_ENCRYPTION_KEY` values. Keep the encryption key backed up separately from the database. Losing it makes existing templates unreadable.

The frontend example binds the development server to `127.0.0.1`. Keep both servers on loopback. **Local development opens the dashboard without a login** and attributes actions to the first active teacher by ID. Anyone using that computer can access that account. Set `LOCAL_ACCESS=false` in `backend/.env` and restart the backend to require sign-in.

### 3. Initialize MySQL and create the first administrator

Check the service with `Get-Service MySQL80`. If stopped, run `Start-Service MySQL80` in an elevated PowerShell window.

```powershell
Set-Location backend
npm.cmd run migrate
npm.cmd run create-teacher -- --role admin
Set-Location ..
```

Enter the administrator's name, email and password at the prompts. The password prompt echoes input, so use a private terminal.

Use [migrations](database/migrations/) for installation and upgrades. The [schema snapshot](database/schema.sql) is for reference and contains table drop statements. Never import it over a populated database.

## Start and stop

From the project root, run `.\start-project.bat` or double-click it. The launcher checks MySQL and Python, starts both servers and opens [localhost:3000](http://localhost:3000). Check [API health](http://127.0.0.1:5000/api/system/health) if the dashboard cannot load.

1. Add students, then create a class, assign a subject and enrol the students.
2. Under **Face registration**, confirm consent and press Space for each of three samples. At least one enrolled student needs an active template to start a session.
3. Open **Attendance**, select the class, subject and camera, then start attendance. Review pending students and record any manual entries.
4. Select **Stop attendance** to finalize. Remaining pending students become absent. Review the results under **History & reports**.

Run `.\stop-project.bat` after finalizing attendance. This stops the development servers and camera processes while leaving MySQL running.

## Tests and maintenance

Run from the repository root.

```powershell
npm.cmd test --prefix backend
npm.cmd test --prefix frontend -- --watchAll=false --runInBand
py -3.10 -m unittest discover -s ai-model/tests -v
npm.cmd run build --prefix frontend
```

Backend integration tests use a disposable MySQL database and simulated camera processes. [Testing notes](docs/TESTING.md) distinguish these checks from physical webcam tests.

For a validated backup, run `npm.cmd run backup --prefix backend` with `mysql` and `mysqldump` on your PATH. Keep backups, rosters, face templates, exports and credentials out of Git.

## Scope and limitations

This is a supervised classroom project. It has no liveness detection. Lighting, distance, face coverings and photographs can affect results. Review uncertain matches and offer manual attendance to students who decline face registration.

See the [Windows guide](docs/INSTALL_WINDOWS.md), [entity relationship diagram](docs/ER_DIAGRAM.md) and [troubleshooting guide](docs/TROUBLESHOOTING.md).
