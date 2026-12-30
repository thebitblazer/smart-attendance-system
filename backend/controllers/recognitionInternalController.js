const db = require('../config/db');
const { decryptJson } = require('../utils/encodingCrypto');
const { HttpError, badRequest, conflict } = require('../utils/httpError');
const { parseId, requireInt, requireNumber } = require('../utils/validate');
const { getSettings, getSessionRow } = require('./sessionController');

/**
 * Returns everything the Python process needs for this session:
 * only students enrolled in the session's class who have active, consented encodings.
 */
async function getContext(req, res) {
  const sessionId = req.recognitionSession.session_id;
  const session = await getSessionRow(sessionId);
  if (!session) throw new HttpError(404, 'SESSION_NOT_FOUND', 'Attendance session not found');

  const settings = await getSettings();
  const rows = await db.query(
    `SELECT s.student_id, s.name, s.usn, fr.encodings_encrypted
     FROM class_enrollments ce
     JOIN students s ON s.student_id = ce.student_id
     JOIN face_registrations fr ON fr.student_id = s.student_id
     WHERE ce.class_id = ? AND s.is_active = 1 AND fr.consent_given = 1
     ORDER BY s.name ASC`,
    [session.class_id]
  );

  const students = rows.map((row) => {
    let encodings;
    try {
      encodings = decryptJson(row.encodings_encrypted);
    } catch (error) {
      console.error(`[recognition] Could not decrypt encoding for student ${row.student_id}:`, error.message);
      throw new HttpError(500, 'ENCODING_DECRYPT_FAILED', 'Stored face encoding could not be read. Re-register the student face.');
    }
    if (!Array.isArray(encodings) || encodings.length === 0) {
      throw new HttpError(500, 'INVALID_STORED_ENCODING', 'Stored face encoding is invalid. Re-register the student face.');
    }
    return {
      student_id: row.student_id,
      name: row.name,
      usn: row.usn,
      encodings,
    };
  });

  if (students.length === 0) {
    throw new HttpError(409, 'NO_REGISTERED_FACES', 'No eligible students with active face registrations');
  }

  const presentRows = await db.query(
    "SELECT student_id FROM attendance_records WHERE session_id = ? AND status = 'present'",
    [sessionId]
  );

  res.json({
    session: {
      session_id: session.session_id,
      subject_id: session.subject_id,
      class_id: session.class_id,
      subject_name: session.subject_name,
      class_name: session.class_name,
      camera_index: session.camera_index,
    },
    settings: {
      face_match_threshold: settings.face_match_threshold,
      confirm_frames: settings.confirm_frames,
      frame_skip: settings.frame_skip,
    },
    students,
    already_present: presentRows.map((row) => row.student_id),
  });
}

/**
 * Called by the Python process after a face has matched consistently across frames.
 * This endpoint is the final authority: it re-checks the session, class membership,
 * threshold, confirmation count and duplicate protection before writing to MySQL.
 */
async function submitRecognition(req, res) {
  const sessionId = req.recognitionSession.session_id;
  if (req.recognitionSession.status !== 'active') {
    throw conflict('Session is still starting. Try again in a moment.', 'SESSION_NOT_READY');
  }

  const studentId = parseId(req.body?.student_id, 'Student id');
  const matchDistance = requireNumber(req.body?.match_distance, 'Match distance', {
    min: 0,
    max: 1,
    label: 'Match distance',
  });
  const confirmedFrames = requireInt(req.body?.confirmed_frames, 'Confirmed frames', {
    min: 1,
    max: 100,
    label: 'Confirmed frames',
  });

  const settings = await getSettings();
  if (confirmedFrames < settings.confirm_frames) {
    throw new HttpError(422, 'NOT_CONFIRMED', 'Face match has not been confirmed across enough frames');
  }
  if (matchDistance > settings.face_match_threshold) {
    throw new HttpError(422, 'LOW_CONFIDENCE', 'Face match distance is above the configured threshold');
  }

  const allowed = await db.query(
    `SELECT 1 FROM class_enrollments ce
     JOIN attendance_sessions ses ON ses.class_id = ce.class_id
     JOIN students s ON s.student_id = ce.student_id
     JOIN face_registrations fr ON fr.student_id = s.student_id
     WHERE ses.session_id = ? AND ce.student_id = ? AND s.is_active = 1 AND fr.consent_given = 1
     LIMIT 1`,
    [sessionId, studentId]
  );
  if (allowed.length === 0) {
    throw new HttpError(403, 'NOT_IN_CLASS', 'Student is not eligible for this attendance session');
  }

  const distance = Math.round(matchDistance * 10000) / 10000;
  const result = await db.query(
    `INSERT IGNORE INTO attendance_records
       (session_id, student_id, status, source, match_distance, marked_at)
     SELECT ses.session_id, ?, 'present', 'face', ?, NOW()
     FROM attendance_sessions ses
     WHERE ses.session_id = ? AND ses.status = 'active'
       AND EXISTS (
         SELECT 1 FROM class_enrollments ce
         JOIN students s ON s.student_id = ce.student_id
         JOIN face_registrations fr ON fr.student_id = s.student_id
         WHERE ce.class_id = ses.class_id AND ce.student_id = ?
           AND s.is_active = 1 AND fr.consent_given = 1
       )`,
    [studentId, distance, sessionId, studentId]
  );

  if (result.affectedRows === 1) {
    return res.status(201).json({
      status: 'marked',
      student_id: studentId,
      record_id: result.insertId,
    });
  }

  const sessionRows = await db.query('SELECT status FROM attendance_sessions WHERE session_id = ?', [sessionId]);
  if (sessionRows.length === 0 || sessionRows[0].status !== 'active') {
    throw conflict('Attendance session is no longer active', 'SESSION_NOT_ACTIVE');
  }

  const existing = await db.query(
    'SELECT record_id FROM attendance_records WHERE session_id = ? AND student_id = ?',
    [sessionId, studentId]
  );
  if (existing.length > 0) {
    return res.status(200).json({ status: 'already_present', student_id: studentId, record_id: existing[0].record_id });
  }

  throw badRequest('Recognition could not be recorded because eligibility changed');
}

module.exports = { getContext, submitRecognition };
