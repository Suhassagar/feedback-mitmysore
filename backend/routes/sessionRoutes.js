const express = require('express');
const router = express.Router();
const sessionController = require('../controllers/sessionController');
const { isAdminOrDepartment } = require('../middleware/authMiddleware');

router.post('/create-session', isAdminOrDepartment, sessionController.createSession);
router.get('/get-sessions', isAdminOrDepartment, sessionController.getSessions);
router.get('/sessions/archived', isAdminOrDepartment, sessionController.getArchivedSessions);
router.patch('/sessions/:id/toggle-status', isAdminOrDepartment, sessionController.toggleSessionStatus);
router.patch('/sessions/:id/archive', isAdminOrDepartment, sessionController.archiveSession);
router.patch('/sessions/:id/restore', isAdminOrDepartment, sessionController.restoreSession);
router.delete('/sessions/:id/purge', isAdminOrDepartment, sessionController.purgeSession);
router.put('/end-session/:id', isAdminOrDepartment, sessionController.endSession);
router.delete('/delete-session/:id', isAdminOrDepartment, sessionController.deleteSession);
router.get('/track-session/:session_id', isAdminOrDepartment, sessionController.trackSession);
router.post('/sessions/:session_id/notify', isAdminOrDepartment, sessionController.notifyStudents);
router.patch('/sessions/:session_id/advance-cycle', isAdminOrDepartment, sessionController.advanceSessionCycle);
router.patch('/sessions/:session_id/revert-cycle', isAdminOrDepartment, sessionController.revertSessionCycle);
router.get('/sessions/:session_id/cycle-rollback-preview', isAdminOrDepartment, sessionController.getCycleRollbackPreview);
router.get('/sessions/:session_id/report-data', isAdminOrDepartment, sessionController.getSessionReportData);

module.exports = router;
