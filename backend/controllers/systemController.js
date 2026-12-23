const db = require('../config/db');
const { logActivity } = require('../utils/logger');
const cacheService = require('../services/cacheService');
const bcrypt = require('bcrypt');
const { encrypt, decrypt } = require('../utils/encryption');
const { escapeSqlLike } = require('../utils/sanitizer');
const { processAndUploadLogo } = require('../utils/imageProcessor');
const { resolveOnboardingPassword } = require('../utils/credentialGenerator');

const getDepartments = async (req, res) => {
  const cacheKey = 'departments:active';
  const cached = cacheService.get(cacheKey);
  if (cached) {
    res.setHeader('X-Cache-Status', 'HIT');
    return res.json(cached);
  }

  try {
    const rows = await db('department')
      .where({ is_active: true })
      .select('dept_id', 'dept_name', 'is_active', 'logo_url', 'brand_color', 'brand_accent', 'logo_lqip');
    cacheService.set(cacheKey, rows, 1800); // 30 minutes TTL
    res.setHeader('X-Cache-Status', 'MISS');
    return res.json(rows);
  } catch (err) {
    console.warn("[getDepartments] Connection error on first attempt, retrying with fresh connection...", err.message);
    try {
      const retryRows = await db('department')
        .where({ is_active: true })
        .select('dept_id', 'dept_name', 'is_active', 'logo_url', 'brand_color', 'brand_accent', 'logo_lqip');
      cacheService.set(cacheKey, retryRows, 1800);
      res.setHeader('X-Cache-Status', 'MISS');
      return res.json(retryRows);
    } catch (retryErr) {
      console.error("[getDepartments FATAL]:", retryErr.message);
      return res.status(500).json({ error: "Failed to load departments" });
    }
  }
};

const addDepartment = async (req, res) => {
  let { dept_id, dept_name, username, password } = req.body;
  if (dept_id) dept_id = dept_id.toUpperCase();
  if (dept_name) dept_name = dept_name.toUpperCase();
  if (username) username = username.toLowerCase();
  
  const { password: pwd, isGenerated } = resolveOnboardingPassword(password, 'DEFAULT_DEPT_PASSWORD');

  let logoData = {
    logo_url: null,
    logo_lqip: null
  };

  // If a logo file was uploaded with the multipart request
  if (req.file) {
    try {
      const processed = await processAndUploadLogo(req.file.buffer, dept_id || 'DEPT');
      logoData = {
        logo_url: processed.logo_url,
        logo_lqip: processed.logo_lqip
      };
    } catch (procErr) {
      console.warn("Logo processing warning during addDepartment:", procErr.message);
    }
  }

  const trx = await db.transaction();
  try {
    const hashedPassword = await bcrypt.hash(pwd, 10);
    await trx('department').insert({ 
      dept_id, 
      dept_name, 
      username, 
      password: hashedPassword,
      logo_url: logoData.logo_url,
      logo_lqip: logoData.logo_lqip
    });
    
    await trx.commit();
    cacheService.del('departments:active'); // Invalidate department cache
    res.json({ 
      success: true, 
      message: "Department created successfully",
      ...(isGenerated ? { generated_password: pwd } : {}),
      dept: {
        dept_id,
        dept_name,
        username,
        ...logoData
      }
    });
  } catch (err) {
    await trx.rollback();
    console.error("Department add error:", err);
    res.json({ success: false, message: err.code === 'ER_DUP_ENTRY' ? "Department ID or Username already exists" : "Database Error" });
  }
};

