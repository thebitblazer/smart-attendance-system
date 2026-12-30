const express = require('express');
const {
  startSession,
  currentSession,
  getSession,
  stopSession,
  resumeSession,
  manualPresent,
  listSessions,
} = require('../controllers/sessionController');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.get('/current', currentSession);
router.get('/', listSessions);
router.post('/', startSession);
router.get('/:id', getSession);
router.post('/:id/stop', stopSession);
router.post('/:id/finalize', stopSession);
router.post('/:id/resume', resumeSession);
router.post('/:id/manual-present', manualPresent);

module.exports = router;
