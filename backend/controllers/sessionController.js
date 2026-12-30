const crypto = require('crypto');
const db = require('../config/db');
const processManager = require('../services/processManager');
const { HttpError, badRequest, notFound, conflict } = require('../utils/httpError');
const {
  parseId,
  requireInt,
  requireString,
  requireEnum,
  has,
} = require('../utils/validate');
const { isAdmin } = require('../middleware/auth');
const { requireSubject } = require('./subjectController');

const ACTIVE_STATUSES = ['starting', 'active', 'interrupted'];
const DEFAULT_SETTINGS = { face_match_threshold: 0.48, confirm_frames: 3, frame_skip: 2 };

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

function canAccessSession(session, teacher) {
  return isAdmin(teacher) || session.teacher_id === teacher.teacher_id;
}

function durationSeconds(startedAt, endAt) {
  if (!startedAt) return 0;
  const start = new Date(String(startedAt).replace(' ', 'T'));
  const end = endAt ? new Date(String(endAt).replace(' ', 'T')) : new Date();
  return Math.max(0, Math.floor((end.getTime() - start.getTime()) / 1000));
}

async function getSettings(queryable = db) {
  const rows = await queryable.query('SELECT face_match_threshold, confirm_frames, frame_skip FROM app_settings WHERE setting_id = 1');
  if (rows.length === 0) return { ...DEFAULT_SETTINGS };
  return {
    face_match_threshold: Number(rows[0].face_match_threshold),
    confirm_frames: Number(rows[0].confirm_frames),
    frame_skip: Number(rows[0].frame_skip),
  };
}

async function getSessionRow(sessionId, queryable = db) {
  const rows = await queryable.query(
    `SELECT ses.session_id, ses.subject_id, ses.class_id, ses.teacher_id, ses.session_date,
            ses.started_at, ses.end_at, ses.status, ses.camera_index, ses.error_code, ses.error_message,
            ses.created_at, ses.updated_at,
            sub.subject_code, sub.subject_name,
            c.name AS class_name, c.department, c.semester, c.section,
            t.full_name AS teacher_name
     FROM attendance_sessions ses
     JOIN subjects sub ON sub.subject_id = ses.subject_id
     JOIN classes c ON c.class_id = ses.class_id
     JOIN teachers t ON t.teacher_id = ses.teacher_id
     WHERE ses.session_id = ?`,
    [sessionId]
  );
  return rows[0] || null;
}

async function buildSessionSummary(row) {
  const sessionId = row.session_id;
  const counts = await db.query(
    `SELECT
       SUM(status = 'present') AS present_count,
       SUM(status = 'absent') AS absent_count,
       COUNT(*) AS record_count
     FROM attendance_records WHERE session_id = ?`,
    [sessionId]
  );
  const presentCount = Number(counts[0].present_count || 0);
  const absentCount = Number(counts[0].absent_count || 0);
  const recordCount = Number(counts[0].record_count || 0);

  let total;
  if (row.status === 'completed') {
    total = recordCount;
  } else {
    const enrolled = await db.query(
      `SELECT COUNT(*) AS c FROM class_enrollments ce
       JOIN students s ON s.student_id = ce.student_id
       WHERE ce.class_id = ? AND s.is_active = 1`,
      [row.class_id]
    );
    total = Number(enrolled[0].c || 0);
  }

  const pendingCount = row.status === 'completed' ? 0 : Math.max(0, total - presentCount);

  return {
    ...row,
    total_students: total,
    enrolled_count: total,
    present_count: presentCount,
    absent_count: row.status === 'completed' ? Math.max(absentCount, total - presentCount) : absentCount,
    pending_count: pendingCount,
    attendance_percentage: total > 0 ? round2((presentCount / total) * 100) : 0,
    duration_seconds: durationSeconds(row.started_at, row.end_at),
  };
}

