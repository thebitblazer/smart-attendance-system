const express = require('express');
const {
  listClasses,
  getClass,
  createClass,
  updateClass,
  deleteClass,
  listEnrolledStudents,
  addEnrolledStudents,
  removeEnrolledStudent,
} = require('../controllers/classController');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.get('/', listClasses);
router.post('/', createClass);
router.get('/:id', getClass);
router.patch('/:id', updateClass);
router.delete('/:id', deleteClass);
router.get('/:id/students', listEnrolledStudents);
router.post('/:id/students', addEnrolledStudents);
router.delete('/:id/students/:studentId', removeEnrolledStudent);

module.exports = router;
