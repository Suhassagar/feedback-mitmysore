const db = require('../config/db');
const { logActivity } = require('../utils/logger');
const { escapeSqlLike } = require('../utils/sanitizer');
const cacheService = require('../services/cacheService');

//=========================================================
// Get all students by department
//=========================================================
const getStudents = async (req, res) => {
  const { dept_id } = req.params;
  const rawPage = req.query.page ? parseInt(req.query.page, 10) : null;
  const rawLimit = req.query.limit ? parseInt(req.query.limit, 10) : null;
  const page = rawPage && Number.isFinite(rawPage) && rawPage > 0 ? rawPage : null;
  const limit = rawLimit && Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 200) : null;
  const rawSem = req.query.sem ? parseInt(req.query.sem, 10) : null;
  const sem = rawSem && Number.isFinite(rawSem) && rawSem > 0 ? rawSem : null;
  const section = req.query.section && String(req.query.section).trim().toLowerCase() !== 'all'
    ? String(req.query.section).trim().toUpperCase()
    : null;
  const search = req.query.search ? String(req.query.search).trim() : null;
  const includeSummary = req.query.include_summary === 'true';
  const enrollmentStatus = req.query.enrollment_status
    ? String(req.query.enrollment_status).trim().toLowerCase()
    : 'active';

  const applyEnrollmentFilter = (qb) => {
    if (enrollmentStatus === 'graduated') {
      return qb.where({ enrollment_status: 'graduated' });
    }
    if (enrollmentStatus !== 'all') {
      return qb.where(function() {
        this.where('enrollment_status', 'active').orWhereNull('enrollment_status');
      });
    }
    return qb;
  };

  try {
    const cleanDept = String(dept_id).trim().toUpperCase();
    let baseQuery = db('global_students').whereRaw('UPPER(dept_id) = ?', [cleanDept]);
    baseQuery = applyEnrollmentFilter(baseQuery);
    if (sem) baseQuery = baseQuery.where({ sem });
    if (section) baseQuery = baseQuery.whereRaw('UPPER(TRIM(section)) = ?', [section]);
    if (search) {
      const safeSearch = escapeSqlLike(search);
      baseQuery = baseQuery.where(function() {
        this.where('usn', 'like', `%${safeSearch}%`).orWhere('name', 'like', `%${safeSearch}%`);
      });
    }

    if (page && limit) {
      const offset = (page - 1) * limit;
      const queries = [
        baseQuery.clone().count('* as count').first(),
        baseQuery.clone().orderBy(['sem', 'section', 'usn']).limit(limit).offset(offset)
      ];

      if (includeSummary) {
        let semSecSummaryQ = db('global_students').whereRaw('UPPER(dept_id) = ?', [cleanDept]);
        semSecSummaryQ = applyEnrollmentFilter(semSecSummaryQ)
          .select('sem', db.raw('UPPER(TRIM(section)) as sec'))
          .count('* as cnt')
          .groupBy('sem', db.raw('UPPER(TRIM(section))'));

        const statusCountsQ = db('global_students')
          .whereRaw('UPPER(dept_id) = ?', [cleanDept])
          .select(db.raw("CASE WHEN enrollment_status = 'graduated' THEN 'graduated' ELSE 'active' END as status_key"))
          .count('* as cnt')
          .groupBy('status_key');

        queries.push(semSecSummaryQ, statusCountsQ);
      }

      const [countRes, rows, semSecRows, statusRows] = await Promise.all(queries);
      const total = Number(countRes?.count || 0);

      let summary;
      if (includeSummary) {
        const semCounts = {};
        const sectionsBySem = {};
        const allSectionsSet = new Set();

        (semSecRows || []).forEach(r => {
          const s = r.sem;
          const cnt = Number(r.cnt || 0);
          const sec = r.sec ? String(r.sec).trim().toUpperCase() : '';
          if (s !== null && s !== undefined) {
            semCounts[s] = (semCounts[s] || 0) + cnt;
            if (sec) {
              if (!sectionsBySem[s]) sectionsBySem[s] = [];
              if (!sectionsBySem[s].includes(sec)) sectionsBySem[s].push(sec);
            }
          }
          if (sec) allSectionsSet.add(sec);
        });

        Object.keys(sectionsBySem).forEach(s => sectionsBySem[s].sort());

        const sections = sem && sectionsBySem[sem]
          ? [...sectionsBySem[sem]]
          : Array.from(allSectionsSet).sort();

        let activeTotal = 0;
        let graduatedTotal = 0;
        (statusRows || []).forEach(r => {
          if (r.status_key === 'graduated') graduatedTotal = Number(r.cnt || 0);
          else activeTotal = Number(r.cnt || 0);
        });

        summary = { semCounts, sectionsBySem, sections, activeTotal, graduatedTotal };
      }

      return res.json({
        data: rows,
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil(total / limit))
        },
        ...(summary ? { summary } : {})
      });
    }

    const rows = await baseQuery.orderBy(['sem', 'section', 'usn']);
    res.json(rows);
  } catch (err) {
    console.error("Error fetching students:", err);
    res.status(500).json({ error: "Error fetching students" });
  }
};