async function getSessionStudents(sessionId, sessionStatus, classId) {
  if (sessionStatus === 'completed') {
    const rows = await db.query(
      `SELECT ar.record_id, ar.student_id, s.name, s.usn, s.department, s.semester, s.section,
              ar.status, ar.source, ar.match_distance, ar.marked_at, ar.is_corrected, ar.manual_note,
              t.full_name AS marked_by_name,
              (SELECT ac.reason FROM attendance_corrections ac
                WHERE ac.record_id = ar.record_id ORDER BY ac.correction_id DESC LIMIT 1) AS correction_reason
       FROM attendance_records ar
       JOIN students s ON s.student_id = ar.student_id
       LEFT JOIN teachers t ON t.teacher_id = ar.marked_by
       WHERE ar.session_id = ?
       ORDER BY (ar.status = 'present') DESC, ar.marked_at DESC, s.name ASC`,
      [sessionId]
    );
    return rows.map((row) => ({ ...row, is_corrected: Boolean(row.is_corrected) }));
  }

  const rows = await db.query(
    `SELECT ar.record_id, s.student_id, s.name, s.usn, s.department, s.semester, s.section,
            COALESCE(ar.status, 'pending') AS status, ar.source, ar.match_distance, ar.marked_at,
            COALESCE(ar.is_corrected, 0) AS is_corrected, ar.manual_note,
            t.full_name AS marked_by_name, NULL AS correction_reason
     FROM class_enrollments ce
     JOIN students s ON s.student_id = ce.student_id
     LEFT JOIN attendance_records ar ON ar.session_id = ? AND ar.student_id = s.student_id
     LEFT JOIN teachers t ON t.teacher_id = ar.marked_by
     WHERE ce.class_id = ? AND s.is_active = 1
     ORDER BY FIELD(COALESCE(ar.status, 'pending'), 'present', 'pending'), ar.marked_at DESC, s.name ASC`,
    [sessionId, classId]
  );
  return rows.map((row) => ({ ...row, is_corrected: Boolean(row.is_corrected) }));
}

async function getSessionDetail(sessionId) {
  const row = await getSessionRow(sessionId);
  if (!row) throw notFound('Attendance session not found');
  const session = await buildSessionSummary(row);
  const students = await getSessionStudents(sessionId, row.status, row.class_id);
  return { session, students };
}

async function requireAccessibleSession(req) {
  const sessionId = parseId(req.params.id, 'Session id');
  const row = await getSessionRow(sessionId);
  if (!row) throw notFound('Attendance session not found');
  if (!canAccessSession(row, req.teacher)) throw new HttpError(403, 'FORBIDDEN', 'You do not have access to this session');
  return row;
}

async function markSessionFailed(sessionId, code, message) {
  await db.query(
    `UPDATE attendance_sessions
     SET status = 'failed', end_at = NOW(), recognition_token_hash = NULL,
         error_code = ?, error_message = ?
     WHERE session_id = ? AND status IN ('starting', 'active')`,
    [String(code || 'START_FAILED').slice(0, 50), String(message || 'Could not start camera').slice(0, 255), sessionId]
  );
}

async function markSessionInterrupted(sessionId, code, message) {
  await db.query(
    `UPDATE attendance_sessions
     SET status = 'interrupted', recognition_token_hash = NULL, error_code = ?, error_message = ?
     WHERE session_id = ? AND status IN ('starting', 'active')`,
    [String(code || 'PROCESS_EXITED').slice(0, 50), String(message || 'Recognition stopped unexpectedly').slice(0, 255), sessionId]
  );
}

