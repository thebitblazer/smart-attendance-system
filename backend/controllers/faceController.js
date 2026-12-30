const db = require('../config/db');
const processManager = require('../services/processManager');
const { encryptJson } = require('../utils/encodingCrypto');
const { HttpError, badRequest, notFound, conflict } = require('../utils/httpError');
const { parseId, requireInt, requireBoolean } = require('../utils/validate');
const { isAdmin } = require('../middleware/auth');
const { findStudent } = require('./studentController');

const REQUIRED_SAMPLES = 3;
const ENCODING_LENGTH = 128;

function validateEncodings(encodings) {
  if (!Array.isArray(encodings) || encodings.length < 1 || encodings.length > 10) {
    throw new HttpError(500, 'INVALID_ENCODINGS', 'Face registration returned an invalid number of samples');
  }
  for (const vector of encodings) {
    if (!Array.isArray(vector) || vector.length !== ENCODING_LENGTH) {
      throw new HttpError(500, 'INVALID_ENCODINGS', 'Face registration returned an invalid encoding');
    }
    if (!vector.every((value) => typeof value === 'number' && Number.isFinite(value))) {
      throw new HttpError(500, 'INVALID_ENCODINGS', 'Face registration returned non-numeric encoding values');
    }
  }
  return encodings;
}

async function startRegistrationJob(req, res) {
  const studentId = parseId(req.body?.student_id, 'Student id');
  const cameraIndex = requireInt(req.body?.camera_index ?? 0, 'Camera', { min: 0, max: 9, label: 'Camera' });
  const consentGiven = requireBoolean(req.body?.consent_given, 'Consent', 'Consent');

  if (!consentGiven) {
    throw new HttpError(400, 'CONSENT_REQUIRED', 'Student consent must be confirmed before registering a face');
  }

  const student = await findStudent(studentId);
  if (!student) throw notFound('Student not found');
  if (!student.is_active) throw conflict('Inactive students cannot register a face');

  const job = processManager.startRegistration({
    studentId,
    cameraIndex,
    teacherId: req.teacher.teacher_id,
    onComplete: async (result) => {
      const encodings = validateEncodings(result.encodings);
      const encrypted = encryptJson(encodings);
      await db.withTransaction(async (tx) => {
        const [current] = await tx.query('SELECT is_active FROM students WHERE student_id = ? FOR UPDATE', [studentId]);
        if (!current?.is_active) throw conflict('Inactive students cannot register a face');
        await tx.query(
          `INSERT INTO face_registrations
             (student_id, encodings_encrypted, sample_count, consent_given, consent_at, registered_by)
           VALUES (?, ?, ?, 1, NOW(), ?)
           ON DUPLICATE KEY UPDATE
             encodings_encrypted = VALUES(encodings_encrypted),
             sample_count = VALUES(sample_count),
             consent_given = 1,
             consent_at = NOW(),
             registered_by = VALUES(registered_by)`,
          [studentId, encrypted, encodings.length, req.teacher.teacher_id]
        );
      });
    },
  });

  res.status(202).json({
    job,
    message: 'Camera window opened on this computer. Press SPACE to capture each sample, or ESC/Q to cancel.',
  });
}

function requireJobAccess(job, teacher) {
  if (!job) throw notFound('Registration job not found or expired');
  if (!isAdmin(teacher) && job.teacher_id !== teacher.teacher_id) {
    throw new HttpError(403, 'FORBIDDEN', 'This registration job belongs to another teacher');
  }
}

async function getRegistrationJob(req, res) {
  const job = processManager.getRegistrationJob(req.params.jobId);
  requireJobAccess(job, req.teacher);
  res.json({ job });
}

async function cancelRegistrationJob(req, res) {
  const job = processManager.getRegistrationJob(req.params.jobId);
  requireJobAccess(job, req.teacher);
  await processManager.stopRegistration(req.params.jobId);
  res.json({ job: processManager.getRegistrationJob(req.params.jobId) || job });
}

async function assertNoOpenSessionForStudent(studentId) {
  const rows = await db.query(
    `SELECT ses.session_id
     FROM attendance_sessions ses
     JOIN class_enrollments ce ON ce.class_id = ses.class_id AND ce.student_id = ?
     WHERE ses.status IN ('starting', 'active', 'interrupted')
     LIMIT 1`,
    [studentId]
  );
  if (rows.length > 0) {
    throw conflict('Face registration cannot be removed while an attendance session for this student is open');
  }
}

async function deleteFaceRegistration(req, res) {
  const studentId = parseId(req.params.id, 'Student id');
  const student = await findStudent(studentId);
  if (!student) throw notFound('Student not found');
  await assertNoOpenSessionForStudent(studentId);
  processManager.assertNoRegistration(studentId);

  const result = await db.query('DELETE FROM face_registrations WHERE student_id = ?', [studentId]);
  if (result.affectedRows === 0) throw notFound('No face registration exists for this student');
  res.json({ message: 'Face registration deleted' });
}

async function confirmConsent(req, res) {
  const studentId = parseId(req.params.id, 'Student id');
  const consentGiven = requireBoolean(req.body?.consent_given, 'Consent', 'Consent');
  if (!consentGiven) throw badRequest('Consent must be true to activate face recognition');

  const rows = await db.query('SELECT face_id, consent_given FROM face_registrations WHERE student_id = ?', [studentId]);
  if (rows.length === 0) throw notFound('No face registration exists for this student');

  await db.query(
    'UPDATE face_registrations SET consent_given = 1, consent_at = NOW(), registered_by = ? WHERE student_id = ?',
    [req.teacher.teacher_id, studentId]
  );
  res.json({ message: 'Consent recorded. Face recognition is now active for this student.' });
}

module.exports = {
  startRegistrationJob,
  getRegistrationJob,
  cancelRegistrationJob,
  deleteFaceRegistration,
  confirmConsent,
  validateEncodings,
  REQUIRED_SAMPLES,
};
