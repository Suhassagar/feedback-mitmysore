const db = require('../config/db');
const { isAdminOrDepartment } = require('../middleware/authMiddleware');
const { getDepartmentExportSummary } = require('../controllers/analyticsController');

describe('Department Consolidated Export Summary Endpoint & RBAC', () => {
  const TEST_DEPT = 'TEST_EXP_DEPT';
  const OTHER_DEPT = 'OTHER_EXP_DEPT';
  const FAC_1 = 'FAC_EXP_01';
  const FAC_2 = 'FAC_EXP_02';
  const COURSE_1 = 'CS_EXP_101';
  const COURSE_2 = 'CS_EXP_102';
  const SESS_1 = 'SESS_EXP_01';
  const Q1_ID = 9851;
  const Q2_ID = 9852;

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

  const cleanup = async () => {
    await db('global_student_feedback').where({ dept_id: TEST_DEPT }).del();
    await db('global_feedback_questions').where({ dept_id: TEST_DEPT }).del();
    await db('global_assign').where({ dept_id: TEST_DEPT }).del();
    await db('global_sessions').where({ dept_id: TEST_DEPT }).del();
    await db('global_course').where({ dept_id: TEST_DEPT }).del();
    await db('global_faculty').where({ dept_id: TEST_DEPT }).del();
    await db('department').whereIn('dept_id', [TEST_DEPT, OTHER_DEPT]).del();
  };

  beforeAll(async () => {
    await cleanup();

    await db('department').insert([
      { dept_id: TEST_DEPT, dept_name: 'Export Summary Test CSE', username: 'test_exp_hod' },
      { dept_id: OTHER_DEPT, dept_name: 'Other Test Dept', username: 'other_exp_hod' }
    ]);

    await db('global_faculty').insert([
      {
        faculty_id: FAC_1,
        dept_id: TEST_DEPT,
        name: 'Dr. Alpha Export',
        email: 'alpha@test.edu',
        password: 'hash',
        position: 'Professor'
      },
      {
        faculty_id: FAC_2,
        dept_id: TEST_DEPT,
        name: 'Prof. Beta Export',
        email: 'beta@test.edu',
        password: 'hash',
        position: 'Assistant Professor'
      }
    ]);

    await db('global_course').insert([
      { course_code: COURSE_1, dept_id: TEST_DEPT, course_name: 'Distributed Systems', sem: 6 },
      { course_code: COURSE_2, dept_id: TEST_DEPT, course_name: 'Compiler Design', sem: 6 }
    ]);

    await db('global_assign').insert([
      { faculty_id: FAC_1, course_code: COURSE_1, dept_id: TEST_DEPT, sem: 6, section: 'A' },
      { faculty_id: FAC_2, course_code: COURSE_2, dept_id: TEST_DEPT, sem: 6, section: 'A' }
    ]);

    await db('global_sessions').insert({
      session_id: SESS_1,
      dept_id: TEST_DEPT,
      sem: 6,
      section: 'A',
      status: 'active',
      current_cycle: 2,
      total_cycles: 2
    });

    await db('global_feedback_questions').insert([
      { question_id: Q1_ID, dept_id: TEST_DEPT, question_heading: 'Pedagogy & Clarity', question_text: 'Explains concepts clearly' },
      { question_id: Q2_ID, dept_id: TEST_DEPT, question_heading: 'Engagement & Support', question_text: 'Resolves doubts promptly' }
    ]);

    await db('global_student_feedback').insert([
      // FAC_1: Cycle 1 -> avg 4.00 (4, 4), Cycle 2 -> avg 5.00 (5)
      { faculty_id: FAC_1, course_id: COURSE_1, dept_id: TEST_DEPT, question_id: Q1_ID, rating: 4, session_id: SESS_1, cycle_number: 1, is_genuine: 1, submission_id: 'ex1' },
      { faculty_id: FAC_1, course_id: COURSE_1, dept_id: TEST_DEPT, question_id: Q2_ID, rating: 4, session_id: SESS_1, cycle_number: 1, is_genuine: 1, submission_id: 'ex1' },
      { faculty_id: FAC_1, course_id: COURSE_1, dept_id: TEST_DEPT, question_id: Q1_ID, rating: 5, session_id: SESS_1, cycle_number: 2, is_genuine: 1, submission_id: 'ex2' },

      // FAC_2: Cycle 1 -> rating 3 (counted in average)
      { faculty_id: FAC_2, course_id: COURSE_2, dept_id: TEST_DEPT, question_id: Q2_ID, rating: 3, session_id: SESS_1, cycle_number: 1, is_genuine: 1, submission_id: 'ex3' },

      // Straight-line / non-genuine rating MUST be excluded (rating = 1 for FAC_1)
      { faculty_id: FAC_1, course_id: COURSE_1, dept_id: TEST_DEPT, question_id: Q1_ID, rating: 1, session_id: SESS_1, cycle_number: 2, is_genuine: 0, submission_id: 'ex_fake' }
    ]);
  });

  afterAll(async () => {
    await cleanup();
  });

  it('rejects unauthenticated or faculty role and blocks cross-department HOD access', () => {
    const reqFac = { session: { role: 'faculty', faculty_id: FAC_1 }, params: { dept_id: TEST_DEPT }, query: {} };
    const resFac = createMockRes();
    let nextCalled = false;
    isAdminOrDepartment(reqFac, resFac, () => { nextCalled = true; });
    expect(nextCalled).toBe(false);
    expect(resFac.statusCode).toBe(401);

    const reqCross = { session: { role: 'department', dept_id: OTHER_DEPT }, params: { dept_id: TEST_DEPT }, query: {} };
    const resCross = createMockRes();
    nextCalled = false;
    isAdminOrDepartment(reqCross, resCross, () => { nextCalled = true; });
    expect(nextCalled).toBe(false);
    expect(resCross.statusCode).toBe(403);
  });

  it('returns canonical department KPIs, c1..c4 faculty cycle means, course allocations, and section 1-5 counts excluding non-genuine rows', async () => {
    const req = {
      session: { role: 'department', dept_id: TEST_DEPT },
      params: { dept_id: TEST_DEPT }
    };
    const res = createMockRes();

    await getDepartmentExportSummary(req, res);

    expect(res.statusCode).toBe(200);
    const data = res.jsonPayload;
    expect(data).toBeTruthy();
    expect(data.department.dept_id).toBe(TEST_DEPT);
    expect(data.department.dept_name).toBe('Export Summary Test CSE');
    expect(data.department.total_ratings).toBe(4);
    expect(data.department.avg_rating).toBe('4.00'); // (4+4+5+3)/4 = 4.00

    // Tier distribution from 4 genuine rows: one 5 (excellent), two 4s (good), one 3 (average), zero poor
    expect(data.tierDistribution).toEqual({
      excellent: 1,
      good: 2,
      average: 1,
      poor: 0
    });

    // Faculty cycle metrics
    const f1 = data.facultySummary.find((f) => f.faculty_id === FAC_1);
    expect(f1).toBeTruthy();
    expect(f1.total_feedback).toBe(3);
    expect(f1.c1).toBe(4.0);
    expect(f1.c2).toBe(5.0);
    expect(f1.c3).toBeNull();
    expect(f1.net_delta).toBe(1.0);
    expect(f1.avg_rating).toBe(4.33); // (4+4+5)/3 = 4.33
    expect(Array.isArray(f1.sections)).toBe(true);
    expect(f1.sections.length).toBe(2);
    const f1Ped = f1.sections.find((s) => s.heading === 'Pedagogy & Clarity');
    expect(f1Ped).toBeTruthy();
    expect(f1Ped.avg_rating).toBe('4.50');
    expect(f1Ped.rating_distribution).toEqual({ 1: 0, 2: 0, 3: 0, 4: 1, 5: 1, total: 2 });

    const f2 = data.facultySummary.find((f) => f.faculty_id === FAC_2);
    expect(f2).toBeTruthy();
    expect(f2.total_feedback).toBe(1);
    expect(f2.c1).toBe(3.0);
    expect(Array.isArray(f2.sections)).toBe(true);
    expect(f2.sections[0].rating_distribution).toEqual({ 1: 0, 2: 0, 3: 1, 4: 0, 5: 0, total: 1 });

    // Course allocations
    expect(data.courseAllocations.length).toBe(2);
    const c1 = data.courseAllocations.find((c) => c.course_code === COURSE_1);
    expect(c1.ratings_count).toBe(3);
    expect(c1.avg_rating).toBe(4.33);

    // Section 1-5 counts (Q1 had genuine 4 and 5; Q2 had genuine 4 and 3; fake rating 1 excluded)
    const pedagogy = data.sectionSummary.find((s) => s.section_heading === 'Pedagogy & Clarity');
    expect(pedagogy).toBeTruthy();
    expect(pedagogy.rating_distribution).toEqual({ 1: 0, 2: 0, 3: 0, 4: 1, 5: 1, total: 2 });

    const engagement = data.sectionSummary.find((s) => s.section_heading === 'Engagement & Support');
    expect(engagement).toBeTruthy();
    expect(engagement.rating_distribution).toEqual({ 1: 0, 2: 0, 3: 1, 4: 1, 5: 0, total: 2 });
  });
});
