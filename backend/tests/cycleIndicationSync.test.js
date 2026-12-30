import { describe, it, expect, vi, beforeEach } from 'vitest';
const fs = require('fs');
const path = require('path');

const createMockRes = () => ({
  statusCode: 200,
  body: null,
  headers: {},
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(data) {
    this.body = data;
    return this;
  },
  setHeader(k, v) {
    this.headers[k] = v;
  }
});

let mockState = {};

const createMockBuilder = (tableName) => {
  const resolveRows = () => {
    if (tableName === 'global_sessions') return mockState.sessions || [];
    if (tableName === 'global_feedback_questions') return mockState.questions || [];
    if (tableName === 'department') return mockState.departments || [];
    return [];
  };

  const builder = {
    where: vi.fn(() => builder),
    whereRaw: vi.fn(() => builder),
    orderBy: vi.fn(() => builder),
    first: vi.fn(async () => resolveRows()[0] || null),
    then: (resolve, reject) => Promise.resolve(resolveRows()).then(resolve, reject)
  };
  return builder;
};

const mockDb = vi.fn((tableName) => createMockBuilder(tableName));

require.cache[require.resolve('../config/db')] = {
  id: require.resolve('../config/db'),
  filename: require.resolve('../config/db'),
  loaded: true,
  exports: mockDb
};

const cacheService = require('../services/cacheService');
const feedbackController = require('../controllers/feedbackController');

describe('Cycle Indication Sync & CORS Header Exposure', () => {
  beforeEach(() => {
    cacheService.delPattern('questions:');
    mockState = {};
  });

  it('1. server.js exposes X-Session-Cycle and X-Session-Total-Cycles in CORS headers', () => {
    const serverSrc = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
    expect(serverSrc).toContain('exposedHeaders:');
    expect(serverSrc).toContain('X-Session-Cycle');
    expect(serverSrc).toContain('X-Session-Total-Cycles');
  });

  it('2. getStudentQuestions sets X-Session-Cycle & X-Session-Total-Cycles on both MISS and HIT', async () => {
    mockState.sessions = [{
      session_id: 'S-CYCLE-1',
      dept_id: 'CSE',
      status: 'active',
      is_archived: 0,
      current_cycle: 3,
      total_cycles: 4
    }];
    mockState.questions = [{ question_id: 1, question_text: 'Clarity?', question_heading: 'Delivery' }];

    const missRes = createMockRes();
    await feedbackController.getStudentQuestions({ params: { session_id: 'S-CYCLE-1' } }, missRes);

    expect(missRes.statusCode).toBe(200);
    expect(missRes.headers['X-Cache-Status']).toBe('MISS');
    expect(missRes.headers['X-Session-Cycle']).toBe(3);
    expect(missRes.headers['X-Session-Total-Cycles']).toBe(4);
    expect(Array.isArray(missRes.body)).toBe(true);

    const hitRes = createMockRes();
    await feedbackController.getStudentQuestions({ params: { session_id: 'S-CYCLE-1' } }, hitRes);

    expect(hitRes.statusCode).toBe(200);
    expect(hitRes.headers['X-Cache-Status']).toBe('HIT');
    expect(hitRes.headers['X-Session-Cycle']).toBe(3);
    expect(hitRes.headers['X-Session-Total-Cycles']).toBe(4);
  });

  it('3. getFeedbackTiming includes live current_cycle and total_cycles in JSON body', async () => {
    mockState.sessions = [{
      session_id: 'S-CYCLE-2',
      dept_id: 'CSE',
      current_cycle: 2,
      total_cycles: 4
    }];
    mockState.departments = [{ dept_id: 'CSE', feedback_min_time_sec: 120 }];

    const res = createMockRes();
    await feedbackController.getFeedbackTiming({ params: { session_id: 'S-CYCLE-2' } }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      session_id: 'S-CYCLE-2',
      dept_id: 'CSE',
      min_time_sec: 120,
      is_timer_enabled: true,
      current_cycle: 2,
      total_cycles: 4
    });
  });
});