async function finalizeSession(sessionId, queryable = db) {
  return queryable.withTransaction(async (tx) => {
    const rows = await tx.query('SELECT * FROM attendance_sessions WHERE session_id = ? FOR UPDATE', [sessionId]);
    const session = rows[0];
    if (!session) throw notFound('Attendance session not found');
    if (session.status === 'completed') return session;
    if (!['active', 'interrupted'].includes(session.status)) {
      throw conflict(`Session cannot be finalized while its status is "${session.status}"`);
    }

    // Remaining active enrolled students become Absent. The unique key on
    // (session_id, student_id) makes this safe even if finalization is retried.
    await tx.query(
      `INSERT IGNORE INTO attendance_records (session_id, student_id, status, source, marked_at)
       SELECT ?, ce.student_id, 'absent', 'system', NOW()
       FROM class_enrollments ce
       JOIN students s ON s.student_id = ce.student_id
       WHERE ce.class_id = ? AND s.is_active = 1
         AND NOT EXISTS (
           SELECT 1 FROM attendance_records ar
           WHERE ar.session_id = ? AND ar.student_id = ce.student_id
         )`,
      [sessionId, session.class_id, sessionId]
    );

    await tx.query(
      `UPDATE attendance_sessions
       SET status = 'completed', end_at = NOW(), recognition_token_hash = NULL,
           error_code = NULL, error_message = NULL
       WHERE session_id = ?`,
      [sessionId]
    );
    return { ...session, status: 'completed' };
  });
}

async function handleRecognitionExit(state) {
  const sessionId = state.sessionId;
  const row = await getSessionRow(sessionId);
  if (!row) return;
  if (row.status === 'completed' || row.status === 'failed') return;
  if (!state.ready) return; // startSession() handles startup failures
  if (state.stopRequestedByServer) return; // stopSession() is already finalizing

  if (state.stopReason === 'user') {
    // Q / ESC / window close is an explicit stop from the camera window.
    await finalizeSession(sessionId);
    return;
  }

  const code = state.errorCode || (state.stopReason === 'camera_lost' ? 'CAMERA_LOST' : 'PROCESS_EXITED');
  const message = state.errorMessage
    || `Recognition process exited unexpectedly (code ${state.exitInfo ? state.exitInfo.code : 'unknown'}). Attendance was not finalized.`;
  await markSessionInterrupted(sessionId, code, message);
}

