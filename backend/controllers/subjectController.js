const db = require('../config/db');
const { notFound, conflict, badRequest, HttpError } = require('../utils/httpError');
const {
  has,
  parseId,
  requireString,
  requireInt,
  normalizeCode,
  normalizeSection,
} = require('../utils/validate');
const { isAdmin } = require('../middleware/auth');
const { requireClass } = require('./classController');

const SUBJECT_SELECT = `
  SELECT sub.subject_id, sub.class_id, sub.subject_code, sub.subject_name, sub.teacher_id,
         sub.created_at, sub.updated_at,
         t.full_name AS teacher_name,
         c.name AS class_name, c.department, c.semester, c.section,
         (SELECT COUNT(*) FROM class_enrollments ce
            JOIN students s ON s.student_id = ce.student_id
           WHERE ce.class_id = sub.class_id AND s.is_active = 1) AS enrolled_count,
         (SELECT COUNT(*) FROM class_enrollments ce
            JOIN students s ON s.student_id = ce.student_id
            JOIN face_registrations fr ON fr.student_id = s.student_id AND fr.consent_given = 1
           WHERE ce.class_id = sub.class_id AND s.is_active = 1) AS registered_count
  FROM subjects sub
  JOIN classes c ON c.class_id = sub.class_id
  JOIN teachers t ON t.teacher_id = sub.teacher_id
`;

async function findSubject(subjectId) {
  const rows = await db.query(`${SUBJECT_SELECT} WHERE sub.subject_id = ?`, [subjectId]);
  return rows[0] || null;
}

async function requireSubject(subjectId) {
  const subject = await findSubject(subjectId);
  if (!subject) throw notFound('Subject not found');
  return subject;
}

function assertCanManageSubject(subject, teacher) {
  if (!isAdmin(teacher) && subject.teacher_id !== teacher.teacher_id) {
    throw new HttpError(403, 'FORBIDDEN', 'Only the subject teacher or an administrator can change this subject');
  }
}

async function listSubjects(req, res) {
  const { class_id: classId, semester, section } = req.query;
  const where = [];
  const params = [];

  if (!isAdmin(req.teacher)) {
    where.push('sub.teacher_id = ?');
    params.push(req.teacher.teacher_id);
  }
  if (classId !== undefined && classId !== '') {
    where.push('sub.class_id = ?');
    params.push(parseId(classId, 'Class id'));
  }
  if (semester !== undefined && semester !== '') {
    where.push('c.semester = ?');
    params.push(requireInt(semester, 'Semester', { min: 1, max: 8 }));
  }
  if (section && String(section).trim()) {
    where.push('c.section = ?');
    params.push(normalizeSection(section));
  }

  const rows = await db.query(
    `${SUBJECT_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY c.semester ASC, c.section ASC, sub.subject_code ASC LIMIT 500`,
    params
  );
  res.json({ subjects: rows });
}

async function createSubject(req, res) {
  const classId = parseId(req.body?.class_id, 'Class id');
  await requireClass(classId);

  const subjectCode = normalizeCode(req.body?.subject_code, 'Subject code');
  const subjectName = requireString(req.body?.subject_name, 'Subject name', {
    min: 2,
    max: 100,
    label: 'Subject name',
  });

  let teacherId = req.teacher.teacher_id;
  if (req.body?.teacher_id !== undefined && req.body.teacher_id !== null && req.body.teacher_id !== '') {
    if (!isAdmin(req.teacher)) throw new HttpError(403, 'FORBIDDEN', 'Only an administrator can assign another teacher');
    teacherId = parseId(req.body.teacher_id, 'Teacher id');
    const teacherRows = await db.query('SELECT teacher_id FROM teachers WHERE teacher_id = ? AND is_active = 1', [teacherId]);
    if (teacherRows.length === 0) throw badRequest('Selected teacher does not exist or is inactive');
  }

  const result = await db.query(
    'INSERT INTO subjects (class_id, subject_code, subject_name, teacher_id) VALUES (?, ?, ?, ?)',
    [classId, subjectCode, subjectName, teacherId]
  );
  res.status(201).json({ subject: await findSubject(result.insertId) });
}

async function updateSubject(req, res) {
  const subjectId = parseId(req.params.id, 'Subject id');
  const subject = await requireSubject(subjectId);
  assertCanManageSubject(subject, req.teacher);

  const fields = {};
  if (has(req.body, 'subject_code')) fields.subject_code = normalizeCode(req.body.subject_code, 'Subject code');
  if (has(req.body, 'subject_name')) {
    fields.subject_name = requireString(req.body.subject_name, 'Subject name', {
      min: 2,
      max: 100,
      label: 'Subject name',
    });
  }
  if (has(req.body, 'teacher_id')) {
    if (!isAdmin(req.teacher)) throw new HttpError(403, 'FORBIDDEN', 'Only an administrator can reassign a subject');
    const teacherId = parseId(req.body.teacher_id, 'Teacher id');
    const teacherRows = await db.query('SELECT teacher_id FROM teachers WHERE teacher_id = ? AND is_active = 1', [teacherId]);
    if (teacherRows.length === 0) throw badRequest('Selected teacher does not exist or is inactive');
    fields.teacher_id = teacherId;
  }

  const keys = Object.keys(fields);
  if (keys.length === 0) throw badRequest('Provide at least one field to update');
  await db.query(
    `UPDATE subjects SET ${keys.map((key) => `${key} = ?`).join(', ')} WHERE subject_id = ?`,
    [...keys.map((key) => fields[key]), subjectId]
  );
  res.json({ subject: await findSubject(subjectId) });
}

async function deleteSubject(req, res) {
  const subjectId = parseId(req.params.id, 'Subject id');
  const subject = await requireSubject(subjectId);
  assertCanManageSubject(subject, req.teacher);

  const sessions = await db.query('SELECT COUNT(*) AS c FROM attendance_sessions WHERE subject_id = ?', [subjectId]);
  if (sessions[0].c > 0) throw conflict('This subject has attendance history and cannot be deleted');

  await db.query('DELETE FROM subjects WHERE subject_id = ?', [subjectId]);
  res.json({ message: 'Subject deleted' });
}

module.exports = {
  listSubjects,
  createSubject,
  updateSubject,
  deleteSubject,
  findSubject,
  requireSubject,
};
