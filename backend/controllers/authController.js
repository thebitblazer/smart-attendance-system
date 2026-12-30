const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { HttpError, badRequest } = require('../utils/httpError');
const {
  normalizeEmail,
  requireString,
  has,
} = require('../utils/validate');
const {
  signAuthToken,
  setAuthCookie,
  clearAuthCookie,
  publicTeacher,
} = require('../middleware/auth');

async function login(req, res) {
  const email = normalizeEmail(req.body?.email || '');
  const password = requireString(req.body?.password, 'Password', { max: 200, label: 'Password' });

  const rows = await db.query(
    'SELECT teacher_id, full_name, email, password_hash, role, is_active FROM teachers WHERE email = ?',
    [email]
  );
  const teacher = rows[0];
  const valid = teacher ? await bcrypt.compare(password, teacher.password_hash) : false;
  if (!teacher || !valid || !teacher.is_active) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  setAuthCookie(res, signAuthToken(teacher));
  res.json({ teacher: publicTeacher(teacher) });
}

async function logout(req, res) {
  clearAuthCookie(res);
  res.json({ message: 'Logged out' });
}

async function me(req, res) {
  res.json({ teacher: publicTeacher(req.teacher), localAccess: Boolean(req.app.locals.localAccess) });
}

async function changePassword(req, res) {
  const currentPassword = requireString(req.body?.current_password, 'Current password', {
    max: 200,
    label: 'Current password',
  });
  const newPassword = requireString(req.body?.new_password, 'New password', {
    min: 8,
    max: 200,
    label: 'New password',
  });
  if (!has(req.body, 'new_password')) throw badRequest('New password is required');

  const rows = await db.query('SELECT password_hash FROM teachers WHERE teacher_id = ?', [req.teacher.teacher_id]);
  const valid = await bcrypt.compare(currentPassword, rows[0].password_hash);
  if (!valid) throw new HttpError(400, 'INVALID_PASSWORD', 'Current password is incorrect');

  const hash = await bcrypt.hash(newPassword, 12);
  await db.query('UPDATE teachers SET password_hash = ? WHERE teacher_id = ?', [hash, req.teacher.teacher_id]);
  res.json({ message: 'Password updated successfully' });
}

module.exports = { login, logout, me, changePassword };