async function startSession(req, res) {
  const subjectId = parseId(req.body?.subject_id, 'Subject id');
  const cameraIndex = requireInt(req.body?.camera_index ?? 0, 'Camera', { min: 0, max: 9, label: 'Camera' });

  const subject = await requireSubject(subjectId);
  if (!isAdmin(req.teacher) && subject.teacher_id !== req.teacher.teacher_id) {
    throw new HttpError(403, 'FORBIDDEN', 'You can only start attendance for subjects you teach');
  }

  const open = await db.query(
    `SELECT session_id, status FROM attendance_sessions
     WHERE teacher_id = ? AND status IN ('starting', 'active', 'interrupted')
     ORDER BY session_id DESC LIMIT 1`,
    [req.teacher.teacher_id]
  );
  if (open.length > 0) {
    throw new HttpError(
      409,
      'SESSION_ALREADY_OPEN',
      `You already have an open attendance session (#${open[0].session_id}, ${open[0].status}). Resume, stop, or finalize it first.`
    );
  }

  if (processManager.isCameraBusy(cameraIndex)) {
    throw new HttpError(409, 'CAMERA_BUSY', `Camera ${cameraIndex} is already in use by another camera window`);
  }

  const cameraRows = await db.query(
    "SELECT session_id FROM attendance_sessions WHERE camera_index = ? AND status IN ('starting', 'active') LIMIT 1",
    [cameraIndex]
  );
  if (cameraRows.length > 0) {
    throw new HttpError(409, 'CAMERA_BUSY', `Camera ${cameraIndex} is already used by an active attendance session`);
  }

  const counts = await db.query(
    `SELECT COUNT(*) AS enrolled,
            SUM(CASE WHEN fr.face_id IS NOT NULL AND fr.consent_given = 1 THEN 1 ELSE 0 END) AS ready
     FROM class_enrollments ce
     JOIN students s ON s.student_id = ce.student_id
     LEFT JOIN face_registrations fr ON fr.student_id = s.student_id
     WHERE ce.class_id = ? AND s.is_active = 1`,
    [subject.class_id]
  );
  const enrolled = Number(counts[0].enrolled || 0);
  const ready = Number(counts[0].ready || 0);
  if (enrolled === 0) {
    throw new HttpError(409, 'EMPTY_CLASS', 'This class has no active enrolled students. Enroll students before starting attendance.');
  }
  if (ready === 0) {
    throw new HttpError(409, 'NO_REGISTERED_FACES', 'No enrolled students have an active face registration. Register faces and confirm consent first.');
  }

  const token = generateToken();
  let sessionId;
  try {
    const result = await db.query(
      `INSERT INTO attendance_sessions
         (subject_id, class_id, teacher_id, session_date, status, camera_index, recognition_token_hash)
       VALUES (?, ?, ?, CURDATE(), 'starting', ?, ?)`,
      [subjectId, subject.class_id, req.teacher.teacher_id, cameraIndex, hashToken(token)]
    );
    sessionId = result.insertId;
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      throw new HttpError(409, 'CAMERA_BUSY', `Camera ${cameraIndex} is already used by another active session`);
    }
    throw error;
  }

  try {
    const { readyPromise } = processManager.spawnRecognition({
      sessionId,
      token,
      cameraIndex,
      teacherId: req.teacher.teacher_id,
      onExit: handleRecognitionExit,
    });
    await readyPromise;

    const update = await db.query(
      `UPDATE attendance_sessions
       SET status = 'active', started_at = NOW(), error_code = NULL, error_message = NULL
       WHERE session_id = ? AND status = 'starting'`,
      [sessionId]
    );
    if (update.affectedRows === 0) {
      throw new HttpError(409, 'SESSION_START_FAILED', 'Recognition stopped immediately after starting. Please try again.');
    }
  } catch (error) {
    await processManager.stopRecognition(sessionId, 3000).catch(() => {});
    await markSessionFailed(sessionId, error.code || 'CAMERA_START_FAILED', error.message || 'Could not start camera');
    throw error;
  }

  res.status(201).json(await getSessionDetail(sessionId));
}

async function currentSession(req, res) {
  const rows = await db.query(
    `SELECT session_id FROM attendance_sessions
     WHERE teacher_id = ? AND status IN ('starting', 'active', 'interrupted')
     ORDER BY session_id DESC LIMIT 1`,
    [req.teacher.teacher_id]
  );
  if (rows.length === 0) return res.json({ session: null, students: [] });
  return res.json(await getSessionDetail(rows[0].session_id));
}

async function getSession(req, res) {
  const row = await requireAccessibleSession(req);
  res.json(await getSessionDetail(row.session_id));
}

async function stopSession(req, res) {
  const row = await requireAccessibleSession(req);
  if (row.status === 'starting') {
    throw conflict('The session is still starting. Please wait a moment and try again.');
  }
  if (row.status === 'completed') {
    return res.json(await getSessionDetail(row.session_id));
  }
  if (!['active', 'interrupted'].includes(row.status)) {
    throw conflict(`Session cannot be stopped while its status is "${row.status}"`);
  }

  await processManager.stopRecognition(row.session_id, 8000);
  await finalizeSession(row.session_id);
  return res.json(await getSessionDetail(row.session_id));
}

