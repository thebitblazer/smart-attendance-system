const express = require('express');
const {
  listStudents,
  getStudent,
  createStudent,
  updateStudent,
  deactivateStudent,
  activateStudent,
} = require('../controllers/studentController');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.get('/', listStudents);
router.post('/', createStudent);
router.get('/:id', getStudent);
router.patch('/:id', updateStudent);
router.delete('/:id', deactivateStudent);
router.post('/:id/activate', activateStudent);

module.exports = router;
