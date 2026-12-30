# Known Limitations and Future Improvements

## Recognition limitations

- **No anti-spoofing / liveness detection.** A printed photograph or a phone screen showing a registered student's face can potentially be accepted. The system does not claim to prevent this. Real deployments should add liveness checks or supervised attendance.
- **Single ordinary webcam.** A laptop webcam has limited resolution and field of view. Students far from the camera, seated at the back of a large classroom, or partially blocked by other students may not be detected or recognized reliably.
- **Lighting, pose and occlusion.** Poor light, strong backlight, masks, hands, caps, glasses glare and extreme head angles reduce accuracy. Face encodings are sensitive to these conditions.
- **Ambiguous faces.** The matcher rejects a face if the best match is not at least 0.05 closer than the second-best student. Similar-looking students or poor image quality can therefore cause missed recognition.
- **Threshold trade-off.** Raising the threshold accepts more genuine faces but also increases false matches. The default 0.48 is a reasonable starting point, not a universal value; test with your own students.
- **Model bias and accuracy.** `face_recognition` / dlib models can perform differently across ages, skin tones, genders and image quality. No accuracy percentage is claimed because no controlled evaluation was performed.
- **No recognition of students who are not looking at the camera.** Arrival after the session starts is supported, but the student must be visible to the camera.
- **CPU performance.** Recognition runs on CPU at half resolution and processes every second frame by default. On slower machines, increase `frame_skip` or lower camera resolution.

## Attendance workflow limitations

- **One open session per teacher.** A teacher must resume or finalize an interrupted session before starting a new one. This keeps the dashboard and camera state unambiguous.
- **One camera per session.** Multi-camera rooms are not supported.
- **Single backend process.** Camera locking is enforced in memory plus the database's `active_camera` unique index. Running multiple backend instances against the same database would require moving all locks fully into MySQL.
- **Enrollment snapshot.** Finalization marks currently active enrolled students Absent. If a student is removed from a class during a session, they are not included in that session's final absent rows; existing present records remain.
- **Manual marking is intentionally an exception.** It requires a reason and is shown in reports; it is not designed for routine roll-call.
- **Pressing Q/ESC or closing the camera window finalizes the session**, just like the Stop button. If this was accidental, use Reports to correct records with a reason.
- **Stateless JWT logout.** Logout clears the cookie, but a copied token remains valid until its 8-hour expiry. There is no server-side token revocation list.
- **No login rate limiting.** A production deployment should add rate limiting and account lockout.
- **No teacher self-registration UI.** Accounts are created with the CLI script by an administrator.
- **Localhost binding.** The backend binds to `127.0.0.1` by default. Remote access would require an explicit secure deployment.
- **One database backup command, no schedule.** `npm run backup` validates a backup when run, but no automatic scheduled backups are configured.

## Privacy and security limitations

- **Application-level encryption key management is simple.** The AES-256-GCM key sits in `backend/.env`. There is no KMS, automatic key rotation, or per-student key. Losing the key makes templates unreadable; changing it requires re-registration.
- **No raw image retention.** This is intentional for privacy, but it also means an incorrect recognition cannot be reviewed from a photo afterwards.
- **Database and OS security are deployment responsibilities.** Use strong MySQL credentials, disk encryption, OS access controls and HTTPS in production.
- **Consent is recorded, not verified cryptographically.** The teacher confirms consent in the UI; the system stores who confirmed it and when.
- **Biometric data of minors.** If used in schools, follow applicable institutional and legal consent requirements.
- **CSV exports contain student names and attendance.** Store and share exported files carefully.

## Future improvements

- Liveness / anti-spoofing check (e.g., blink or challenge-response) with proper testing.
- Real-time updates via Server-Sent Events or WebSockets if polling becomes insufficient.
- Multi-camera support and better camera enumeration with device names.
- Per-student key rotation and envelope encryption using a KMS.
- Token revocation list or short-lived access tokens with refresh tokens.
- Login rate limiting and audit log for teacher actions.
- Scheduled automated backups with retention policy.
- Attendance policy rules (late threshold, minimum attendance alerts, notifications).
- Export to Excel/PDF with institutional templates.
- Containerised deployment and HTTPS reverse proxy for a college server.
- Evaluation on a labelled local dataset to measure false-accept and false-reject rates honestly.