const updateDepartmentLogo = async (req, res) => {
  let { dept_id } = req.params;
  if (!dept_id) return res.status(400).json({ success: false, message: "Department ID is required" });
  dept_id = dept_id.toUpperCase();

  // If role is department, ensure they are modifying their own department
  if (req.session.role === 'department' && req.session.dept_id.toUpperCase() !== dept_id) {
    return res.status(403).json({ success: false, message: "Unauthorized to update another department's logo" });
  }

  if (!req.file) {
    return res.status(400).json({ success: false, message: "No logo file provided" });
  }

  try {
    const existing = await db('department').where({ dept_id }).first();
    if (!existing) {
      return res.status(404).json({ success: false, message: "Department not found" });
    }

    const processed = await processAndUploadLogo(req.file.buffer, dept_id, existing.logo_url);

    await db('department').where({ dept_id }).update({
      logo_url: processed.logo_url,
      logo_lqip: processed.logo_lqip
    });

    // Update active session if it's the current user's department
    if (req.session.dept_id && req.session.dept_id.toUpperCase() === dept_id) {
      req.session.logo_url = processed.logo_url;
      req.session.logo_lqip = processed.logo_lqip;
    }

    cacheService.del('departments:active'); // Invalidate department cache
    await logActivity(req, dept_id, 'UPDATE', 'SETTINGS', 'Updated department logo');

    return res.json({
      success: true,
      message: "Department logo updated successfully",
      ...processed
    });
  } catch (err) {
    console.error("updateDepartmentLogo error:", err);
    return res.status(500).json({ success: false, message: err.message || "Failed to process logo" });
  }
};

const addCourse = async (req, res) => {
  let { course_name, course_code, sem } = req.body;
  let dept_id = req.body.dept_id || req.session?.dept_id;
  if (dept_id) dept_id = dept_id.toUpperCase();
  try {
    await db('global_course').insert({ course_code, course_name, sem, dept_id, is_active: true });
    if (dept_id) {
      await logActivity(req, dept_id, 'CREATE', 'COURSE', `Added subject ${course_code} - ${course_name} (Sem ${sem})`);
    }
    res.json({ success: true, message: "Course added successfully" });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ success: false, message: "Course code already exists." });
    }
    res.status(500).json({ success: false, message: "Database error" });
  }
};

const getCourses = async (req, res) => {
  let { dept_id } = req.params;
  if (dept_id) dept_id = dept_id.toUpperCase();
  try {
    const rows = await db('global_course')
      .where({ dept_id, is_active: true })
      .orderBy(['sem', 'course_code']);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: "DB error" });
  }
};

const getFacultyByDept = async (req, res) => {
  let { dept_id } = req.params;
  if (dept_id) dept_id = dept_id.toUpperCase().trim();
  try {
    const rows = await db('global_faculty as f')
      .whereRaw('UPPER(TRIM(f.dept_id)) = ? AND (f.is_active = 1 OR f.is_active = true)', [dept_id])
      .select(
        'f.faculty_id',
        'f.name',
        'f.email',
        'f.position',
        'f.dob',
        'f.joining_date',
        'f.profile_picture_url',
        db.raw('(SELECT COUNT(*) FROM global_assign a WHERE UPPER(TRIM(a.faculty_id)) = UPPER(TRIM(f.faculty_id)) AND UPPER(TRIM(a.dept_id)) = UPPER(TRIM(f.dept_id))) as totalSubjects'),
        db.raw(`COALESCE(
          (SELECT ROUND(AVG(sf.rating), 2)
           FROM global_student_feedback sf
           WHERE UPPER(TRIM(sf.faculty_id)) = UPPER(TRIM(f.faculty_id))
             AND UPPER(TRIM(sf.dept_id)) = UPPER(TRIM(f.dept_id))
             AND COALESCE(sf.is_genuine, 1) = 1),
          (SELECT ROUND(SUM(sc.total_score_sum) / NULLIF(SUM(sc.ratings_count), 0), 2)
           FROM global_faculty_scorecards sc
           WHERE UPPER(TRIM(sc.faculty_id)) = UPPER(TRIM(f.faculty_id))
             AND UPPER(TRIM(sc.dept_id)) = UPPER(TRIM(f.dept_id))),
          0
        ) as avg_rating`),
        db.raw(`CASE
          WHEN (SELECT COUNT(sf.rating)
                FROM global_student_feedback sf
                WHERE UPPER(TRIM(sf.faculty_id)) = UPPER(TRIM(f.faculty_id))
                  AND UPPER(TRIM(sf.dept_id)) = UPPER(TRIM(f.dept_id))
                  AND COALESCE(sf.is_genuine, 1) = 1) > 0
          THEN (SELECT COUNT(sf.rating)
                FROM global_student_feedback sf
                WHERE UPPER(TRIM(sf.faculty_id)) = UPPER(TRIM(f.faculty_id))
                  AND UPPER(TRIM(sf.dept_id)) = UPPER(TRIM(f.dept_id))
                  AND COALESCE(sf.is_genuine, 1) = 1)
          ELSE COALESCE((SELECT SUM(sc.ratings_count)
                FROM global_faculty_scorecards sc
                WHERE UPPER(TRIM(sc.faculty_id)) = UPPER(TRIM(f.faculty_id))
                  AND UPPER(TRIM(sc.dept_id)) = UPPER(TRIM(f.dept_id))), 0)
        END as total_feedback`)
      );
    res.json(rows);
  } catch (err) {
    console.error("Error fetching faculty by dept:", err);
    res.status(500).json({ error: "DB error" });
  }
};

