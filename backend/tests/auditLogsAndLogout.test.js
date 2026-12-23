import { describe, it, expect, vi, beforeEach } from 'vitest';
const fs = require('fs');
const path = require('path');

const createMockRes = () => ({
  statusCode: 200,
  body: null,
  clearedCookies: [],
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(data) {
    this.body = data;
    return this;
  },
  clearCookie(name) {
    this.clearedCookies.push(name);
    return this;
  },
  setHeader() {
    return this;
  }
});

let recordedFilters = [];
let activityCalls = [];
let mockDbState = {};

const createMockBuilder = (tableName) => {
  const resolveRows = () => {
    if (tableName === 'department') return mockDbState.departmentRows || [];
    if (tableName === 'admin') return mockDbState.adminRows || [];
    if (tableName === 'global_feedback_questions') return mockDbState.questionRows || [];
    if (tableName === 'global_department_activity_logs') return mockDbState.logRows || [];
    return [];
  };

  const builder = {
    where: vi.fn((arg1, arg2) => {
      if (typeof arg1 === 'function') {
        const sub = createMockBuilder(tableName);
        arg1.call(sub, sub);
      } else {
        recordedFilters.push({ table: tableName, op: 'where', args: [arg1, arg2] });
      }
      return builder;
    }),
    orWhere: vi.fn(() => builder),
    whereRaw: vi.fn((sql, bindings) => {
      recordedFilters.push({ table: tableName, op: 'whereRaw', sql, bindings });
      return builder;
    }),
    whereNot: vi.fn((...args) => {
      recordedFilters.push({ table: tableName, op: 'whereNot', args });
      return builder;
    }),
    whereNotIn: vi.fn((col, vals) => {
      recordedFilters.push({ table: tableName, op: 'whereNotIn', col, vals });
      return builder;
    }),
    andWhere: vi.fn((arg) => {
      if (typeof arg === 'function') {
        const sub = createMockBuilder(tableName);
        arg.call(sub, sub);
      } else {
        recordedFilters.push({ table: tableName, op: 'andWhere', args: [arg] });
      }
      return builder;
    }),
    andWhereNot: vi.fn((...args) => {
      recordedFilters.push({ table: tableName, op: 'andWhereNot', args });
      return builder;
    }),
    andWhereRaw: vi.fn(() => builder),
    select: vi.fn(() => builder),
    distinct: vi.fn(() => builder),
    count: vi.fn(() => builder),
    groupBy: vi.fn(() => builder),
    orderBy: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    offset: vi.fn(() => builder),
    clone: vi.fn(() => createMockBuilder(tableName)),
    insert: vi.fn(() => {
      const res = Promise.resolve([101]);
      res.onConflict = vi.fn(() => ({
        ignore: vi.fn(async () => 1),
        merge: vi.fn(async () => 1)
      }));
      return res;
    }),
    update: vi.fn(async () => 1),
    del: vi.fn(async () => 1),
    onConflict: vi.fn(() => ({ ignore: vi.fn(async () => 1), merge: vi.fn(async () => 1) })),
    first: vi.fn(async () => {
      if (tableName === 'global_department_activity_logs') return { count: 0 };
      if (tableName === 'global_feedback_questions') return null;
      return resolveRows()[0] || null;
    }),
    then: (resolve, reject) => Promise.resolve(resolveRows()).then(resolve, reject)
  };

  return builder;
};

const mockDb = vi.fn((tableName) => createMockBuilder(tableName));
mockDb.raw = vi.fn((sql, bindings) => ({ sql, bindings }));
mockDb.fn = { now: () => '2026-12-21 12:00:00' };

const mockLogActivity = vi.fn(async (_req, dept_id, action_type, entity, description, status = 'SUCCESS') => {
  activityCalls.push({ dept_id, action_type, entity, description, status });
});

require.cache[require.resolve('../config/db')] = {
  id: require.resolve('../config/db'),
  filename: require.resolve('../config/db'),
  loaded: true,
  exports: mockDb
};

require.cache[require.resolve('../utils/logger')] = {
  id: require.resolve('../utils/logger'),
  filename: require.resolve('../utils/logger'),
  loaded: true,
  exports: {
    logActivity: mockLogActivity,
    logSecurityAlert: vi.fn(async () => {})
  }
};

const bcrypt = require('bcrypt');
vi.spyOn(bcrypt, 'compare').mockResolvedValue(true);
vi.spyOn(bcrypt, 'hash').mockResolvedValue('hashed-pwd');

const adminController = require('../controllers/adminController');
const authController = require('../controllers/authController');
const feedbackController = require('../controllers/feedbackController');
const facultyController = require('../controllers/facultyController');
const courseController = require('../controllers/courseController');
const systemController = require('../controllers/systemController');