//=========================================================
// Upload / Add Students
//=========================================================
const uploadStudents = async (req, res) => {
  const { students } = req.body; 
  if (!students || !Array.isArray(students)) return res.status(400).json({ error: "Invalid data format" });
  
  const trx = await db.transaction();
  try {
    let insertedCount = 0;
    for (const s of students) {
      const rawDeptId = req.session?.role === 'department' ? req.session.dept_id : (s.dept_id || req.body.dept_id);
      if (!rawDeptId || !s.usn || !s.name) continue;
      const targetDeptId = String(rawDeptId).trim().toUpperCase();

      const cleanUsn = String(s.usn).trim().toUpperCase();
      const cleanName = String(s.name).trim();
      const cleanSem = parseInt(s.sem, 10);
      const cleanSection = String(s.section || '').trim().toUpperCase();
      const cleanEmail = (s.email && String(s.email).trim()) ? String(s.email).trim().toLowerCase() : null;

      // Check if an active session exists for this department, semester, and section
      const activeSession = await trx('global_sessions')
        .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ? AND status = ?', [targetDeptId, cleanSem, cleanSection, 'active'])
        .first();

      const sessionIdToBind = activeSession ? activeSession.session_id : null;
      const initialFeedback = activeSession ? 'missing' : null;

      // Upsert student
      const existing = await trx('global_students').where({ usn: cleanUsn, dept_id: targetDeptId }).first();
      if (existing) {
        const updateData = {
          name: cleanName,
          sem: cleanSem,
          section: cleanSection,
          email: cleanEmail
        };
        // Auto-bind to active session if not already completed this session
        if (activeSession && (existing.session_id !== activeSession.session_id || existing.feedback_given !== 'done')) {
          updateData.session_id = sessionIdToBind;
          updateData.feedback_given = initialFeedback;
        }
        await trx('global_students').where({ usn: cleanUsn, dept_id: targetDeptId }).update(updateData);
      } else {
        await trx('global_students').insert({
          usn: cleanUsn,
          dept_id: targetDeptId,
          name: cleanName,
          sem: cleanSem,
          section: cleanSection,
          email: cleanEmail,
          session_id: sessionIdToBind,
          feedback_given: initialFeedback
        });
        insertedCount++;
      }
      
      // Upsert global_directory
      await trx('global_directory')
        .insert({ user_id: cleanUsn, role: 'student', dept_id: targetDeptId })
        .onConflict('user_id')
        .merge({ dept_id: targetDeptId, role: 'student' });
    }

    if (students.length > 0) {
      const logDept = req.session?.dept_id || (students[0].dept_id ? String(students[0].dept_id).toUpperCase() : 'ADMIN');
      await logActivity(req, logDept, 'UPLOAD', 'STUDENT', `Bulk uploaded/updated ${students.length} students`);
    }

    await trx.commit();
    res.json({ success: true, message: `Successfully processed ${students.length} students` });
  } catch (err) {
    await trx.rollback();
    console.error("Upload Error:", err);
    res.status(500).json({ error: "Error uploading students" });
  }
};

//=========================================================
// Delete Single Student
//=========================================================
const deleteStudent = async (req, res) => {
  const { usn } = req.params;
  const cleanUsn = String(usn).trim().toUpperCase();
  const rawDept = req.session.dept_id || req.query.dept_id || req.body?.dept_id;
  const cleanDept = rawDept ? String(rawDept).trim().toUpperCase() : null;

  const trx = await db.transaction();
  try {
    const dirQ = trx('global_directory').where({ user_id: cleanUsn, role: 'student' });
    const studQ = trx('global_students').where({ usn: cleanUsn });
    if (cleanDept) {
      dirQ.andWhere({ dept_id: cleanDept });
      studQ.andWhere({ dept_id: cleanDept });
    }
    await dirQ.del();
    await studQ.del();
    
    await logActivity(req, cleanDept || 'ADMIN', 'DELETE', 'STUDENT', `Deleted student ${cleanUsn}`);
    await trx.commit();
    res.json({ message: "Student deleted successfully" });
  } catch (err) {
    await trx.rollback();
    console.error("Delete Student Error:", err);
    res.status(500).json({ error: "Failed to delete student" });
  }
};

//=========================================================
// Bulk Delete Students
//=========================================================
const bulkDeleteStudents = async (req, res) => {
  const { usns } = req.body;
  const rawDept = req.session.dept_id || req.query.dept_id || req.body?.dept_id;
  const cleanDept = rawDept ? String(rawDept).trim().toUpperCase() : null;

  if (!usns || !Array.isArray(usns) || usns.length === 0) {
    return res.status(400).json({ error: "Invalid payload" });
  }

  const cleanUsns = usns.map(u => String(u).trim().toUpperCase());

  const trx = await db.transaction();
  try {
    const dirQ = trx('global_directory').whereIn('user_id', cleanUsns).andWhere({ role: 'student' });
    const studQ = trx('global_students').whereIn('usn', cleanUsns);
    if (cleanDept) {
      dirQ.andWhere({ dept_id: cleanDept });
      studQ.andWhere({ dept_id: cleanDept });
    }
    await dirQ.del();
    await studQ.del();
    
    await logActivity(req, cleanDept || 'ADMIN', 'DELETE', 'STUDENT', `Bulk deleted ${cleanUsns.length} students`);
    await trx.commit();
    res.json({ message: `Successfully deleted ${cleanUsns.length} students` });
  } catch (err) {
    await trx.rollback();
    console.error("Bulk Delete Students Error:", err);
    res.status(500).json({ error: "Failed to delete students" });
  }
};

