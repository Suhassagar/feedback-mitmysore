import { describe, it, expect, vi, beforeEach } from 'vitest';
const fs = require('fs');
const path = require('path');

const createMockRes = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(data) {
    this.body = data;
    return this;
  }
});

let mockState = {};

const createMockBuilder = (tableName) => {
  const resolveRows = () => {
    if (tableName === 'global_directory') return [{ dept_id: 'CSE' }];
    if (tableName === 'global_students') return mockState.students || [];
    if (tableName === 'department') return [{ is_active: 1 }];
    if (tableName === 'global_sessions') return mockState.sessions || [];
    if (tableName === 'global_student_cycle_submissions') return mockState.cycleSubmissions || [];
    return [];
  };

  const makeThenable = (val) => {
    const p = Promise.resolve(val);
    p.catch = p.catch.bind(p);
    p.onConflict = vi.fn(() => ({
      merge: vi.fn(async () => 1)
    }));
    return p;
  };

  const builder = {
    where: vi.fn(() => builder),
    andWhere: vi.fn(() => builder),
    whereRaw: vi.fn(() => builder),
    whereNot: vi.fn(() => builder),
    select: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    insert: vi.fn(() => makeThenable([1])),
    update: vi.fn(() => {
      const p = Promise.resolve(1);
      p.catch = p.catch.bind(p);
      return p;
    }),
    first: vi.fn(async () => resolveRows()[0] || null),
    then: (resolve, reject) => Promise.resolve(resolveRows()).then(resolve, reject)
  };
  return builder;
};

const mockDb = vi.fn((tableName) => createMockBuilder(tableName));
mockDb.raw = vi.fn((sql) => sql);
mockDb.fn = { now: () => '2026-12-31 11:55:00' };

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
    logActivity: vi.fn(async () => {}),
    logSecurityAlert: vi.fn(async () => {})
  }
};

const authController = require('../controllers/authController');
const feedbackController = require('../controllers/feedbackController');

describe('Student Login & Consent WebSocket Event Hygiene', () => {
  beforeEach(() => {
    mockState = {
      students: [{ usn: '4MH23CS001', name: 'Asha', dept_id: 'CSE', sem: 5, section: 'A', enrollment_status: 'active' }],
      sessions: [{ session_id: 'S5A01', dept_id: 'CSE', sem: 5, section: 'A', status: 'active', current_cycle: 1, total_cycles: 4 }],
      cycleSubmissions: []
    };
  });

  it('1. studentLogin emits STUDENT_PARTICIPATION_UPDATED and does NOT emit NEW_FEEDBACK_RECEIVED', async () => {
    const emitted = [];
    const mockIo = { emit: vi.fn((event, payload) => emitted.push({ event, payload })) };
    const req = {
      body: { usn: '4MH23CS001', session_id: 'S5A01' },
      app: { get: (k) => (k === 'io' ? mockIo : null) },
      session: { regenerate: (cb) => cb(null) }
    };
    const res = createMockRes();

    await authController.studentLogin(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(emitted.map((e) => e.event)).toEqual(['STUDENT_PARTICIPATION_UPDATED']);
    expect(emitted[0].payload).toMatchObject({
      session_id: 'S5A01',
      dept_id: 'CSE',
      student_usn: '4MH23CS001',
      status: 'pending'
    });
  });

  it('1b. studentLogin rejects students who already submitted for the active cycle with HTTP 409', async () => {
    mockState.cycleSubmissions = [{ session_id: 'S5A01', student_usn: '4MH23CS001', cycle_number: 1 }];
    const emitted = [];
    const mockIo = { emit: vi.fn((event, payload) => emitted.push({ event, payload })) };
    const req = {
      body: { usn: '4MH23CS001', session_id: 'S5A01' },
      app: { get: (k) => (k === 'io' ? mockIo : null) },
      session: { regenerate: (cb) => cb(null) }
    };
    const res = createMockRes();

    await authController.studentLogin(req, res);

    expect(res.statusCode).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('CYCLE_ALREADY_SUBMITTED');
    expect(res.body.current_cycle).toBe(1);
    expect(emitted).toHaveLength(0);
  });

  it('2. recordConsent emits STUDENT_PARTICIPATION_UPDATED and does NOT emit NEW_FEEDBACK_RECEIVED', async () => {
    const emitted = [];
    const mockIo = { emit: vi.fn((event, payload) => emitted.push({ event, payload })) };
    const req = {
      body: { session_id: 'S5A01' },
      session: { role: 'student', usn: '4MH23CS001', session_id: 'S5A01', dept_id: 'CSE' },
      app: { get: (k) => (k === 'io' ? mockIo : null) }
    };
    const res = createMockRes();

    await feedbackController.recordConsent(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(emitted.map((e) => e.event)).toEqual(['STUDENT_PARTICIPATION_UPDATED']);
    expect(emitted[0].payload.status).toBe('pending');
  });

  it('3. submissionQueue.js retains NEW_FEEDBACK_RECEIVED for actual submitted feedback', () => {
    const queueSrc = fs.readFileSync(path.join(__dirname, '../services/submissionQueue.js'), 'utf8');
    expect(queueSrc).toContain('emit("NEW_FEEDBACK_RECEIVED"');
  });
});