describe('Audit Logs Exclusion, Reliable Logout Recording & CRUD Coverage', () => {
  beforeEach(() => {
    recordedFilters = [];
    activityCalls = [];
    mockDbState = {};
  });

  it('1. getDepartmentLogs excludes FEEDBACK/SUBMIT and only filters faculty portal login/logout (preserving faculty deletion logs)', async () => {
    mockDbState.logRows = [];
    const res = createMockRes();

    await adminController.getDepartmentLogs(
      { params: { dept_id: 'MITMCSE6724' }, query: {}, session: { role: 'department', dept_id: 'MITMCSE6724' } },
      res
    );

    expect(res.statusCode).toBe(200);
    expect(recordedFilters.some((f) => f.op === 'whereNotIn' && f.col === 'entity' && f.vals.includes('FEEDBACK'))).toBe(true);
    expect(recordedFilters.some((f) => f.op === 'andWhereNot' && f.args[0] === 'action_type' && f.args[1] === 'SUBMIT')).toBe(true);
    expect(recordedFilters.some((f) => f.op === 'andWhereNot' && f.args[2] === 'Faculty member (%logged in%')).toBe(true);
    expect(recordedFilters.some((f) => f.op === 'andWhereNot' && f.args[2] === 'Faculty member (%logged out%')).toBe(true);
    expect(recordedFilters.some((f) => f.op === 'andWhereNot' && f.args[2] === '%Faculty member %')).toBe(false);
  });

  it('2. getAdminAuditLogs excludes FEEDBACK entity and SUBMIT action_type', async () => {
    mockDbState.logRows = [];
    const res = createMockRes();

    await adminController.getAdminAuditLogs({ query: {} }, res);

    expect(res.statusCode).toBe(200);
    expect(recordedFilters.some((f) => f.op === 'whereNot' && f.args[0] === 'entity' && f.args[1] === 'FEEDBACK')).toBe(true);
    expect(recordedFilters.some((f) => f.op === 'andWhereNot' && f.args[0] === 'action_type' && f.args[1] === 'SUBMIT')).toBe(true);
  });

  it('3. authController logs LOGOUT on manual/inactivity logout and when replacing an active session via re-login', async () => {
    const logoutRes = createMockRes();
    await authController.logout(
      {
        body: { reason: 'INACTIVITY_TIMEOUT_24M' },
        session: {
          role: 'department',
          dept_id: 'MITMCSE6724',
          destroy: (cb) => cb(null)
        }
      },
      logoutRes
    );

    expect(logoutRes.statusCode).toBe(200);
    expect(activityCalls).toEqual([
      expect.objectContaining({
        dept_id: 'MITMCSE6724',
        action_type: 'LOGOUT',
        entity: 'AUTH',
        status: 'SUCCESS'
      })
    ]);

    activityCalls = [];
    mockDbState.departmentRows = [{
      dept_id: 'MITMCSE6724',
      dept_name: 'CSE',
      is_active: 1,
      password: 'hash'
    }];

    const reloginReq = {
      body: { username: 'cse_hod', password: 'secret' },
      session: {
        role: 'department',
        dept_id: 'MITMCSE6724',
        regenerate: (cb) => cb(null)
      }
    };
    const reloginRes = createMockRes();

    await authController.departmentLogin(reloginReq, reloginRes);

    expect(reloginRes.body.success).toBe(true);
    expect(activityCalls.map((c) => c.action_type)).toEqual(['LOGOUT', 'LOGIN']);
    expect(activityCalls[0].description).toContain('New Login Session Started');
  });

  it('4. feedbackController does not log student feedback SUBMIT to audit logs, while logging question CRUD', async () => {
    const fbSrc = fs.readFileSync(path.join(__dirname, '../controllers/feedbackController.js'), 'utf8');
    expect(fbSrc).not.toContain("logActivity(req, dept_id, 'SUBMIT', 'FEEDBACK'");

    const resAdd = createMockRes();
    await feedbackController.addQuestion(
      { body: { question_text: 'Clarity of explanation?' }, session: { role: 'department', dept_id: 'MITMCSE6724' }, query: {} },
      resAdd
    );

    const resUpd = createMockRes();
    await feedbackController.updateQuestion(
      { params: { id: '5' }, body: { question_text: 'Updated text' }, session: { role: 'department', dept_id: 'MITMCSE6724' }, query: {} },
      resUpd
    );

    const resDel = createMockRes();
    await feedbackController.deleteQuestion(
      { params: { id: '5' }, body: {}, session: { role: 'department', dept_id: 'MITMCSE6724' }, query: {} },
      resDel
    );

    expect(activityCalls.map((c) => `${c.action_type}:${c.entity}`)).toEqual([
      'CREATE:QUESTION',
      'UPDATE:QUESTION',
      'DELETE:QUESTION'
    ]);
  });

  it('5. Faculty & course CRUD endpoints write department audit logs', async () => {
    const resFac = createMockRes();
    await facultyController.addFaculty(
      { body: { faculty_id: 'FAC10', name: 'Dr. Rao', email: 'rao@mit.edu', dept_id: 'MITMCSE6724' } },
      resFac
    );

    const resCourseAdd = createMockRes();
    await systemController.addCourse(
      { body: { course_code: 'BCS501', course_name: 'Software Engineering', sem: 5 }, session: { dept_id: 'MITMCSE6724' } },
      resCourseAdd
    );

    const resCourseUpd = createMockRes();
    await courseController.updateCourse(
      { params: { course_code: 'BCS501' }, body: { course_name: 'SE & PM', sem: 5 }, session: { dept_id: 'MITMCSE6724' }, query: {} },
      resCourseUpd
    );

    const resCourseDel = createMockRes();
    await courseController.deleteCourse(
      { params: { course_code: 'BCS501' }, body: {}, session: { dept_id: 'MITMCSE6724' }, query: {} },
      resCourseDel
    );

    expect(activityCalls.map((c) => `${c.action_type}:${c.entity}`)).toEqual([
      'CREATE:FACULTY',
      'CREATE:COURSE',
      'UPDATE:COURSE',
      'DELETE:COURSE'
    ]);
  });

  it('6. server.js keeps 30-minute session cookie window and per-session WebSocket tab tracking', () => {
    const serverSrc = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
    expect(serverSrc).toContain('maxAge: 30 * 60 * 1000');
    expect(serverSrc).toContain('sid:${socket.request.sessionID}');
  });
});