//=========================================================
// Update Single Student
//=========================================================
const updateStudent = async (req, res) => {
  const { usn } = req.params;
  const { name, sem, section, email } = req.body;
  const targetUsn = req.body.usn ? String(req.body.usn).trim().toUpperCase() : null;

  if (!usn) {
    return res.status(400).json({ error: "USN parameter is required" });
  }

  const cleanOldUsn = String(usn).trim().toUpperCase();
  const cleanNewUsn = targetUsn || cleanOldUsn;

  // Tenant guard: Department coordinators can only update their own students
  const sessionDept = req.session?.role === 'department' ? req.session.dept_id : null;
  const rawDept = sessionDept || req.body.dept_id || req.query.dept_id;
  const cleanDept = rawDept ? String(rawDept).trim().toUpperCase() : null;

  const trx = await db.transaction();
  try {
    let studentQuery = trx('global_students').where({ usn: cleanOldUsn });
    if (cleanDept) studentQuery = studentQuery.andWhere({ dept_id: cleanDept });
    const existing = await studentQuery.first();

    if (!existing) {
      await trx.rollback();
      return res.status(404).json({ error: `Student with USN '${cleanOldUsn}' not found` });
    }

    const effectiveDeptId = existing.dept_id;
    const cleanName = name !== undefined ? String(name).trim() : existing.name;
    const cleanSem = sem !== undefined ? parseInt(sem, 10) : existing.sem;
    const cleanSection = section !== undefined ? String(section).trim().toUpperCase() : existing.section;
    const cleanEmail = email !== undefined 
      ? ((email && String(email).trim()) ? String(email).trim().toLowerCase() : null)
      : existing.email;

    if (!cleanName) {
      await trx.rollback();
      return res.status(400).json({ error: "Student name cannot be empty" });
    }
    if (isNaN(cleanSem) || cleanSem < 1 || cleanSem > 8) {
      await trx.rollback();
      return res.status(400).json({ error: "Semester must be a valid number between 1 and 8" });
    }
    if (!cleanSection || !/^[A-H]$/.test(cleanSection)) {
      await trx.rollback();
      return res.status(400).json({ error: "Section must be a single letter between A and H" });
    }

    // Check if USN is being changed and ensure new USN is not a duplicate
    const usnChanged = cleanNewUsn !== cleanOldUsn;
    if (usnChanged) {
      const duplicateCheck = await trx('global_students')
        .where({ usn: cleanNewUsn, dept_id: effectiveDeptId })
        .first();
      if (duplicateCheck) {
        await trx.rollback();
        return res.status(409).json({ error: `Cannot change USN: Student with USN '${cleanNewUsn}' already exists in this department.` });
      }
    }

    // Active session rebinding logic:
    // If sem or section changed, check if an active session exists in the new target sem/section
    let sessionId = existing.session_id;
    let feedbackGiven = existing.feedback_given;

    const semOrSecChanged = cleanSem !== existing.sem || cleanSection !== existing.section;
    if (semOrSecChanged) {
      // If student hasn't already completed feedback, rebind to active session of new section
      if (existing.feedback_given !== 'done') {
        const activeSession = await trx('global_sessions')
          .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ? AND status = ?', [
            effectiveDeptId, cleanSem, cleanSection, 'active'
          ])
          .first();

        sessionId = activeSession ? activeSession.session_id : null;
        feedbackGiven = activeSession ? 'missing' : null;
      }
    }

    const updatePayload = {
      name: cleanName,
      sem: cleanSem,
      section: cleanSection,
      email: cleanEmail,
      session_id: sessionId,
      feedback_given: feedbackGiven
    };

    if (usnChanged) {
      updatePayload.usn = cleanNewUsn;
    }

    await trx('global_students')
      .where({ usn: cleanOldUsn, dept_id: effectiveDeptId })
      .update(updatePayload);

    // If USN changed, sync global_directory
    if (usnChanged) {
      await trx('global_directory')
        .where({ user_id: cleanOldUsn, role: 'student' })
        .update({ user_id: cleanNewUsn, dept_id: effectiveDeptId });
    }

    // Write audit log
    const changes = [];
    if (usnChanged) changes.push(`USN: ${cleanOldUsn} → ${cleanNewUsn}`);
    if (cleanName !== existing.name) changes.push(`Name: '${existing.name}' → '${cleanName}'`);
    if (cleanSem !== existing.sem) changes.push(`Sem: ${existing.sem} → ${cleanSem}`);
    if (cleanSection !== existing.section) changes.push(`Sec: ${existing.section} → ${cleanSection}`);
    if (cleanEmail !== existing.email) changes.push(`Email: '${existing.email || "none"}' → '${cleanEmail || "none"}'`);

    const logDesc = changes.length > 0 
      ? `Updated student ${cleanOldUsn} (${changes.join(', ')})`
      : `Updated student ${cleanOldUsn}`;

    await logActivity(req, effectiveDeptId, 'UPDATE', 'STUDENT', logDesc);

    await trx.commit();

    const updatedStudent = {
      usn: cleanNewUsn,
      dept_id: effectiveDeptId,
      name: cleanName,
      sem: cleanSem,
      section: cleanSection,
      email: cleanEmail,
      session_id: sessionId,
      feedback_given: feedbackGiven
    };

    res.json({
      success: true,
      message: "Student information updated successfully",
      student: updatedStudent
    });
  } catch (err) {
    await trx.rollback();
    console.error("Update Student Error:", err);
    res.status(500).json({ error: "Failed to update student information" });
  }
};

