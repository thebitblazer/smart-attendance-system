const db = require('../config/db');
const { toCsv } = require('../utils/csv');
const { HttpError, badRequest, notFound, conflict } = require('../utils/httpError');
const { parseId, requireInt, requireString, requireEnum } = require('../utils/validate');
const { isAdmin } = require('../middleware/auth');
const { parseDateParam, round2 } = require('./sessionController');

function buildReportFilters(req) {
  const where = ["ses.status = 'completed'"];
  const params = [];

  if (!isAdmin(req.teacher)) {
    where.push('ses.teacher_id = ?');
    params.push(req.teacher.teacher_id);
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
    where.push('ar.student_id = ?');
    params.push(parseId(req.query.student_id, 'Student id'));
  }
  if (req.query.student && String(req.query.student).trim()) {
    where.push('(s.name LIKE ? OR s.usn LIKE ?)');
    const term = `%${String(req.query.student).trim()}%`;
    params.push(term, term);
  }

  return { where, params };
}

const SUMMARY_FROM = `
  FROM attendance_records ar
  JOIN attendance_sessions ses ON ses.session_id = ar.session_id
  JOIN students s ON s.student_id = ar.student_id
  JOIN classes c ON c.class_id = ses.class_id
  JOIN subjects sub ON sub.subject_id = ses.subject_id
`;

const RECORDS_FROM = `
  FROM attendance_records ar
  JOIN attendance_sessions ses ON ses.session_id = ar.session_id
  JOIN students s ON s.student_id = ar.student_id
  JOIN classes c ON c.class_id = ses.class_id
  JOIN subjects sub ON sub.subject_id = ses.subject_id
  LEFT JOIN teachers t ON t.teacher_id = ar.marked_by
`;

async function querySummary(filters) {
  const rows = await db.query(
    `SELECT s.student_id, s.name, s.usn, s.department, s.semester, s.section,
            COUNT(ar.record_id) AS total_classes,
            COALESCE(SUM(ar.status = 'present'), 0) AS attended_classes,
            COALESCE(SUM(ar.status = 'absent'), 0) AS missed_classes,
            ROUND(COALESCE(SUM(ar.status = 'present') / NULLIF(COUNT(ar.record_id), 0) * 100, 0), 2) AS percentage
     ${SUMMARY_FROM}
     WHERE ${filters.where.join(' AND ')}
     GROUP BY s.student_id, s.name, s.usn, s.department, s.semester, s.section
     ORDER BY s.name ASC`,
    filters.params
  );
  return rows.map((row) => ({
    ...row,
    total_classes: Number(row.total_classes),
    attended_classes: Number(row.attended_classes),
    missed_classes: Number(row.missed_classes),
    percentage: Number(row.percentage || 0),
  }));
}

async function queryRecords(filters, { limit, offset } = {}) {
  const where = [...filters.where];
  const params = [...filters.params];
  if (filters.status) {
    where.push('ar.status = ?');
    params.push(filters.status);
  }

  let pagination = '';
  if (limit !== undefined) {
    pagination = 'LIMIT ? OFFSET ?';
    params.push(limit, offset || 0);
  }

  const rows = await db.query(
    `SELECT ar.record_id, ar.session_id, ses.session_date, ses.started_at, ses.end_at,
            c.class_id, c.name AS class_name, c.semester, c.section, c.department,
            sub.subject_id, sub.subject_code, sub.subject_name,
            s.student_id, s.name, s.usn,
            ar.status, ar.source, ar.match_distance, ar.marked_at, ar.is_corrected, ar.manual_note,
            t.full_name AS marked_by_name,
            (SELECT ac.reason FROM attendance_corrections ac
              WHERE ac.record_id = ar.record_id ORDER BY ac.correction_id DESC LIMIT 1) AS correction_reason
     ${RECORDS_FROM}
     WHERE ${where.join(' AND ')}
     ORDER BY ses.session_date DESC, COALESCE(ses.started_at, ses.created_at) DESC, s.name ASC
     ${pagination}`,
    params
  );
  return rows.map((row) => ({ ...row, is_corrected: Boolean(row.is_corrected) }));
}

function parseRecordFilters(req) {
  const filters = buildReportFilters(req);
  if (req.query.status && req.query.status !== '') {
    filters.status = requireEnum(req.query.status, 'Status', ['present', 'absent'], 'Status');
  }
  return filters;
}

async function getSummary(req, res) {
  const filters = buildReportFilters(req);
  res.json({ summary: await querySummary(filters) });
}

async function getRecords(req, res) {
  const filters = parseRecordFilters(req);
  const limit = Math.min(requireInt(req.query.limit ?? 200, 'Limit', { min: 1, max: 1000, label: 'Limit' }), 1000);
  const offset = requireInt(req.query.offset ?? 0, 'Offset', { min: 0, max: 1000000, label: 'Offset' });
  const records = await queryRecords(filters, { limit, offset });
  res.json({ records });
}