const assignSubject = async (req, res) => {
  let { faculty_id, course_code, sem, section } = req.body;
  if (faculty_id) faculty_id = faculty_id.toUpperCase();
  const dept_id = req.session?.dept_id || req.body?.dept_id;
  try {
    await db('global_assign').insert({ faculty_id, course_code, sem, section, dept_id });
    if (dept_id) {
      await logActivity(req, dept_id, 'CREATE', 'ASSIGNMENT', `Assigned ${course_code} (Sem ${sem}, Sec ${section}) to ${faculty_id}`);
    }
    res.json({ success: true, message: "Subject assigned successfully" });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ success: false, message: "This subject is already assigned for this semester and section." });
    }
    res.status(500).json({ success: false, message: "Database Error", error: err.message });
  }
};

const getFacultyAssignments = async (req, res) => {
  const { faculty_id } = req.params;
  const dept_id = req.session?.dept_id || req.query?.dept_id || req.query?.dept;
  try {
    const rows = await db('global_assign as a')
      .join('global_course as c', function() {
        this.on('a.course_code', '=', 'c.course_code').andOn('a.dept_id', '=', 'c.dept_id');
      })
      .where({ 'a.faculty_id': faculty_id, 'a.dept_id': dept_id })
      .select('a.course_code', 'c.course_name', 'a.sem', 'a.section');
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: "DB error" });
  }
};

const getNotes = async (req, res) => {
  const { faculty_id } = req.params;
  const dept_id = req.session?.dept_id || req.query?.dept_id || req.query?.dept;
  try {
    const notes = await db('global_faculty_notes').where({ faculty_id, dept_id }).orderBy('created_at', 'desc');
    const decrypted = notes.map(n => ({ ...n, note_text: decrypt(n.note_text) }));
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ error: "DB error" });
  }
};

const addNote = async (req, res) => {
  const note_text = req.body.note_text;
  let faculty_id = req.body.faculty_id;
  
  if (req.session.role === 'faculty') {
    faculty_id = req.session.faculty_id;
  }
  
  const dept_id = req.session?.dept_id || req.body?.dept_id || req.query?.dept;
  const sender_type = req.session.role || 'department'; // fallback to department
  if (!faculty_id || !note_text) return res.status(400).json({ error: "Missing fields" });
  try {
    const encryptedText = encrypt(note_text);
    await db('global_faculty_notes').insert({ faculty_id, note_text: encryptedText, dept_id, sender_type });
    if (sender_type === 'department' && dept_id) {
      await logActivity(req, dept_id, 'CREATE', 'FACULTY', `Sent note to faculty ${faculty_id}`);
    }
    res.json({ success: true, message: "Note added successfully" });
  } catch (err) {
    res.status(500).json({ error: "DB error" });
  }
};

const getNotifications = async (req, res) => {
  const faculty_id = req.session?.faculty_id || req.query.faculty_id;
  const dept_id = req.session.role === 'faculty' ? (req.query.dept || req.session.dept_id) : req.session.dept_id;
  try {
    const notes = await db('global_faculty_notes').where({ faculty_id, dept_id }).orderBy('created_at', 'desc');
    const decrypted = notes.map(n => ({ ...n, note_text: decrypt(n.note_text) }));
    res.json(decrypted);
  } catch (err) {
    res.status(500).json({ error: "DB error" });
  }
};

