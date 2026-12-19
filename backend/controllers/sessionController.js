const db = require('../config/db');
const { logActivity } = require('../utils/logger');
const { sendFeedbackEmail } = require('../utils/emailService');
const cacheService = require('../services/cacheService');

function getCycleLabels(totalCycles = 4) {
  const total = parseInt(totalCycles, 10) || 4;
  if (total === 2) {
    return {
      1: "Mid-Term (Diagnostic)",
      2: "Semester-End Exit Appraisal"
    };
  }
  if (total === 3) {
    return {
      1: "Post IA-1 (Diagnostic)",
      2: "Post IA-2 (Mid-Term)",
      3: "Semester-End Exit Appraisal"
    };
  }
  return {
    1: "Post IA-1 (Diagnostic)",
    2: "Post IA-2 (Mid-Term)",
    3: "Post IA-3 (Pre-Final)",
    4: "Semester-End Exit Appraisal"
  };
}

//=========================================================
// Create session
//=========================================================
const createSession = async (req, res) => {
  let { session_id, dept_id, sem, section } = req.body;
  if (!session_id || !dept_id || !sem || !section) {
    return res.status(400).json({ error: "All fields are required" });
  }

  const rawTotalCycles = req.body.total_cycles;
  const totalCycles = rawTotalCycles !== undefined && rawTotalCycles !== null && rawTotalCycles !== ''
    ? parseInt(rawTotalCycles, 10)
    : 4;
  if (![2, 3, 4].includes(totalCycles)) {
    return res.status(400).json({ error: "Total evaluation cycles must be 2, 3, or 4." });
  }

  // Multi-tenant authorization guard: Department users can only create sessions for their own department
  if (req.session && req.session.role === 'department') {
    const sessionDept = String(req.session.dept_id || '').trim().toUpperCase();
    const reqDept = String(dept_id).trim().toUpperCase();
    if (sessionDept && reqDept !== sessionDept) {
      return res.status(403).json({ error: "Forbidden: You cannot create sessions for another department." });
    }
    dept_id = sessionDept;
  }

  dept_id = String(dept_id).trim().toUpperCase();
  sem = parseInt(sem, 10);
  section = String(section).trim().toUpperCase();
  session_id = String(session_id).trim();

  const trx = await db.transaction();
  try {
    // GATE 1: Student Check (case/type-safe, active enrollment only)
    const students = await trx('global_students')
      .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ?', [dept_id, sem, section])
      .where(function() {
        this.where('enrollment_status', 'active').orWhereNull('enrollment_status');
      })
      .count('* as count')
      .first();
      
    if (!students || students.count === 0) {
      await trx.rollback();
      return res.status(400).json({ error: `Cannot create session: No students are currently registered in Sem ${sem} Section ${section}.` });
    }

    // GATE 2: Faculty/Course Assignment Integrity Check
    const validAssignments = await trx('global_assign as a')
      .join('global_course as c', function() {
        this.on(db.raw('UPPER(TRIM(a.course_code)) = UPPER(TRIM(c.course_code))'))
          .andOn(db.raw('UPPER(TRIM(a.dept_id)) = UPPER(TRIM(c.dept_id))'));
      })
      .join('global_faculty as f', function() {
        this.on(db.raw('UPPER(TRIM(a.faculty_id)) = UPPER(TRIM(f.faculty_id))'))
          .andOn(db.raw('UPPER(TRIM(a.dept_id)) = UPPER(TRIM(f.dept_id))'));
      })
      .whereRaw('UPPER(TRIM(a.dept_id)) = ? AND a.sem = ? AND UPPER(TRIM(a.section)) = ?', [dept_id, sem, section])
      .count('* as count')
      .first();

    if (!validAssignments || validAssignments.count === 0) {
      await trx.rollback();
      return res.status(400).json({ error: `Cannot create session: No valid course or faculty assignments found for Sem ${sem} Section ${section}. Please ensure assigned courses and faculty exist in the department catalog.` });
    }

    // Check if an active session already exists
    const existing = await trx('global_sessions')
      .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ? AND status = ?', [dept_id, sem, section, 'active'])
      .forUpdate()
      .first();

    if (existing) {
      await trx.rollback();
      return res.status(400).json({ error: "An active session for this semester and section already exists!" });
    }

    await trx('global_sessions').insert({
      session_id, sem, section, dept_id, status: "active", total_cycles: totalCycles
    });
    
    // ACTIVE TRACKING: Bind all eligible active students to this new session immediately
    await trx('global_students')
      .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ?', [dept_id, sem, section])
      .where(function() {
        this.where('enrollment_status', 'active').orWhereNull('enrollment_status');
      })
      .update({ session_id, feedback_given: 'missing' });

    // Initialize Cycle 1 tracking records as 'missing'
    const eligibleStudents = await trx('global_students')
      .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ?', [dept_id, sem, section])
      .where(function() {
        this.where('enrollment_status', 'active').orWhereNull('enrollment_status');
      })
      .select('usn');
    
    if (eligibleStudents.length > 0) {
      const trackingBatch = eligibleStudents.map(st => ({
        session_id,
        dept_id,
        student_usn: st.usn,
        cycle_number: 1,
        status: 'missing'
      }));
      await trx('global_student_cycle_tracking')
        .insert(trackingBatch)
        .onConflict(['session_id', 'student_usn', 'cycle_number'])
        .ignore();
    }
    
    // Write to Audit Log
    if (req.session?.role === 'department') {
      await logActivity(req, dept_id, 'CREATE', 'SESSION', `Created ${totalCycles}-cycle feedback session ${session_id} for Sem ${sem} Sec ${section}`);
    }

    await trx.commit();
    cacheService.delPattern('sessions:*');
    cacheService.delPattern('questions:session:*');
    res.json({ message: "Session created", total_cycles: totalCycles });
  } catch (err) {
    await trx.rollback();
    console.error("Error creating session:", err);
    res.status(500).json({ error: "Error creating session" });
  }
};

//=========================================================
// Get sessions
//=========================================================
const getSessions = async (req, res) => {
  try {
    const dept_id = req.session.dept_id || req.query.dept || req.query.dept_id;
    const normalizedDept = dept_id ? String(dept_id).trim().toUpperCase() : 'ALL';
    const cacheKey = `sessions:dept:${normalizedDept}`;

    // Micro-cache check (30s TTL): prevents pounding TiDB when multiple tabs/coordinators query
    const cached = cacheService.get(cacheKey);
    if (cached) {
      res.setHeader('X-Cache-Status', 'HIT');
      return res.json(cached);
    }
    
    const query = db('global_sessions as s');
    if (dept_id) {
      query.where({ 's.dept_id': normalizedDept });
    }
    query.where(function() {
      this.where('s.is_archived', 0).orWhereNull('s.is_archived');
    }).whereNot('s.status', 'archived');
    
    const sessions = await query
      .select(
        's.session_id', 's.sem', 's.section', 's.status', 's.dept_id',
        's.current_cycle', 's.total_cycles',
        's.cycle_1_ended_at', 's.cycle_2_ended_at', 's.cycle_3_ended_at', 's.cycle_4_ended_at',
        db.raw("DATE_FORMAT(s.created_at, '%Y-%m-%d %H:%i:%s') AS created_at")
      )
      .orderBy('s.status', 'desc')
      .orderBy('s.created_at', 'desc');

    if (!sessions || sessions.length === 0) {
      cacheService.set(cacheKey, [], 30);
      res.setHeader('X-Cache-Status', 'MISS');
      return res.json([]);
    }

    const sessionIds = sessions.map(s => s.session_id);
    const deptIds = [...new Set(sessions.map(s => String(s.dept_id || '').trim()).filter(Boolean))];

    // Run batched aggregate queries in parallel instead of 4 correlated subqueries per session row
    const studentCountQuery = db('global_students')
      .select('dept_id', 'sem', 'section')
      .count('* as cnt')
      .where(function() {
        this.where('enrollment_status', 'active').orWhereNull('enrollment_status');
      })
      .groupBy('dept_id', 'sem', 'section');
    if (dept_id) {
      studentCountQuery.where({ dept_id: normalizedDept });
    } else if (deptIds.length > 0) {
      studentCountQuery.whereIn('dept_id', deptIds);
    }

    const cycleSubQuery = db('global_student_cycle_submissions')
      .select('session_id', 'cycle_number')
      .countDistinct('student_usn as cnt')
      .whereIn('session_id', sessionIds)
      .groupBy('session_id', 'cycle_number');

    const [studentCountRows, cycleSubRows] = await Promise.all([
      studentCountQuery,
      cycleSubQuery
    ]);

    const studentCountMap = new Map();
    for (const row of studentCountRows || []) {
      const key = `${String(row.dept_id || '').trim().toUpperCase()}|${row.sem}|${String(row.section || '').trim().toUpperCase()}`;
      studentCountMap.set(key, (studentCountMap.get(key) || 0) + (parseInt(row.cnt, 10) || 0));
    }

    const cycleSubMap = new Map();
    for (const row of cycleSubRows || []) {
      const key = `${row.session_id}|${row.cycle_number}`;
      cycleSubMap.set(key, parseInt(row.cnt, 10) || 0);
    }

    const enriched = sessions.map(s => {
      const currentCycle = s.current_cycle || 1;
      const studentKey = `${String(s.dept_id || '').trim().toUpperCase()}|${s.sem}|${String(s.section || '').trim().toUpperCase()}`;
      const total = studentCountMap.get(studentKey) || 0;
      const completed = cycleSubMap.get(`${s.session_id}|${currentCycle}`) || 0;
      const turnout_pct = total > 0 ? parseFloat(((completed / total) * 100).toFixed(1)) : 0;
      return {
        ...s,
        current_cycle: currentCycle,
        total_cycles: s.total_cycles || 4,
        total_students: total,
        completed_students_current_cycle: completed,
        completed_students: completed,
        turnout_pct
      };
    });

    cacheService.set(cacheKey, enriched, 30); // 30 seconds micro-cache
    res.setHeader('X-Cache-Status', 'MISS');
    res.json(enriched);
  } catch (err) {
    console.error("Error loading sessions:", err);
    res.status(500).json({ message: "DB error", error: err.message });
  }
};