//=========================================================
// Student Semester Promotion Helpers & Endpoints
//=========================================================
function resolvePromotionDept(req) {
  if (req.session?.role === 'department' && req.session.dept_id) {
    return String(req.session.dept_id).trim().toUpperCase();
  }
  const raw = req.body?.dept_id || req.query?.dept_id || req.params?.dept_id;
  return raw ? String(raw).trim().toUpperCase() : null;
}

function normalizeSectionLetter(val) {
  return String(val || '').trim().toUpperCase();
}

function normalizeAndValidateMappings(rawMappings) {
  if (!Array.isArray(rawMappings) || rawMappings.length === 0) {
    return { error: "At least one semester promotion mapping is required." };
  }

  const seenFromSems = new Set();
  const normalized = [];

  for (const m of rawMappings) {
    const fromSem = parseInt(m?.from_sem, 10);
    if (isNaN(fromSem) || fromSem < 1 || fromSem > 8) {
      return { error: `Invalid source semester '${m?.from_sem}'. Must be 1–8.` };
    }
    if (seenFromSems.has(fromSem)) {
      return { error: `Duplicate mapping for Semester ${fromSem}.` };
    }
    seenFromSems.add(fromSem);

    const rawTo = String(m?.to_sem ?? '').trim().toLowerCase();
    let toSem;
    if (rawTo === 'graduated' || rawTo === 'alumni') {
      toSem = 'graduated';
    } else {
      toSem = parseInt(m?.to_sem, 10);
      if (isNaN(toSem) || toSem < 2 || toSem > 8) {
        return { error: `Invalid target semester '${m?.to_sem}'. Must be 2–8 or 'graduated'.` };
      }
      if (toSem === fromSem) {
        return { error: `Target semester cannot match source Semester ${fromSem}.` };
      }
    }

    const strategy = ['keep', 'override', 'map'].includes(m?.section_strategy)
      ? m.section_strategy
      : 'keep';

    let targetSection = null;
    if (strategy === 'override' && toSem !== 'graduated') {
      targetSection = normalizeSectionLetter(m?.target_section);
      if (!/^[A-H]$/.test(targetSection)) {
        return { error: `Target section for Sem ${fromSem} must be a single letter A–H.` };
      }
    }

    const sectionMap = {};
    if (strategy === 'map' && m?.section_map && typeof m.section_map === 'object') {
      for (const [srcSec, dstSec] of Object.entries(m.section_map)) {
        const cleanSrc = normalizeSectionLetter(srcSec);
        const cleanDst = normalizeSectionLetter(dstSec);
        if (!/^[A-H]$/.test(cleanDst)) {
          return { error: `Mapped section '${dstSec}' for Sec ${cleanSrc} must be A–H.` };
        }
        sectionMap[cleanSrc] = cleanDst;
      }
    }

    const sourceSections = Array.isArray(m?.source_sections) && m.source_sections.length > 0
      ? [...new Set(m.source_sections.map(normalizeSectionLetter).filter(Boolean))]
      : null;

    normalized.push({
      from_sem: fromSem,
      to_sem: toSem,
      source_sections: sourceSections,
      section_strategy: strategy,
      target_section: targetSection,
      section_map: sectionMap
    });
  }

  // Strictly sort descending (8 -> 1) so batch rollovers never collide or double-promote
  normalized.sort((a, b) => b.from_sem - a.from_sem);
  return { mappings: normalized };
}

function resolveStudentTargetSection(currentSection, mapping) {
  const cleanCur = normalizeSectionLetter(currentSection) || 'A';
  if (mapping.to_sem === 'graduated') return cleanCur;
  if (mapping.section_strategy === 'override' && mapping.target_section) {
    return mapping.target_section;
  }
  if (mapping.section_strategy === 'map' && mapping.section_map[cleanCur]) {
    return mapping.section_map[cleanCur];
  }
  return cleanCur;
}

