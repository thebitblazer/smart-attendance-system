const db = require('../config/db');
const { notFound, conflict, badRequest, HttpError } = require('../utils/httpError');
const {
  has,
  parseId,
  requireString,
  requireInt,
  normalizeSection,
} = require('../utils/validate');
const { isAdmin } = require('../middleware/auth');

const CLASS_SELECT = `
  SELECT c.class_id, c.name, c.department, c.semester, c.section, c.created_by,
         c.created_at, c.updated_at, t.full_name AS created_by_name,
         (SELECT COUNT(*) FROM class_enrollments ce
            JOIN students s ON s.student_id = ce.student_id
           WHERE ce.class_id = c.class_id AND s.is_active = 1) AS enrolled_count,
         (SELECT COUNT(*) FROM class_enrollments ce WHERE ce.class_id = c.class_id) AS total_enrolled_count,
         (SELECT COUNT(*) FROM subjects sub WHERE sub.class_id = c.class_id) AS subject_count
  FROM classes c
  LEFT JOIN teachers t ON t.teacher_id = c.created_by
`;

async function findClass(classId) {
  const rows = await db.query(`${CLASS_SELECT} WHERE c.class_id = ?`, [classId]);
  return rows[0] || null;
}

async function requireClass(classId) {
  const cls = await findClass(classId);
  if (!cls) throw notFound('Class not found');
  return cls;
}

function assertCanManageClass(cls, teacher) {
  if (!isAdmin(teacher) && cls.created_by !== teacher.teacher_id) {
    throw new HttpError(403, 'FORBIDDEN', 'Only the teacher who created this class or an administrator can change it');
  }
}

function classInput(body, { partial = false } = {}) {
  const fields = {};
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
  if (!partial || has(body, 'name')) {
    const supplied = body?.name;
    fields.name = supplied === undefined || supplied === null || String(supplied).trim() === ''
      ? null
      : requireString(supplied, 'Class name', { min: 2, max: 80, label: 'Class name' });
  }
  return fields;
}

async function listClasses(req, res) {
  const { semester, section } = req.query;
  const where = [];
  const params = [];
  if (semester !== undefined && semester !== '') {
    where.push('c.semester = ?');
    params.push(requireInt(semester, 'Semester', { min: 1, max: 8 }));
  }
  if (section && String(section).trim()) {
    where.push('c.section = ?');
    params.push(normalizeSection(section));
  }
  const rows = await db.query(
    `${CLASS_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY c.semester ASC, c.section ASC, c.name ASC LIMIT 500`,
    params
  );
  res.json({ classes: rows });
}

async function getClass(req, res) {
  const cls = await requireClass(parseId(req.params.id, 'Class id'));
  res.json({ class: cls });
}

async function createClass(req, res) {
  const input = classInput(req.body);
  const name = input.name || `${input.department} Semester ${input.semester} - ${input.section}`;
  const result = await db.query(
    'INSERT INTO classes (name, department, semester, section, created_by) VALUES (?, ?, ?, ?, ?)',
    [name, input.department, input.semester, input.section, req.teacher.teacher_id]
  );
  res.status(201).json({ class: await findClass(result.insertId) });
}

async function updateClass(req, res) {
  const classId = parseId(req.params.id, 'Class id');
  const cls = await requireClass(classId);
  assertCanManageClass(cls, req.teacher);

  const input = classInput(req.body, { partial: true });
  const keys = Object.keys(input).filter((key) => input[key] !== null);
  if (keys.length === 0) throw badRequest('Provide at least one field to update');

  const assignments = keys.map((key) => `${key} = ?`).join(', ');
  await db.query(`UPDATE classes SET ${assignments} WHERE class_id = ?`, [
    ...keys.map((key) => input[key]),
    classId,
  ]);
  res.json({ class: await findClass(classId) });
}