//=========================================================
// End session
//=========================================================
const endSession = async (req, res) => {
  const session_id = req.params.id;
  const dept_id = req.session.dept_id || req.query.dept_id || req.query.dept || req.body?.dept_id;

  try {
    const query = db('global_sessions').where({ session_id });
    if (dept_id) query.andWhere({ dept_id });

    const updatedCount = await query.update({ status: 'ended' });

    if (updatedCount === 0)
      return res.status(404).json({ message: "Session not found" });
      
    if (req.session?.role === 'department') {
      await logActivity(req, dept_id || 'DEPT', 'UPDATE', 'SESSION', `Ended feedback session ${session_id}`);
    }

    cacheService.delPattern('sessions:*');
    cacheService.delPattern('questions:session:*');

    res.json({ message: "Session ended successfully" });
  } catch (err) {
    console.error("Error ending session:", err);
    res.status(500).json({ message: "Error ending session" });
  }
};

/**
 * Patch a toggled session's status inside warm session-list cache entries
 * so subsequent dashboard/tab reads stay a RAM HIT instead of hitting the DB.
 */
function patchSessionStatusInCache(sessionId, deptId, newStatus) {
  const cleanDept = String(deptId || '').trim();
  const candidateKeys = new Set([
    'sessions:dept:ALL',
    ...(cleanDept ? [
      `sessions:dept:${cleanDept}`,
      `sessions:dept:${cleanDept.toUpperCase()}`,
      `sessions:dept:${cleanDept.toLowerCase()}`
    ] : [])
  ]);

  for (const key of candidateKeys) {
    const cachedList = cacheService.get(key);
    if (Array.isArray(cachedList)) {
      const updated = cachedList.map(item =>
        item.session_id === sessionId ? { ...item, status: newStatus } : item
      );
      cacheService.set(key, updated, 30);
    }
  }
}

//=========================================================
// Toggle session status (Active <-> Inactive)
//=========================================================
const toggleSessionStatus = async (req, res) => {
  const session_id = req.params.id;
  const dept_id = req.session.dept_id || req.body?.dept_id || req.query?.dept_id;

  try {
    const session = await db('global_sessions').where({ session_id }).first();

    if (!session) {
      return res.status(404).json({ error: "Session not found" });
    }

    if (dept_id && String(session.dept_id || '').trim().toUpperCase() !== String(dept_id).trim().toUpperCase()) {
      return res.status(404).json({ error: "Session not found" });
    }

    if (session.is_archived || session.status === 'archived') {
      return res.status(400).json({ error: "Cannot toggle status of an archived session. Restore it first." });
    }

    const newStatus = session.status === 'active' ? 'inactive' : 'active';

    // If activating, verify no other active session exists for this sem and section using indexed columns
    if (newStatus === 'active') {
      const conflicting = await db('global_sessions')
        .where({
          dept_id: session.dept_id,
          sem: session.sem,
          section: String(session.section || '').trim().toUpperCase(),
          status: 'active'
        })
        .where(function() {
          this.where('is_archived', 0).orWhereNull('is_archived');
        })
        .whereNot({ session_id })
        .first();

      if (conflicting) {
        return res.status(400).json({ 
          error: `An active session (${conflicting.session_id}) already exists for Sem ${session.sem} Section ${session.section}. Please set it to inactive first.` 
        });
      }
    }

    await db('global_sessions')
      .where({ session_id, dept_id: session.dept_id })
      .update({ status: newStatus });

    patchSessionStatusInCache(session_id, session.dept_id, newStatus);
    cacheService.delPattern('questions:session:*');

    // Real-time WebSocket broadcast to all connected student & admin clients
    const io = req.app?.get('io');
    if (io) {
      io.emit('SESSION_STATUS_CHANGED', {
        session_id,
        dept_id: session.dept_id,
        sem: session.sem,
        section: session.section,
        status: newStatus
      });
    }

    // Fire-and-forget audit log so remote DB insert does not block toggle latency
    if (req.session?.role === 'department') {
      Promise.resolve(
        logActivity(req, session.dept_id, 'UPDATE', 'SESSION', `Toggled session ${session_id} to ${newStatus}`)
      ).catch(logErr => console.error('Async toggleSessionStatus logActivity error:', logErr.message));
    }

    res.json({ success: true, session_id, status: newStatus, message: `Session status changed to ${newStatus}` });
  } catch (err) {
    console.error("Error toggling session status:", err);
    res.status(500).json({ error: "Failed to toggle session status", details: err.message });
  }
};

//=========================================================
// Archive Session (Soft-delete: preserves 100% data)
//=========================================================
const archiveSession = async (req, res) => {
  const session_id = req.params.id;
  const dept_id = req.session.dept_id || req.query.dept_id || req.query.dept || req.body?.dept_id;

  const trx = await db.transaction();
  try {
    const sessionQuery = trx('global_sessions').where({ session_id });
    if (dept_id) sessionQuery.andWhereRaw('UPPER(dept_id) = ?', [String(dept_id).trim().toUpperCase()]);
    const rows = await sessionQuery.forUpdate();

    if (rows.length === 0) {
      await trx.rollback();
      return res.status(404).json({ message: "Session not found" });
    }

    const session = rows[0];
    const actualDeptId = session.dept_id;

    // SOFT DELETE: Preserve 100% of ratings, scorecards, remarks and AI data
    await trx('global_sessions')
      .where({ session_id, dept_id: actualDeptId })
      .update({ 
        is_archived: 1, 
        status: 'archived',
        archived_at: db.fn.now()
      });

    // Unbind students who had NOT finished feedback in this session so they are not trapped
    await trx('global_students')
      .where({ session_id, dept_id: actualDeptId })
      .whereNot('feedback_given', 'done')
      .update({ session_id: null, feedback_given: 'missing' });

    if (req.session?.role === 'department') {
      await logActivity(req, actualDeptId, 'ARCHIVE', 'SESSION', `Archived feedback session ${session_id}`);
    }

    await trx.commit();
    cacheService.delPattern('sessions:*');
    cacheService.delPattern('questions:session:*');

    const io = req.app?.get('io');
    if (io) {
      io.emit('SESSION_STATUS_CHANGED', {
        session_id,
        dept_id: actualDeptId,
        status: 'archived'
      });
    }

    res.json({ message: "Session archived successfully. All evaluation ratings and scorecards are preserved in the archive.", is_archived: true });
  } catch (err) {
    await trx.rollback();
    console.error("Error archiving session:", err);
    res.status(500).json({ message: "Error archiving session" });
  }
};

// Backward-compatible alias for deleteSession
const deleteSession = archiveSession;

