# Testing Report

Windows test environment with Node.js 24, Python 3.10, MySQL 8 and Edge.

Tests are separated into **automated tests**, **automated-with-simulation tests**, and **manual physical-camera tests**. Only what was actually executed is marked as passed.

## 1. Commands and results

| Suite | Command | Result |
|---|---|---|
| Backend integration | `cd backend && npm test` | **16 / 16 passed** |
| Python unit tests | `python -m unittest discover -s ai-model/tests -v` | **10 / 10 passed** |
| Frontend unit tests | `cd frontend && CI=true npm test -- --watchAll=false` | **3 / 3 passed** |
| Frontend production build | `cd frontend && npm run build` | **Compiled successfully** |
| Database backup validation | `cd backend && npm run backup` | **Passed**: backup restored into a temporary database; row counts and `CHECKSUM TABLE` matched for all 11 test tables |
| Real camera open / stop | Real `recognize_face.py` against camera 0 via backend API and via UI button click | **Passed**: camera opened, `EVENT:READY`, session active, Stop button closed camera and finalized |
| Real registration camera open / cancel | Real `register_face.py` via API | **Passed**: camera opened, job `ready`, cancel closed camera, job `cancelled`, nothing saved |
| Headless UI walkthrough | Edge at phone, tablet and desktop widths | **Passed** across navigation, forms, attendance and report tabs |


## 2. Backend integration test coverage

`backend/tests/api.test.js` creates a new database named `smart_attendance_test_<random suffix>` for each run and removes it afterward. Existing databases are preserved. Python camera processes are replaced with fixture scripts that speak the same protocol and internal API.

| Test | What it verifies |
|---|---|
| Health and unauthenticated access | Public health; protected routes return 401; wrong password rejected; `/auth/me` works; camera list |
| Settings authorization | Teachers can read but not update; admin update works; invalid threshold rejected |
| Student CRUD | Create, unique USN (case-insensitive), semester validation, search, update |
| Classes, subjects, enrollment | Class creation and duplicate rejection; teacher subject scoping; forbidden edit of another teacher's subject; enrollment idempotency; empty-class and no-faces start rejection |
| Face registration | Consent required; job completes; template stored as `v1:` ciphertext and decrypts to 3×128 numbers; slow job can be cancelled; delete works and second delete returns 404; camera locks released |
| Internal recognition API | Missing/wrong token 401; context includes only enrolled consented students; outside-class student 403; low confidence 422; insufficient confirmation 422; valid mark 201; duplicate returns 200 and leaves one row; completed session returns 410 |
| Session lifecycle and manual present | Start session, fake recognizer marks one student, pending counts, one open session per teacher, camera busy for another teacher, manual present requires reason, duplicate manual rejected, non-enrolled rejected, Stop finalizes Absent rows, repeated Stop idempotent, unique records |
| Reports, CSV, corrections | Summary percentages (100%, 0%), teacher scoping (empty before own session), date/student/status filters, CSV headers and content, correction forbidden for other teacher, reason required, correction updates summary, audit row recorded, session detail shows correction reason |
| Teacher session + Q/ESC stop | Teacher-owned session completes automatically when Python exits with `STOPPED:user`; admin sees aggregated percentages; history scoped per teacher |
| Multiple recognitions | Two students recognized in one session; pending count correct; final report has 2 present, 1 absent |
| Crash / resume / camera lost | Crash → `interrupted`, no Absent rows, new session blocked; resume → active; stop → completed; camera lost → `interrupted` with `CAMERA_LOST`; explicit finalize → completed |
| Camera failure | Python camera error returns 422 `CAMERA_UNAVAILABLE`, session `failed`, camera lock released, no current session |
| Backend restart | `markOrphanedSessions()` turns active session into `interrupted` (`SERVER_RESTARTED`) without marking Absent; finalize works |
| Student deactivation | Face registration deleted, student inactive, attendance records and reports preserved |
| Logout | Auth cookie cleared |

## 3. Python unit test coverage

`ai-model/tests/test_matching.py` uses synthetic 128-dimensional vectors; it does not need a camera.