async function computePromotionPlan(queryRunner, cleanDept, body) {
  const { mappings, error } = normalizeAndValidateMappings(body?.mappings);
  if (error) return { status: 400, error };

  const includeSet = Array.isArray(body?.include_usns) && body.include_usns.length > 0
    ? new Set(body.include_usns.map(u => String(u).trim().toUpperCase()).filter(Boolean))
    : null;
  const excludeSet = Array.isArray(body?.exclude_usns) && body.exclude_usns.length > 0
    ? new Set(body.exclude_usns.map(u => String(u).trim().toUpperCase()).filter(Boolean))
    : new Set();

  const fromSems = mappings.map(m => m.from_sem);
  const toNumericSems = [...new Set(mappings.map(m => m.to_sem).filter(v => typeof v === 'number'))];
  const relevantSems = [...new Set([...fromSems, ...toNumericSems])];

  const allDeptStudents = await queryRunner('global_students')
    .whereRaw('UPPER(dept_id) = ?', [cleanDept])
    .whereIn('sem', relevantSems)
    .where(function() {
      this.where('enrollment_status', 'active').orWhereNull('enrollment_status');
    })
    .select('usn', 'dept_id', 'name', 'sem', 'section', 'session_id', 'feedback_given', 'enrollment_status')
    .orderBy(['sem', 'section', 'usn']);

  const studentsBySem = new Map();
  for (const st of allDeptStudents) {
    const sSem = parseInt(st.sem, 10);
    if (!studentsBySem.has(sSem)) studentsBySem.set(sSem, []);
    studentsBySem.get(sSem).push(st);
  }

  const eligibleEntries = [];
  const excludedStudents = [];
  const sourceCohortKeys = new Set();

  for (const mapping of mappings) {
    const semRows = studentsBySem.get(mapping.from_sem) || [];
    for (const st of semRows) {
      const cleanUsn = String(st.usn).trim().toUpperCase();
      const curSec = normalizeSectionLetter(st.section);

      if (mapping.source_sections && !mapping.source_sections.includes(curSec)) {
        continue;
      }
      if (includeSet && !includeSet.has(cleanUsn)) {
        continue;
      }
      if (excludeSet.has(cleanUsn)) {
        excludedStudents.push({
          usn: cleanUsn,
          name: st.name,
          from_sem: mapping.from_sem,
          from_section: curSec
        });
        continue;
      }

      const nextSection = resolveStudentTargetSection(curSec, mapping);
      sourceCohortKeys.add(`${mapping.from_sem}|${curSec}`);
      eligibleEntries.push({
        student: st,
        usn: cleanUsn,
        from_sem: mapping.from_sem,
        from_section: curSec,
        to_sem: mapping.to_sem,
        to_section: nextSection,
        action: mapping.to_sem === 'graduated' ? 'graduate' : 'promote'
      });
    }
  }

  const promotedUsnSet = new Set(eligibleEntries.map(e => e.usn));

  // Detect destination semester collisions (active students in target sem who are NOT moving out in this batch)
  const targetCollisions = [];
  for (const targetSem of toNumericSems) {
    const targetRows = studentsBySem.get(targetSem) || [];
    const remainingCount = targetRows.filter(st => !promotedUsnSet.has(String(st.usn).trim().toUpperCase())).length;
    if (remainingCount > 0) {
      targetCollisions.push({ to_sem: targetSem, existing_count: remainingCount });
    }
  }

  // Check active or unarchived sessions in the source cohorts
  const deptSessions = sourceCohortKeys.size > 0
    ? await queryRunner('global_sessions')
        .whereRaw('UPPER(dept_id) = ?', [cleanDept])
        .whereIn('sem', fromSems)
        .where(function() {
          this.where('is_archived', 0).orWhereNull('is_archived');
        })
        .whereNot('status', 'archived')
        .select('session_id', 'sem', 'section', 'status', 'current_cycle')
    : [];

  const matchingUnarchivedSessions = deptSessions.filter(sess => {
    const key = `${parseInt(sess.sem, 10)}|${normalizeSectionLetter(sess.section)}`;
    return sourceCohortKeys.has(key);
  });

  const activeSessionBlockers = matchingUnarchivedSessions.filter(sess => sess.status === 'active');

  return {
    mappings,
    eligibleEntries,
    excludedStudents,
    targetCollisions,
    activeSessionBlockers,
    archivableSessions: matchingUnarchivedSessions
  };
}

//=========================================================
// Preview Student Semester Promotion (Dry-Run)
//=========================================================
const previewStudentPromotion = async (req, res) => {
  const cleanDept = resolvePromotionDept(req);
  if (!cleanDept) {
    return res.status(400).json({ error: "Department ID is required." });
  }

  try {
    const plan = await computePromotionPlan(db, cleanDept, req.body);
    if (plan.error) {
      return res.status(plan.status || 400).json({ error: plan.error });
    }

    const graduatingCount = plan.eligibleEntries.filter(e => e.action === 'graduate').length;

    return res.json({
      success: true,
      dept_id: cleanDept,
      eligible_count: plan.eligibleEntries.length,
      promoting_count: plan.eligibleEntries.length - graduatingCount,
      graduating_count: graduatingCount,
      excluded_count: plan.excludedStudents.length,
      active_session_blockers: plan.activeSessionBlockers,
      archivable_sessions_count: plan.archivableSessions.length,
      target_collisions: plan.targetCollisions,
      students_preview: plan.eligibleEntries.map(e => ({
        usn: e.usn,
        name: e.student.name,
        from_sem: e.from_sem,
        from_section: e.from_section,
        to_sem: e.to_sem,
        to_section: e.to_section,
        action: e.action,
        feedback_given: e.student.feedback_given || null
      }))
    });
  } catch (err) {
    console.error("Preview Promotion Error:", err);
    return res.status(500).json({ error: "Failed to generate promotion preview." });
  }
};

