import { describe, it, expect, vi, beforeEach } from 'vitest';

let mockSessions = [];
let mockScorecards = [];
let mockStudents = [];
let mockStudentGroupCounts = [];
let mockCycleSubCounts = [];
let capturedSocketEvents = [];
let totalTrxCalls = 0;
let mockTrxCommitCalled = false;
let mockTrxRollbackCalled = false;
let deletedFromTables = [];

const createMockQueryBuilder = (tableName) => {
  let whereConditions = {};

  const builder = {
    where: vi.fn(function (condition) {
      if (typeof condition === 'object') {
        whereConditions = { ...whereConditions, ...condition };
      }
      return builder;
    }),
    whereRaw: vi.fn(function () {
      return builder;
    }),
    whereNot: vi.fn(function () {
      return builder;
    }),
    whereIn: vi.fn(function () {
      return builder;
    }),
    count: vi.fn(function () {
      return builder;
    }),
    countDistinct: vi.fn(function () {
      return builder;
    }),
    groupBy: vi.fn(function () {
      return builder;
    }),
    andWhere: vi.fn(function (condition) {
      if (typeof condition === 'object') {
        whereConditions = { ...whereConditions, ...condition };
      }
      return builder;
    }),
    andWhereRaw: vi.fn(function () {
      return builder;
    }),
    forUpdate: vi.fn(function () {
      if (tableName === 'global_sessions') {
        const match = mockSessions.find(s => s.session_id === whereConditions.session_id);
        return Promise.resolve(match ? [match] : []);
      }
      return Promise.resolve([]);
    }),
    first: vi.fn(async () => {
      if (tableName === 'global_sessions') {
        return mockSessions.find(s => s.session_id === whereConditions.session_id) || null;
      }
      if (tableName === 'department') {
        return { dept_id: 'CSE', feedback_min_time_sec: 0 };
      }
      if (tableName === 'global_students') {
        return mockStudents.find(st => st.usn === whereConditions.usn) || null;
      }
      return null;
    }),
    update: vi.fn(async (updateData) => {
      if (tableName === 'global_sessions') {
        const match = mockSessions.find(s => s.session_id === whereConditions.session_id);
        if (match) {
          Object.assign(match, updateData);
          return 1;
        }
        return 0;
      }
      if (tableName === 'global_students') {
        return 1;
      }
      return 0;
    }),
    del: vi.fn(async () => {
      deletedFromTables.push(tableName);
      return 1;
    }),
    insert: vi.fn(async () => [1]),
    select: vi.fn(function () {
      return builder;
    }),
    orderBy: vi.fn(function () {
      return builder;
    }),
    then: function (resolve, reject) {
      let rows = [];
      if (tableName === 'global_sessions' || tableName === 'global_sessions as s') {
        rows = mockSessions.filter(s => !s.is_archived && s.status !== 'archived');
      } else if (tableName === 'global_students') {
        rows = mockStudentGroupCounts;
      } else if (tableName === 'global_student_cycle_submissions') {
        rows = mockCycleSubCounts;
      }
      return Promise.resolve(rows).then(resolve, reject);
    }
  };

  return builder;
};

const mockDbTrx = vi.fn((tableName) => {
  totalTrxCalls++;
  return createMockQueryBuilder(tableName);
});
mockDbTrx.commit = vi.fn(async () => { mockTrxCommitCalled = true; });
mockDbTrx.rollback = vi.fn(async () => { mockTrxRollbackCalled = true; });

const mockDb = vi.fn((tableName) => createMockQueryBuilder(tableName));
mockDb.fn = { now: () => '2026-11-15 12:00:00' };
mockDb.raw = vi.fn((sql, bindings) => ({ sql, bindings }));
mockDb.transaction = vi.fn(async () => mockDbTrx);

// Mock require.cache before loading controllers
require.cache[require.resolve('../config/db')] = {
  id: require.resolve('../config/db'),
  filename: require.resolve('../config/db'),
  loaded: true,
  exports: mockDb
};

const logger = require('../utils/logger');
const logActivitySpy = vi.fn(async () => {});
logger.logActivity = logActivitySpy;

const cacheService = require('../services/cacheService');
const sessionController = require('../controllers/sessionController');
const feedbackController = require('../controllers/feedbackController');

