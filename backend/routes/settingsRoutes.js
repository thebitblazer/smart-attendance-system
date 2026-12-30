const express = require('express');
const { getSettingsHandler, updateSettings } = require('../controllers/settingsController');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.get('/', getSettingsHandler);
router.patch('/', requireAdmin, updateSettings);

module.exports = router;