//=========================================================
// Execute Student Semester Promotion
//=========================================================
const promoteStudents = async (req, res) => {
  const cleanDept = resolvePromotionDept(req);
  if (!cleanDept) {
    return res.status(400).json({ error: "Department ID is required." });
  }

  const autoArchiveSessions = Boolean(req.body?.auto_archive_sessions);
  const allowTargetMerge = Boolean(req.body?.allow_target_merge);
  const requestedMode = ['single', 'selected', 'batch', 'graduate'].includes(req.body?.mode)
    ? req.body.mode
    : null;

  const trx = await db.transaction();
  try {
    const plan = await computePromotionPlan(trx, cleanDept, req.body);
    if (plan.error) {
      await trx.rollback();
      return res.status(plan.status || 400).json({ error: plan.error });
    }

    if (plan.eligibleEntries.length === 0) {
      await trx.rollback();
      return res.status(400).json({ error: "No eligible active students matched this promotion criteria." });
    }

    if (plan.activeSessionBlockers.length > 0 && !autoArchiveSessions) {
      await trx.rollback();
      const blockerIds = plan.activeSessionBlockers.map(s => `${s.session_id} (Sem ${s.sem} Sec ${s.section})`).join(', ');
      return res.status(409).json({
        error: `Cannot promote while active feedback sessions exist: ${blockerIds}. Set them Inactive/Archived or enable Auto-Archive.`,
        code: 'ACTIVE_SESSION_BLOCKER',
        blockers: plan.activeSessionBlockers
      });
    }

    if (plan.targetCollisions.length > 0 && !allowTargetMerge) {
      await trx.rollback();
      const collisionMsg = plan.targetCollisions
        .map(c => `Sem ${c.to_sem} already has ${c.existing_count} student(s)`)
        .join(', ');
      return res.status(409).json({
        error: `Target semester collision: ${collisionMsg}. Promote higher semesters first or confirm merge.`,
        code: 'TARGET_COLLISION',
        target_collisions: plan.targetCollisions
      });
    }

    // Optional Safe Soft-Archive for source cohort sessions (never deletes ratings/scorecards)
    let archivedSessionCount = 0;
    const archivedSessionPayloads = [];
    if (autoArchiveSessions && plan.archivableSessions.length > 0) {
      const sessIds = plan.archivableSessions.map(s => s.session_id);
      await trx('global_sessions')
        .whereRaw('UPPER(dept_id) = ?', [cleanDept])
        .whereIn('session_id', sessIds)
        .update({
          is_archived: 1,
          status: 'archived',
          archived_at: db.fn.now()
        });
      archivedSessionCount = sessIds.length;
      for (const s of plan.archivableSessions) {
        archivedSessionPayloads.push({
          session_id: s.session_id,
          dept_id: cleanDept,
          sem: s.sem,
          section: s.section,
          status: 'archived'
        });
      }
    }

    // Pre-fetch any existing active sessions in destination semesters so promoted students bind cleanly
    const toNumericSems = [...new Set(plan.eligibleEntries.map(e => e.to_sem).filter(v => typeof v === 'number'))];
    const targetActiveSessionMap = new Map();
    if (toNumericSems.length > 0) {
      const destActiveSessions = await trx('global_sessions')
        .whereRaw('UPPER(dept_id) = ?', [cleanDept])
        .whereIn('sem', toNumericSems)
        .andWhere({ status: 'active' })
        .where(function() {
          this.where('is_archived', 0).orWhereNull('is_archived');
        })
        .select('session_id', 'sem', 'section', 'current_cycle');

      for (const sess of destActiveSessions) {
        const key = `${parseInt(sess.sem, 10)}|${normalizeSectionLetter(sess.section)}`;
        targetActiveSessionMap.set(key, sess);
      }
    }

    // Apply updates in descending from_sem order (plan.mappings is already sorted descending)
    const snapshot = [];
    const trackingInserts = [];

    for (const mapping of plan.mappings) {
      const cohortEntries = plan.eligibleEntries.filter(e => e.from_sem === mapping.from_sem);
      if (cohortEntries.length === 0) continue;

      if (mapping.to_sem === 'graduated') {
        for (const e of cohortEntries) {
          snapshot.push({
            usn: e.usn,
            prev_sem: e.from_sem,
            prev_section: e.from_section,
            prev_session_id: e.student.session_id || null,
            prev_feedback_given: e.student.feedback_given || null,
            prev_enrollment_status: e.student.enrollment_status || 'active',
            new_sem: e.from_sem,
            new_section: e.from_section,
            new_enrollment_status: 'graduated'
          });
        }
        const usns = cohortEntries.map(e => e.usn);
        for (let i = 0; i < usns.length; i += 200) {
          await trx('global_students')
            .whereRaw('UPPER(dept_id) = ?', [cleanDept])
            .whereIn('usn', usns.slice(i, i + 200))
            .update({
              enrollment_status: 'graduated',
              graduated_at: db.fn.now(),
              session_id: null,
              feedback_given: null
            });
        }
      } else {
        // Group updates inside this cohort by (to_section, targetSessionId) for batched SQL updates
        const buckets = new Map();
        for (const e of cohortEntries) {
          const destKey = `${e.to_sem}|${e.to_section}`;
          const activeDestSess = targetActiveSessionMap.get(destKey) || null;
          const bucketKey = `${e.to_section}|${activeDestSess ? activeDestSess.session_id : ''}`;
          if (!buckets.has(bucketKey)) {
            buckets.set(bucketKey, {
              to_section: e.to_section,
              activeDestSess,
              usns: []
            });
          }
          buckets.get(bucketKey).usns.push(e.usn);

          if (activeDestSess) {
            trackingInserts.push({
              session_id: activeDestSess.session_id,
              dept_id: cleanDept,
              student_usn: e.usn,
              cycle_number: activeDestSess.current_cycle || 1,
              status: 'missing'
            });
          }

          snapshot.push({
            usn: e.usn,
            prev_sem: e.from_sem,
            prev_section: e.from_section,
            prev_session_id: e.student.session_id || null,
            prev_feedback_given: e.student.feedback_given || null,
            prev_enrollment_status: e.student.enrollment_status || 'active',
            new_sem: e.to_sem,
            new_section: e.to_section,
            new_enrollment_status: 'active'
          });
        }

        for (const bucket of buckets.values()) {
          const newSessId = bucket.activeDestSess ? bucket.activeDestSess.session_id : null;
          const newFeedbackGiven = bucket.activeDestSess ? 'missing' : null;
          for (let i = 0; i < bucket.usns.length; i += 200) {
            await trx('global_students')
              .whereRaw('UPPER(dept_id) = ?', [cleanDept])
              .whereIn('usn', bucket.usns.slice(i, i + 200))
              .update({
                sem: mapping.to_sem,
                section: bucket.to_section,
                enrollment_status: 'active',
                graduated_at: null,
                session_id: newSessId,
                feedback_given: newFeedbackGiven
              });
          }
        }
      }
    }

    if (trackingInserts.length > 0) {
      for (let i = 0; i < trackingInserts.length; i += 200) {
        await trx('global_student_cycle_tracking')
          .insert(trackingInserts.slice(i, i + 200))
          .onConflict(['session_id', 'student_usn', 'cycle_number'])
          .ignore();
      }
    }

    const activeTransitions = plan.mappings
      .filter(m => plan.eligibleEntries.some(e => e.from_sem === m.from_sem))
      .map(m => m.to_sem === 'graduated' ? `Sem ${m.from_sem}→Graduated` : `Sem ${m.from_sem}→${m.to_sem}`);

    const summaryLabel = `${activeTransitions.join(', ')} (${snapshot.length} students)`;
    const mode = requestedMode || (plan.mappings.length > 1 ? 'batch' : (plan.mappings[0].to_sem === 'graduated' ? 'graduate' : 'single'));
    const promotedBy = req.session?.username || req.session?.dept_id || req.session?.role || 'department';

    const insertRes = await trx('global_student_promotions').insert({
      dept_id: cleanDept,
      mode,
      summary_label: summaryLabel.slice(0, 255),
      student_count: snapshot.length,
      promoted_by: String(promotedBy).slice(0, 100),
      snapshot_payload: JSON.stringify(snapshot)
    });

    await trx.commit();

    cacheService.delPattern('sessions:*');
    if (archivedSessionCount > 0) {
      cacheService.delPattern('questions:session:*');
      const io = req.app?.get('io');
      if (io) {
        for (const payload of archivedSessionPayloads) {
          io.emit('SESSION_STATUS_CHANGED', payload);
        }
      }
    }

    Promise.resolve(
      logActivity(
        req,
        cleanDept,
        'PROMOTE',
        'STUDENT',
        `Promoted ${snapshot.length} students [${activeTransitions.join(', ')}]${archivedSessionCount > 0 ? ` and auto-archived ${archivedSessionCount} session(s)` : ''}`
      )
    ).catch(err => console.error('Async promoteStudents logActivity error:', err.message));

    return res.json({
      success: true,
      promotion_id: Array.isArray(insertRes) ? insertRes[0] : insertRes,
      summary_label: summaryLabel,
      promoted_count: snapshot.length,
      excluded_count: plan.excludedStudents.length,
      archived_sessions_count: archivedSessionCount,
      message: `Successfully promoted ${snapshot.length} student(s).`
    });
  } catch (err) {
    await trx.rollback();
    console.error("Promote Students Error:", err);
    return res.status(500).json({ error: "Failed to execute student promotion." });
  }
};

