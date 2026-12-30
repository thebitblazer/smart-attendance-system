const express = require('express');
const { getContext, submitRecognition } = require('../controllers/recognitionInternalController');
const { requireRecognitionToken } = require('../middleware/recognitionAuth');

const router = express.Router();

// The token middleware runs at route level so req.params.sessionId is available.
router.get('/sessions/:sessionId/context', requireRecognitionToken, getContext);
router.post('/sessions/:sessionId/recognitions', requireRecognitionToken, submitRecognition);

module.exports = router;