//=========================================================
// Advance Session Cycle (Cycle 1 -> 2 -> 3 -> 4)
//=========================================================
const advanceSessionCycle = async (req, res) => {
  const { session_id } = req.params;
  const dept_id = req.session?.dept_id || req.body?.dept_id;

  try {
    const session = await db('global_sessions').where({ session_id }).first();
    if (!session) {
      return res.status(404).json({ success: false, error: "Session not found." });
    }

    if (dept_id && session.dept_id.toUpperCase() !== dept_id.toUpperCase()) {
      return res.status(403).json({ success: false, error: "Unauthorized access to this session." });
    }

    if (session.status !== 'active' || session.is_archived) {
      return res.status(400).json({ success: false, error: "Only active, non-archived sessions can advance cycles." });
    }

    const currentCycle = parseInt(session.current_cycle, 10) || 1;
    const totalCycles = parseInt(session.total_cycles, 10) || 4;

    if (currentCycle >= totalCycles) {
      return res.status(400).json({ 
        success: false, 
        error: `Session has already reached the maximum of ${totalCycles} cycles.` 
      });
    }

    const nextCycle = currentCycle + 1;
    const endedAtCol = `cycle_${currentCycle}_ended_at`;

    let reintegratedCount = 0;

    await db.transaction(async (trx) => {
      // 0. Capture pre-advance snapshot of student completion states for forensic rollback
      const studentsSnapshot = await trx('global_students')
        .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ?', [
          session.dept_id.toUpperCase(),
          session.sem,
          session.section.toUpperCase()
        ])
        .select('usn', 'feedback_given');

      const turnoutCountRow = await trx('global_student_cycle_submissions')
        .where({ session_id, cycle_number: currentCycle })
        .countDistinct('student_usn as count')
        .first();
      const turnoutStr = `${turnoutCountRow?.count || 0}/${studentsSnapshot.length}`;

      await trx('global_session_cycle_checkpoints').insert({
        session_id,
        dept_id: session.dept_id,
        from_cycle: currentCycle,
        to_cycle: nextCycle,
        turnout_at_advance: turnoutStr,
        snapshot_payload: JSON.stringify(studentsSnapshot)
      }).catch(e => console.warn("Notice: checkpoint logging warning:", e.message));

      // 1. Stamp ended_at for current cycle, increment current_cycle
      const updateData = {
        current_cycle: nextCycle,
        [endedAtCol]: trx.fn.now()
      };
      await trx('global_sessions').where({ session_id }).update(updateData);

      // 2. Cycle-Isolated Transition:
      // A) Freeze Cycle N history: finalize any unfinished 'pending' in Cycle N as 'missing'
      await trx('global_student_cycle_tracking')
        .where({ session_id, cycle_number: currentCycle, status: 'pending' })
        .update({ status: 'missing' });

      // B) Initialize Cycle N+1: all eligible students start afresh as 'missing' (NEVER blanket 'pending')
      const allEligibleStudents = await trx('global_students')
        .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ?', [
          session.dept_id.toUpperCase(),
          session.sem,
          session.section.toUpperCase()
        ])
        .select('usn');

      if (allEligibleStudents.length > 0) {
        const nextCycleTrackingBatch = allEligibleStudents.map(st => ({
          session_id,
          dept_id: session.dept_id,
          student_usn: st.usn,
          cycle_number: nextCycle,
          status: 'missing'
        }));
        await trx('global_student_cycle_tracking')
          .insert(nextCycleTrackingBatch)
          .onConflict(['session_id', 'student_usn', 'cycle_number'])
          .merge({
            status: 'missing',
            first_login_at: null,
            completed_at: null
          });
      }

      // Reset global_students active feedback state for the new cycle to 'missing'
      await trx('global_students')
        .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ?', [
          session.dept_id.toUpperCase(),
          session.sem,
          session.section.toUpperCase()
        ])
        .update({
          feedback_given: 'missing'
        });

      // 3. Check if there are any shelved submissions for nextCycle to re-integrate
      const shelved = await trx('global_shelved_cycle_submissions')
        .where({ session_id, cycle_number: nextCycle, reintegrated_at: null });

      if (shelved && shelved.length > 0) {
        for (const item of shelved) {
          try {
            const parsed = JSON.parse(item.raw_feedback_payload);
            if (Array.isArray(parsed) && parsed.length > 0) {
              await trx('global_student_feedback').insert(parsed);
            }
            await trx('global_student_cycle_submissions')
              .insert({
                session_id,
                dept_id: session.dept_id,
                student_usn: item.student_usn,
                cycle_number: nextCycle,
                submission_id: item.submission_id || `RESTORED_${Date.now()}`
              })
              .onConflict(['session_id', 'student_usn', 'cycle_number'])
              .ignore();

            await trx('global_students')
              .where({ usn: item.student_usn, dept_id: session.dept_id })
              .update({ feedback_given: 'done' });

            await trx('global_student_cycle_tracking')
              .where({ session_id, student_usn: item.student_usn, cycle_number: nextCycle })
              .update({ status: 'done', completed_at: trx.fn.now() });

            reintegratedCount++;
          } catch (e) {
            console.warn("Failed to parse shelved submission:", e);
          }
        }
        await trx('global_shelved_cycle_submissions')
          .where({ session_id, cycle_number: nextCycle })
          .update({ reintegrated_at: trx.fn.now() });
      }

      // 4. Log audit action
      const userType = req.session?.adminId ? 'ADMIN' : 'DEPARTMENT';
      await trx('global_department_activity_logs').insert({
        dept_id: session.dept_id,
        action_type: 'CYCLE_ADVANCE',
        entity: userType,
        description: `Advanced feedback session ${session_id} (Sem ${session.sem} Sec ${session.section}) from Cycle ${currentCycle} to Cycle ${nextCycle}` + (reintegratedCount > 0 ? ` (${reintegratedCount} shelved submissions re-integrated)` : ''),
        status: 'SUCCESS'
      });
    });

    // Invalidate caches
    cacheService.delPattern('sessions:*');
    cacheService.delPattern('analytics:*');
    cacheService.delPattern('questions:session:*');

    // Real-time broadcast
    const io = req.app?.get('io');
    if (io) {
      io.emit('SESSION_CYCLE_ADVANCED', {
        session_id,
        dept_id: session.dept_id,
        previous_cycle: currentCycle,
        new_cycle: nextCycle,
        reintegrated_count: reintegratedCount,
        timestamp: new Date().toISOString()
      });
    }

    res.json({
      success: true,
      message: `Session advanced from Cycle ${currentCycle} to Cycle ${nextCycle}. All students are now eligible to evaluate for Cycle ${nextCycle}.` + (reintegratedCount > 0 ? ` ${reintegratedCount} previously shelved evaluation(s) were automatically re-integrated.` : ''),
      current_cycle: nextCycle,
      total_cycles: totalCycles,
      reintegrated_count: reintegratedCount
    });
  } catch (err) {
    console.error("Error advancing session cycle:", err);
    res.status(500).json({ success: false, error: "Internal server error while advancing cycle." });
  }
};

//=========================================================
// Preview Session Cycle Rollback (Data Integrity Check)
//=========================================================
const getCycleRollbackPreview = async (req, res) => {
  const { session_id } = req.params;
  const dept_id = req.session?.dept_id || req.query?.dept_id;

  try {
    const session = await db('global_sessions').where({ session_id }).first();
    if (!session) {
      return res.status(404).json({ success: false, error: "Session not found." });
    }

    if (dept_id && session.dept_id.toUpperCase() !== dept_id.toUpperCase()) {
      return res.status(403).json({ success: false, error: "Unauthorized access to this session." });
    }

    const currentCycle = parseInt(session.current_cycle, 10) || 1;
    if (currentCycle <= 1) {
      return res.status(400).json({ success: false, error: "Session is already at Cycle 1. Cannot rollback further." });
    }

    const previousCycle = currentCycle - 1;

    // Check how many students have submitted for the current cycle
    const currentSubmissions = await db('global_student_cycle_submissions')
      .where({ session_id, cycle_number: currentCycle })
      .countDistinct('student_usn as count')
      .first();

    const submissionCount = parseInt(currentSubmissions?.count || 0, 10);

    // Get total students
    const totalStudentsRow = await db('global_students')
      .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ?', [
        session.dept_id.toUpperCase(),
        session.sem,
        session.section.toUpperCase()
      ])
      .count('usn as count')
      .first();

    const totalStudents = parseInt(totalStudentsRow?.count || 0, 10);

    res.json({
      success: true,
      session_id,
      current_cycle: currentCycle,
      previous_cycle: previousCycle,
      current_cycle_submissions: submissionCount,
      total_students: totalStudents,
      can_clean_revert: submissionCount === 0
    });
  } catch (err) {
    console.error("Error fetching rollback preview:", err);
    res.status(500).json({ success: false, error: "Failed to generate rollback preview." });
  }
};