//=========================================================
// Get Student Promotion History
//=========================================================
const getPromotionHistory = async (req, res) => {
  const cleanDept = resolvePromotionDept(req);
  if (!cleanDept) {
    return res.status(400).json({ error: "Department ID is required." });
  }

  try {
    const rows = await db('global_student_promotions')
      .whereRaw('UPPER(dept_id) = ?', [cleanDept])
      .select('promotion_id', 'dept_id', 'mode', 'summary_label', 'student_count', 'promoted_by', 'reverted_at', 'created_at')
      .orderBy('created_at', 'desc')
      .orderBy('promotion_id', 'desc')
      .limit(30);

    return res.json(rows);
  } catch (err) {
    console.error("Get Promotion History Error:", err);
    return res.status(500).json({ error: "Failed to load promotion history." });
  }
};

//=========================================================
// Revert (Undo) a Student Promotion Batch
//=========================================================
const revertPromotion = async (req, res) => {
  const promotionId = parseInt(req.params.promotion_id, 10);
  if (isNaN(promotionId)) {
    return res.status(400).json({ error: "Invalid promotion ID." });
  }

  const sessionDept = req.session?.role === 'department' ? String(req.session.dept_id || '').trim().toUpperCase() : null;

  const trx = await db.transaction();
  try {
    const query = trx('global_student_promotions').where({ promotion_id: promotionId });
    if (sessionDept) query.whereRaw('UPPER(dept_id) = ?', [sessionDept]);
    const promo = await query.first();

    if (!promo) {
      await trx.rollback();
      return res.status(404).json({ error: "Promotion record not found." });
    }
    if (promo.reverted_at) {
      await trx.rollback();
      return res.status(400).json({ error: "This promotion batch has already been reverted." });
    }

    const cleanDept = String(promo.dept_id).trim().toUpperCase();
    const snapshot = JSON.parse(promo.snapshot_payload || '[]');
    if (!Array.isArray(snapshot) || snapshot.length === 0) {
      await trx.rollback();
      return res.status(400).json({ error: "Promotion snapshot is empty and cannot be reverted." });
    }

    const usns = snapshot.map(item => String(item.usn).trim().toUpperCase());
    const currentStudents = await trx('global_students')
      .whereRaw('UPPER(dept_id) = ?', [cleanDept])
      .whereIn('usn', usns)
      .select('usn', 'sem', 'section', 'session_id', 'feedback_given', 'enrollment_status');

    const currentMap = new Map(currentStudents.map(st => [String(st.usn).trim().toUpperCase(), st]));

    // Guard 1: Check if a newer promotion already altered these students
    for (const snap of snapshot) {
      const cur = currentMap.get(snap.usn);
      if (!cur) continue;
      const curStatus = cur.enrollment_status || 'active';
      const curSec = normalizeSectionLetter(cur.section);
      if (
        parseInt(cur.sem, 10) !== parseInt(snap.new_sem, 10) ||
        curSec !== normalizeSectionLetter(snap.new_section) ||
        curStatus !== (snap.new_enrollment_status || 'active')
      ) {
        await trx.rollback();
        return res.status(409).json({
          error: "Cannot undo: one or more students were modified after this promotion. Undo the most recent promotion first."
        });
      }
      if (cur.session_id && cur.session_id !== snap.prev_session_id && cur.feedback_given === 'done') {
        await trx.rollback();
        return res.status(409).json({
          error: "Cannot undo: one or more promoted students have already submitted feedback in the new semester."
        });
      }
    }

    // Guard 2: Check post-promotion submissions in global_student_cycle_submissions
    const postPromoSubmissions = await trx('global_student_cycle_submissions')
      .whereRaw('UPPER(dept_id) = ?', [cleanDept])
      .whereIn('student_usn', usns)
      .where('submitted_at', '>=', promo.created_at)
      .first();

    if (postPromoSubmissions) {
      await trx.rollback();
      return res.status(409).json({
        error: "Cannot undo: new student feedback submissions were recorded after this promotion."
      });
    }

    for (const snap of snapshot) {
      await trx('global_students')
        .where({ usn: snap.usn, dept_id: promo.dept_id })
        .update({
          sem: snap.prev_sem,
          section: snap.prev_section,
          session_id: snap.prev_session_id || null,
          feedback_given: snap.prev_feedback_given || null,
          enrollment_status: snap.prev_enrollment_status || 'active',
          graduated_at: snap.prev_enrollment_status === 'graduated' ? db.fn.now() : null
        });
    }

    await trx('global_student_promotions')
      .where({ promotion_id: promotionId })
      .update({ reverted_at: db.fn.now() });

    await trx.commit();
    cacheService.delPattern('sessions:*');

    Promise.resolve(
      logActivity(req, cleanDept, 'REVERT', 'STUDENT', `Reverted promotion #${promotionId}: ${promo.summary_label}`)
    ).catch(err => console.error('Async revertPromotion logActivity error:', err.message));

    return res.json({
      success: true,
      reverted_count: snapshot.length,
      message: `Successfully reverted ${snapshot.length} student(s) back to their previous semester.`
    });
  } catch (err) {
    await trx.rollback();
    console.error("Revert Promotion Error:", err);
    return res.status(500).json({ error: "Failed to revert promotion." });
  }
};

module.exports = {
  getStudents,
  uploadStudents,
  updateStudent,
  deleteStudent,
  bulkDeleteStudents,
  previewStudentPromotion,
  promoteStudents,
  getPromotionHistory,
  revertPromotion
};
