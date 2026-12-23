const db = require('../config/db');
const { logActivity } = require('../utils/logger');
const cacheService = require('../services/cacheService');
const bcrypt = require('bcrypt');
const { escapeSqlLike } = require('../utils/sanitizer');

const parseOptionalPagination = (query, defaultLimit = 15, maxLimit = 200) => {
  if (!query?.page) return null;
  const parsedPage = parseInt(query.page, 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const parsedLimit = parseInt(query.limit, 10);
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0
    ? Math.min(parsedLimit, maxLimit)
    : defaultLimit;
  return { page, limit, offset: (page - 1) * limit };
};

const getGlobalMetrics = async (req, res) => {
  try {
    const [
      studentsCount,
      facultyCount,
      activeSessionsCount,
      feedbackStats,
      completedCount,
      totalAssignedCount
    ] = await Promise.all([
      db('global_students').where(function() { this.where('enrollment_status', 'active').orWhereNull('enrollment_status'); }).count('* as c').first(),
      db('global_faculty').count('* as c').first(),
      db('global_sessions').where({ status: 'active' }).count('* as c').first(),
      db('global_student_feedback').where('is_genuine', true).avg('rating as a').count('* as c').first(),
      db('global_students').where({ feedback_given: 'done' }).where(function() { this.where('enrollment_status', 'active').orWhereNull('enrollment_status'); }).count('* as c').first(),
      db('global_students').whereNotNull('session_id').where(function() { this.where('enrollment_status', 'active').orWhereNull('enrollment_status'); }).count('* as c').first()
    ]);

    const totalStudents = studentsCount?.c || 0;
    const totalFaculty = facultyCount?.c || 0;
    const activeSessions = activeSessionsCount?.c || 0;
    const globalRating = feedbackStats?.a ? parseFloat(feedbackStats.a).toFixed(2) : "0.00";
    const completed = completedCount?.c || 0;
    const total = totalAssignedCount?.c || 0;
    const completionRate = total > 0 ? ((completed / total) * 100).toFixed(1) : "0.0";

    res.json({
      totalStudents,
      totalFaculty,
      activeSessions,
      globalRating,
      completionRate,
      completedStudents: completed,
      pendingStudents: Math.max(0, total - completed),
      totalAssigned: total
    });
  } catch (err) {
    console.error("Error fetching global metrics:", err);
    res.status(500).json({ error: "Internal server error" });
  }
};

const getGlobalFaculties = async (req, res) => {
  try {
    const paging = parseOptionalPagination(req.query, 15, 200);
    const dept_id = req.query.dept_id && req.query.dept_id !== 'ALL'
      ? String(req.query.dept_id).trim().toUpperCase()
      : null;
    const search = req.query.search ? String(req.query.search).trim() : null;

    let baseQuery = db('global_faculty as f')
      .join('department as d', 'f.dept_id', 'd.dept_id');

    if (dept_id) {
      baseQuery = baseQuery.whereRaw('UPPER(f.dept_id) = ?', [dept_id]);
    }
    if (search) {
      const safeSearch = `%${escapeSqlLike(search)}%`;
      baseQuery = baseQuery.where(function() {
        this.where('f.name', 'like', safeSearch)
          .orWhere('f.faculty_id', 'like', safeSearch)
          .orWhere('f.position', 'like', safeSearch);
      });
    }

    const selectCols = [
      'f.faculty_id', 'f.name', 'f.email', 'f.position', 'f.dob', 'f.joining_date', 'f.dept_id', 'd.dept_name',
      'f.profile_picture_url',
      db.raw(`(SELECT ROUND(COALESCE(AVG(rating), 0), 2) FROM global_student_feedback sf WHERE sf.faculty_id = f.faculty_id AND sf.dept_id = f.dept_id AND sf.is_genuine = 1) as avg_rating`)
    ];

    if (paging) {
      const [countRes, rows] = await Promise.all([
        baseQuery.clone().count('* as count').first(),
        baseQuery.clone()
          .select(...selectCols)
          .orderBy('f.name', 'asc')
          .limit(paging.limit)
          .offset(paging.offset)
      ]);
      const total = Number(countRes?.count || 0);
      return res.json({
        data: rows,
        pagination: {
          total,
          page: paging.page,
          limit: paging.limit,
          totalPages: Math.max(1, Math.ceil(total / paging.limit))
        }
      });
    }

    const rows = await baseQuery.select(...selectCols);
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
};

const getGlobalStudents = async (req, res) => {
  try {
    const page = req.query.page ? parseInt(req.query.page, 10) : null;
    const limit = req.query.limit ? parseInt(req.query.limit, 10) : null;
    const sem = req.query.sem ? parseInt(req.query.sem, 10) : null;
    const dept_id = req.query.dept_id ? String(req.query.dept_id).trim().toUpperCase() : null;
    const search = req.query.search ? String(req.query.search).trim() : null;
    const enrollmentStatus = req.query.enrollment_status ? String(req.query.enrollment_status).trim().toLowerCase() : 'all';

    let baseQuery = db('global_students as s')
      .join('department as d', 's.dept_id', 'd.dept_id');

    if (dept_id) baseQuery = baseQuery.where('s.dept_id', dept_id);
    if (sem) baseQuery = baseQuery.where('s.sem', sem);
    if (enrollmentStatus === 'active') {
      baseQuery = baseQuery.where(function() {
        this.where('s.enrollment_status', 'active').orWhereNull('s.enrollment_status');
      });
    } else if (enrollmentStatus === 'graduated') {
      baseQuery = baseQuery.where('s.enrollment_status', 'graduated');
    }
    if (search) {
      const safeSearch = escapeSqlLike(search);
      baseQuery = baseQuery.where(function() {
        this.where('s.usn', 'like', `%${safeSearch}%`).orWhere('s.name', 'like', `%${safeSearch}%`);
      });
    }

    if (page && limit) {
      const offset = (page - 1) * limit;
      const countRes = await baseQuery.clone().count('* as count').first();
      const rows = await baseQuery
        .clone()
        .select('s.usn', 's.name', 's.sem', 's.section', 's.dept_id', 's.enrollment_status', 'd.dept_name')
        .orderBy(['s.sem', 's.usn'])
        .limit(limit)
        .offset(offset);

      return res.json({
        data: rows,
        pagination: {
          total: countRes?.count || 0,
          page,
          limit,
          totalPages: Math.ceil((countRes?.count || 0) / limit)
        }
      });
    }

    const rows = await baseQuery
      .select('s.usn', 's.name', 's.sem', 's.section', 's.dept_id', 's.enrollment_status', 'd.dept_name')
      .orderBy(['s.sem', 's.usn']);

    res.json(rows);
  } catch (err) {
    console.error("Error fetching global students:", err);
    res.status(500).json({ error: "Internal server error" });
  }
};

const getGlobalSessions = async (req, res) => {
  try {
    const paging = parseOptionalPagination(req.query, 15, 200);
    const dept_id = req.query.dept_id && req.query.dept_id !== 'ALL'
      ? String(req.query.dept_id).trim().toUpperCase()
      : null;
    const status = req.query.status && req.query.status !== 'ALL'
      ? String(req.query.status).trim().toLowerCase()
      : null;
    const search = req.query.search ? String(req.query.search).trim() : null;

    let baseQuery = db('global_sessions as s')
      .join('department as d', 's.dept_id', 'd.dept_id');

    if (dept_id) {
      baseQuery = baseQuery.whereRaw('UPPER(s.dept_id) = ?', [dept_id]);
    }
    if (status === 'active') {
      baseQuery = baseQuery.where('s.status', 'active');
    } else if (status === 'inactive') {
      baseQuery = baseQuery.whereNot('s.status', 'active');
    }
    if (search) {
      const safeSearch = `%${escapeSqlLike(search)}%`;
      baseQuery = baseQuery.where(function() {
        this.where('s.session_id', 'like', safeSearch)
          .orWhere('d.dept_name', 'like', safeSearch)
          .orWhere('s.dept_id', 'like', safeSearch)
          .orWhere('s.section', 'like', safeSearch);
      });
    }

    const selectCols = [
      's.session_id', 's.sem', 's.section', 's.status', 's.created_at', 's.dept_id', 'd.dept_name',
      db.raw(`(
        SELECT COUNT(*) FROM global_students st 
        WHERE UPPER(st.dept_id) = UPPER(s.dept_id) 
          AND st.sem = s.sem 
          AND UPPER(TRIM(st.section)) = UPPER(TRIM(s.section))
          AND (st.enrollment_status IS NULL OR st.enrollment_status = 'active')
      ) as total_students`),
      db.raw(`(
        SELECT COALESCE(
          NULLIF((SELECT COUNT(*) FROM global_students st WHERE st.session_id = s.session_id AND st.feedback_given = 'done'), 0),
          (SELECT COALESCE(MAX(ROUND(sc.ratings_count / NULLIF((SELECT COUNT(*) FROM global_feedback_questions q WHERE UPPER(q.dept_id) = UPPER(s.dept_id)), 0))), 0)
           FROM global_faculty_scorecards sc WHERE sc.session_id = s.session_id AND UPPER(sc.dept_id) = UPPER(s.dept_id)),
          0
        )
      ) as completed_students`)
    ];

    const enrichRow = (s) => {
      const total = parseInt(s.total_students, 10) || 0;
      const completed = parseInt(s.completed_students, 10) || 0;
      const turnout_pct = total > 0 ? parseFloat(((completed / total) * 100).toFixed(1)) : 0;
      return {
        ...s,
        total_students: total,
        completed_students: completed,
        turnout_pct
      };
    };

    if (paging) {
      const [countRes, rows, statusSummaryRows] = await Promise.all([
        baseQuery.clone().count('* as count').first(),
        baseQuery.clone()
          .select(...selectCols)
          .orderBy('s.created_at', 'desc')
          .limit(paging.limit)
          .offset(paging.offset),
        db('global_sessions')
          .select(db.raw("CASE WHEN status = 'active' THEN 'active' ELSE 'inactive' END as status_key"))
          .count('* as cnt')
          .groupBy('status_key')
      ]);

      const total = Number(countRes?.count || 0);
      let activeCount = 0;
      let closedCount = 0;
      (statusSummaryRows || []).forEach(r => {
        if (r.status_key === 'active') activeCount = Number(r.cnt || 0);
        else closedCount = Number(r.cnt || 0);
      });

      return res.json({
        data: rows.map(enrichRow),
        pagination: {
          total,
          page: paging.page,
          limit: paging.limit,
          totalPages: Math.max(1, Math.ceil(total / paging.limit))
        },
        summary: { activeCount, closedCount }
      });
    }

    const rows = await baseQuery
      .select(...selectCols)
      .orderBy('s.created_at', 'desc');

    res.json(rows.map(enrichRow));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
};

const getDepartmentSummaries = async (req, res) => {
  try {
    const [
      departments,
      studentCounts,
      facultyCounts,
      sessionCounts,
      ratingStats
    ] = await Promise.all([
      db('department').select('dept_id', 'dept_name', 'is_active', 'logo_url', 'brand_color', 'brand_accent', 'logo_lqip'),
      db('global_students').where(function() { this.where('enrollment_status', 'active').orWhereNull('enrollment_status'); }).select('dept_id').count('* as count').groupBy('dept_id'),
      db('global_faculty').select('dept_id').count('* as count').groupBy('dept_id'),
      db('global_sessions').where({ status: 'active' }).select('dept_id').count('* as count').groupBy('dept_id'),
      db('global_student_feedback').where('is_genuine', true).select('dept_id').avg('rating as avg_rating').groupBy('dept_id')
    ]);

    const studentMap = Object.fromEntries(studentCounts.map(r => [r.dept_id, r.count]));
    const facultyMap = Object.fromEntries(facultyCounts.map(r => [r.dept_id, r.count]));
    const sessionMap = Object.fromEntries(sessionCounts.map(r => [r.dept_id, r.count]));
    const ratingMap = Object.fromEntries(ratingStats.map(r => [r.dept_id, r.avg_rating]));

    const summaries = departments.map((d) => ({
      ...d,
      student_count: studentMap[d.dept_id] || 0,
      faculty_count: facultyMap[d.dept_id] || 0,
      active_sessions: sessionMap[d.dept_id] || 0,
      avg_rating: ratingMap[d.dept_id] ? parseFloat(ratingMap[d.dept_id]).toFixed(2) : "0.00"
    }));

    res.json(summaries);
  } catch (err) {
    console.error("Error fetching department summaries:", err);
    res.status(500).json({ error: "Internal server error" });
  }
};

const toggleDepartmentStatus = async (req, res) => {
  const { dept_id } = req.params;
  const { is_active } = req.body;
  try {
    await db('department').where({ dept_id }).update({ is_active });
    cacheService.del('departments:active'); // Invalidate department cache
    
    await logActivity(req, 'ADMIN', 'UPDATE', 'DEPARTMENT', `Set department ${dept_id} to ${is_active ? 'Active' : 'Inactive'}`);

    res.json({ success: true, message: "Status updated" });
  } catch (err) {
    console.error("Status Update Error:", err);
    res.status(500).json({ error: "Failed to update status" });
  }
};

const resetDepartmentFeedback = async (req, res) => {
  const { dept_id } = req.params;
  const { role, dept_id: session_dept_id } = req.session || {};
  const cleanDept = String(dept_id).trim().toUpperCase();

  // Tenant Isolation: Department accounts cannot wipe other departments' feedback
  if (role === 'department' && (!session_dept_id || session_dept_id.toUpperCase() !== cleanDept)) {
    return res.status(403).json({ error: "Forbidden: You cannot reset feedback data for another department." });
  }

  const trx = await db.transaction();
  try {
    await trx('global_student_feedback').whereRaw('UPPER(dept_id) = ?', [cleanDept]).del();
    await trx('global_session_remarks').whereRaw('UPPER(dept_id) = ?', [cleanDept]).del().catch(() => {});
    await trx('global_faculty_remarks').whereRaw('UPPER(dept_id) = ?', [cleanDept]).del().catch(() => {});
    await trx('global_section_remarks').whereRaw('UPPER(dept_id) = ?', [cleanDept]).del().catch(() => {});
    await trx('global_faculty_scorecards').whereRaw('UPPER(dept_id) = ?', [cleanDept]).del().catch(() => {});
    await trx('global_students').whereRaw('UPPER(dept_id) = ?', [cleanDept]).whereNotNull('session_id').update({ feedback_given: 'missing' });

    await trx.commit();
    await logActivity(req, cleanDept, 'DELETE', 'SESSION', `Wiped all feedback data for department ${cleanDept}`);
    
    res.json({ message: "Department feedback data successfully reset." });
  } catch (err) {
    await trx.rollback();
    console.error("Feedback Reset Error:", err);
    res.status(500).json({ error: "Failed to reset feedback data." });
  }
};

const resetDepartmentFaculty = async (req, res) => {
  const { dept_id } = req.params;
  const { role, dept_id: session_dept_id } = req.session || {};
  const cleanDept = String(dept_id).trim().toUpperCase();

  // Tenant Isolation: Department accounts cannot wipe other departments' faculty
  if (role === 'department' && (!session_dept_id || session_dept_id.toUpperCase() !== cleanDept)) {
    return res.status(403).json({ error: "Forbidden: You cannot reset faculty data for another department." });
  }

  const trx = await db.transaction();
  try {
    await trx('global_student_feedback').whereRaw('UPPER(dept_id) = ?', [cleanDept]).del();
    await trx('global_assign').whereRaw('UPPER(dept_id) = ?', [cleanDept]).del();
    await trx('global_faculty_notes').whereRaw('UPPER(dept_id) = ?', [cleanDept]).del();
    await trx('global_faculty_scorecards').whereRaw('UPPER(dept_id) = ?', [cleanDept]).del().catch(() => {});
    await trx('global_faculty_remarks').whereRaw('UPPER(dept_id) = ?', [cleanDept]).del().catch(() => {});
    await trx('global_section_remarks').whereRaw('UPPER(dept_id) = ?', [cleanDept]).del().catch(() => {});
    await trx('global_faculty').whereRaw('UPPER(dept_id) = ?', [cleanDept]).del();
    await trx('global_directory').where({ role: 'faculty' }).whereRaw('UPPER(dept_id) = ?', [cleanDept]).del();
    await trx('global_pending_faculty_registrations').whereRaw('UPPER(dept_id) = ?', [cleanDept]).del();

    await trx.commit();
    await logActivity(req, cleanDept, 'DELETE', 'FACULTY', `Wiped all faculty data for department ${cleanDept}`);
    
    res.json({ message: "Department faculty data successfully reset." });
  } catch (err) {
    await trx.rollback();
    console.error("Faculty Reset Error:", err);
    res.status(500).json({ error: "Failed to reset faculty data." });
  }
};

const getDepartmentLogs = async (req, res) => {
  const { dept_id } = req.params;
  const { action, search, limit = 100 } = req.query;
  const paging = parseOptionalPagination(req.query, 15, 200);
  const { role, dept_id: session_dept_id } = req.session || {};

  const cleanDept = String(dept_id).trim().toUpperCase();

  // Tenant Isolation: Department accounts can strictly only read their own audit logs
  if (role === 'department' && (!session_dept_id || session_dept_id.toUpperCase() !== cleanDept)) {
    return res.status(403).json({ error: "Forbidden: Cross-department log access is strictly prohibited." });
  }

  try {
    let query = db('global_department_activity_logs')
      .whereRaw('UPPER(dept_id) = ?', [cleanDept])
      .whereNotIn('entity', ['STUDENT_AUTH', 'FEEDBACK'])
      .andWhereNot('action_type', 'SUBMIT')
      .andWhere(builder => {
        builder.whereNot('description', 'like', 'Student %')
          .andWhereNot('description', 'like', 'Faculty member (%logged in%')
          .andWhereNot('description', 'like', 'Faculty member (%logged out%')
          .andWhereNot('description', 'like', 'STUDENT logged%')
          .andWhereNot('description', 'like', 'FACULTY logged%');
      });

    if (action && action !== 'ALL') {
      query = query.andWhereRaw('UPPER(action_type) = ?', [String(action).toUpperCase()]);
    }

    if (search && search.trim() !== '') {
      const s = `%${escapeSqlLike(search.trim())}%`;
      query = query.andWhere(builder => {
        builder.where('description', 'like', s)
          .orWhere('entity', 'like', s)
          .orWhere('device_info', 'like', s)
          .orWhere('ip_address', 'like', s);
      });
    }

    const selectCols = [
      'log_id',
      'dept_id',
      'action_type',
      'entity',
      'description',
      'ip_address',
      'device_info',
      'created_at',
      db.raw("COALESCE(status, 'SUCCESS') as status"),
      db.raw("DATE_FORMAT(created_at, '%b %d, %Y %I:%i %p') AS formatted_date")
    ];

    if (paging) {
      const [countRes, logs, statusCountsRows] = await Promise.all([
        query.clone().count('* as count').first(),
        query.clone()
          .select(...selectCols)
          .orderBy('log_id', 'desc')
          .limit(paging.limit)
          .offset(paging.offset),
        query.clone()
          .select(db.raw("UPPER(COALESCE(status, 'SUCCESS')) as st"))
          .count('* as cnt')
          .groupBy('st')
      ]);

      const total = Number(countRes?.count || 0);
      let success = 0;
      let security = 0;
      (statusCountsRows || []).forEach(r => {
        const cnt = Number(r.cnt || 0);
        if (r.st === 'FAILED' || r.st === 'WARNING') security += cnt;
        else success += cnt;
      });

      return res.json({
        data: logs,
        pagination: {
          total,
          page: paging.page,
          limit: paging.limit,
          totalPages: Math.max(1, Math.ceil(total / paging.limit))
        },
        metrics: { total, success, security }
      });
    }

    const logs = await query
      .select(...selectCols)
      .orderBy('log_id', 'desc')
      .limit(Math.min(parseInt(limit, 10) || 100, 500));

    res.json(logs);
  } catch (err) {
    console.error("Error fetching logs:", err);
    res.status(500).json({ error: "Failed to fetch logs" });
  }
};

const changeDepartmentPassword = async (req, res) => {
  const { dept_id } = req.params;
  const { currentPassword, newPassword } = req.body;
  const { role, dept_id: session_dept_id } = req.session || {};

  const normParamDept = String(dept_id || '').trim().toUpperCase();
  const normSessionDept = String(session_dept_id || '').trim().toUpperCase();

  if (role !== 'admin' && normSessionDept !== normParamDept) {
    return res.status(403).json({ error: "Unauthorized access" });
  }

  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({ error: "New password must be at least 6 characters long." });
  }

  // Pin target department to session_dept_id for department roles to prevent any parameter tampering
  const targetDeptId = role === 'admin' ? dept_id : session_dept_id;

  try {
    const department = await db('department').where({ dept_id: targetDeptId }).first();
    if (!department) return res.status(404).json({ error: "Department not found" });

    // If department, require current password verification
    if (role === 'department') {
      if (!currentPassword) return res.status(400).json({ error: "Current password is required." });
      const isMatch = await bcrypt.compare(currentPassword, department.password);
      if (!isMatch) return res.status(401).json({ error: "Incorrect current password." });
    }

    const salt = await bcrypt.genSalt(10);
    const hash = await bcrypt.hash(newPassword, salt);

    await db('department').where({ dept_id: targetDeptId }).update({ password: hash });
    
    // Log activity
    if (role === 'department') {
       await logActivity(req, targetDeptId, 'UPDATE', 'SECURITY', "Department password was changed.");
    } else {
       await logActivity(req, targetDeptId, 'UPDATE', 'SECURITY', "Password was reset by System Admin.");
    }

    res.json({ success: true, message: "Password updated successfully." });
  } catch (err) {
    console.error("Error changing password:", err);
    res.status(500).json({ error: "Internal server error" });
  }
};

const purgeDepartmentData = async (req, res) => {
  const { dept_id } = req.params;
  const { purgeStudents, purgeFaculty, purgeSessions, purgeEntireDepartment } = req.body;
  
  const trx = await db.transaction();
  try {
    if (purgeEntireDepartment) {
      // Must delete in correct order to avoid foreign key constraints (if any)
      await trx('global_student_feedback').where({ dept_id }).del();
      await trx('global_assign').where({ dept_id }).del();
      await trx('global_faculty_notes').where({ dept_id }).del();
      await trx('global_students').where({ dept_id }).del();
      await trx('global_sessions').where({ dept_id }).del();
      await trx('global_faculty').where({ dept_id }).del();
      await trx('global_directory').where({ dept_id }).del();
      // SECURITY & AUDIT COMPLIANCE: Preserve global_department_activity_logs for forensic immutability
      // Audit logs are intentionally retained so security investigations and compliance trails remain intact.
      await trx('global_faculty_scorecards').where({ dept_id }).del().catch(() => {});
      await trx('global_session_remarks').where({ dept_id }).del();
      await trx('global_faculty_remarks').where({ dept_id }).del().catch(() => {});
      await trx('global_section_remarks').where({ dept_id }).del().catch(() => {});
      await trx('global_submission_deadletter').where({ dept_id }).del().catch(() => {});
      await trx('global_feedback_questions').where({ dept_id }).del();
      await trx('global_course').where({ dept_id }).del();
      await trx('global_pending_faculty_registrations').where({ dept_id }).del();
      await trx('department').where({ dept_id }).del();

      // Invalidate questions & department cache
      cacheService.delPattern('questions:*');
      cacheService.del('departments:active');
    } else {
      if (purgeSessions) {
        await trx('global_student_feedback').where({ dept_id }).del();
        await trx('global_session_remarks').where({ dept_id }).del();
        await trx('global_faculty_remarks').where({ dept_id }).del().catch(() => {});
        await trx('global_section_remarks').where({ dept_id }).del().catch(() => {});
        await trx('global_faculty_scorecards').where({ dept_id }).del().catch(() => {});
        await trx('global_submission_deadletter').where({ dept_id }).del().catch(() => {});
        await trx('global_sessions').where({ dept_id }).del();
        await trx('global_students').where({ dept_id }).update({ session_id: null, feedback_given: 'missing' });
      }
      if (purgeFaculty) {
        await trx('global_student_feedback').where({ dept_id }).del();
        await trx('global_assign').where({ dept_id }).del();
        await trx('global_faculty_notes').where({ dept_id }).del();
        await trx('global_faculty_scorecards').where({ dept_id }).del().catch(() => {});
        await trx('global_faculty_remarks').where({ dept_id }).del().catch(() => {});
        await trx('global_section_remarks').where({ dept_id }).del().catch(() => {});
        await trx('global_faculty').where({ dept_id }).del();
        await trx('global_directory').where({ role: 'faculty', dept_id }).del();
        await trx('global_pending_faculty_registrations').where({ dept_id }).del();
      }
      if (purgeStudents) {
        await trx('global_student_feedback').where({ dept_id }).del();
        await trx('global_students').where({ dept_id }).del();
        await trx('global_directory').where({ role: 'student', dept_id }).del();
      }
    }
    
    await trx.commit();
    await logActivity(req, 'ADMIN', 'DELETE', 'PURGE', `Purged data for department ${dept_id}`);
    res.json({ message: "Purge successful" });
  } catch (err) {
    await trx.rollback();
    console.error("Purge Error:", err);
    res.status(500).json({ error: "Failed to purge data." });
  }
};

const updateAdminPassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const username = req.session?.username || 'admin';
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ success: false, error: "Both current and new password are required." });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ success: false, error: "New password must be at least 6 characters long." });
  }
  try {
    const admin = await db('admin').where({ username }).first();
    if (!admin) return res.status(404).json({ success: false, error: "Admin account not found" });

    const isMatch = await bcrypt.compare(currentPassword, admin.password);
    if (!isMatch) return res.status(400).json({ success: false, error: "Incorrect current password." });

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await db('admin').where({ id: admin.id }).update({ password: hashedPassword });
    await logActivity(req, 'ADMIN', 'UPDATE', 'AUTH', 'Admin password changed');

    res.json({ success: true, message: "Password updated successfully" });
  } catch (err) {
    console.error("Admin update password error:", err);
    res.status(500).json({ success: false, error: "Failed to update password" });
  }
};