async function exportCsv(req, res) {
  const type = req.query.type === 'summary' ? 'summary' : 'records';
  let csv;
  let filename;

  if (type === 'summary') {
    const rows = await querySummary(buildReportFilters(req));
    csv = toCsv(
      ['Student', 'USN', 'Department', 'Semester', 'Section', 'Total Classes', 'Attended', 'Missed', 'Attendance %'],
      rows.map((row) => [
        row.name,
        row.usn,
        row.department,
        row.semester,
        row.section,
        row.total_classes,
        row.attended_classes,
        row.missed_classes,
        row.percentage,
      ])
    );
    filename = 'attendance_summary.csv';
  } else {
    const rows = await queryRecords(parseRecordFilters(req));
    csv = toCsv(
      ['Date', 'Student', 'USN', 'Class', 'Semester', 'Section', 'Subject Code', 'Subject', 'Status', 'Source', 'Marked At', 'Corrected', 'Correction Reason'],
      rows.map((row) => [
        row.session_date,
        row.name,
        row.usn,
        row.class_name,
        row.semester,
        row.section,
        row.subject_code,
        row.subject_name,
        row.status,
        row.source,
        row.marked_at,
        row.is_corrected ? 'Yes' : 'No',
        row.correction_reason || '',
      ])
    );
    filename = 'attendance_records.csv';
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(csv);
}

async function findRecordForTeacher(recordId, teacher) {
  const rows = await db.query(
    `SELECT ar.record_id, ar.session_id, ar.student_id, ar.status, ar.is_corrected,
            ses.teacher_id, ses.status AS session_status
     FROM attendance_records ar
     JOIN attendance_sessions ses ON ses.session_id = ar.session_id
     WHERE ar.record_id = ?`,
    [recordId]
  );
  const record = rows[0];
  if (!record) throw notFound('Attendance record not found');
  if (!isAdmin(teacher) && record.teacher_id !== teacher.teacher_id) {
    throw new HttpError(403, 'FORBIDDEN', 'You do not have access to this attendance record');
  }
  return record;
}

async function correctRecord(req, res) {
  const recordId = parseId(req.params.recordId, 'Record id');
  const newStatus = requireEnum(req.body?.status, 'Status', ['present', 'absent'], 'Status');
  const reason = requireString(req.body?.reason, 'Reason', { min: 3, max: 255, label: 'Reason' });

  await findRecordForTeacher(recordId, req.teacher);

  await db.withTransaction(async (tx) => {
    const rows = await tx.query(
      `SELECT ar.record_id, ar.status, ses.status AS session_status, ses.teacher_id
       FROM attendance_records ar
       JOIN attendance_sessions ses ON ses.session_id = ar.session_id
       WHERE ar.record_id = ? FOR UPDATE`,
      [recordId]
    );
    const record = rows[0];
    if (!record) throw notFound('Attendance record not found');
    if (!isAdmin(req.teacher) && record.teacher_id !== req.teacher.teacher_id) {
      throw new HttpError(403, 'FORBIDDEN', 'You do not have access to this attendance record');
    }
    if (record.session_status !== 'completed') {
      throw conflict('Attendance can only be corrected after the session is completed');
    }
    if (record.status === newStatus) {
      throw badRequest(`Attendance is already marked ${newStatus}`);
    }

    await tx.query('UPDATE attendance_records SET status = ?, is_corrected = 1 WHERE record_id = ?', [newStatus, recordId]);
    await tx.query(
      `INSERT INTO attendance_corrections (record_id, old_status, new_status, reason, corrected_by)
       VALUES (?, ?, ?, ?, ?)`,
      [recordId, record.status, newStatus, reason, req.teacher.teacher_id]
    );
  });

  const updated = await db.query(
    `SELECT ar.record_id, ar.session_id, ar.student_id, ar.status, ar.is_corrected, ar.marked_at,
            (SELECT ac.reason FROM attendance_corrections ac
              WHERE ac.record_id = ar.record_id ORDER BY ac.correction_id DESC LIMIT 1) AS correction_reason
     FROM attendance_records ar WHERE ar.record_id = ?`,
    [recordId]
  );
  res.json({ message: 'Attendance corrected and reason recorded', record: updated[0] });
}

async function getCorrections(req, res) {
  const recordId = parseId(req.params.recordId, 'Record id');
  await findRecordForTeacher(recordId, req.teacher);
  const rows = await db.query(
    `SELECT ac.correction_id, ac.old_status, ac.new_status, ac.reason, ac.corrected_at,
            t.full_name AS corrected_by_name
     FROM attendance_corrections ac
     JOIN teachers t ON t.teacher_id = ac.corrected_by
     WHERE ac.record_id = ?
     ORDER BY ac.correction_id DESC`,
    [recordId]
  );
  res.json({ corrections: rows });
}

module.exports = {
  getSummary,
  getRecords,
  exportCsv,
  correctRecord,
  getCorrections,
  buildReportFilters,
  querySummary,
  queryRecords,
  round2,
};