//=========================================================
// Revert / Rollback Session Cycle (Timeless State Machine)
//=========================================================
const revertSessionCycle = async (req, res) => {
  const { session_id } = req.params;
  const dept_id = req.session?.dept_id || req.body?.dept_id;
  const reason = req.body?.reason || "Premature cycle advance";

  try {
    const session = await db('global_sessions').where({ session_id }).first();
    if (!session) {
      return res.status(404).json({ success: false, error: "Session not found." });
    }

    if (dept_id && session.dept_id.toUpperCase() !== dept_id.toUpperCase()) {
      return res.status(403).json({ success: false, error: "Unauthorized access to this session." });
    }

    if (session.is_archived) {
      return res.status(400).json({ success: false, error: "Archived sessions cannot be reverted." });
    }

    const currentCycle = parseInt(session.current_cycle, 10) || 1;
    if (currentCycle <= 1) {
      return res.status(400).json({ success: false, error: "Session is already at Cycle 1. Cannot rollback further." });
    }

    const previousCycle = currentCycle - 1;
    const endedAtCol = `cycle_${previousCycle}_ended_at`;

    let shelvedCount = 0;

    await db.transaction(async (trx) => {
      // 1. Check if any student submitted for currentCycle
      const currentSubs = await trx('global_student_cycle_submissions')
        .where({ session_id, cycle_number: currentCycle });

      shelvedCount = currentSubs.length;

      if (shelvedCount > 0) {
        // Shelve existing submissions into global_shelved_cycle_submissions
        for (const sub of currentSubs) {
          const feedbackRows = await trx('global_student_feedback')
            .where({ session_id, cycle_number: currentCycle, submission_id: sub.submission_id });

          await trx('global_shelved_cycle_submissions').insert({
            session_id,
            dept_id: session.dept_id,
            cycle_number: currentCycle,
            student_usn: sub.student_usn,
            submission_id: sub.submission_id,
            raw_feedback_payload: JSON.stringify(feedbackRows)
          });

          // Delete from active feedback so scorecards don't count them while shelved
          await trx('global_student_feedback')
            .where({ session_id, cycle_number: currentCycle, submission_id: sub.submission_id })
            .del();
        }

        // Delete from active cycle submissions
        await trx('global_student_cycle_submissions')
          .where({ session_id, cycle_number: currentCycle })
          .del();
      }

      // 2. Decrement current_cycle & clear ended_at
      await trx('global_sessions').where({ session_id }).update({
        current_cycle: previousCycle,
        [endedAtCol]: null
      });

      // Clean up cycle tracking for the reverted cycle
      await trx('global_student_cycle_tracking')
        .where({ session_id, cycle_number: currentCycle })
        .del();

      // 3. Restore student eligibility:
      // Students who completed previousCycle remain 'done'.
      // Students who have not completed previousCycle become 'missing'.
      const completedStudentsPrev = await trx('global_student_cycle_submissions')
        .where({ session_id, cycle_number: previousCycle })
        .select('student_usn');
      
      const completedUsns = new Set(completedStudentsPrev.map(r => r.student_usn.toUpperCase()));

      const allStudents = await trx('global_students')
        .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ?', [
          session.dept_id.toUpperCase(),
          session.sem,
          session.section.toUpperCase()
        ])
        .select('usn');

      for (const st of allStudents) {
        const isDone = completedUsns.has(st.usn.toUpperCase());
        await trx('global_students')
          .where({ usn: st.usn, dept_id: session.dept_id })
          .update({
            feedback_given: isDone ? 'done' : 'missing'
          });
      }

      // 4. Mark checkpoint record if present
      await trx('global_session_cycle_checkpoints')
        .where({ session_id, to_cycle: currentCycle })
        .update({
          reverted_at: trx.fn.now(),
          reverted_by: req.session?.username || req.session?.dept_id || 'COORDINATOR'
        }).catch(() => {});

      // 5. Write audit log
      const detail = shelvedCount > 0
        ? `Rolled back session ${session_id} from Cycle ${currentCycle} to Cycle ${previousCycle}. ${shelvedCount} submissions safely shelved for later re-integration. (Reason: ${reason})`
        : `Rolled back session ${session_id} from Cycle ${currentCycle} to Cycle ${previousCycle} cleanly with 0 submissions affected. (Reason: ${reason})`;

      await trx('global_department_activity_logs').insert({
        dept_id: session.dept_id,
        action_type: 'CYCLE_ROLLBACK',
        entity: req.session?.role === 'admin' ? 'ADMIN' : 'DEPARTMENT',
        description: detail,
        status: 'SUCCESS'
      });
    });

    // Invalidate caches
    cacheService.delPattern('sessions:*');
    cacheService.delPattern('analytics:*');
    cacheService.delPattern('questions:session:*');

    // Real-time broadcast
    const io = req.app?.get('io');
    if (io) {
      io.emit('SESSION_CYCLE_REVERTED', {
        session_id,
        dept_id: session.dept_id,
        from_cycle: currentCycle,
        to_cycle: previousCycle,
        shelved_count: shelvedCount,
        timestamp: new Date().toISOString()
      });
    }

    res.json({
      success: true,
      message: `Session successfully reverted from Cycle ${currentCycle} to Cycle ${previousCycle}.` + 
        (shelvedCount > 0 ? ` ${shelvedCount} student evaluation(s) were safely shelved and will be re-integrated when Cycle ${currentCycle} is re-opened.` : ''),
      current_cycle: previousCycle,
      shelved_count: shelvedCount
    });
  } catch (err) {
    console.error("Error reverting session cycle:", err);
    res.status(500).json({ success: false, error: "Internal server error while reverting cycle." });
  }
};

//=========================================================
// Get Archived Sessions
//=========================================================
const getArchivedSessions = async (req, res) => {
  try {
    const dept_id = req.session.dept_id || req.query.dept || req.query.dept_id;
    const query = db('global_sessions as s');
    if (dept_id) {
      query.whereRaw('UPPER(s.dept_id) = ?', [String(dept_id).trim().toUpperCase()]);
    }
    query.where(function() {
      this.where('s.is_archived', 1).orWhere('s.status', 'archived');
    });

    const sessions = await query
      .select(
        's.session_id', 's.sem', 's.section', 's.status', 's.dept_id', 's.is_archived',
        db.raw("DATE_FORMAT(s.created_at, '%Y-%m-%d %H:%i:%s') AS created_at"),
        db.raw("DATE_FORMAT(s.archived_at, '%Y-%m-%d %H:%i:%s') AS archived_at"),
        db.raw(`COALESCE(
          NULLIF((SELECT COUNT(DISTINCT tr.student_usn) FROM global_student_cycle_tracking tr WHERE tr.session_id = s.session_id), 0),
          (
            SELECT COUNT(*) FROM global_students st 
            WHERE UPPER(st.dept_id) = UPPER(s.dept_id) 
              AND st.sem = s.sem 
              AND UPPER(TRIM(st.section)) = UPPER(TRIM(s.section))
          ),
          0
        ) as total_students`),
        db.raw(`(
          SELECT COALESCE(
            NULLIF((SELECT COUNT(*) FROM global_students st WHERE st.session_id = s.session_id AND st.feedback_given = 'done'), 0),
            (SELECT COALESCE(MAX(ROUND(sc.ratings_count / NULLIF((SELECT COUNT(*) FROM global_feedback_questions q WHERE UPPER(q.dept_id) = UPPER(s.dept_id)), 0))), 0)
             FROM global_faculty_scorecards sc WHERE sc.session_id = s.session_id AND UPPER(sc.dept_id) = UPPER(s.dept_id)),
            0
          )
        ) as completed_students`)
      )
      .orderBy('s.archived_at', 'desc')
      .orderBy('s.created_at', 'desc');

    const enriched = sessions.map(s => {
      const total = parseInt(s.total_students, 10) || 0;
      const completed = parseInt(s.completed_students, 10) || 0;
      const turnout_pct = total > 0 ? parseFloat(((completed / total) * 100).toFixed(1)) : 0;
      return {
        ...s,
        total_students: total,
        completed_students: completed,
        turnout_pct
      };
    });

    res.json(enriched);
  } catch (err) {
    console.error("Error loading archived sessions:", err);
    res.status(500).json({ message: "DB error", error: err.message });
  }
};

//=========================================================
// Restore Session from Archive
//=========================================================
const restoreSession = async (req, res) => {
  const session_id = req.params.id;
  const dept_id = req.session.dept_id || req.body?.dept_id || req.query?.dept_id;

  try {
    const sessionQuery = db('global_sessions').where({ session_id });
    if (dept_id) sessionQuery.andWhereRaw('UPPER(dept_id) = ?', [String(dept_id).trim().toUpperCase()]);
    const session = await sessionQuery.first();

    if (!session) {
      return res.status(404).json({ error: "Session not found" });
    }

    if (!session.is_archived && session.status !== 'archived') {
      return res.status(400).json({ error: "Session is not archived" });
    }

    // Restore to inactive state
    await db('global_sessions')
      .where({ session_id, dept_id: session.dept_id })
      .update({
        is_archived: 0,
        status: 'inactive',
        archived_at: null
      });

    if (req.session?.role === 'department') {
      await logActivity(req, session.dept_id, 'RESTORE', 'SESSION', `Restored session ${session_id} from archive`);
    }

    cacheService.delPattern('sessions:*');
    cacheService.delPattern('questions:session:*');

    res.json({ success: true, message: "Session restored successfully to Inactive status." });
  } catch (err) {
    console.error("Error restoring session:", err);
    res.status(500).json({ error: "Error restoring session", details: err.message });
  }
};