describe('Session Lifecycle, Inactive Guard & Two-Stage Archival Suite', () => {
  const mockIo = {
    emit: vi.fn((eventName, payload) => {
      capturedSocketEvents.push({ eventName, payload });
    })
  };

  beforeEach(() => {
    mockSessions = [
      { session_id: 'SESS_ACTIVE_1', dept_id: 'CSE', sem: 5, section: 'A', status: 'active', is_archived: 0 },
      { session_id: 'SESS_INACTIVE_2', dept_id: 'CSE', sem: 5, section: 'B', status: 'inactive', is_archived: 0 },
      { session_id: 'SESS_ARCHIVED_3', dept_id: 'CSE', sem: 3, section: 'A', status: 'archived', is_archived: 1, archived_at: '2026-11-01 10:00:00' }
    ];
    mockStudents = [
      { usn: '4MH21CS001', dept_id: 'CSE', session_id: 'SESS_ACTIVE_1', feedback_given: 'pending' }
    ];
    mockStudentGroupCounts = [];
    mockCycleSubCounts = [];
    capturedSocketEvents = [];
    cacheService.flush();
    logActivitySpy.mockReset();
    logActivitySpy.mockImplementation(async () => {});
    deletedFromTables = [];
    totalTrxCalls = 0;
    mockTrxCommitCalled = false;
    mockTrxRollbackCalled = false;

    mockDb.mockClear();
    mockDbTrx.mockClear();
  });

  it('1. Toggle Status: Flips session between active <-> inactive and broadcasts WebSocket event', async () => {
    const req = {
      params: { id: 'SESS_ACTIVE_1' },
      session: { role: 'department', dept_id: 'CSE' },
      app: { get: vi.fn((name) => name === 'io' ? mockIo : null) }
    };
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; return this; }
    };

    // Toggle SESS_ACTIVE_1 from active -> inactive
    await sessionController.toggleSessionStatus(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('inactive');
    expect(mockSessions[0].status).toBe('inactive');

    // Verify WebSocket broadcast
    expect(capturedSocketEvents.length).toBe(1);
    expect(capturedSocketEvents[0].eventName).toBe('SESSION_STATUS_CHANGED');
    expect(capturedSocketEvents[0].payload.session_id).toBe('SESS_ACTIVE_1');
    expect(capturedSocketEvents[0].payload.status).toBe('inactive');

    // Toggle SESS_ACTIVE_1 back from inactive -> active
    await sessionController.toggleSessionStatus(req, res);
    expect(res.body.status).toBe('active');
    expect(mockSessions[0].status).toBe('active');
  });

  it('2. Soft-Delete Archive: Moving a session to archive sets is_archived = 1 without deleting scorecards', async () => {
    const req = {
      params: { id: 'SESS_ACTIVE_1' },
      session: { role: 'department', dept_id: 'CSE' },
      app: { get: vi.fn((name) => name === 'io' ? mockIo : null) }
    };
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; return this; }
    };

    await sessionController.archiveSession(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.is_archived).toBe(true);
    expect(mockSessions[0].is_archived).toBe(1);
    expect(mockSessions[0].status).toBe('archived');

    // Crucial: No cascade deletes were called (Zero ratings/scorecards lost!)
    expect(deletedFromTables).toEqual([]);
    expect(mockTrxCommitCalled).toBe(true);
  });

  it('3. Inactive Guard: Rejects submitFeedback with HTTP 410 when session is inactive or archived', async () => {
    // Attempt submission against inactive session
    const reqInactive = {
      session: { role: 'student', usn: '4MH21CS001', session_id: 'SESS_INACTIVE_2', dept_id: 'CSE' },
      body: {
        session_id: 'SESS_INACTIVE_2',
        facultyList: [{ faculty_id: 'F1', course_id: 'C1', feedback: { 1: 4 } }],
        idempotency_key: 'test_token_1'
      }
    };
    const resInactive = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; return this; }
    };

    await feedbackController.submitFeedback(reqInactive, resInactive);

    expect(resInactive.statusCode).toBe(410);
    expect(resInactive.body.error).toBe('SESSION_EXPIRED');

    // Attempt submission against archived session
    const reqArchived = {
      session: { role: 'student', usn: '4MH21CS001', session_id: 'SESS_ARCHIVED_3', dept_id: 'CSE' },
      body: {
        session_id: 'SESS_ARCHIVED_3',
        facultyList: [{ faculty_id: 'F1', course_id: 'C1', feedback: { 1: 4 } }],
        idempotency_key: 'test_token_2'
      }
    };
    const resArchived = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; return this; }
    };

    await feedbackController.submitFeedback(reqArchived, resArchived);

    expect(resArchived.statusCode).toBe(410);
    expect(resArchived.body.error).toBe('SESSION_EXPIRED');
  });

  it('4. Restore Session: Restores an archived session back to inactive status', async () => {
    const req = {
      params: { id: 'SESS_ARCHIVED_3' },
      session: { role: 'department', dept_id: 'CSE' }
    };
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; return this; }
    };

    await sessionController.restoreSession(req, res);

    expect(res.statusCode).toBe(200);
    expect(mockSessions[2].is_archived).toBe(0);
    expect(mockSessions[2].status).toBe('inactive');
  });

  it('5. Two-Stage Purge: Rejects purge of unarchived session, executes 8-table cascade ONLY on archived session', async () => {
    // Step 5a: Purge active session (Must fail!)
    const reqActive = {
      params: { id: 'SESS_ACTIVE_1' },
      session: { role: 'department', dept_id: 'CSE' }
    };
    const resActive = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; return this; }
    };

    await sessionController.purgeSession(reqActive, resActive);
    expect(resActive.statusCode).toBe(400);
    expect(resActive.body.error).toContain('You must archive it first');
    expect(mockTrxRollbackCalled).toBe(true);

    // Step 5b: Purge archived session (Must succeed with cascade)
    deletedFromTables = [];
    mockTrxCommitCalled = false;

    const reqArchived = {
      params: { id: 'SESS_ARCHIVED_3' },
      session: { role: 'department', dept_id: 'CSE' }
    };
    const resArchived = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; return this; }
    };

    await sessionController.purgeSession(reqArchived, resArchived);

    expect(resArchived.statusCode).toBe(200);
    expect(mockTrxCommitCalled).toBe(true);

    // Verify all 8 data tables plus global_sessions were purged
    expect(deletedFromTables).toContain('global_student_feedback');
    expect(deletedFromTables).toContain('global_student_cycle_submissions');
    expect(deletedFromTables).toContain('global_faculty_scorecards');
    expect(deletedFromTables).toContain('global_session_remarks');
    expect(deletedFromTables).toContain('global_faculty_remarks');
    expect(deletedFromTables).toContain('global_section_remarks');
    expect(deletedFromTables).toContain('global_submission_deadletter');
    expect(deletedFromTables).toContain('global_sessions');
  });

  it('6. Toggle Optimization: Updates warm session cache in place and responds without waiting on slow logActivity', async () => {
    cacheService.set('sessions:dept:CSE', [
      { session_id: 'SESS_ACTIVE_1', status: 'active', dept_id: 'CSE' }
    ], 30);
    cacheService.set('sessions:dept:ALL', [
      { session_id: 'SESS_ACTIVE_1', status: 'active', dept_id: 'CSE' }
    ], 30);
    cacheService.set('questions:session:SESS_ACTIVE_1', [{ question_id: 1 }], 60);

    // Simulate a slow remote TiDB audit-log insert (150ms)
    let logFinished = false;
    logActivitySpy.mockImplementation(() => new Promise(resolve => {
      setTimeout(() => {
        logFinished = true;
        resolve();
      }, 150);
    }));

    const req = {
      params: { id: 'SESS_ACTIVE_1' },
      session: { role: 'department', dept_id: 'CSE' },
      app: { get: vi.fn((name) => name === 'io' ? mockIo : null) }
    };
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; return this; }
    };

    await sessionController.toggleSessionStatus(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('inactive');
    // Response returned before slow audit insert completed
    expect(logFinished).toBe(false);
    expect(logActivitySpy).toHaveBeenCalledTimes(1);

    // Warm session cache entries were patched in place instead of wiped
    expect(cacheService.get('sessions:dept:CSE')[0].status).toBe('inactive');
    expect(cacheService.get('sessions:dept:ALL')[0].status).toBe('inactive');
    // Question cache for sessions was invalidated
    expect(cacheService.get('questions:session:SESS_ACTIVE_1')).toBeUndefined();
  });

  it('7. getSessions Batched Aggregation: Computes turnout from grouped queries and serves warm cache hits', async () => {
    mockSessions[0].current_cycle = 2;
    mockStudentGroupCounts = [
      { dept_id: 'cse ', sem: 5, section: ' a ', cnt: 10 },
      { dept_id: 'CSE', sem: 5, section: 'A', cnt: 5 }
    ];
    mockCycleSubCounts = [
      { session_id: 'SESS_ACTIVE_1', cycle_number: 2, cnt: 6 },
      { session_id: 'SESS_ACTIVE_1', cycle_number: 1, cnt: 15 }
    ];

    const createRes = () => ({
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; return this; }
    });

    const req = {
      session: { role: 'department', dept_id: 'CSE' },
      query: { dept: 'CSE' }
    };

    const res1 = createRes();
    await sessionController.getSessions(req, res1);

    expect(res1.statusCode).toBe(200);
    expect(res1.headers['X-Cache-Status']).toBe('MISS');
    const sess1 = res1.body.find(s => s.session_id === 'SESS_ACTIVE_1');
    expect(sess1.total_students).toBe(15);
    expect(sess1.completed_students).toBe(6);
    expect(sess1.turnout_pct).toBe(40);

    const res2 = createRes();
    await sessionController.getSessions(req, res2);
    expect(res2.statusCode).toBe(200);
    expect(res2.headers['X-Cache-Status']).toBe('HIT');
  });
});
