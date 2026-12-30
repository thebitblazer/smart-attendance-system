const db = require('../config/db');
const { badRequest } = require('../utils/httpError');
const { has, requireNumber, requireInt } = require('../utils/validate');
const { isAdmin } = require('../middleware/auth');
const { getSettings } = require('./sessionController');

async function getSettingsHandler(req, res) {
  const settings = await getSettings();
  res.json({ settings, can_edit: isAdmin(req.teacher) });
}

async function updateSettings(req, res) {
  const fields = {};
  if (has(req.body, 'face_match_threshold')) {
    fields.face_match_threshold = requireNumber(req.body.face_match_threshold, 'Face match threshold', {
      min: 0.35,
      max: 0.6,
      label: 'Face match threshold',
    });
  }
  if (has(req.body, 'confirm_frames')) {
    fields.confirm_frames = requireInt(req.body.confirm_frames, 'Confirmation frames', {
      min: 2,
      max: 5,
      label: 'Confirmation frames',
    });
  }
  if (has(req.body, 'frame_skip')) {
    fields.frame_skip = requireInt(req.body.frame_skip, 'Frame skip', {
      min: 1,
      max: 5,
      label: 'Frame skip',
    });
  }

  const keys = Object.keys(fields);
  if (keys.length === 0) throw badRequest('Provide at least one setting to update');

  await db.query(
    `UPDATE app_settings
     SET ${keys.map((key) => `${key} = ?`).join(', ')}, updated_by = ?
     WHERE setting_id = 1`,
    [...keys.map((key) => fields[key]), req.teacher.teacher_id]
  );

  res.json({ settings: await getSettings(), message: 'Recognition settings updated' });
}

module.exports = { getSettingsHandler, updateSettings };