//=========================================================
// Permanently Purge Archived Session (Two-stage deletion)
//=========================================================
const purgeSession = async (req, res) => {
  const session_id = req.params.id;
  const dept_id = req.session.dept_id || req.query.dept_id || req.query.dept || req.body?.dept_id;

  const trx = await db.transaction();
  try {
    const sessionQuery = trx('global_sessions').where({ session_id });
    if (dept_id) sessionQuery.andWhereRaw('UPPER(dept_id) = ?', [String(dept_id).trim().toUpperCase()]);
    const rows = await sessionQuery.forUpdate();

    if (rows.length === 0) {
      await trx.rollback();
      return res.status(404).json({ message: "Session not found in archive" });
    }

    const session = rows[0];
    if (!session.is_archived && session.status !== 'archived') {
      await trx.rollback();
      return res.status(400).json({ error: "Cannot permanently purge an unarchived session. You must archive it first." });
    }

    const actualDeptId = session.dept_id;

    // Hard purge across all 9 tables atomically
    await trx('global_student_feedback').where({ session_id, dept_id: actualDeptId }).del();
    await trx('global_student_cycle_submissions').where({ session_id, dept_id: actualDeptId }).del().catch(() => {});
    await trx('global_faculty_scorecards').where({ session_id, dept_id: actualDeptId }).del().catch(() => {});
    await trx('global_session_remarks').where({ session_id, dept_id: actualDeptId }).del();
    await trx('global_faculty_remarks').where({ session_id, dept_id: actualDeptId }).del().catch(() => {});
    await trx('global_section_remarks').where({ session_id, dept_id: actualDeptId }).del().catch(() => {});
    await trx('global_submission_deadletter').where({ session_id, dept_id: actualDeptId }).del().catch(() => {});
    await trx('global_students').where({ session_id, dept_id: actualDeptId }).update({ session_id: null, feedback_given: 'missing' });
    await trx('global_sessions').where({ session_id, dept_id: actualDeptId }).del();

    if (req.session?.role === 'department') {
      await logActivity(req, actualDeptId, 'PURGE', 'SESSION', `Permanently purged archived session ${session_id}`);
    }

    await trx.commit();
    cacheService.delPattern('sessions:*');
    cacheService.delPattern('questions:session:*');

    res.json({ message: "Session and all associated evaluation data permanently purged from archive." });
  } catch (err) {
    await trx.rollback();
    console.error("Error purging session:", err);
    res.status(500).json({ message: "Error purging session", error: err.message });
  }
};

//=========================================================
// Track session participation
//=========================================================
const trackSession = async (req, res) => {
  const { session_id } = req.params;
  const dept_id = req.session.dept_id || req.query.dept_id || req.query.dept;
  
  try {
    const sessionQuery = db('global_sessions').where({ session_id });
    if (dept_id) sessionQuery.andWhere({ dept_id });
    const session = await sessionQuery.first();
    if (!session) return res.status(404).json({ error: "Session not found" });

    const currentCycle = parseInt(session.current_cycle, 10) || 1;
    const requestedCycle = parseInt(req.query.cycle, 10);
    const targetCycle = !isNaN(requestedCycle) && requestedCycle >= 1 && requestedCycle <= (session.total_cycles || 4)
      ? requestedCycle
      : currentCycle;

    // Auto-heal: If session is active, bind any students in this sem/section who are missing session_id
    if (session.status === 'active') {
      await db('global_students')
        .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ? AND (session_id IS NULL OR session_id != ?)', [session.dept_id, session.sem, session.section, session.session_id])
        .update({ session_id: session.session_id, feedback_given: 'missing' });
    }

    // Preserve historical roster for non-active/archived sessions even after students promote to next sem
    let trackRows = [];
    if (session.status !== 'active') {
      const historicalRows = await db('global_student_cycle_tracking as tr')
        .leftJoin('global_students as st', function() {
          this.on(db.raw('UPPER(TRIM(tr.student_usn)) = UPPER(TRIM(st.usn))'))
            .andOn(db.raw('UPPER(TRIM(tr.dept_id)) = UPPER(TRIM(st.dept_id))'));
        })
        .leftJoin('global_student_cycle_submissions as sub', function() {
          this.on(db.raw('UPPER(TRIM(tr.student_usn)) = UPPER(TRIM(sub.student_usn))'))
            .andOn('sub.session_id', '=', 'tr.session_id')
            .andOn('sub.cycle_number', '=', 'tr.cycle_number');
        })
        .where({ 'tr.session_id': session_id, 'tr.cycle_number': targetCycle })
        .select(
          'tr.student_usn as usn',
          db.raw('COALESCE(st.name, tr.student_usn) as name'),
          'st.email',
          db.raw('? as sem', [session.sem]),
          db.raw('? as section', [session.section]),
          db.raw(`
            CASE 
              WHEN sub.student_usn IS NOT NULL OR tr.status = 'done' THEN 'done'
              WHEN tr.status = 'pending' THEN 'pending'
              ELSE 'missing'
            END as status
          `),
          'tr.first_login_at',
          'tr.completed_at'
        )
        .orderBy('tr.student_usn', 'asc');

      if (historicalRows.length > 0) {
        trackRows = historicalRows;
      }
    }

    if (trackRows.length === 0) {
      // Query per-cycle tracking records for targetCycle (preserves Cycle 1 history without collision)
      trackRows = await db('global_students as st')
        .leftJoin('global_student_cycle_tracking as tr', function() {
          this.on('st.usn', '=', 'tr.student_usn')
            .andOn('tr.session_id', '=', db.raw('?', [session_id]))
            .andOn('tr.cycle_number', '=', db.raw('?', [targetCycle]));
        })
        .leftJoin('global_student_cycle_submissions as sub', function() {
          this.on('st.usn', '=', 'sub.student_usn')
            .andOn('sub.session_id', '=', db.raw('?', [session_id]))
            .andOn('sub.cycle_number', '=', db.raw('?', [targetCycle]));
        })
        .whereRaw('UPPER(st.dept_id) = ? AND st.sem = ? AND UPPER(TRIM(st.section)) = ?', [
          session.dept_id.toUpperCase(), session.sem, String(session.section).trim().toUpperCase()
        ])
        .where(function() {
          this.where('st.enrollment_status', 'active').orWhereNull('st.enrollment_status');
        })
        .select(
          'st.usn',
          'st.name',
          'st.email',
          'st.sem',
          'st.section',
          db.raw(`
            CASE 
              WHEN sub.student_usn IS NOT NULL OR tr.status = 'done' THEN 'done'
              WHEN tr.status = 'pending' THEN 'pending'
              ELSE 'missing'
            END as status
          `),
          'tr.first_login_at',
          'tr.completed_at'
        )
        .orderBy('st.usn', 'asc');
    }
    
    // Auto-heal missing tracking rows if any student row was not yet created for targetCycle
    const missingTrackRows = trackRows.filter(r => !r.first_login_at && !r.completed_at && r.status === 'missing');
    if (missingTrackRows.length > 0) {
      const inserts = missingTrackRows.map(r => ({
        session_id,
        dept_id: session.dept_id,
        student_usn: r.usn,
        cycle_number: targetCycle,
        status: 'missing'
      }));
      await db('global_student_cycle_tracking')
        .insert(inserts)
        .onConflict(['session_id', 'student_usn', 'cycle_number'])
        .ignore()
        .catch(() => {});
    }

    const deptRecord = await db('department')
      .whereRaw('UPPER(dept_id) = ?', [String(session.dept_id).toUpperCase()])
      .select('dept_name')
      .first();

    res.setHeader('X-Session-Current-Cycle', currentCycle);
    res.setHeader('X-Session-Viewing-Cycle', targetCycle);
    res.setHeader('X-Session-Total-Cycles', session.total_cycles || 4);

    return res.json({
      session_id,
      current_cycle: currentCycle,
      viewing_cycle: targetCycle,
      total_cycles: session.total_cycles || 4,
      session_meta: {
        session_id: session.session_id,
        dept_id: session.dept_id,
        dept_name: deptRecord?.dept_name || session.dept_id,
        sem: session.sem,
        section: session.section,
        status: session.status
      },
      students: trackRows
    });
  } catch (err) {
    console.error("Track Error:", err);
    res.status(500).json({ error: "Error tracking session" });
  }
};

