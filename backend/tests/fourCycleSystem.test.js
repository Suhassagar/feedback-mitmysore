const db = require('../config/db');
const { createSession, advanceSessionCycle, revertSessionCycle, getCycleRollbackPreview, getSessionReportData } = require('../controllers/sessionController');
const { getFacultyCycleTrends, getFacultyAnalytics } = require('../controllers/analyticsController');
const { submitFeedback } = require('../controllers/feedbackController');
const submissionQueue = require('../services/submissionQueue');

describe('4-Cycle Feedback & Evaluation System', () => {
  const TEST_SESSION_ID = 'SESS_CYCLE_TEST_01';
  const TEST_3CYCLE_ID = 'SESS_3CYCLE_01';
  const TEST_DEPT = 'CSE';
  const TEST_FACULTY_ID = 'FAC_CYCLE_01';
  const TEST_COURSE_ID = 'CS501';
  const TEST_USN = '1ME22CS001';

  beforeAll(async () => {
    // Initial cleanup of test records
    await db('global_student_cycle_tracking').whereIn('session_id', [TEST_SESSION_ID, TEST_3CYCLE_ID]).delete().catch(() => {});
    await db('global_student_cycle_submissions').whereIn('session_id', [TEST_SESSION_ID, TEST_3CYCLE_ID]).delete().catch(() => {});
    await db('global_sessions').where({ session_id: TEST_3CYCLE_ID }).delete().catch(() => {});

    // 1. Department
    await db('department').insert({ dept_id: TEST_DEPT, dept_name: 'Computer Science' }).onConflict('dept_id').ignore();

    // 2. Faculty
    await db('global_faculty')
      .insert({
        faculty_id: TEST_FACULTY_ID,
        name: 'Dr. Alan Turing',
        email: 'turing@mitmysore.in',
        dept_id: TEST_DEPT,
        position: 'Professor'
      })
      .onConflict('faculty_id')
      .merge();

    // 3. Course
    await db('global_course')
      .insert({
        course_code: TEST_COURSE_ID,
        course_name: 'Theory of Computation',
        dept_id: TEST_DEPT,
        sem: 5
      })
      .onConflict('course_code')
      .ignore();

    // 4. Questions
    await db('global_feedback_questions')
      .insert([
        { question_id: 991, dept_id: TEST_DEPT, question_heading: 'Instruction Quality', question_text: 'Clarity of concepts and syllabus pace' },
        { question_id: 992, dept_id: TEST_DEPT, question_heading: 'Practical Application', question_text: 'Use of lab demonstrations and real-world examples' }
      ])
      .onConflict(['dept_id', 'question_id'])
      .ignore();

    // 5. Faculty assignment
    await db('global_assign')
      .insert({
        faculty_id: TEST_FACULTY_ID,
        course_code: TEST_COURSE_ID,
        dept_id: TEST_DEPT,
        sem: 5,
        section: 'A'
      })
      .onConflict(['faculty_id', 'course_code', 'dept_id', 'sem', 'section'])
      .ignore();

    // 6. Registered Student
    await db('global_students')
      .insert({
        usn: TEST_USN,
        name: 'Test Student',
        dept_id: TEST_DEPT,
        sem: 5,
        section: 'A',
        feedback_given: 'pending',
        session_id: TEST_SESSION_ID
      })
      .onConflict(['usn', 'dept_id'])
      .merge();

    // 7. Initial Session in Cycle 1
    await db('global_sessions')
      .insert({
        session_id: TEST_SESSION_ID,
        dept_id: TEST_DEPT,
        sem: 5,
        section: 'A',
        status: 'active',
        current_cycle: 1,
        total_cycles: 4
      })
      .onConflict('session_id')
      .merge();
  });

  afterAll(async () => {
    // Cleanup
    await db('global_student_cycle_tracking').whereIn('session_id', [TEST_SESSION_ID, TEST_3CYCLE_ID]).delete().catch(() => {});
    await db('global_student_cycle_submissions').whereIn('session_id', [TEST_SESSION_ID, TEST_3CYCLE_ID]).delete().catch(() => {});
    await db('global_student_feedback').whereIn('session_id', [TEST_SESSION_ID, TEST_3CYCLE_ID]).delete().catch(() => {});
    await db('global_faculty_scorecards').whereIn('session_id', [TEST_SESSION_ID, TEST_3CYCLE_ID]).delete().catch(() => {});
    await db('global_students').where({ usn: TEST_USN }).delete().catch(() => {});
    await db('global_sessions').whereIn('session_id', [TEST_SESSION_ID, TEST_3CYCLE_ID]).delete().catch(() => {});
    await db('global_assign').where({ faculty_id: TEST_FACULTY_ID }).delete().catch(() => {});
    await db('global_course').where({ course_code: TEST_COURSE_ID }).delete().catch(() => {});
    await db('global_feedback_questions').whereIn('question_id', [991, 992]).delete().catch(() => {});
    await db('global_faculty').where({ faculty_id: TEST_FACULTY_ID }).delete().catch(() => {});
  });

  const createMockRes = () => {
    const res = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        this.body = data;
        return this;
      },
      clearCookie() {
        return this;
      }
    };
    return res;
  };

  it('1. Initial Session starts in Cycle 1 with 4 total cycles', async () => {
    const session = await db('global_sessions').where({ session_id: TEST_SESSION_ID }).first();
    expect(session.current_cycle).toBe(1);
    expect(session.total_cycles).toBe(4);
    expect(session.cycle_1_ended_at).toBeNull();
  });

  it('2. Student submits feedback for Cycle 1 and queue isolates ratings to cycle 1', async () => {
    const req = {
      session: {
        role: 'student',
        usn: TEST_USN,
        dept_id: TEST_DEPT,
        session_id: TEST_SESSION_ID,
        feedback_start_time: Date.now() - 600000
      },
      body: {
        session_id: TEST_SESSION_ID,
        idempotency_key: `IDEM_C1_${Date.now()}`,
        submission_attempt: 1,
        facultyList: [
          {
            faculty_id: TEST_FACULTY_ID,
            course_id: TEST_COURSE_ID,
            feedback: { 991: 4, 992: 5 }
          }
        ]
      },
      app: { get: () => null }
    };
    const res = createMockRes();

    await submitFeedback(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.cycle_number).toBe(1);

    // Drain queue to commit to database
    await submissionQueue.drain();

    // Verify submission audit row recorded for cycle 1
    const auditRow = await db('global_student_cycle_submissions')
      .where({ session_id: TEST_SESSION_ID, student_usn: TEST_USN, cycle_number: 1 })
      .first();
    expect(auditRow).toBeDefined();
    expect(auditRow.cycle_number).toBe(1);

    // Verify scorecard isolated to cycle 1
    const scorecardC1 = await db('global_faculty_scorecards')
      .where({ session_id: TEST_SESSION_ID, faculty_id: TEST_FACULTY_ID, cycle_number: 1 })
      .first();
    expect(scorecardC1).toBeDefined();
    expect(scorecardC1.cycle_number).toBe(1);
    expect(Number(scorecardC1.total_score_sum)).toBe(9); // 4 + 5
    expect(Number(scorecardC1.ratings_count)).toBe(2);
  });

  it('3. Duplicate submission prevention: Rejects second submission for same cycle (HTTP 409)', async () => {
    const req = {
      session: {
        role: 'student',
        usn: TEST_USN,
        dept_id: TEST_DEPT,
        session_id: TEST_SESSION_ID,
        feedback_start_time: Date.now() - 600000
      },
      body: {
        session_id: TEST_SESSION_ID,
        idempotency_key: `IDEM_DUP_${Date.now()}`,
        submission_attempt: 1,
        facultyList: [
          {
            faculty_id: TEST_FACULTY_ID,
            course_id: TEST_COURSE_ID,
            feedback: { 991: 4, 992: 5 }
          }
        ]
      },
      app: { get: () => null }
    };
    const res = createMockRes();

    await submitFeedback(req, res);
    expect(res.statusCode).toBe(409);
    expect(res.body.error).toBe('CYCLE_ALREADY_SUBMITTED');
  });

  it('4. Coordinator advances session from Cycle 1 to Cycle 2 (stamps ended_at, resets eligibility)', async () => {
    const req = {
      params: { session_id: TEST_SESSION_ID },
      session: { role: 'department', dept_id: TEST_DEPT },
      app: { get: () => null }
    };
    const res = createMockRes();

    await advanceSessionCycle(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.current_cycle).toBe(2);

    const updatedSession = await db('global_sessions').where({ session_id: TEST_SESSION_ID }).first();
    expect(updatedSession.current_cycle).toBe(2);
    expect(updatedSession.cycle_1_ended_at).not.toBeNull();

    // Student reset to missing for the new cycle (Cycle 1 preserved, not prematurely pending)
    const student = await db('global_students').where({ usn: TEST_USN }).first();
    expect(student.feedback_given).toBe('missing');

    // Cycle tracking for Cycle 2 initialized as missing
    const cycle2Track = await db('global_student_cycle_tracking')
      .where({ session_id: TEST_SESSION_ID, student_usn: TEST_USN, cycle_number: 2 })
      .first();
    expect(cycle2Track).toBeDefined();
    expect(cycle2Track.status).toBe('missing');

    // Cycle 1 tracking remains frozen as 'done'
    const cycle1Track = await db('global_student_cycle_tracking')
      .where({ session_id: TEST_SESSION_ID, student_usn: TEST_USN, cycle_number: 1 })
      .first();
    expect(cycle1Track.status).toBe('done');
  });

  it('5. Student can now submit for Cycle 2 and ratings are isolated from Cycle 1', async () => {
    const req = {
      session: {
        role: 'student',
        usn: TEST_USN,
        dept_id: TEST_DEPT,
        session_id: TEST_SESSION_ID,
        feedback_start_time: Date.now() - 600000
      },
      body: {
        session_id: TEST_SESSION_ID,
        idempotency_key: `IDEM_C2_${Date.now()}`,
        submission_attempt: 2,
        justification_remark: 'Consistently exceptional teaching quality throughout the semester',
        facultyList: [
          {
            faculty_id: TEST_FACULTY_ID,
            course_id: TEST_COURSE_ID,
            feedback: { 991: 5, 992: 5 } // improved rating in Cycle 2
          }
        ]
      },
      app: { get: () => null }
    };
    const res = createMockRes();

    await submitFeedback(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.cycle_number).toBe(2);

    await submissionQueue.drain();

    // Verify scorecard isolated to cycle 2
    const scorecardC2 = await db('global_faculty_scorecards')
      .where({ session_id: TEST_SESSION_ID, faculty_id: TEST_FACULTY_ID, cycle_number: 2 })
      .first();
    expect(scorecardC2).toBeDefined();
    expect(scorecardC2.cycle_number).toBe(2);
    expect(Number(scorecardC2.total_score_sum)).toBe(10); // 5 + 5

    // Verify Cycle 1 scorecard was NOT overwritten or corrupted
    const scorecardC1 = await db('global_faculty_scorecards')
      .where({ session_id: TEST_SESSION_ID, faculty_id: TEST_FACULTY_ID, cycle_number: 1 })
      .first();
    expect(scorecardC1).toBeDefined();
    expect(Number(scorecardC1.total_score_sum)).toBe(9);
  });

  it('6. Cycle Trends API returns longitudinal progression and delta for faculty', async () => {
    const req = {
      params: { faculty_id: TEST_FACULTY_ID },
      query: { course_id: TEST_COURSE_ID, sem: 5, section: 'A' },
      session: { role: 'department', dept_id: TEST_DEPT }
    };
    const res = createMockRes();

    await getFacultyCycleTrends(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.cycles).toHaveLength(4);

    const c1 = res.body.cycles.find(c => c.cycle === 1);
    const c2 = res.body.cycles.find(c => c.cycle === 2);
    expect(c1.has_data).toBe(true);
    expect(c1.avg_rating).toBe(4.5); // 9 / 2
    expect(c2.has_data).toBe(true);
    expect(c2.avg_rating).toBe(5.0); // 10 / 2

    // Check Question 991 progression
    const q991 = res.body.questions.find(q => q.question_id === 991);
    expect(q991).toBeDefined();
    expect(q991.c1_avg).toBe('4.00');
    expect(q991.c2_avg).toBe('5.00');
    expect(q991.delta).toBe(1.0); // Improved from 4.0 to 5.0 (+1.0)
  });

  it('7. Session Report Data API supports both isolated cycle export and consolidated 4-cycle export', async () => {
    // 7a. Isolated Cycle 1 Report
    const reqC1 = {
      params: { session_id: TEST_SESSION_ID },
      query: { cycle: '1' },
      session: { role: 'department', dept_id: TEST_DEPT }
    };
    const resC1 = createMockRes();
    await getSessionReportData(reqC1, resC1);
    expect(resC1.statusCode).toBe(200);
    expect(resC1.body.cycle_info.selected_cycle).toBe(1);
    expect(resC1.body.cycle_info.selected_cycle_name).toBe('Post IA-1 (Diagnostic)');
    expect(parseFloat(resC1.body.sessionOverallRating)).toBe(4.5);

    // 7b. Consolidated (All Cycles) Report
    const reqAll = {
      params: { session_id: TEST_SESSION_ID },
      query: {},
      session: { role: 'department', dept_id: TEST_DEPT }
    };
    const resAll = createMockRes();
    await getSessionReportData(reqAll, resAll);
    expect(resAll.statusCode).toBe(200);
    expect(resAll.body.cycle_info.selected_cycle).toBe('all');
    expect(resAll.body.cycle_info.selected_cycle_name).toBe('Consolidated (All 4 Cycles)');
    expect(parseFloat(resAll.body.sessionOverallRating)).toBe(4.75); // (4.5 + 5.0) / 2
  });

  it('8. Max Cycle Guard: Session cannot advance past 4 cycles', async () => {
    // Advance to cycle 3
    await db('global_sessions').where({ session_id: TEST_SESSION_ID }).update({ current_cycle: 3 });
    // Advance to cycle 4
    await db('global_sessions').where({ session_id: TEST_SESSION_ID }).update({ current_cycle: 4 });

    const req = {
      params: { session_id: TEST_SESSION_ID },
      session: { role: 'department', dept_id: TEST_DEPT },
      app: { get: () => null }
    };
    const res = createMockRes();

    await advanceSessionCycle(req, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toContain('maximum of 4 cycles');
  });

  it('9. Timeless Rollback Engine: Safely reverts cycle to previous cycle with 0 submissions', async () => {
    // Reset session to cycle 2 with 0 submissions for cycle 2
    await db('global_sessions').where({ session_id: TEST_SESSION_ID }).update({
      current_cycle: 2,
      cycle_1_ended_at: db.fn.now()
    });
    await db('global_student_cycle_submissions')
      .where({ session_id: TEST_SESSION_ID, cycle_number: 2 })
      .del();

    // Check preview
    const previewReq = {
      params: { session_id: TEST_SESSION_ID },
      session: { role: 'department', dept_id: TEST_DEPT }
    };
    const previewRes = createMockRes();
    await getCycleRollbackPreview(previewReq, previewRes);

    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.body.current_cycle).toBe(2);
    expect(previewRes.body.previous_cycle).toBe(1);
    expect(previewRes.body.current_cycle_submissions).toBe(0);
    expect(previewRes.body.can_clean_revert).toBe(true);

    // Execute rollback
    const revertReq = {
      params: { session_id: TEST_SESSION_ID },
      session: { role: 'department', dept_id: TEST_DEPT },
      body: { reason: 'Accidental early advance' },
      app: { get: () => null }
    };
    const revertRes = createMockRes();
    await revertSessionCycle(revertReq, revertRes);

    expect(revertRes.statusCode).toBe(200);
    expect(revertRes.body.success).toBe(true);
    expect(revertRes.body.current_cycle).toBe(1);

    // Verify session updated in database
    const sessionRow = await db('global_sessions').where({ session_id: TEST_SESSION_ID }).first();
    expect(sessionRow.current_cycle).toBe(1);
    expect(sessionRow.cycle_1_ended_at).toBeNull();
  });

  it('10. Shelved Rollback Engine: Safely shelves submissions when reverting with active evaluations, and re-integrates upon re-advance', async () => {
    // 1. Advance to Cycle 2
    const advReq = {
      params: { session_id: TEST_SESSION_ID },
      session: { role: 'department', dept_id: TEST_DEPT },
      app: { get: () => null }
    };
    const advRes = createMockRes();
    await advanceSessionCycle(advReq, advRes);
    expect(advRes.statusCode).toBe(200);

    // 2. Student submits an evaluation for Cycle 2
    const subReq = {
      session: {
        role: 'student',
        usn: TEST_USN,
        dept_id: TEST_DEPT,
        session_id: TEST_SESSION_ID,
        feedback_start_time: Date.now() - 600000
      },
      body: {
        session_id: TEST_SESSION_ID,
        idempotency_key: `IDEM_SHELVE_TEST_${Date.now()}`,
        submission_attempt: 1,
        justification_remark: 'Evaluation to test cycle shelving',
        facultyList: [
          {
            faculty_id: TEST_FACULTY_ID,
            course_id: TEST_COURSE_ID,
            feedback: { 991: 5, 992: 4 }
          }
        ]
      },
      app: { get: () => null }
    };
    const subRes = createMockRes();
    await submitFeedback(subReq, subRes);
    expect(subRes.statusCode).toBe(200);
    await submissionQueue.drain();

    // Verify submission exists in Cycle 2
    const beforeShelve = await db('global_student_cycle_submissions')
      .where({ session_id: TEST_SESSION_ID, cycle_number: 2 })
      .first();
    expect(beforeShelve).toBeDefined();

    // 3. Coordinator reverts Cycle 2 to Cycle 1 while submission exists
    const revertReq = {
      params: { session_id: TEST_SESSION_ID },
      session: { role: 'department', dept_id: TEST_DEPT },
      body: { reason: 'Accidental advance with student already evaluated' },
      app: { get: () => null }
    };
    const revertRes = createMockRes();
    await revertSessionCycle(revertReq, revertRes);

    expect(revertRes.statusCode).toBe(200);
    expect(revertRes.body.current_cycle).toBe(1);
    expect(revertRes.body.shelved_count).toBe(1);

    // Verify submission was moved to shelved ledger and removed from active
    const activeSubAfter = await db('global_student_cycle_submissions')
      .where({ session_id: TEST_SESSION_ID, cycle_number: 2 })
      .first();
    expect(activeSubAfter).toBeUndefined();

    const shelvedSub = await db('global_shelved_cycle_submissions')
      .where({ session_id: TEST_SESSION_ID, cycle_number: 2, student_usn: TEST_USN })
      .first();
    expect(shelvedSub).toBeDefined();

    // 4. Coordinator legitimately re-advances to Cycle 2 later
    const reAdvRes = createMockRes();
    await advanceSessionCycle(advReq, reAdvRes);
    expect(reAdvRes.statusCode).toBe(200);
    expect(reAdvRes.body.current_cycle).toBe(2);
    expect(reAdvRes.body.reintegrated_count).toBe(1);

    // Verify evaluation was automatically re-integrated into Cycle 2!
    const activeSubRestored = await db('global_student_cycle_submissions')
      .where({ session_id: TEST_SESSION_ID, cycle_number: 2, student_usn: TEST_USN })
      .first();
    expect(activeSubRestored).toBeDefined();
  });

  it('11. Dynamic Cycle Count: Supports creating a 3-cycle session, enforces ceiling at Cycle 3, and adapts report cycle labels', async () => {
    // Deactivate primary test session so Sem 5 Sec A can host a fresh 3-cycle session
    await db('global_sessions').where({ session_id: TEST_SESSION_ID }).update({ status: 'inactive' });

    // Reject unsupported cycle counts (e.g., 5)
    const badReq = {
      body: { session_id: TEST_3CYCLE_ID, dept_id: TEST_DEPT, sem: 5, section: 'A', total_cycles: 5 },
      session: { role: 'department', dept_id: TEST_DEPT }
    };
    const badRes = createMockRes();
    await createSession(badReq, badRes);
    expect(badRes.statusCode).toBe(400);

    // Create valid 3-cycle session
    const createReq = {
      body: { session_id: TEST_3CYCLE_ID, dept_id: TEST_DEPT, sem: 5, section: 'A', total_cycles: 3 },
      session: { role: 'department', dept_id: TEST_DEPT }
    };
    const createRes = createMockRes();
    await createSession(createReq, createRes);
    expect(createRes.statusCode).toBe(200);
    expect(createRes.body.total_cycles).toBe(3);

    // Verify report data adapts dynamically to 3 cycles
    const repReq = {
      params: { session_id: TEST_3CYCLE_ID },
      query: {},
      session: { role: 'department', dept_id: TEST_DEPT }
    };
    const repRes = createMockRes();
    await getSessionReportData(repReq, repRes);
    expect(repRes.statusCode).toBe(200);
    expect(repRes.body.session.total_cycles).toBe(3);
    expect(repRes.body.cycle_info.total_cycles).toBe(3);
    expect(repRes.body.cycle_info.selected_cycle_name).toBe('Consolidated (All 3 Cycles)');
    expect(repRes.body.cycle_info.cycles_summary).toHaveLength(3);
    expect(repRes.body.cycle_info.cycles_summary[2].name).toBe('Semester-End Exit Appraisal');

    // Advance Cycle 1 -> 2 -> 3 and verify ceiling blocks Cycle 4
    const advReq = {
      params: { session_id: TEST_3CYCLE_ID },
      session: { role: 'department', dept_id: TEST_DEPT },
      app: { get: () => null }
    };
    await advanceSessionCycle(advReq, createMockRes());
    await advanceSessionCycle(advReq, createMockRes());
    const blockRes = createMockRes();
    await advanceSessionCycle(advReq, blockRes);
    expect(blockRes.statusCode).toBe(400);
    expect(blockRes.body.error).toContain('maximum of 3 cycles');
  });
});
