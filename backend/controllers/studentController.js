const db = require('../config/db');
const { notFound, badRequest, conflict } = require('../utils/httpError');
const { assertNoRegistration } = require('../services/processManager');
const {
  has,
  parseId,
  requireString,
  requireInt,
  optionalInt,
  normalizeUsn,
  normalizeSection,
} = require('../utils/validate');

const STUDENT_SELECT = `
  SELECT s.student_id, s.name, s.usn, s.department, s.semester, s.section, s.is_active,
         s.created_at, s.updated_at,
         (fr.face_id IS NOT NULL) AS face_registered,
         COALESCE(fr.consent_given, 0) AS consent_given,
         COALESCE(fr.sample_count, 0) AS sample_count,
         fr.updated_at AS face_updated_at
  FROM students s
  LEFT JOIN face_registrations fr ON fr.student_id = s.student_id
`;

function serializeStudent(row) {
  return {
    ...row,
    is_active: Boolean(row.is_active),
    face_registered: Boolean(row.face_registered),
    consent_given: Boolean(row.consent_given),
  };
}

async function findStudent(studentId, queryable = db) {
  const rows = await queryable.query(`${STUDENT_SELECT} WHERE s.student_id = ?`, [studentId]);
  return rows[0] ? serializeStudent(rows[0]) : null;
}

async function listStudents(req, res) {
  const { search, semester, section, class_id: classId, status } = req.query;
  const where = [];
  const params = [];

  if (search && String(search).trim()) {
    where.push('(s.name LIKE ? OR s.usn LIKE ?)');
    const term = `%${String(search).trim()}%`;
    params.push(term, term);
  }
  if (semester !== undefined && semester !== '') {
    where.push('s.semester = ?');
    params.push(requireInt(semester, 'Semester', { min: 1, max: 8 }));
  }
  if (section && String(section).trim()) {
    where.push('s.section = ?');
    params.push(normalizeSection(section));
  }
  if (classId !== undefined && classId !== '') {
    where.push('EXISTS (SELECT 1 FROM class_enrollments ce WHERE ce.student_id = s.student_id AND ce.class_id = ?)');
    params.push(parseId(classId, 'Class id'));
  }
  if (status === 'active') where.push('s.is_active = 1');
  if (status === 'inactive') where.push('s.is_active = 0');

  const rows = await db.query(
    `${STUDENT_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.name ASC LIMIT 1000`,
    params
  );
  res.json({ students: rows.map(serializeStudent) });
}

async function getStudent(req, res) {
  const student = await findStudent(parseId(req.params.id, 'Student id'));
  if (!student) throw notFound('Student not found');
  res.json({ student });
}

function parseStudentInput(body, { partial = false } = {}) {
  const fields = {};
  if (!partial || has(body, 'name')) {
    fields.name = requireString(body?.name, 'Student name', { min: 2, max: 100, label: 'Student name' });
  }
  if (!partial || has(body, 'usn')) {
    fields.usn = normalizeUsn(body?.usn);
  }
  if (!partial || has(body, 'department')) {
    fields.department = requireString(body?.department, 'Department', {
      min: 2,
      max: 50,
      pattern: /^[A-Za-z0-9 &.-]+$/,
      label: 'Department',
    }).toUpperCase();
  }
  if (!partial || has(body, 'semester')) {
    fields.semester = requireInt(body?.semester, 'Semester', { min: 1, max: 8, label: 'Semester' });
  }
  if (!partial || has(body, 'section')) {
    fields.section = normalizeSection(body?.section);
  }
  return fields;
}

async function createStudent(req, res) {
  const input = parseStudentInput(req.body);
  const result = await db.query(
    'INSERT INTO students (name, usn, department, semester, section) VALUES (?, ?, ?, ?, ?)',
    [input.name, input.usn, input.department, input.semester, input.section]
  );
  const student = await findStudent(result.insertId);
  res.status(201).json({ student });
}

async function updateStudent(req, res) {
  const studentId = parseId(req.params.id, 'Student id');
  const existing = await findStudent(studentId);
  if (!existing) throw notFound('Student not found');

  const input = parseStudentInput(req.body, { partial: true });
  const keys = Object.keys(input);
  if (keys.length === 0) throw badRequest('Provide at least one field to update');

  const assignments = keys.map((key) => `${key} = ?`).join(', ');
  await db.query(`UPDATE students SET ${assignments} WHERE student_id = ?`, [
    ...keys.map((key) => input[key]),
    studentId,
  ]);
  res.json({ student: await findStudent(studentId) });
}

async function deactivateStudent(req, res) {
  const studentId = parseId(req.params.id, 'Student id');
  const existing = await findStudent(studentId);
  if (!existing) throw notFound('Student not found');

  await db.withTransaction(async (tx) => {
    await tx.query('SELECT student_id FROM students WHERE student_id = ? FOR UPDATE', [studentId]);
    assertNoRegistration(studentId);
    const open = await tx.query(
      `SELECT 1 FROM attendance_sessions ses
       JOIN class_enrollments ce ON ce.class_id = ses.class_id
       WHERE ce.student_id = ? AND ses.status IN ('starting', 'active', 'interrupted') LIMIT 1`,
      [studentId]
    );
    if (open.length) throw conflict('Finalize attendance for this student before deactivating them.');
    // Biometric data is deleted immediately. Attendance history is preserved.
    await tx.query('DELETE FROM face_registrations WHERE student_id = ?', [studentId]);
    await tx.query('DELETE FROM class_enrollments WHERE student_id = ?', [studentId]);
    await tx.query('UPDATE students SET is_active = 0 WHERE student_id = ?', [studentId]);
  });

  res.json({ message: 'Student deactivated, face encoding removed, and enrollments cleared. Attendance history was preserved.' });
}

async function activateStudent(req, res) {
  const studentId = parseId(req.params.id, 'Student id');
  const existing = await findStudent(studentId);
  if (!existing) throw notFound('Student not found');
  await db.query('UPDATE students SET is_active = 1 WHERE student_id = ?', [studentId]);
  res.json({ student: await findStudent(studentId) });
}

module.exports = {
  listStudents,
  getStudent,
  createStudent,
  updateStudent,
  deactivateStudent,
  activateStudent,
  findStudent,
  serializeStudent,
};