async function resumeSession(req, res) {
  const row = await requireAccessibleSession(req);
  if (row.status !== 'interrupted') {
    throw conflict('Only an interrupted session can be resumed');
  }

  const otherOpen = await db.query(
    `SELECT session_id FROM attendance_sessions
     WHERE teacher_id = ? AND session_id <> ? AND status IN ('starting', 'active')
     LIMIT 1`,
    [req.teacher.teacher_id, row.session_id]
  );
  if (otherOpen.length > 0) {
    throw new HttpError(409, 'SESSION_ALREADY_OPEN', 'Finish or stop your other active session before resuming this one');
  }

  if (processManager.isCameraBusy(row.camera_index)) {
    throw new HttpError(409, 'CAMERA_BUSY', `Camera ${row.camera_index} is currently in use`);
  }

  const counts = await db.query(
    `SELECT SUM(CASE WHEN fr.face_id IS NOT NULL AND fr.consent_given = 1 THEN 1 ELSE 0 END) AS ready
     FROM class_enrollments ce
     JOIN students s ON s.student_id = ce.student_id
     LEFT JOIN face_registrations fr ON fr.student_id = s.student_id
     WHERE ce.class_id = ? AND s.is_active = 1`,
    [row.class_id]
  );
  if (Number(counts[0].ready || 0) === 0) {
    throw new HttpError(409, 'NO_REGISTERED_FACES', 'No enrolled students have an active face registration');
  }

  const token = generateToken();
  try {
    await db.query(
      `UPDATE attendance_sessions
       SET status = 'starting', recognition_token_hash = ?, error_code = NULL, error_message = NULL, end_at = NULL
       WHERE session_id = ? AND status = 'interrupted'`,
      [hashToken(token), row.session_id]
    );
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      throw new HttpError(409, 'CAMERA_BUSY', `Camera ${row.camera_index} is already used by another active session`);
    }
    throw error;
  }

  try {
    const { readyPromise } = processManager.spawnRecognition({
      sessionId: row.session_id,
      token,
      cameraIndex: row.camera_index,
      teacherId: row.teacher_id,
      onExit: handleRecognitionExit,
    });
    await readyPromise;
    await db.query(
      `UPDATE attendance_sessions
       SET status = 'active', started_at = COALESCE(started_at, NOW()), error_code = NULL, error_message = NULL
       WHERE session_id = ? AND status = 'starting'`,
      [row.session_id]
    );
  } catch (error) {
    await processManager.stopRecognition(row.session_id, 3000).catch(() => {});
    await db.query(
      `UPDATE attendance_sessions
       SET status = 'interrupted', recognition_token_hash = NULL, error_code = ?, error_message = ?
       WHERE session_id = ? AND status IN ('starting', 'active')`,
      [String(error.code || 'RESUME_FAILED').slice(0, 50), String(error.message || 'Could not resume camera').slice(0, 255), row.session_id]
    );
    throw error;
  }

  res.json(await getSessionDetail(row.session_id));
}

async function manualPresent(req, res) {
  const row = await requireAccessibleSession(req);
  if (!['active', 'interrupted'].includes(row.status)) {
    throw conflict('Manual marking is only available while the session is active or interrupted');
  }
  const studentId = parseId(req.body?.student_id, 'Student id');
  const reason = requireString(req.body?.reason, 'Reason', { min: 3, max: 255, label: 'Reason' });

  const enrolled = await db.query(
    `SELECT s.student_id FROM class_enrollments ce
     JOIN students s ON s.student_id = ce.student_id
     WHERE ce.class_id = ? AND ce.student_id = ? AND s.is_active = 1`,
    [row.class_id, studentId]
  );
  if (enrolled.length === 0) throw badRequest('Student is not actively enrolled in this class');

  try {
    await db.query(
      `INSERT INTO attendance_records
         (session_id, student_id, status, source, marked_by, manual_note, marked_at)
       VALUES (?, ?, 'present', 'manual', ?, ?, NOW())`,
      [row.session_id, studentId, req.teacher.teacher_id, reason]
    );
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') throw conflict('Student is already marked present for this session', 'ALREADY_MARKED');
    throw error;
  }

  res.status(201).json(await getSessionDetail(row.session_id));
}

