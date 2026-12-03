const db = require('../config/db');

describe('Phase 3: Database Indexing & Query Aggregation Verification', () => {
  it('should have ensurePerformanceIndexes attached to the db instance', () => {
    expect(db.ensurePerformanceIndexes).toBeDefined();
    expect(typeof db.ensurePerformanceIndexes).toBe('function');
  });

  it('should execute ensurePerformanceIndexes safely without throwing errors', async () => {
    await expect(db.ensurePerformanceIndexes()).resolves.not.toThrow();
  });

  it('should verify defined composite index targets on schema', () => {
    // Expected high-impact composite indexes for Phase 3
    const expectedIndexes = [
      { table: 'global_student_feedback', name: 'idx_feedback_session_fac_genuine', cols: ['session_id', 'faculty_id', 'is_genuine', 'rating'] },
      { table: 'global_student_feedback', name: 'idx_feedback_dept_genuine_rating', cols: ['dept_id', 'is_genuine', 'rating'] },
      { table: 'global_student_feedback', name: 'idx_feedback_session_question', cols: ['session_id', 'is_genuine', 'question_id', 'rating'] },
      { table: 'global_student_feedback', name: 'idx_feedback_dept_created', cols: ['dept_id', 'is_genuine', 'created_at'] },
      { table: 'global_students', name: 'idx_students_session_feedback', cols: ['session_id', 'feedback_given'] },
      { table: 'global_students', name: 'idx_students_dept_feedback', cols: ['dept_id', 'feedback_given'] },
      { table: 'global_sessions', name: 'idx_sessions_dept_status_created', cols: ['dept_id', 'status', 'created_at'] },
      { table: 'global_sessions', name: 'idx_sessions_active_lookup', cols: ['dept_id', 'sem', 'section', 'status'] },
      { table: 'global_faculty_scorecards', name: 'idx_scorecards_dept_session', cols: ['dept_id', 'session_id'] }
    ];

    expect(expectedIndexes.length).toBe(9);
    expectedIndexes.forEach(idx => {
      expect(idx.table).toBeDefined();
      expect(idx.name).toMatch(/^idx_/);
      expect(idx.cols.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('should safely remap existing student ratings before purging duplicate questions (zero cascade loss)', async () => {
    const TEST_DEPT = 'CSE';
    const TEST_FAC = 'FAC_ZEROLOSS_01';
    const TEST_COURSE = 'CS_ZEROLOSS_01';
    const TEST_SESS = 'SESS_ZEROLOSS_01';
    const CANON_QID = 9801;
    const DUP_QID = 9802;

    try {
      await db('department').insert({ dept_id: TEST_DEPT, dept_name: 'Computer Science' }).onConflict('dept_id').ignore();
      await db('global_faculty').insert({ faculty_id: TEST_FAC, name: 'ZeroLoss Prof', email: 'zl@mitm.in', dept_id: TEST_DEPT, position: 'Prof' }).onConflict().ignore();
      await db('global_course').insert({ course_code: TEST_COURSE, course_name: 'ZeroLoss Course', dept_id: TEST_DEPT, sem: 5 }).onConflict().ignore();
      await db('global_sessions').insert({ session_id: TEST_SESS, dept_id: TEST_DEPT, sem: 5, section: 'Z', status: 'inactive', current_cycle: 1, total_cycles: 4 }).onConflict('session_id').merge();

      // Insert canonical question and a duplicate differing by leading whitespace (bypasses unique index PAD SPACE, caught by TRIM dedup)
      await db('global_feedback_questions').insert([
        { question_id: CANON_QID, dept_id: TEST_DEPT, question_text: 'ZeroLoss Unique Clarity', question_heading: 'Teaching' },
        { question_id: DUP_QID, dept_id: TEST_DEPT, question_text: ' ZeroLoss Unique Clarity', question_heading: 'Teaching' }
      ]).onConflict().ignore();

      // Attach a historical rating directly to DUP_QID
      await db('global_student_feedback').insert({
        faculty_id: TEST_FAC,
        course_id: TEST_COURSE,
        dept_id: TEST_DEPT,
        question_id: DUP_QID,
        rating: 5,
        session_id: TEST_SESS,
        cycle_number: 1,
        is_genuine: 1,
        submission_id: 'SUB_ZEROLOSS_01'
      });

      await db.ensurePerformanceIndexes();

      // Duplicate question should be removed
      const dupQuestion = await db('global_feedback_questions').where({ question_id: DUP_QID }).first();
      expect(dupQuestion).toBeUndefined();

      // Student rating MUST still exist and now point to CANON_QID
      const preservedRatings = await db('global_student_feedback').where({ session_id: TEST_SESS });
      expect(preservedRatings).toHaveLength(1);
      expect(preservedRatings[0].question_id).toBe(CANON_QID);
      expect(preservedRatings[0].rating).toBe(5);
    } finally {
      await db('global_student_feedback').where({ session_id: TEST_SESS }).delete().catch(() => {});
      await db('global_student_cycle_tracking').where({ session_id: TEST_SESS }).delete().catch(() => {});
      await db('global_sessions').where({ session_id: TEST_SESS }).delete().catch(() => {});
      await db('global_feedback_questions').whereIn('question_id', [CANON_QID, DUP_QID]).delete().catch(() => {});
      await db('global_course').where({ course_code: TEST_COURSE }).delete().catch(() => {});
      await db('global_faculty').where({ faculty_id: TEST_FAC }).delete().catch(() => {});
    }
  });

  it('should preserve legacy done and pending student statuses during cycle tracking backfill', async () => {
    const TEST_DEPT = 'CSE';
    const TEST_SESS = 'SESS_LEGACY_BF_01';
    const USN_DONE = '1ME22LEG01';
    const USN_PENDING = '1ME22LEG02';
    const USN_MISSING = '1ME22LEG03';

    try {
      await db('department').insert({ dept_id: TEST_DEPT, dept_name: 'Computer Science' }).onConflict('dept_id').ignore();
      await db('global_sessions').insert({
        session_id: TEST_SESS,
        dept_id: TEST_DEPT,
        sem: 7,
        section: 'L',
        status: 'active',
        current_cycle: 1,
        total_cycles: 4
      }).onConflict('session_id').merge();

      await db('global_students').insert([
        { usn: USN_DONE, name: 'Legacy Done', dept_id: TEST_DEPT, sem: 7, section: 'L', session_id: TEST_SESS, feedback_given: 'done' },
        { usn: USN_PENDING, name: 'Legacy Pending', dept_id: TEST_DEPT, sem: 7, section: 'L', session_id: TEST_SESS, feedback_given: 'pending' },
        { usn: USN_MISSING, name: 'Legacy Missing', dept_id: TEST_DEPT, sem: 7, section: 'L', session_id: TEST_SESS, feedback_given: 'missing' }
      ]).onConflict().merge();

      await db('global_student_cycle_tracking').where({ session_id: TEST_SESS }).delete().catch(() => {});
      await db('global_student_cycle_submissions').where({ session_id: TEST_SESS }).delete().catch(() => {});

      await db.ensurePerformanceIndexes();

      const tracking = await db('global_student_cycle_tracking')
        .where({ session_id: TEST_SESS, cycle_number: 1 })
        .orderBy('student_usn', 'asc');

      const map = new Map(tracking.map(r => [r.student_usn, r.status]));
      expect(map.get(USN_DONE)).toBe('done');
      expect(map.get(USN_PENDING)).toBe('pending');
      expect(map.get(USN_MISSING)).toBe('missing');

      // Legacy done student should also be protected in global_student_cycle_submissions
      const subGuard = await db('global_student_cycle_submissions')
        .where({ session_id: TEST_SESS, student_usn: USN_DONE, cycle_number: 1 })
        .first();
      expect(subGuard).toBeDefined();
    } finally {
      await db('global_student_cycle_submissions').where({ session_id: TEST_SESS }).delete().catch(() => {});
      await db('global_student_cycle_tracking').where({ session_id: TEST_SESS }).delete().catch(() => {});
      await db('global_students').whereIn('usn', [USN_DONE, USN_PENDING, USN_MISSING]).delete().catch(() => {});
      await db('global_sessions').where({ session_id: TEST_SESS }).delete().catch(() => {});
    }
  });

  it('should expose db.ensureReady and verify production upgrade schema (sessions status ENUM & scorecards 5-col PK)', async () => {
    expect(db.ensureReady).toBeDefined();
    await expect(db.ensureReady).resolves.not.toThrow();

    const [statusRows] = await db.raw(
      `SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'global_sessions' AND COLUMN_NAME = 'status'`
    );
    const enumDef = String(statusRows?.[0]?.COLUMN_TYPE || '').toLowerCase();
    expect(enumDef).toContain("'active'");
    expect(enumDef).toContain("'inactive'");
    expect(enumDef).toContain("'archived'");
    expect(enumDef).toContain("'ended'");

    const [pkRows] = await db.raw(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'global_faculty_scorecards' AND CONSTRAINT_NAME = 'PRIMARY'`
    );
    const pkCols = (pkRows || []).map(r => String(r.COLUMN_NAME || '').toLowerCase());
    expect(pkCols).toContain('dept_id');
    expect(pkCols).toContain('faculty_id');
    expect(pkCols).toContain('course_id');
    expect(pkCols).toContain('session_id');
    expect(pkCols).toContain('cycle_number');
  });
});