//=========================================================
// Notify Students
//=========================================================
const notifyStudents = async (req, res) => {
  const { session_id } = req.params;

  try {
    const session = await db('global_sessions').where({ session_id }).first();
    if (!session) {
      return res.status(404).json({ success: false, error: "Session not found." });
    }

    const dept_id = (req.session?.dept_id || req.body?.dept_id || session.dept_id || '').toUpperCase();

    // Auto-heal: Ensure all active students in this sem/section are bound to the active session
    if (session.status === 'active') {
      await db('global_students')
        .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ?', [
          session.dept_id.toUpperCase(), 
          session.sem, 
          session.section.toUpperCase()
        ])
        .where(function() {
          this.where('enrollment_status', 'active').orWhereNull('enrollment_status');
        })
        .update({ session_id: session.session_id, feedback_given: 'missing' });
    }

    // Robust Student Query: First match by department (case-insensitive), semester, and section
    let students = await db('global_students')
      .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ?', [
        session.dept_id.toUpperCase(), 
        session.sem, 
        session.section.toUpperCase()
      ])
      .where(function() {
        this.where('enrollment_status', 'active').orWhereNull('enrollment_status');
      })
      .whereNotNull('email')
      .andWhere('email', '!=', '');

    // Fallback: If no students matched by sem/sec, match by session_id
    if (students.length === 0) {
      students = await db('global_students')
        .where({ session_id })
        .whereNotNull('email')
        .andWhere('email', '!=', '');
    }

    if (students.length === 0) {
      return res.status(400).json({ 
        success: false, 
        error: `No registered students with email addresses found for Sem ${session.sem} Sec ${session.section} in department ${session.dept_id}. Please add student emails in Student Roster.` 
      });
    }

    let successCount = 0;
    let failCount = 0;
    let lastError = null;

    // Send emails in controlled batches of 5 with connection reuse
    const BATCH_SIZE = 5;
    for (let i = 0; i < students.length; i += BATCH_SIZE) {
      const batch = students.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(
        batch.map(student =>
          sendFeedbackEmail(student.email, student.name, student.usn, session_id)
            .then(() => successCount++)
            .catch((err) => {
              lastError = err.message || String(err);
              console.error(`Failed to send email to ${student.email}:`, err.message);
              failCount++;
            })
        )
      );
      if (i + BATCH_SIZE < students.length) {
        await new Promise(r => setTimeout(r, 200)); // Breather between batches
      }
    }

    if (successCount === 0 && failCount > 0) {
      return res.status(500).json({
        success: false,
        error: `Failed to deliver emails to ${failCount} student(s). Reason: ${lastError || "SMTP connection/authentication failed"}. Please check EMAIL_USER and EMAIL_PASS in Render environment settings.`
      });
    }

    res.json({ 
      success: true, 
      message: `Emails sent successfully to ${successCount} student(s).${failCount > 0 ? ` Note: Failed for ${failCount} student(s): ${lastError}` : ''}` 
    });
  } catch (err) {
    console.error("Notify error:", err);
    res.status(500).json({ success: false, error: err.message || "An error occurred while sending emails. Check server logs." });
  }
};