const markNotificationRead = async (req, res) => {
  const { note_id } = req.params;
  const dept_id = req.session.role === 'faculty' ? (req.query.dept || req.session.dept_id) : req.session.dept_id;
  try {
    await db('global_faculty_notes').where({ note_id, dept_id }).update({ is_read: 1 });
    res.json({ success: true, message: "Marked as read" });
  } catch (err) {
    res.status(500).json({ error: "DB error" });
  }
};

const bulkUploadStudents = async (req, res) => {
  const { dept_id, students } = req.body;
  if (!dept_id || !students || !Array.isArray(students) || students.length === 0) {
    return res.status(400).json({ error: "Invalid payload" });
  }
  const cleanDeptId = String(dept_id).trim().toUpperCase();
  if (req.session?.role === 'department' && req.session.dept_id && req.session.dept_id.toUpperCase() !== cleanDeptId) {
    return res.status(403).json({ error: "Unauthorized: Cannot bulk upload students for another department." });
  }

  if (students.length > 1000) {
    return res.status(400).json({ error: "Batch size exceeds maximum limit of 1000 records per upload." });
  }

  // 1. Sanitize & Deduplicate payload in memory (retain last occurrence per USN)
  const validStudentsMap = new Map();
  for (const s of students) {
    if (!s || !s.usn || !s.name) continue;
    const cleanUsn = String(s.usn).trim().toUpperCase();
    const cleanName = String(s.name).trim();
    const cleanSem = !isNaN(parseInt(s.sem, 10)) ? parseInt(s.sem, 10) : null;
    const cleanSection = String(s.section || '').trim().toUpperCase();
    const cleanEmail = (s.email && String(s.email).trim()) ? String(s.email).trim().toLowerCase() : null;

    validStudentsMap.set(cleanUsn, {
      usn: cleanUsn,
      name: cleanName,
      sem: cleanSem,
      section: cleanSection,
      email: cleanEmail
    });
  }

  if (validStudentsMap.size === 0) {
    return res.json({ message: "No valid student records to process", inserted: 0 });
  }

  const trx = await db.transaction();
  try {
    // 2. Pre-fetch all active sessions for this department in ONE query
    const activeSessions = await trx('global_sessions')
      .whereRaw('UPPER(TRIM(dept_id)) = ? AND status = ?', [cleanDeptId, 'active'])
      .select('session_id', 'sem', 'section');

    const sessionLookup = new Map();
    for (const sess of activeSessions) {
      if (sess.sem != null && sess.section) {
        const key = `${sess.sem}_${String(sess.section).trim().toUpperCase()}`;
        sessionLookup.set(key, sess.session_id);
      }
    }

    // 3. Pre-fetch existing students for this batch in ONE query
    const usnList = Array.from(validStudentsMap.keys());
    const existingRows = await trx('global_students')
      .whereRaw('UPPER(TRIM(dept_id)) = ?', [cleanDeptId])
      .whereIn('usn', usnList)
      .select('usn', 'name', 'sem', 'section', 'email', 'session_id', 'feedback_given');

    const existingMap = new Map();
    for (const row of existingRows) {
      existingMap.set(String(row.usn).trim().toUpperCase(), row);
    }

    // 4. In-memory state computation
    let insertedCount = 0;
    const studentRows = [];
    const directoryRows = [];

    for (const [usn, s] of validStudentsMap.entries()) {
      const sessionKey = `${s.sem}_${s.section}`;
      const activeSessionId = sessionLookup.get(sessionKey) || null;
      const existing = existingMap.get(usn);

      let targetSessionId = null;
      let targetFeedbackGiven = null;

      if (!existing) {
        // Brand new student
        insertedCount++;
        targetSessionId = activeSessionId;
        targetFeedbackGiven = activeSessionId ? 'missing' : null;
      } else {
        // Existing student: preserve completed feedback if already done in this active session
        if (activeSessionId && (existing.session_id !== activeSessionId || existing.feedback_given !== 'done')) {
          targetSessionId = activeSessionId;
          targetFeedbackGiven = 'missing';
        } else {
          targetSessionId = existing.session_id;
          targetFeedbackGiven = existing.feedback_given;
        }
      }

      studentRows.push({
        usn,
        dept_id: cleanDeptId,
        name: s.name,
        sem: s.sem !== null ? s.sem : (existing ? existing.sem : null),
        section: s.section,
        email: s.email !== null ? s.email : (existing ? existing.email : null),
        session_id: targetSessionId,
        feedback_given: targetFeedbackGiven
      });

      directoryRows.push({
        user_id: usn,
        role: 'student',
        dept_id: cleanDeptId
      });
    }

    // 5. Chunked Multi-Row Upserts (100 records per statement)
    const CHUNK_SIZE = 100;
    for (let i = 0; i < studentRows.length; i += CHUNK_SIZE) {
      const chunk = studentRows.slice(i, i + CHUNK_SIZE);
      await trx('global_students')
        .insert(chunk)
        .onConflict(['usn', 'dept_id'])
        .merge(['name', 'sem', 'section', 'email', 'session_id', 'feedback_given']);
    }

    for (let i = 0; i < directoryRows.length; i += CHUNK_SIZE) {
      const chunk = directoryRows.slice(i, i + CHUNK_SIZE);
      await trx('global_directory')
        .insert(chunk)
        .onConflict('user_id')
        .merge(['dept_id', 'role']);
    }

    await logActivity(req, cleanDeptId, 'UPLOAD', 'STUDENT', `Bulk uploaded/processed ${validStudentsMap.size} students`);

    await trx.commit();
    res.json({ message: "Bulk upload successful", inserted: insertedCount });
  } catch (err) {
    await trx.rollback();
    console.error("Bulk upload students error:", err);
    res.status(500).json({ error: "Failed to upload students", details: err.message });
  }
};

