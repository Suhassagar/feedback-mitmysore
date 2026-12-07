const db = require('../config/db');
const { getSessionReportData } = require('../controllers/sessionController');

describe('Session Report Per-Faculty 1-5 Section Rating Histogram', () => {
  const TEST_DEPT = 'TEST_HIST_DEPT';
  const TEST_SESSION = 'SESS_HIST_01';
  const TEST_FACULTY = 'FAC_HIST_01';
  const TEST_COURSE = 'CS_HIST_101';
  const Q1_ID = 9801;
  const Q2_ID = 9802;
  const Q3_ID = 9803;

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

    await db('department').insert({ dept_id: TEST_DEPT, dept_name: 'Histogram Test Dept', username: 'test_hist_hod' });
    await db('global_faculty').insert({
      faculty_id: TEST_FACULTY,
      dept_id: TEST_DEPT,
      name: 'Prof. Histogram Tester',
      email: 'hist@test.edu',
      password: 'hash',
      position: 'Professor'
    });
    await db('global_course').insert({
      course_code: TEST_COURSE,
      dept_id: TEST_DEPT,
      course_name: 'Visual Analytics',
      sem: 6
    });
    await db('global_assign').insert({
      faculty_id: TEST_FACULTY,
      course_code: TEST_COURSE,
      dept_id: TEST_DEPT,
      sem: 6,
      section: 'A'
    });
    await db('global_sessions').insert({
      session_id: TEST_SESSION,
      dept_id: TEST_DEPT,
      sem: 6,
      section: 'A',
      status: 'active',
      current_cycle: 2,
      total_cycles: 2
    });
    await db('global_feedback_questions').insert([
      { question_id: Q1_ID, dept_id: TEST_DEPT, question_heading: 'Teaching Effectiveness', question_text: 'Clarity' },
      { question_id: Q2_ID, dept_id: TEST_DEPT, question_heading: 'Teaching Effectiveness', question_text: 'Examples' },
      { question_id: Q3_ID, dept_id: TEST_DEPT, question_heading: 'Communication Skills', question_text: 'Pacing' }
    ]);

    await db('global_student_feedback').insert([
      // Cycle 1: Section 1 gets one 1, one 3, one 5; Section 2 gets two 4s
      { faculty_id: TEST_FACULTY, course_id: TEST_COURSE, dept_id: TEST_DEPT, question_id: Q1_ID, rating: 1, session_id: TEST_SESSION, cycle_number: 1, is_genuine: 1, submission_id: 'hs1' },
      { faculty_id: TEST_FACULTY, course_id: TEST_COURSE, dept_id: TEST_DEPT, question_id: Q2_ID, rating: 3, session_id: TEST_SESSION, cycle_number: 1, is_genuine: 1, submission_id: 'hs1' },
      { faculty_id: TEST_FACULTY, course_id: TEST_COURSE, dept_id: TEST_DEPT, question_id: Q3_ID, rating: 4, session_id: TEST_SESSION, cycle_number: 1, is_genuine: 1, submission_id: 'hs1' },
      { faculty_id: TEST_FACULTY, course_id: TEST_COURSE, dept_id: TEST_DEPT, question_id: Q1_ID, rating: 5, session_id: TEST_SESSION, cycle_number: 1, is_genuine: 1, submission_id: 'hs2' },
      { faculty_id: TEST_FACULTY, course_id: TEST_COURSE, dept_id: TEST_DEPT, question_id: Q3_ID, rating: 4, session_id: TEST_SESSION, cycle_number: 1, is_genuine: 1, submission_id: 'hs2' },

      // Cycle 2: Section 1 gets one 2, one 5; Section 2 gets one 5
      { faculty_id: TEST_FACULTY, course_id: TEST_COURSE, dept_id: TEST_DEPT, question_id: Q1_ID, rating: 2, session_id: TEST_SESSION, cycle_number: 2, is_genuine: 1, submission_id: 'hs3' },
      { faculty_id: TEST_FACULTY, course_id: TEST_COURSE, dept_id: TEST_DEPT, question_id: Q2_ID, rating: 5, session_id: TEST_SESSION, cycle_number: 2, is_genuine: 1, submission_id: 'hs3' },
      { faculty_id: TEST_FACULTY, course_id: TEST_COURSE, dept_id: TEST_DEPT, question_id: Q3_ID, rating: 5, session_id: TEST_SESSION, cycle_number: 2, is_genuine: 1, submission_id: 'hs3' },

      // Non-genuine straight-line rating MUST be excluded from histogram
      { faculty_id: TEST_FACULTY, course_id: TEST_COURSE, dept_id: TEST_DEPT, question_id: Q1_ID, rating: 1, session_id: TEST_SESSION, cycle_number: 1, is_genuine: 0, submission_id: 'hs_fake' }
    ]);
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

  it('computes exact 1-5 rating_distribution per section in Consolidated mode excluding is_genuine=0', async () => {
    const req = { params: { session_id: TEST_SESSION }, query: {}, session: { role: 'department', dept_id: TEST_DEPT } };
    const res = createMockRes();
    await getSessionReportData(req, res);

    expect(res.statusCode).toBe(200);
    const faculty = res.jsonPayload.faculties.find((f) => f.faculty_id === TEST_FACULTY);
    expect(faculty).toBeDefined();

    const sec1 = faculty.sections.find((s) => s.heading === 'Teaching Effectiveness');
    expect(sec1.rating_distribution).toEqual({
      1: 1,
      2: 1,
      3: 1,
      4: 0,
      5: 2,
      total: 5
    });

    const sec2 = faculty.sections.find((s) => s.heading === 'Communication Skills');
    expect(sec2.rating_distribution).toEqual({
      1: 0,
      2: 0,
      3: 0,
      4: 2,
      5: 1,
      total: 3
    });
  });

  it('isolates 1-5 section rating_distribution when filtered to cycle=1', async () => {
    const req = { params: { session_id: TEST_SESSION }, query: { cycle: '1' }, session: { role: 'department', dept_id: TEST_DEPT } };
    const res = createMockRes();
    await getSessionReportData(req, res);

    expect(res.statusCode).toBe(200);
    const faculty = res.jsonPayload.faculties.find((f) => f.faculty_id === TEST_FACULTY);
    const sec1 = faculty.sections.find((s) => s.heading === 'Teaching Effectiveness');
    expect(sec1.rating_distribution).toEqual({
      1: 1,
      2: 0,
      3: 1,
      4: 0,
      5: 1,
      total: 3
    });

    const sec2 = faculty.sections.find((s) => s.heading === 'Communication Skills');
    expect(sec2.rating_distribution).toEqual({
      1: 0,
      2: 0,
      3: 0,
      4: 2,
      5: 0,
      total: 2
    });
  });
});