//=========================================================
// Get Session Consolidated Report Data
//=========================================================
const getSessionReportData = async (req, res) => {
  const { session_id } = req.params;
  const { cycle } = req.query;
  const userRole = req.session?.role;
  const userDept = req.session?.dept_id;

  const cycleNum = parseInt(cycle, 10);

  try {
    const session = await db('global_sessions as s')
      .join('department as d', 's.dept_id', 'd.dept_id')
      .where({ 's.session_id': session_id })
      .select(
        's.session_id', 's.sem', 's.section', 's.status', 's.dept_id', 'd.dept_name', 's.created_at',
        's.current_cycle', 's.total_cycles',
        's.cycle_1_ended_at', 's.cycle_2_ended_at', 's.cycle_3_ended_at', 's.cycle_4_ended_at'
      )
      .first();

    if (!session) {
      return res.status(404).json({ error: "Session not found" });
    }

    const totalCycles = parseInt(session.total_cycles, 10) || 4;
    const hasCycleFilter = !isNaN(cycleNum) && cycleNum >= 1 && cycleNum <= totalCycles;
    const CYCLE_LABELS = getCycleLabels(totalCycles);

    // Role check: Department HODs can only access their own department's sessions
    if (userRole === 'department' && userDept && userDept.toUpperCase() !== session.dept_id.toUpperCase()) {
      return res.status(403).json({ error: "Forbidden: You cannot access session reports from another department." });
    }

    // 1. Total eligible students
    const totalStudentsRow = await db('global_students')
      .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ?', [
        session.dept_id.toUpperCase(),
        session.sem,
        session.section.toUpperCase()
      ])
      .count('* as total')
      .first();
    const totalStudents = parseInt(totalStudentsRow?.total, 10) || 0;

    // 2. Completed students
    let completedStudents = 0;
    if (hasCycleFilter) {
      const cycleSubRow = await db('global_student_cycle_submissions')
        .where({ session_id, cycle_number: cycleNum })
        .countDistinct('student_usn as completed')
        .first();
      completedStudents = parseInt(cycleSubRow?.completed, 10) || 0;
    } else {
      let completedStudentsRow = await db('global_students')
        .where({ session_id, feedback_given: 'done' })
        .count('* as completed')
        .first();
      completedStudents = parseInt(completedStudentsRow?.completed, 10) || 0;

      // Fallback if session ended and students were reassigned
      if (completedStudents === 0) {
        const qCountRow = await db('global_feedback_questions').whereRaw('UPPER(dept_id) = ?', [session.dept_id.toUpperCase()]).count('* as c').first();
        const qCount = parseInt(qCountRow?.c, 10) || 1;
        const scoreRow = await db('global_faculty_scorecards')
          .whereRaw('session_id = ? AND UPPER(dept_id) = ?', [session_id, session.dept_id.toUpperCase()])
          .max('ratings_count as max_ratings')
          .first();
        if (scoreRow?.max_ratings) {
          completedStudents = Math.round(scoreRow.max_ratings / qCount);
        }
      }
    }

    const turnoutPct = totalStudents > 0 ? parseFloat(((completedStudents / totalStudents) * 100).toFixed(1)) : 0;
    const pendingStudents = Math.max(0, totalStudents - completedStudents);

    // 3. Overall Session Average Rating
    let overallAvgQuery = db('global_student_feedback')
      .where({ session_id, is_genuine: true });
    if (hasCycleFilter) {
      overallAvgQuery = overallAvgQuery.andWhere('cycle_number', cycleNum);
    }
    const overallAvgRow = await overallAvgQuery.avg('rating as avg_rating').first();
    const sessionOverallRating = overallAvgRow?.avg_rating ? parseFloat(overallAvgRow.avg_rating).toFixed(2) : "0.00";

    // 4. Scorecard subquery (aggregated if all cycles, filtered if single cycle)
    const scorecardSubquery = db('global_faculty_scorecards')
      .where({ session_id })
      .modify((qb) => {
        if (hasCycleFilter) {
          qb.where('cycle_number', cycleNum);
        }
      })
      .select(
        'session_id', 'faculty_id', 'course_id', 'dept_id',
        db.raw('SUM(total_score_sum) as total_score_sum'),
        db.raw('SUM(ratings_count) as ratings_count'),
        db.raw('MAX(genuine_count) as genuine_count'),
        db.raw('SUM(excellent_count) as excellent_count'),
        db.raw('SUM(good_count) as good_count'),
        db.raw('SUM(average_count) as average_count'),
        db.raw('SUM(poor_count) as poor_count')
      )
      .groupBy('session_id', 'faculty_id', 'course_id', 'dept_id')
      .as('sc');

    // Faculties teaching in this session (assigned to this sem & sec in this dept)
    const assignedFaculties = await db('global_assign as a')
      .join('global_faculty as f', function() {
        this.on('a.faculty_id', '=', 'f.faculty_id').andOn('a.dept_id', '=', 'f.dept_id');
      })
      .join('global_course as c', function() {
        this.on('a.course_code', '=', 'c.course_code').andOn('a.dept_id', '=', 'c.dept_id');
      })
      .leftJoin(scorecardSubquery, function() {
        this.on('sc.faculty_id', '=', 'f.faculty_id')
          .andOn('sc.course_id', '=', 'c.course_code')
          .andOn('sc.dept_id', '=', 'a.dept_id');
      })
      .whereRaw('UPPER(a.dept_id) = ? AND a.sem = ? AND UPPER(TRIM(a.section)) = ?', [
        session.dept_id.toUpperCase(),
        session.sem,
        session.section.toUpperCase()
      ])
      .select(
        'f.faculty_id', 'f.name', 'f.position as designation', 'f.email', 'f.profile_picture_url',
        'c.course_code', 'c.course_name',
        'sc.total_score_sum', 'sc.ratings_count', 'sc.genuine_count',
        'sc.excellent_count', 'sc.good_count', 'sc.average_count', 'sc.poor_count'
      )
      .orderBy('f.name', 'asc');

    // Also check for any faculty with scorecards recorded for this session_id who might not be in assign table currently
    const scorecardFaculties = await db(scorecardSubquery)
      .join('global_faculty as f', function() {
        this.on('sc.faculty_id', '=', 'f.faculty_id').andOn('sc.dept_id', '=', 'f.dept_id');
      })
      .join('global_course as c', function() {
        this.on('sc.course_id', '=', 'c.course_code').andOn('sc.dept_id', '=', 'c.dept_id');
      })
      .select(
        'f.faculty_id', 'f.name', 'f.position as designation', 'f.email', 'f.profile_picture_url',
        'c.course_code', 'c.course_name',
        'sc.total_score_sum', 'sc.ratings_count', 'sc.genuine_count',
        'sc.excellent_count', 'sc.good_count', 'sc.average_count', 'sc.poor_count'
      );

    // Merge faculties without duplication
    const facultyMap = new Map();
    for (const f of [...assignedFaculties, ...scorecardFaculties]) {
      const key = `${f.faculty_id}_${f.course_code}`;
      if (!facultyMap.has(key)) {
        facultyMap.set(key, f);
      }
    }

    // 4b. Direct feedback stats from global_student_feedback
    let feedbackStatsQuery = db('global_student_feedback as sf')
      .where({ 'sf.session_id': session_id, 'sf.is_genuine': 1 });
    if (hasCycleFilter) {
      feedbackStatsQuery = feedbackStatsQuery.andWhere('sf.cycle_number', cycleNum);
    }
    const feedbackStats = await feedbackStatsQuery
      .select(
        'sf.faculty_id',
        'sf.course_id',
        db.raw('ROUND(AVG(sf.rating), 2) as avg_rating'),
        db.raw('COUNT(sf.rating) as ratings_count'),
        db.raw('SUM(CASE WHEN sf.rating >= 4.5 THEN 1 ELSE 0 END) as excellent_count'),
        db.raw('SUM(CASE WHEN sf.rating >= 3.5 AND sf.rating < 4.5 THEN 1 ELSE 0 END) as good_count'),
        db.raw('SUM(CASE WHEN sf.rating >= 2.5 AND sf.rating < 3.5 THEN 1 ELSE 0 END) as average_count'),
        db.raw('SUM(CASE WHEN sf.rating < 2.5 THEN 1 ELSE 0 END) as poor_count')
      )
      .groupBy('sf.faculty_id', 'sf.course_id');

    const feedbackStatsMap = new Map();
    for (const stat of feedbackStats) {
      feedbackStatsMap.set(`${stat.faculty_id}_${stat.course_id}`, stat);
    }

    const questionCountRow = await db('global_feedback_questions').whereRaw('UPPER(dept_id) = ?', [session.dept_id.toUpperCase()]).count('* as c').first();
    const qCount = parseInt(questionCountRow?.c, 10) || 15;

    const facultiesList = Array.from(facultyMap.values()).map(f => {
      const directStat = feedbackStatsMap.get(`${f.faculty_id}_${f.course_code}`);

      let avgRating = "0.00";
      let ratingsCount = 0;
      let excellentCount = 0;
      let goodCount = 0;
      let averageCount = 0;
      let poorCount = 0;

      if (directStat && directStat.ratings_count > 0) {
        avgRating = parseFloat(directStat.avg_rating).toFixed(2);
        ratingsCount = parseInt(directStat.ratings_count, 10);
        excellentCount = parseInt(directStat.excellent_count, 10) || 0;
        goodCount = parseInt(directStat.good_count, 10) || 0;
        averageCount = parseInt(directStat.average_count, 10) || 0;
        poorCount = parseInt(directStat.poor_count, 10) || 0;
      } else if (f.ratings_count > 0) {
        // Fallback to scorecards: divide total sum by total ratings count (1-5 point scale)
        avgRating = (parseFloat(f.total_score_sum) / parseInt(f.ratings_count, 10)).toFixed(2);
        ratingsCount = parseInt(f.ratings_count, 10);
        excellentCount = parseInt(f.excellent_count, 10) || 0;
        goodCount = parseInt(f.good_count, 10) || 0;
        averageCount = parseInt(f.average_count, 10) || 0;
        poorCount = parseInt(f.poor_count, 10) || 0;
      }

      const num = parseFloat(avgRating);
      let performanceCategory = "N/A";
      if (ratingsCount > 0 && num > 0) {
        if (num >= 4.5) performanceCategory = "Exemplary (A+)";
        else if (num >= 4.0) performanceCategory = "Very Good (A)";
        else if (num >= 3.5) performanceCategory = "Good (B+)";
        else if (num >= 3.0) performanceCategory = "Satisfactory (B)";
        else performanceCategory = "Needs Improvement (C)";
      }

      const studentSubmissions = f.genuine_count && parseInt(f.genuine_count, 10) > 0
        ? parseInt(f.genuine_count, 10)
        : (ratingsCount > 0 ? Math.max(1, Math.round(ratingsCount / qCount)) : 0);

      return {
        faculty_id: f.faculty_id,
        name: f.name || "Unknown Faculty",
        designation: f.designation || "Faculty",
        email: f.email || "—",
        course_code: f.course_code,
        course_name: f.course_name,
        avg_rating: avgRating,
        performance_category: performanceCategory,
        feedbacks_count: studentSubmissions,
        distribution: {
          excellent: excellentCount,
          good: goodCount,
          average: averageCount,
          poor: poorCount
        }
      };
    });

    const getCategoryForRating = (rating) => {
      const num = parseFloat(rating);
      if (isNaN(num) || num <= 0) return "N/A";
      if (num >= 4.5) return "Exemplary (A+)";
      if (num >= 4.0) return "Very Good (A)";
      if (num >= 3.5) return "Good (B+)";
      if (num >= 3.0) return "Satisfactory (B)";
      return "Needs Improvement (C)";
    };

    // 5. Fetch all questions for this department with their headings
    let allQuestions = await db('global_feedback_questions')
      .whereRaw('UPPER(dept_id) = ?', [session.dept_id.toUpperCase()])
      .select('question_id', 'question_heading', 'question_text')
      .orderBy('question_id', 'asc');

    if (!allQuestions || allQuestions.length === 0) {
      allQuestions = await db('global_feedback_questions')
        .select('question_id', 'question_heading', 'question_text')
        .orderBy('question_id', 'asc');
    }

    // Fetch granular ratings grouped by faculty, course, and question for this session
    let fqQuery = db('global_student_feedback as sf')
      .where({ 'sf.session_id': session_id, 'sf.is_genuine': 1 });
    if (hasCycleFilter) {
      fqQuery = fqQuery.andWhere('sf.cycle_number', cycleNum);
    }
    const facultyQuestionRatings = await fqQuery
      .select(
        'sf.faculty_id',
        'sf.course_id',
        'sf.question_id',
        db.raw('ROUND(AVG(sf.rating), 2) as avg_rating'),
        db.raw('COUNT(sf.rating) as count'),
        db.raw('SUM(CASE WHEN sf.rating = 1 THEN 1 ELSE 0 END) as r1_count'),
        db.raw('SUM(CASE WHEN sf.rating = 2 THEN 1 ELSE 0 END) as r2_count'),
        db.raw('SUM(CASE WHEN sf.rating = 3 THEN 1 ELSE 0 END) as r3_count'),
        db.raw('SUM(CASE WHEN sf.rating = 4 THEN 1 ELSE 0 END) as r4_count'),
        db.raw('SUM(CASE WHEN sf.rating = 5 THEN 1 ELSE 0 END) as r5_count')
      )
      .groupBy('sf.faculty_id', 'sf.course_id', 'sf.question_id');

    const fqMap = new Map();
    for (const r of facultyQuestionRatings) {
      fqMap.set(`${r.faculty_id}_${r.course_id}_${r.question_id}`, r);
    }

    const facultiesWithBreakdown = facultiesList.map(f => {
      const fKey = `${f.faculty_id}_${f.course_code}`;
      const fRatingNum = parseFloat(f.avg_rating || 0);

      // Granular questions for this specific faculty and subject
      const fQuestions = allQuestions.map((q, qIdx) => {
        const stat = fqMap.get(`${fKey}_${q.question_id}`);
        const avg = stat ? parseFloat(stat.avg_rating).toFixed(2) : "0.00";
        const avgNum = parseFloat(avg);
        const r1 = stat ? parseInt(stat.r1_count, 10) || 0 : 0;
        const r2 = stat ? parseInt(stat.r2_count, 10) || 0 : 0;
        const r3 = stat ? parseInt(stat.r3_count, 10) || 0 : 0;
        const r4 = stat ? parseInt(stat.r4_count, 10) || 0 : 0;
        const r5 = stat ? parseInt(stat.r5_count, 10) || 0 : 0;
        return {
          question_id: q.question_id,
          question_number: qIdx + 1,
          question_heading: q.question_heading || "General Feedback",
          question_text: q.question_text,
          avg_rating: avg,
          score_percentage: ((avgNum / 5) * 100).toFixed(1),
          count: stat ? parseInt(stat.count, 10) : 0,
          rating_distribution: { 1: r1, 2: r2, 3: r3, 4: r4, 5: r5, total: r1 + r2 + r3 + r4 + r5 },
          performance_category: getCategoryForRating(avg)
        };
      });

      // Section-by-section breakdown (grouped by question_heading)
      const sectionMap = new Map();
      for (const q of fQuestions) {
        const heading = q.question_heading;
        if (!sectionMap.has(heading)) {
          sectionMap.set(heading, { heading, weightedSum: 0, totalResponses: 0, totalQuestions: 0, qNumbers: [], r1: 0, r2: 0, r3: 0, r4: 0, r5: 0 });
        }
        const s = sectionMap.get(heading);
        s.totalQuestions += 1;
        s.qNumbers.push(q.question_number);
        if (q.rating_distribution) {
          s.r1 += q.rating_distribution[1];
          s.r2 += q.rating_distribution[2];
          s.r3 += q.rating_distribution[3];
          s.r4 += q.rating_distribution[4];
          s.r5 += q.rating_distribution[5];
        }
        const score = parseFloat(q.avg_rating);
        if (score > 0) {
          const weight = q.count > 0 ? q.count : 1;
          s.weightedSum += score * weight;
          s.totalResponses += weight;
        }
      }

      const formatQuestionRange = (nums) => {
        if (!nums || nums.length === 0) return "";
        if (nums.length === 1) return `Q${nums[0]}`;
        const sorted = [...nums].sort((a, b) => a - b);
        const isContiguous = sorted.every((val, i) => i === 0 || val === sorted[i - 1] + 1);
        if (isContiguous) return `Q${sorted[0]}–Q${sorted[sorted.length - 1]}`;
        return sorted.map(n => `Q${n}`).join(", ");
      };

      const fSections = Array.from(sectionMap.values()).map(s => {
        const avg = s.totalResponses > 0 ? (s.weightedSum / s.totalResponses).toFixed(2) : "0.00";
        const avgNum = parseFloat(avg);
        return {
          heading: s.heading,
          question_range: formatQuestionRange(s.qNumbers),
          avg_rating: avg,
          score_percentage: ((avgNum / 5) * 100).toFixed(1),
          questions_count: s.totalQuestions,
          rating_distribution: {
            1: s.r1,
            2: s.r2,
            3: s.r3,
            4: s.r4,
            5: s.r5,
            total: s.r1 + s.r2 + s.r3 + s.r4 + s.r5
          },
          performance_category: getCategoryForRating(avg)
        };
      });

      return {
        ...f,
        score_percentage: ((fRatingNum / 5) * 100).toFixed(1),
        sections: fSections,
        questions: fQuestions
      };
    });

    // 6. Global Question-by-question breakdown for the session
    let questions = await db('global_feedback_questions as q')
      .leftJoin('global_student_feedback as sf', function() {
        this.on('sf.question_id', '=', 'q.question_id')
          .andOn('sf.dept_id', '=', 'q.dept_id')
          .andOn('sf.session_id', '=', db.raw('?', [session_id]))
          .andOn('sf.is_genuine', '=', db.raw('1'));
        if (hasCycleFilter) {
          this.andOn('sf.cycle_number', '=', db.raw('?', [cycleNum]));
        }
      })
      .whereRaw('UPPER(q.dept_id) = ?', [session.dept_id.toUpperCase()])
      .select(
        'q.question_id',
        'q.question_heading',
        'q.question_text',
        db.raw('ROUND(COALESCE(AVG(sf.rating), 0), 2) as avg_rating'),
        db.raw('COUNT(sf.rating) as count')
      )
      .groupBy('q.question_id', 'q.question_heading', 'q.question_text')
      .orderBy('q.question_id', 'asc');

    if (!questions || questions.length === 0) {
      questions = await db('global_feedback_questions as q')
        .leftJoin('global_student_feedback as sf', function() {
          this.on('sf.question_id', '=', 'q.question_id')
            .andOn('sf.session_id', '=', db.raw('?', [session_id]))
            .andOn('sf.is_genuine', '=', db.raw('1'));
          if (hasCycleFilter) {
            this.andOn('sf.cycle_number', '=', db.raw('?', [cycleNum]));
          }
        })
        .select(
          'q.question_id',
          'q.question_heading',
          'q.question_text',
          db.raw('ROUND(COALESCE(AVG(sf.rating), 0), 2) as avg_rating'),
          db.raw('COUNT(sf.rating) as count')
        )
        .groupBy('q.question_id', 'q.question_heading', 'q.question_text')
        .orderBy('q.question_id', 'asc');
    }

    // Build Master Comparative Matrix
    const sessionQAvgMap = new Map();
    for (const q of questions) {
      sessionQAvgMap.set(q.question_id, parseFloat(q.avg_rating || 0).toFixed(2));
    }

    const comparativeMatrix = allQuestions.map((q, idx) => {
      const facultyScores = facultiesWithBreakdown.map(f => {
        const stat = fqMap.get(`${f.faculty_id}_${f.course_code}_${q.question_id}`);
        const score = stat ? parseFloat(stat.avg_rating).toFixed(2) : "0.00";
        const scoreNum = parseFloat(score);
        return {
          faculty_id: f.faculty_id,
          faculty_name: f.name,
          designation: f.designation,
          course_code: f.course_code,
          course_name: f.course_name,
          avg_rating: score,
          score_percentage: ((scoreNum / 5) * 100).toFixed(1),
          performance_category: getCategoryForRating(score)
        };
      });

      const sessionAvg = sessionQAvgMap.get(q.question_id) || "0.00";
      return {
        question_id: q.question_id,
        question_number: idx + 1,
        question_heading: q.question_heading,
        question_text: q.question_text,
        faculty_scores: facultyScores,
        session_avg: sessionAvg,
        session_percentage: ((parseFloat(sessionAvg) / 5) * 100).toFixed(1)
      };
    });

    // Compute cycle-by-cycle summary for session overview
    const cycleRows = await db('global_student_feedback')
      .where({ session_id, is_genuine: true })
      .select(
        'cycle_number',
        db.raw('ROUND(AVG(rating), 2) as avg_rating'),
        db.raw('COUNT(DISTINCT COALESCE(submission_id, created_at)) as submissions_count'),
        db.raw('COUNT(rating) as ratings_count')
      )
      .groupBy('cycle_number')
      .orderBy('cycle_number', 'asc');

    const cyclesSummary = Array.from({ length: totalCycles }, (_, idx) => idx + 1).map(cNum => {
      const found = cycleRows.find(r => Number(r.cycle_number) === cNum);
      return {
        cycle: cNum,
        name: CYCLE_LABELS[cNum],
        avg_rating: found ? parseFloat(found.avg_rating).toFixed(2) : null,
        submissions_count: found ? parseInt(found.submissions_count, 10) : 0,
        has_data: !!found && parseInt(found.ratings_count, 10) > 0
      };
    });

    // Current academic year calculation
    const now = new Date();
    const currentYear = now.getFullYear();
    const academicYear = now.getMonth() >= 6 ? `${currentYear}–${currentYear + 1}` : `${currentYear - 1}–${currentYear}`;

    // Build Section-Wise Comparative Matrix (Sections as rows, Faculty as columns)
    const uniqueSectionHeadings = [];
    const seenHeadings = new Set();
    for (const q of allQuestions) {
      const h = q.question_heading || "General Feedback";
      if (!seenHeadings.has(h)) {
        seenHeadings.add(h);
        uniqueSectionHeadings.push(h);
      }
    }

    const sectionComparativeMatrix = uniqueSectionHeadings.map((heading, sIdx) => {
      let cohortSum = 0;
      let cohortActive = 0;
      const facultyScores = facultiesWithBreakdown.map(f => {
        const sec = (f.sections || []).find(s => s.heading === heading);
        const avg = sec ? sec.avg_rating : "0.00";
        const avgNum = parseFloat(avg);
        if (avgNum > 0) {
          cohortSum += avgNum;
          cohortActive += 1;
        }
        return {
          faculty_id: f.faculty_id,
          faculty_name: f.name,
          course_code: f.course_code,
          avg_rating: avg,
          score_percentage: sec ? sec.score_percentage : "0.0",
          performance_category: sec ? sec.performance_category : "N/A"
        };
      });

      const cohortMean = cohortActive > 0 ? (cohortSum / cohortActive).toFixed(2) : "0.00";
      const sampleSec = facultiesWithBreakdown[0]?.sections?.find(s => s.heading === heading);

      return {
        section_number: sIdx + 1,
        section_heading: heading,
        question_range: sampleSec?.question_range || "",
        questions_count: sampleSec?.questions_count || 0,
        faculty_scores: facultyScores,
        session_avg: cohortMean,
        session_percentage: ((parseFloat(cohortMean) / 5) * 100).toFixed(1),
        performance_category: getCategoryForRating(cohortMean)
      };
    });

    res.json({
      session: {
        session_id: session.session_id,
        dept_id: session.dept_id,
        dept_name: session.dept_name,
        sem: session.sem,
        section: session.section,
        status: session.status,
        created_at: session.created_at,
        current_cycle: session.current_cycle || 1,
        total_cycles: session.total_cycles || 4,
        academic_year: academicYear
      },
      cycle_info: {
        selected_cycle: hasCycleFilter ? cycleNum : 'all',
        selected_cycle_name: hasCycleFilter ? CYCLE_LABELS[cycleNum] : `Consolidated (All ${totalCycles} Cycles)`,
        current_cycle: session.current_cycle || 1,
        total_cycles: totalCycles,
        cycles_summary: cyclesSummary
      },
      turnout: {
        total_students: totalStudents,
        completed_students: completedStudents,
        turnout_percentage: turnoutPct,
        pending_students: pendingStudents
      },
      sessionOverallRating,
      faculties: facultiesWithBreakdown,
      questionBreakdown: questions,
      comparativeMatrix,
      sectionComparativeMatrix
    });

  } catch (err) {
    console.error("Error fetching session report data:", err);
    res.status(500).json({ error: "Error fetching session report data" });
  }
};

module.exports = {
  createSession,
  getSessions,
  getArchivedSessions,
  toggleSessionStatus,
  endSession,
  archiveSession,
  deleteSession,
  restoreSession,
  purgeSession,
  trackSession,
  notifyStudents,
  advanceSessionCycle,
  revertSessionCycle,
  getCycleRollbackPreview,
  getSessionReportData
};