const globalSearch = async (req, res) => {
  const { dept_id } = req.params;
  const q = req.query.q || "";
  if (!q.trim()) return res.json({ faculty: [], students: [], sessions: [] });
  try {
    const search = `%${escapeSqlLike(q)}%`;
    const faculty = await db('global_faculty').where({ dept_id })
      .andWhere(function() { this.where('name', 'like', search).orWhere('faculty_id', 'like', search); })
      .select('faculty_id as id', 'name', 'email as subtext').limit(5);

    const students = await db('global_students').where({ dept_id })
      .andWhere(function() { this.where('name', 'like', search).orWhere('usn', 'like', search); })
      .select('usn as id', 'name', db.raw("CONCAT('Sem ', sem, ' - Sec ', section) as subtext")).limit(5);

    const sessions = await db('global_sessions').where({ dept_id })
      .andWhere(function() { this.where('session_id', 'like', search).orWhere('sem', 'like', search).orWhere('section', 'like', search); })
      .select('session_id as id', db.raw("CONCAT('Sem ', sem, ' - Sec ', section) as name"), 'status as subtext').limit(5);

    res.json({ faculty, students, sessions });
  } catch (err) {
    res.status(500).json({ error: "Search failed" });
  }
};

// also remove faculty assigned logic:
const removeFacultyAssignment = async (req, res) => {
  const { faculty_id, course_code } = req.params;
  const sem = req.query?.sem || req.body?.sem;
  const section = req.query?.section || req.body?.section;
  const dept_id = req.session?.dept_id || req.query?.dept_id || req.query?.dept || req.body?.dept_id;
  try {
    let q = db('global_assign').whereRaw('UPPER(TRIM(faculty_id)) = ? AND UPPER(TRIM(course_code)) = ? AND UPPER(TRIM(dept_id)) = ?', [
      String(faculty_id).trim().toUpperCase(),
      String(course_code).trim().toUpperCase(),
      String(dept_id).trim().toUpperCase()
    ]);
    if (sem != null && section) {
      q = q.andWhere('sem', Number(sem)).andWhereRaw('UPPER(TRIM(section)) = ?', [String(section).trim().toUpperCase()]);
    }
    await q.del();
    if (dept_id) {
      await logActivity(req, dept_id, 'DELETE', 'ASSIGNMENT', `Removed subject assignment ${course_code} from ${faculty_id}`);
    }
    res.json({ success: true, message: "Assigned subject removed" });
  } catch (err) {
    console.error("Error removing faculty assignment:", err);
    res.status(500).json({ error: "Server error" });
  }
};

