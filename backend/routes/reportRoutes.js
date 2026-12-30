const express = require('express');
const { getSummary, getRecords, exportCsv } = require('../controllers/reportController');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.get('/summary', getSummary);
router.get('/records', getRecords);
router.get('/export.csv', exportCsv);

module.exports = router;