const updateAdminUsername = async (req, res) => {
  const { newUsername } = req.body;
  const currentUsername = req.session?.username || 'admin';
  if (!newUsername || !newUsername.trim()) {
    return res.status(400).json({ success: false, error: "New username is required." });
  }
  try {
    const existing = await db('admin').where({ username: newUsername.trim() }).first();
    if (existing) return res.status(400).json({ success: false, error: "Username already taken." });

    await db('admin').where({ username: currentUsername }).update({ username: newUsername.trim() });
    if (req.session) req.session.username = newUsername.trim();
    await logActivity(req, 'ADMIN', 'UPDATE', 'AUTH', `Admin username changed to ${newUsername.trim()}`);

    res.json({ success: true, message: "Username updated successfully" });
  } catch (err) {
    console.error("Admin update username error:", err);
    res.status(500).json({ success: false, error: "Failed to update username" });
  }
};

const getAdminAuditLogs = async (req, res) => {
  const { action, dept_id, search, status_group, limit = 150 } = req.query;
  const paging = parseOptionalPagination(req.query, 15, 200);
  try {
    const excludeFeedbackSubmission = (builder) => {
      builder.whereNot('entity', 'FEEDBACK')
        .andWhereNot('action_type', 'SUBMIT');
    };

    let query = db('global_department_activity_logs').where(excludeFeedbackSubmission);

    if (dept_id && dept_id !== 'ALL') {
      query = query.whereRaw('UPPER(dept_id) = ?', [String(dept_id).toUpperCase()]);
    }

    if (action && action !== 'ALL') {
      query = query.andWhereRaw('UPPER(action_type) = ?', [String(action).toUpperCase()]);
    }

    const securityPredicate = (builder) => {
      builder.whereRaw("UPPER(COALESCE(status, 'SUCCESS')) IN ('FAILED', 'WARNING')")
        .orWhere('action_type', 'like', '%FAIL%')
        .orWhere('action_type', 'like', '%BLOCKED%')
        .orWhere('action_type', 'like', '%SECURITY%')
        .orWhere('action_type', 'like', '%PURGE%');
    };

    if (status_group === 'SECURITY') {
      query = query.andWhere(securityPredicate);
    } else if (status_group === 'SUCCESS') {
      query = query.andWhereNot(securityPredicate);
    }

    if (search && search.trim() !== '') {
      const s = `%${escapeSqlLike(search.trim())}%`;
      query = query.andWhere(builder => {
        builder.where('description', 'like', s)
          .orWhere('entity', 'like', s)
          .orWhere('dept_id', 'like', s)
          .orWhere('ip_address', 'like', s);
      });
    }

    const selectCols = [
      'log_id',
      'created_at as timestamp',
      'entity as module',
      'dept_id as user_name',
      'action_type as action',
      'description as details',
      'ip_address',
      'device_info',
      db.raw("LOWER(COALESCE(status, 'SUCCESS')) as status")
    ];

    if (paging) {
      const [countRes, logs, secCountRes, deptRows] = await Promise.all([
        query.clone().count('* as count').first(),
        query.clone()
          .select(...selectCols)
          .orderBy('log_id', 'desc')
          .limit(paging.limit)
          .offset(paging.offset),
        db('global_department_activity_logs').where(excludeFeedbackSubmission).where(securityPredicate).count('* as count').first(),
        db('global_department_activity_logs').where(excludeFeedbackSubmission).distinct('dept_id')
      ]);

      const total = Number(countRes?.count || 0);
      const allSecurity = Number(secCountRes?.count || 0);
      const totalAllRes = await db('global_department_activity_logs').where(excludeFeedbackSubmission).count('* as count').first();
      const totalAll = Number(totalAllRes?.count || 0);
      const departments = Array.from(
        new Set((deptRows || []).map(r => r.dept_id).filter(Boolean))
      ).sort();

      return res.json({
        data: logs,
        pagination: {
          total,
          page: paging.page,
          limit: paging.limit,
          totalPages: Math.max(1, Math.ceil(total / paging.limit))
        },
        metrics: {
          total: totalAll,
          success: Math.max(0, totalAll - allSecurity),
          security: allSecurity,
          uniqueUsers: departments.length
        },
        departments
      });
    }

    const logs = await query
      .select(...selectCols)
      .orderBy('log_id', 'desc')
      .limit(Math.min(parseInt(limit, 10) || 150, 500));

    res.json(logs);
  } catch (err) {
    console.error("Error fetching admin audit logs:", err);
    res.status(500).json({ error: "Failed to fetch audit logs" });
  }
};

module.exports = {
  getGlobalMetrics,
  getGlobalFaculties,
  getGlobalStudents,
  getGlobalSessions,
  getDepartmentSummaries,
  toggleDepartmentStatus,
  resetDepartmentFeedback,
  resetDepartmentFaculty,
  getDepartmentLogs,
  changeDepartmentPassword,
  purgeDepartmentData,
  updateAdminPassword,
  updateAdminUsername,
  getAdminAuditLogs
};