const getFacultyAssignedSubjects = async (req, res) => {
  const { faculty_id } = req.params;
  const dept_id = req.session?.dept_id || req.query?.dept_id || req.query?.dept;
  const cycleNum = parseInt(req.query?.cycle, 10);
  const hasCycleFilter = !isNaN(cycleNum) && cycleNum >= 1 && cycleNum <= 4;

  try {
    const cleanFacultyId = String(faculty_id || '').trim();
    const cleanDeptId = String(dept_id || '').trim().toUpperCase();
    const sfBindings = hasCycleFilter ? [cleanDeptId, cycleNum] : [cleanDeptId];
    const scBindings = hasCycleFilter ? [cleanDeptId, cycleNum] : [cleanDeptId];
    const sfCycleClause = hasCycleFilter ? ' AND sf.cycle_number = ?' : '';
    const scCycleClause = hasCycleFilter ? ' AND sc.cycle_number = ?' : '';

    const rows = await db('global_assign as a')
      .join('global_course as c', function() {
        this.on(db.raw('UPPER(TRIM(a.course_code)) = UPPER(TRIM(c.course_code))'))
          .andOn(db.raw('UPPER(TRIM(a.dept_id)) = UPPER(TRIM(c.dept_id))'));
      })
      .whereRaw('UPPER(TRIM(a.faculty_id)) = ? AND UPPER(TRIM(a.dept_id)) = ?', [cleanFacultyId.toUpperCase(), cleanDeptId])
      .select(
        'a.course_code', 'c.course_id', 'c.course_name', 'a.sem', 'a.section',
        db.raw(`COALESCE(
          (
            SELECT ROUND(AVG(sf.rating), 2)
            FROM global_student_feedback sf
            JOIN global_sessions s ON sf.session_id = s.session_id AND UPPER(TRIM(sf.dept_id)) = UPPER(TRIM(s.dept_id))
            WHERE UPPER(TRIM(sf.faculty_id)) = UPPER(TRIM(a.faculty_id))
              AND UPPER(TRIM(sf.course_id)) = UPPER(TRIM(a.course_code))
              AND UPPER(TRIM(sf.dept_id)) = ?
              AND s.sem = a.sem
              AND UPPER(TRIM(s.section)) = UPPER(TRIM(a.section))
              AND COALESCE(sf.is_genuine, 1) = 1${sfCycleClause}
          ),
          (
            SELECT ROUND(SUM(sc.total_score_sum) / NULLIF(SUM(sc.ratings_count), 0), 2)
            FROM global_faculty_scorecards sc
            JOIN global_sessions s ON sc.session_id = s.session_id AND UPPER(TRIM(sc.dept_id)) = UPPER(TRIM(s.dept_id))
            WHERE UPPER(TRIM(sc.faculty_id)) = UPPER(TRIM(a.faculty_id))
              AND UPPER(TRIM(sc.course_id)) = UPPER(TRIM(a.course_code))
              AND UPPER(TRIM(sc.dept_id)) = ?
              AND s.sem = a.sem
              AND UPPER(TRIM(s.section)) = UPPER(TRIM(a.section))${scCycleClause}
          )
        ) as avg_rating`, [...sfBindings, ...scBindings]),
        db.raw(`CASE
          WHEN (
            SELECT COUNT(sf.rating)
            FROM global_student_feedback sf
            JOIN global_sessions s ON sf.session_id = s.session_id AND UPPER(TRIM(sf.dept_id)) = UPPER(TRIM(s.dept_id))
            WHERE UPPER(TRIM(sf.faculty_id)) = UPPER(TRIM(a.faculty_id))
              AND UPPER(TRIM(sf.course_id)) = UPPER(TRIM(a.course_code))
              AND UPPER(TRIM(sf.dept_id)) = ?
              AND s.sem = a.sem
              AND UPPER(TRIM(s.section)) = UPPER(TRIM(a.section))
              AND COALESCE(sf.is_genuine, 1) = 1${sfCycleClause}
          ) > 0
          THEN (
            SELECT COUNT(sf.rating)
            FROM global_student_feedback sf
            JOIN global_sessions s ON sf.session_id = s.session_id AND UPPER(TRIM(sf.dept_id)) = UPPER(TRIM(s.dept_id))
            WHERE UPPER(TRIM(sf.faculty_id)) = UPPER(TRIM(a.faculty_id))
              AND UPPER(TRIM(sf.course_id)) = UPPER(TRIM(a.course_code))
              AND UPPER(TRIM(sf.dept_id)) = ?
              AND s.sem = a.sem
              AND UPPER(TRIM(s.section)) = UPPER(TRIM(a.section))
              AND COALESCE(sf.is_genuine, 1) = 1${sfCycleClause}
          )
          ELSE COALESCE((
            SELECT SUM(sc.ratings_count)
            FROM global_faculty_scorecards sc
            JOIN global_sessions s ON sc.session_id = s.session_id AND UPPER(TRIM(sc.dept_id)) = UPPER(TRIM(s.dept_id))
            WHERE UPPER(TRIM(sc.faculty_id)) = UPPER(TRIM(a.faculty_id))
              AND UPPER(TRIM(sc.course_id)) = UPPER(TRIM(a.course_code))
              AND UPPER(TRIM(sc.dept_id)) = ?
              AND s.sem = a.sem
              AND UPPER(TRIM(s.section)) = UPPER(TRIM(a.section))${scCycleClause}
          ), 0)
        END as ratings_count`, [...sfBindings, ...sfBindings, ...scBindings])
      );
    res.json(rows);
  } catch (err) {
    console.error("Error fetching faculty assigned subjects:", err);
    res.status(500).json({ error: "Server error" });
  }
};