- Accepts a clear best match using multiple samples.
- Rejects a match above the threshold.
- Rejects an ambiguous match (two students equally close).
- Result is independent of encoding order.
- Multiple faces in one frame are matched independently.
- Unknown input with no known encodings is rejected.
- Confirmation tracker requires multiple recent frames, prunes old frames, and clears state.

## 4. Requirement scenario matrix

| # | Scenario | Verification | Status |
|---|---|---|---|
| 1 | Teacher login works | Backend test + UI login + proxy cookie check | **Passed** |
| 2 | Student registration works | Backend test + UI page walkthrough | **Passed** |
| 3 | Face registration works | Automated job/encryption/cancel/delete tests; real camera open + cancel | **Passed (automated/simulated)**; real 3-sample capture with a human face **manual** |
| 4 | Attendance session starts from website | Headless Edge clicked the Start Attendance button; session opened camera and navigated to live page | **Passed** |
| 5 | Camera opens automatically | Real Python process on camera 0 emitted `EVENT:READY`; backend log confirmed | **Passed** |
| 6 | Registered student is recognized | Fake recognizer posts via real token/context API; backend marks present; matching logic unit-tested | **Passed (simulated)**; real human face **manual** |
| 7 | Multiple visible registered students recognized | Automated two-student session test + independent match unit test | **Passed (simulated logic)**; real two-face camera **manual** |
| 8 | Unknown student is ignored | Matching unit tests reject above-threshold/ambiguous/no-known; backend rejects ineligible IDs | **Passed (logic)**; real unknown face **manual** |
| 9 | Duplicate attendance prevented | Internal API duplicate returns 200 `already_present`; unique key; repeated stop; Python marked set | **Passed** |
| 10 | Students outside selected class ignored | Context excludes non-enrolled student; POST returns 403 `NOT_IN_CLASS` | **Passed** |
| 11 | Live dashboard updates automatically | Polling every 2 s; headless UI observed active → completed transition | **Passed** |
| 12 | Stop Attendance closes camera | Headless Edge clicked Stop → confirmed; real Python released camera; backend log `Recognition stopped (backend)` | **Passed** |
| 13 | Escape and Q correctly stop recognition | Implemented in `recognize_face.py`; exit path `STOPPED:user` covered by fake recognizer test | **Code + simulated pass**; physical key presses **manual** |
| 14 | Remaining students marked absent when finalized | Backend tests and real camera session (0 present → 2 absent) | **Passed** |
| 15 | Attendance history displays correct records | Backend tests + headless UI History page | **Passed** |
| 16 | Attendance percentage calculated correctly | Backend asserts 66.67%, 100%, 50%, 0% cases | **Passed** |
| 17 | CSV export | API assertions and both browser downloads | **Passed** |
| 18 | Camera failure handled correctly | Fake camera error 422 + camera-lost interrupted flow | **Passed (simulated)**; physical unplug **manual** |
| 19 | Unauthorized attendance submissions rejected | 401 no/wrong token, 403 outside class/other teacher, 410 inactive session | **Passed** |
| 20 | Database backup validation | Restore temporary copy and compare table checksums | **Passed** |

## 5. Manual tests still required on your machine

These need a real person in front of the camera and cannot be proven by automation:

1. Register a real student's face with three `SPACE` captures; confirm the job completes and the status table shows 3 samples.
2. Start a session and verify the registered student is marked Present after holding their face in view.
3. Put two registered students in frame and verify both are marked.
4. Show an unregistered person and verify "Unknown" with no attendance record.
5. Show a student from another class and verify they are ignored.
6. Press `Q`, then separately `ESC`, then close the camera window with X; each should stop the camera and finalize the session.
7. Unplug or disable the camera mid-session; verify the session becomes Interrupted and no one is marked Absent automatically.
8. Check lighting, distance and angle limits in your actual classroom; tune the threshold in Settings if needed.
9. Check CSV formatting in your preferred spreadsheet editor.
10. Test on the actual target laptop with the iVCam camera index (usually 1).