function parseDateParam(value, label) {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw badRequest(`${label} must be a valid date in YYYY-MM-DD format`);
  }
  const [year, month, day] = text.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw badRequest(`${label} must be a valid date in YYYY-MM-DD format`);
  }
  return text;
}

async function listSessions(req, res) {
  const where = [];
  const params = [];

  if (!isAdmin(req.teacher)) {
    where.push('ses.teacher_id = ?');
    params.push(req.teacher.teacher_id);
  }

  const status = req.query.status || 'completed';
  if (status !== 'all') {
    requireEnum(status, 'Status', ['starting', 'active', 'interrupted', 'completed', 'failed'], 'Status');
    where.push('ses.status = ?');
    params.push(status);
  }

  const dateFrom = parseDateParam(req.query.date_from, 'From date');
  const dateTo = parseDateParam(req.query.date_to, 'To date');
  if (dateFrom) {
    where.push('ses.session_date >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    where.push('ses.session_date <= ?');
    params.push(dateTo);
  }
  if (req.query.semester !== undefined && req.query.semester !== '') {
    where.push('c.semester = ?');
    params.push(requireInt(req.query.semester, 'Semester', { min: 1, max: 8 }));
  }
  if (req.query.section && String(req.query.section).trim()) {
    where.push('c.section = ?');
    params.push(String(req.query.section).trim().toUpperCase());
  }
  if (req.query.class_id !== undefined && req.query.class_id !== '') {
    where.push('ses.class_id = ?');
    params.push(parseId(req.query.class_id, 'Class id'));
  }
  if (req.query.subject_id !== undefined && req.query.subject_id !== '') {
    where.push('ses.subject_id = ?');
    params.push(parseId(req.query.subject_id, 'Subject id'));
  }
  if (req.query.student_id !== undefined && req.query.student_id !== '') {
    where.push('EXISTS (SELECT 1 FROM attendance_records ar WHERE ar.session_id = ses.session_id AND ar.student_id = ?)');
    params.push(parseId(req.query.student_id, 'Student id'));
  }

  const limit = Math.min(requireInt(req.query.limit ?? 50, 'Limit', { min: 1, max: 200, label: 'Limit' }), 200);
  const offset = requireInt(req.query.offset ?? 0, 'Offset', { min: 0, max: 1000000, label: 'Offset' });

  const rows = await db.query(
    `SELECT ses.session_id, ses.subject_id, ses.class_id, ses.teacher_id, ses.session_date,
            ses.started_at, ses.end_at, ses.status, ses.camera_index, ses.error_code, ses.error_message,
            ses.created_at, sub.subject_code, sub.subject_name,
            c.name AS class_name, c.department, c.semester, c.section, t.full_name AS teacher_name,
            (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = ses.session_id AND ar.status = 'present') AS present_count,
            (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = ses.session_id AND ar.status = 'absent') AS absent_count,
            (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = ses.session_id) AS record_count
     FROM attendance_sessions ses
     JOIN subjects sub ON sub.subject_id = ses.subject_id
     JOIN classes c ON c.class_id = ses.class_id
     JOIN teachers t ON t.teacher_id = ses.teacher_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY ses.session_date DESC, COALESCE(ses.started_at, ses.created_at) DESC, ses.session_id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  const sessions = rows.map((row) => {
    const total = row.status === 'completed' ? Number(row.record_count) : Number(row.present_count) + Number(row.absent_count);
    const present = Number(row.present_count || 0);
    return {
      ...row,
      present_count: present,
      absent_count: Number(row.absent_count || 0),
      total_students: total,
      attendance_percentage: total > 0 ? round2((present / total) * 100) : 0,
    };
  });

  res.json({ sessions });
}

module.exports = {
  startSession,
  currentSession,
  getSession,
  stopSession,
  resumeSession,
  manualPresent,
  listSessions,
  getSessionDetail,
  getSessionRow,
  getSettings,
  finalizeSession,
  handleRecognitionExit,
  parseDateParam,
  round2,
};
