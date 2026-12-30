# Troubleshooting Guide

## `start-project.bat` says MySQL80 is not running

This project uses the standalone **MySQL80** service, not XAMPP MySQL.

```bat
sc query MySQL80
net start MySQL80
```

`net start` needs an elevated Command Prompt. If the service is missing, install MySQL Server 8.0 or check the service name with `Get-Service *mysql*`. Do not start XAMPP MySQL for this project.

## Database connection fails

- Confirm `backend/.env` has the right `DB_USER`, `DB_PASSWORD`, `DB_NAME` and `DB_PORT`.
- Run `npm run migrate` from `backend/` if the database or tables do not exist.
- Test from `backend/`:

  ```bat
  node -e "require('./config/db').query('SELECT 1').then(()=>{console.log('OK');process.exit(0)}).catch(e=>{console.error(e.message);process.exit(1)})"
  ```

- Never paste real passwords into issues, screenshots or commits.

## Backend exits with "JWT_SECRET is missing or too short" or an encryption key error

From `backend/` run:

```bat
node scripts/setup-env.js
```

Then restart the backend. If `ENCODING_ENCRYPTION_KEY` changed after faces were registered, old templates cannot be decrypted; re-register those students.

## Port 3000 or 5000 is already in use

Run `stop-project.bat`, then start again. Or find the listener:

```bat
netstat -ano | findstr :5000
```

Do not kill unrelated applications. The start script refuses to launch a duplicate server if the port is already listening.

## Camera does not open (`CAMERA_UNAVAILABLE`)

- Close other apps using the camera (Teams, Zoom, Camera app, iVCam, browser tabs).
- Try another camera index (0 = laptop webcam, 1+ = external or virtual camera).
- On Windows, check **Settings → Privacy & security → Camera** and allow desktop apps to use the camera.
- If using iVCam, make sure the iVCam client is connected before starting.
- Only one recognition session or registration job can use a given camera at a time.

## Camera opens but no one is recognized

- Make sure the student is **active**, **enrolled in the selected class**, and has a **registered face with consent**.
- Good even lighting, face fully visible, no mask, no extreme angle, reasonable distance from the camera.
- Check that the subject selected on **Start Attendance** belongs to the class where the student is enrolled.
- Try lowering the threshold slightly (Settings → Face match threshold, e.g. 0.48 → 0.50) and test carefully; lowering it increases false matches.
- Recognition needs the same student in at least 3 recent processed frames; hold the face in view for a second or two.
- If the camera shows "Unknown" for a registered student, re-register with three clear samples.

## Student is marked incorrectly or not at all

- Recognition is not perfect. Use **Mark present** on the Live page for a student who cannot be recognized, with a reason.
- After the session, use **Reports → Correct** to fix a record; a reason is required and stored in the audit trail.
- Review [Known Limitations](LIMITATIONS.md), especially about photos/spoofing, lighting, occlusion and camera quality.

## Session is "Interrupted" and the page shows an error

This happens when the Python process crashes, the camera disconnects, or the backend restarts. No remaining student has been marked Absent yet.

- Click **Resume Camera** to reopen the camera on the same session.
- Or click **Finalize Session** to mark remaining students Absent and complete the session.
- If the camera is still held by a dead process, run `stop-project.bat` and start again.

## Q or ESC does not seem to stop the session

The camera window must be focused when pressing Q or ESC. Closing the camera window with its X button also works. The web page updates within about 2 seconds. The **Stop Attendance** button on the page is the primary and most reliable control.

## Face registration job says "Camera ready" but SPACE does nothing

- The OpenCV camera window must be focused, not the browser.
- Exactly one face must be visible and large enough (at least ~90 px), with low blur.
- Press SPACE once per sample; three samples are required. ESC or Q cancels and saves nothing.

## Login works in curl but not in the browser (or vice versa)

- Use <http://localhost:3000>, not `127.0.0.1:3000`, so the cookie and CRA proxy match `CLIENT_ORIGIN=http://localhost:3000`.
- Cookies must be enabled. In production over HTTPS set `COOKIE_SECURE=true`.
- After a backend restart with a new `JWT_SECRET`, old cookies become invalid; sign in again.

## Reports show no data

Reports only include **completed** sessions. Active, interrupted and failed sessions are excluded until finalized. Check filters (date range, class, subject, student) and reset them.

## Tests fail with "Tests must only run against smart_attendance_test"

Backend tests create a unique database named `smart_attendance_test_<random suffix>` and remove it after the run. Ensure the test helper loads before the database configuration and that the MySQL user can create and remove temporary databases.

## Resetting the database for a clean demo

1. Create and validate a backup: `cd backend && npm run backup`.
2. Only if you are sure: drop and recreate **only** `smart_attendance`, then `npm run migrate` and `npm run create-teacher`.
3. Never drop other databases on the same MySQL server.

## Python package errors

```bat
py -3.10 -m pip install -r ai-model\requirements.txt
py -3.10 -c "import cv2, face_recognition, numpy, requests; print('OK')"
```

If `py -3.10` is not found, set `PYTHON_EXECUTABLE` and `PYTHON_ARGS` in `backend/.env` to the correct Python 3.10 executable (for a virtual environment, set `PYTHON_ARGS=` empty).
