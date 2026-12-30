const express = require('express');
const { health, listCameras, listTeachers } = require('../controllers/systemController');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

router.get('/health', health);
router.get('/cameras', requireAuth, listCameras);
router.get('/teachers', requireAuth, requireAdmin, listTeachers);

module.exports = router;