const getDepartmentTiming = async (req, res) => {
  let { dept_id } = req.params;
  if (dept_id) dept_id = dept_id.toUpperCase();
  try {
    const dept = await db('department').where({ dept_id }).first();
    if (!dept) {
      return res.status(404).json({ error: "Department not found" });
    }
    const min_time_sec = dept.feedback_min_time_sec != null ? Number(dept.feedback_min_time_sec) : 300;
    res.json({
      dept_id,
      min_time_sec,
      is_timer_enabled: min_time_sec > 0
    });
  } catch (err) {
    console.error("Error fetching department timing:", err);
    res.status(500).json({ error: "Database error" });
  }
};

const updateDepartmentTiming = async (req, res) => {
  let { dept_id } = req.params;
  let { min_time_sec } = req.body;
  if (dept_id) dept_id = dept_id.toUpperCase();

  min_time_sec = parseInt(min_time_sec, 10);
  if (isNaN(min_time_sec) || min_time_sec < 0 || min_time_sec > 1800) {
    return res.status(400).json({ error: "Invalid duration. Duration must be between 0 and 1800 seconds (30 minutes)." });
  }

  try {
    await db('department').where({ dept_id }).update({ feedback_min_time_sec: min_time_sec });
    await logActivity(req, dept_id, 'UPDATE', 'SETTINGS', `Updated feedback form submission dwell timer to ${min_time_sec} seconds`);
    res.json({
      success: true,
      dept_id,
      min_time_sec,
      is_timer_enabled: min_time_sec > 0,
      message: "Submission timer updated successfully"
    });
  } catch (err) {
    console.error("Error updating department timing:", err);
    res.status(500).json({ error: "Database error" });
  }
};

module.exports = {
  getDepartments, addDepartment, updateDepartmentLogo, addCourse, getCourses, getFacultyByDept,
  assignSubject, getFacultyAssignments, getNotes, addNote, getNotifications,
  markNotificationRead, bulkUploadStudents, globalSearch, removeFacultyAssignment, getFacultyAssignedSubjects,
  getDepartmentTiming, updateDepartmentTiming
};
