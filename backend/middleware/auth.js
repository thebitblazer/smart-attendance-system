const jwt = require('jsonwebtoken');
const { env, requireSecret } = require('../config/env');
const db = require('../config/db');
const { HttpError } = require('../utils/httpError');

const COOKIE_NAME = 'sa_token';
const TOKEN_TTL_SECONDS = 8 * 60 * 60;

function signAuthToken(teacher) {
  const secret = requireSecret('JWT_SECRET', env.jwtSecret);
  return jwt.sign({ sub: String(teacher.teacher_id), role: teacher.role }, secret, {
    expiresIn: TOKEN_TTL_SECONDS,
  });
}

function setAuthCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.cookieSecure,
    maxAge: TOKEN_TTL_SECONDS * 1000,
    path: '/',
  });
}

function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME, { httpOnly: true, sameSite: 'lax', secure: env.cookieSecure, path: '/' });
}

function publicTeacher(teacher) {
  return {
    teacher_id: teacher.teacher_id,
    full_name: teacher.full_name,
    email: teacher.email,
    role: teacher.role,
  };
}

async function requireAuth(req, res, next) {
  try {
    if (req.app.locals.localAccess) {
      const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];
      const forwarded = req.get('x-forwarded-for');
      const origin = req.get('origin');
      if (!local.includes(req.socket.remoteAddress) ||
          (forwarded && !local.includes(forwarded)) ||
          !['localhost', '127.0.0.1'].includes(req.hostname) ||
          (origin && !/^http:\/\/(localhost|127\.0\.0\.1):(3000|5000)$/.test(origin)) ||
          req.get('sec-fetch-site') === 'cross-site') {
        throw new HttpError(403, 'LOCAL_ONLY', 'Open Smart Attendance on this computer using localhost.');
      }
      const [teacher] = await db.query(
        'SELECT teacher_id, full_name, email, role FROM teachers WHERE is_active = 1 ORDER BY teacher_id LIMIT 1'
      );
      if (!teacher) {
        throw new HttpError(503, 'NO_TEACHER', 'No active teacher found. Run npm run create-teacher in the backend folder.');
      }
      req.teacher = teacher;
      return next();
    }
    const token = req.cookies ? req.cookies[COOKIE_NAME] : null;
    if (!token) throw new HttpError(401, 'UNAUTHENTICATED', 'Please log in to continue');

    let payload;
    try {
      payload = jwt.verify(token, requireSecret('JWT_SECRET', env.jwtSecret));
    } catch {
      throw new HttpError(401, 'UNAUTHENTICATED', 'Your session has expired. Please log in again.');
    }

    const teacherId = Number(payload.sub);
    const rows = await db.query(
      'SELECT teacher_id, full_name, email, role, is_active FROM teachers WHERE teacher_id = ?',
      [teacherId]
    );
    if (rows.length === 0 || !rows[0].is_active) {
      throw new HttpError(401, 'UNAUTHENTICATED', 'Account is inactive. Please contact an administrator.');
    }
    req.teacher = rows[0];
    next();
  } catch (error) {
    next(error);
  }
}

function requireAdmin(req, res, next) {
  if (!req.teacher || req.teacher.role !== 'admin') {
    return next(new HttpError(403, 'FORBIDDEN', 'Administrator access is required for this action'));
  }
  return next();
}

function isAdmin(teacher) {
  return teacher && teacher.role === 'admin';
}

module.exports = {
  COOKIE_NAME,
  signAuthToken,
  setAuthCookie,
  clearAuthCookie,
  publicTeacher,
  requireAuth,
  requireAdmin,
  isAdmin,
};
