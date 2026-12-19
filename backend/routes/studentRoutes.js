const express = require('express');
const router = express.Router();
const studentController = require('../controllers/studentController');
const { isAdminOrDepartment } = require('../middleware/authMiddleware');

router.get('/students/promotions/:dept_id', isAdminOrDepartment, studentController.getPromotionHistory);
router.post('/students/promote/preview', isAdminOrDepartment, studentController.previewStudentPromotion);
router.post('/students/promote', isAdminOrDepartment, studentController.promoteStudents);
router.post('/students/promotions/:promotion_id/revert', isAdminOrDepartment, studentController.revertPromotion);

router.get('/students/:dept_id', isAdminOrDepartment, studentController.getStudents);
router.post('/upload-students', isAdminOrDepartment, studentController.uploadStudents);
router.put('/students/:usn', isAdminOrDepartment, studentController.updateStudent);
router.delete('/students/:usn', isAdminOrDepartment, studentController.deleteStudent);
router.post('/students/bulk-delete', isAdminOrDepartment, studentController.bulkDeleteStudents);

module.exports = router;