async function deleteClass(req, res) {
  const classId = parseId(req.params.id, 'Class id');
  const cls = await requireClass(classId);
  assertCanManageClass(cls, req.teacher);

  if (cls.subject_count > 0 || cls.total_enrolled_count > 0) {
    throw conflict('Remove all subjects and enrolled students before deleting this class');
  }
  const sessions = await db.query('SELECT COUNT(*) AS c FROM attendance_sessions WHERE class_id = ?', [classId]);
  if (sessions[0].c > 0) throw conflict('This class has attendance history and cannot be deleted');

  await db.query('DELETE FROM classes WHERE class_id = ?', [classId]);
  res.json({ message: 'Class deleted' });
}

async function listEnrolledStudents(req, res) {
  const classId = parseId(req.params.id, 'Class id');
  await requireClass(classId);
  const rows = await db.query(
    `SELECT s.student_id, s.name, s.usn, s.department, s.semester, s.section, s.is_active,
            ce.enrolled_at,
            (fr.face_id IS NOT NULL) AS face_registered,
            COALESCE(fr.consent_given, 0) AS consent_given
     FROM class_enrollments ce
     JOIN students s ON s.student_id = ce.student_id
     LEFT JOIN face_registrations fr ON fr.student_id = s.student_id
     WHERE ce.class_id = ?
     ORDER BY s.name ASC`,
    [classId]
  );
  res.json({
    students: rows.map((row) => ({
      ...row,
      is_active: Boolean(row.is_active),
      face_registered: Boolean(row.face_registered),
      consent_given: Boolean(row.consent_given),
    })),
  });
}

async function assertNoOpenSession(classId) {
  const rows = await db.query(
    "SELECT session_id FROM attendance_sessions WHERE class_id = ? AND status IN ('starting', 'active', 'interrupted') LIMIT 1",
    [classId]
  );
  if (rows.length > 0) {
    throw conflict('Enrollment cannot be changed while an attendance session for this class is open');
  }
}

async function addEnrolledStudents(req, res) {
  const classId = parseId(req.params.id, 'Class id');
  await requireClass(classId);
  await assertNoOpenSession(classId);

  const rawIds = Array.isArray(req.body?.student_ids)
    ? req.body.student_ids
    : req.body?.student_id !== undefined
      ? [req.body.student_id]
      : [];
  if (rawIds.length === 0) throw badRequest('Select at least one student to enroll');
  const studentIds = [...new Set(rawIds.map((id) => parseId(id, 'Student id')))];

  const placeholders = studentIds.map(() => '?').join(', ');
  const validRows = await db.query(
    `SELECT student_id FROM students WHERE student_id IN (${placeholders}) AND is_active = 1`,
    studentIds
  );
  const validIds = new Set(validRows.map((row) => row.student_id));
  const missing = studentIds.filter((id) => !validIds.has(id));
  if (missing.length > 0) throw badRequest('One or more selected students do not exist or are inactive');

  let added = 0;
  for (const studentId of studentIds) {
    const result = await db.query(
      'INSERT IGNORE INTO class_enrollments (class_id, student_id) VALUES (?, ?)',
      [classId, studentId]
    );
    added += result.affectedRows;
  }
  res.status(201).json({ message: `${added} student(s) enrolled`, added });
}

async function removeEnrolledStudent(req, res) {
  const classId = parseId(req.params.id, 'Class id');
  const studentId = parseId(req.params.studentId, 'Student id');
  await requireClass(classId);
  await assertNoOpenSession(classId);

  const result = await db.query(
    'DELETE FROM class_enrollments WHERE class_id = ? AND student_id = ?',
    [classId, studentId]
  );
  if (result.affectedRows === 0) throw notFound('Student is not enrolled in this class');
  res.json({ message: 'Student removed from class. Attendance history was preserved.' });
}

module.exports = {
  listClasses,
  getClass,
  createClass,
  updateClass,
  deleteClass,
  listEnrolledStudents,
  addEnrolledStudents,
  removeEnrolledStudent,
  requireClass,
  findClass,
};
