const db = require('../config/db');
const { getFacultyByDept, getFacultyAssignedSubjects } = require('../controllers/systemController');
const { getFacultyAnalytics, getFacultyCycleTrends } = require('../controllers/analyticsController');
const { getQuestionsAvg } = require('../controllers/feedbackController');

describe('HOD Faculty Profile: Canonical Average Parity & Cycle-Wise Ratings', () => {
  const TEST_DEPT = 'TEST_FPROF_DEPT';
  const TEST_FACULTY = 'FAC_PROF_01';
  const TEST_COURSE_1 = 'CS_PROF_101';
  const TEST_COURSE_2 = 'CS_PROF_102'; // Unrated subject
  const TEST_SESSION_1 = 'SESS_FP_01';
  const Q1 = 9901;
  const Q2 = 9902;

  const createMockRes = () => ({
    statusCode: 200,
    jsonPayload: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.jsonPayload = payload;
      return this;
    }
  });

  beforeAll(async () => {
    await db('global_student_feedback').where({ dept_id: TEST_DEPT }).del();
    await db('global_faculty_scorecards').where({ dept_id: TEST_DEPT }).del();
    await db('global_feedback_questions').where({ dept_id: TEST_DEPT }).del();
    await db('global_assign').where({ dept_id: TEST_DEPT }).del();
    await db('global_sessions').where({ dept_id: TEST_DEPT }).del();
    await db('global_course').where({ dept_id: TEST_DEPT }).del();
    await db('global_faculty').where({ dept_id: TEST_DEPT }).del();
    await db('department').where({ dept_id: TEST_DEPT }).del();

    await db('department').insert({ dept_id: TEST_DEPT, dept_name: 'Profile Parity Dept', username: 'test_fprof_hod' });
    await db('global_faculty').insert({
      faculty_id: TEST_FACULTY,
      dept_id: TEST_DEPT.toLowerCase(), // Lowercase dept_id to verify case-insensitivity
      name: 'Dr. Canonical Tester',
      email: 'fprof@test.edu',
      password: 'hash',
      position: 'Professor'
    });
    await db('global_course').insert([
      { course_code: TEST_COURSE_1, dept_id: TEST_DEPT, course_name: 'Operating Systems', sem: 5 },
      { course_code: TEST_COURSE_2, dept_id: TEST_DEPT, course_name: 'Unrated Lab', sem: 5 }
    ]);
    await db('global_assign').insert([
      { faculty_id: TEST_FACULTY, course_code: TEST_COURSE_1, dept_id: TEST_DEPT.toLowerCase(), sem: 5, section: 'A' },
      { faculty_id: TEST_FACULTY, course_code: TEST_COURSE_2, dept_id: TEST_DEPT.toLowerCase(), sem: 5, section: 'A' }
    ]);
    await db('global_sessions').insert({
      session_id: TEST_SESSION_1,
      dept_id: TEST_DEPT,
      sem: 5,
      section: 'A',
      status: 'active',
      current_cycle: 2,
      total_cycles: 3
    });
    await db('global_feedback_questions').insert([
      { question_id: Q1, dept_id: TEST_DEPT, question_heading: 'Pedagogy', question_text: 'Clarity' },
      { question_id: Q2, dept_id: TEST_DEPT, question_heading: 'Pedagogy', question_text: 'Engagement' }
    ]);

    // Seed global_student_feedback across Cycle 1 & Cycle 2:
    // Cycle 1: 3 ratings [3, 3, NULL is_genuine=NULL legacy row with 3] -> sum=9, count=3, avg=3.00
    // Cycle 2: 2 ratings [5, 5] -> sum=10, count=2, avg=5.00
    // Weighted overall: (9 + 10) / 5 = 3.80
    // Plus 1 non-genuine row (is_genuine=0, rating=1) which MUST be excluded
    await db('global_student_feedback').insert([
      { faculty_id: TEST_FACULTY, course_id: TEST_COURSE_1, dept_id: TEST_DEPT, question_id: Q1, rating: 3, session_id: TEST_SESSION_1, cycle_number: 1, is_genuine: 1, submission_id: 'fp1' },
      { faculty_id: TEST_FACULTY, course_id: TEST_COURSE_1, dept_id: TEST_DEPT, question_id: Q2, rating: 3, session_id: TEST_SESSION_1, cycle_number: 1, is_genuine: 1, submission_id: 'fp1' },
      { faculty_id: TEST_FACULTY, course_id: TEST_COURSE_1, dept_id: TEST_DEPT, question_id: Q1, rating: 3, session_id: TEST_SESSION_1, cycle_number: 1, is_genuine: null, submission_id: 'fp2' },
      { faculty_id: TEST_FACULTY, course_id: TEST_COURSE_1, dept_id: TEST_DEPT, question_id: Q1, rating: 5, session_id: TEST_SESSION_1, cycle_number: 2, is_genuine: 1, submission_id: 'fp3' },
      { faculty_id: TEST_FACULTY, course_id: TEST_COURSE_1, dept_id: TEST_DEPT, question_id: Q2, rating: 5, session_id: TEST_SESSION_1, cycle_number: 2, is_genuine: 1, submission_id: 'fp3' },
      { faculty_id: TEST_FACULTY, course_id: TEST_COURSE_1, dept_id: TEST_DEPT, question_id: Q1, rating: 1, session_id: TEST_SESSION_1, cycle_number: 2, is_genuine: 0, submission_id: 'fp_fake' }
    ]);

    // Intentionally insert an out-of-sync legacy scorecard row to simulate local/prod scorecard drift!
    // Canonical endpoints MUST prefer live global_student_feedback (3.80) over stale scorecard (2.00)
    await db('global_faculty_scorecards').insert({
      dept_id: TEST_DEPT,
      faculty_id: TEST_FACULTY,
      course_id: TEST_COURSE_1,
      session_id: TEST_SESSION_1,
      cycle_number: 1,
      total_score_sum: 2,
      ratings_count: 1,
      genuine_count: 1
    });
  });

  afterAll(async () => {
    await db('global_student_feedback').where({ dept_id: TEST_DEPT }).del();
    await db('global_faculty_scorecards').where({ dept_id: TEST_DEPT }).del();
    await db('global_feedback_questions').where({ dept_id: TEST_DEPT }).del();
    await db('global_assign').where({ dept_id: TEST_DEPT }).del();
    await db('global_sessions').where({ dept_id: TEST_DEPT }).del();
    await db('global_course').where({ dept_id: TEST_DEPT }).del();
    await db('global_faculty').where({ dept_id: TEST_DEPT }).del();
    await db('department').where({ dept_id: TEST_DEPT }).del();
  });

  it('produces identical weighted overall average (3.80) across getFacultyByDept, getFacultyAnalytics, and getFacultyCycleTrends', async () => {
    const deptReq = { params: { dept_id: TEST_DEPT } };
    const deptRes = createMockRes();
    await getFacultyByDept(deptReq, deptRes);
    expect(deptRes.statusCode).toBe(200);
    const deptFac = deptRes.jsonPayload.find((f) => f.faculty_id === TEST_FACULTY);
    expect(Number(deptFac.avg_rating)).toBe(3.8);
    expect(Number(deptFac.total_feedback)).toBe(5);

    const anaReq = { params: { faculty_id: TEST_FACULTY }, query: {}, session: { role: 'department', dept_id: TEST_DEPT } };
    const anaRes = createMockRes();
    await getFacultyAnalytics(anaReq, anaRes);
    expect(anaRes.statusCode).toBe(200);
    expect(anaRes.jsonPayload.avgRating).toBe('3.80');
    expect(anaRes.jsonPayload.totalFeedback).toBe(5);
    expect(Array.isArray(anaRes.jsonPayload.sections)).toBe(true);
    expect(anaRes.jsonPayload.sections.length).toBeGreaterThan(0);
    const totalInSections = anaRes.jsonPayload.sections.reduce(
      (sum, s) => sum + (s.rating_distribution?.total || 0),
      0
    );
    expect(totalInSections).toBe(5);

    const trendReq = { params: { faculty_id: TEST_FACULTY }, query: {}, session: { role: 'department', dept_id: TEST_DEPT } };
    const trendRes = createMockRes();
    await getFacultyCycleTrends(trendReq, trendRes);
    expect(trendRes.statusCode).toBe(200);
    expect(trendRes.jsonPayload.summary.overall_avg).toBe(3.8);
    expect(trendRes.jsonPayload.summary.net_improvement).toBe(2);
    expect(trendRes.jsonPayload.configuredTotalCycles).toBe(3);
    // Cycle 3 is dynamically labeled Semester-End Exit for a 3-cycle session
    const c3 = trendRes.jsonPayload.cycles.find((c) => c.cycle === 3);
    expect(c3.name).toBe('Semester-End Exit');
  });

  it('isolates cycle=1 and cycle=2 cleanly and returns null avg_rating for unrated subjects', async () => {
    const anaC1Req = { params: { faculty_id: TEST_FACULTY }, query: { cycle: '1' }, session: { role: 'department', dept_id: TEST_DEPT } };
    const anaC1Res = createMockRes();
    await getFacultyAnalytics(anaC1Req, anaC1Res);
    expect(anaC1Res.jsonPayload.avgRating).toBe('3.00');
    expect(anaC1Res.jsonPayload.totalFeedback).toBe(3);
    expect(anaC1Res.jsonPayload.sections.reduce((s, x) => s + x.rating_distribution.total, 0)).toBe(3);

    const anaC2Req = { params: { faculty_id: TEST_FACULTY }, query: { cycle: '2' }, session: { role: 'department', dept_id: TEST_DEPT } };
    const anaC2Res = createMockRes();
    await getFacultyAnalytics(anaC2Req, anaC2Res);
    expect(anaC2Res.jsonPayload.avgRating).toBe('5.00');
    expect(anaC2Res.jsonPayload.totalFeedback).toBe(2);
    expect(anaC2Res.jsonPayload.sections.reduce((s, x) => s + x.rating_distribution.total, 0)).toBe(2);

    const subReq = { params: { faculty_id: TEST_FACULTY }, query: { cycle: '2' }, session: { role: 'department', dept_id: TEST_DEPT } };
    const subRes = createMockRes();
    await getFacultyAssignedSubjects(subReq, subRes);
    expect(subRes.statusCode).toBe(200);
    const ratedSub = subRes.jsonPayload.find((s) => s.course_code === TEST_COURSE_1);
    const unratedSub = subRes.jsonPayload.find((s) => s.course_code === TEST_COURSE_2);
    expect(Number(ratedSub.avg_rating)).toBe(5);
    expect(unratedSub.avg_rating).toBeNull();

    const qReq = { params: { faculty_id: TEST_FACULTY, course_id: TEST_COURSE_1 }, query: { sem: 5, section: 'A', cycle: '1' }, session: { role: 'department', dept_id: TEST_DEPT } };
    const qRes = createMockRes();
    await getQuestionsAvg(qReq, qRes);
    expect(qRes.statusCode).toBe(200);
    expect(qRes.jsonPayload.length).toBe(2);
    expect(Number(qRes.jsonPayload[0].avg_rating)).toBe(3);
  });
});
