const crypto = require('crypto');
const db = require('../config/db');
const { HttpError } = require('../utils/httpError');
const { parseId } = require('../utils/validate');

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Authenticates a Python recognition process using the per-session token that
 * was passed to it through its environment when Node spawned it.
 */
async function requireRecognitionToken(req, res, next) {
  try {
    const sessionId = parseId(req.params.sessionId, 'Session id');
    const token = req.get('X-Recognition-Token');
    if (!token || !/^[a-f0-9]{64}$/i.test(token)) {
      throw new HttpError(401, 'INVALID_RECOGNITION_TOKEN', 'Missing or invalid recognition token');
    }

    const rows = await db.query(
      'SELECT session_id, status, recognition_token_hash, class_id, camera_index FROM attendance_sessions WHERE session_id = ?',
      [sessionId]
    );
    const session = rows[0];
    if (!session) throw new HttpError(401, 'INVALID_RECOGNITION_TOKEN', 'Unknown attendance session');
    if (!['starting', 'active'].includes(session.status)) {
      throw new HttpError(410, 'SESSION_NOT_ACTIVE', 'Attendance session is no longer active');
    }

    const expected = session.recognition_token_hash || '';
    const provided = hashToken(token);
    const expectedBuffer = Buffer.from(expected, 'hex');
    const providedBuffer = Buffer.from(provided, 'hex');
    if (expectedBuffer.length !== 32 || !crypto.timingSafeEqual(expectedBuffer, providedBuffer)) {
      throw new HttpError(401, 'INVALID_RECOGNITION_TOKEN', 'Invalid recognition token');
    }

    req.recognitionSession = session;
    next();
  } catch (error) {
    next(error);
  }
}

module.exports = { requireRecognitionToken, hashToken };
