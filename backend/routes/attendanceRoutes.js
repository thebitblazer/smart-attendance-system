const express = require('express');
const { correctRecord, getCorrections } = require('../controllers/reportController');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.post('/records/:recordId/correct', correctRecord);
router.get('/records/:recordId/corrections', getCorrections);

module.exports = router;
