const db = require('../config/db');
const processManager = require('../services/processManager');
const { isAdmin } = require('../middleware/auth');

async function health(req, res) {
  try {
    await db.query('SELECT 1 AS ok');
    res.json({ status: 'ok', database: 'connected', timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ status: 'error', database: 'unavailable', timestamp: new Date().toISOString() });
  }
}

async function listCameras(req, res) {
  const locks = processManager.getCameraLocks();
  const cameras = [0, 1, 2, 3].map((index) => ({
    index,
    label: index === 0 ? 'Camera 0 (default / laptop webcam)' : `Camera ${index} (external or virtual camera)`,
    in_use: locks.some((lock) => lock.camera_index === index),
  }));
  res.json({ cameras });
}

async function listTeachers(req, res) {
  const rows = await db.query(
    'SELECT teacher_id, full_name, email, role, is_active FROM teachers ORDER BY full_name ASC'
  );
  res.json({ teachers: rows.map((row) => ({ ...row, is_active: Boolean(row.is_active) })) });
}

module.exports = { health, listCameras, listTeachers };
