const express = require('express');
const {
  startRegistrationJob,
  getRegistrationJob,
  cancelRegistrationJob,
  deleteFaceRegistration,
  confirmConsent,
} = require('../controllers/faceController');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.post('/registrations', startRegistrationJob);
router.get('/registrations/jobs/:jobId', getRegistrationJob);
router.post('/registrations/jobs/:jobId/cancel', cancelRegistrationJob);
router.delete('/students/:id', deleteFaceRegistration);
router.post('/students/:id/confirm-consent', confirmConsent);

module.exports = router;
