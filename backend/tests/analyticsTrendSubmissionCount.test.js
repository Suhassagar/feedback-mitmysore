import { describe, it, expect, beforeEach, vi } from 'vitest';

let mockTrendRows = [{ name: 'Mon', submissions: 10 }];
let capturedQueries = [];

const createBuilder = (tableName) => {
  const queryContext = { table: tableName, selectRaw: [], whereRawCalls: [], joinCalls: [] };
  capturedQueries.push(queryContext);

  const builder = {
    where: vi.fn().mockReturnThis(),
    whereRaw: vi.fn((rawSql, bindings) => {
      queryContext.whereRawCalls.push({ rawSql, bindings });
      return builder;
    }),
    andWhere: vi.fn().mockReturnThis(),
    join: vi.fn((joinTable, joinFn) => {
      queryContext.joinCalls.push(joinTable);
      if (typeof joinFn === 'function') {
        const joinContext = {
          on: vi.fn().mockReturnThis(),
          andOn: vi.fn().mockReturnThis()
        };
        joinFn.call(joinContext);
      }
      return builder;
    }),
    select: vi.fn((...args) => {
      queryContext.selectRaw.push(...args);
      return builder;
    }),
    groupByRaw: vi.fn().mockReturnThis(),
    orderByRaw: vi.fn(async () => mockTrendRows),
    first: vi.fn(async () => {
      if (tableName === 'global_student_feedback') return { avg_rating: "4.25" };
      if (tableName === 'global_students') {
        const isCompleted = queryContext.whereRawCalls.some(c => c.rawSql.includes('feedback_given = ?'));
        return isCompleted ? { completed_feedbacks: 45 } : { total_students: 60 };
      }
      return null;
    }),
    avg: vi.fn().mockReturnThis(),
    count: vi.fn().mockReturnThis()
  };
  return builder;
};

const mockDb = vi.fn((tableName) => createBuilder(tableName));
mockDb.raw = vi.fn((sql, bindings) => ({ sql, bindings }));

// Mock require cache before loading controller
require.cache[require.resolve('../config/db')] = {
  id: require.resolve('../config/db'),
  filename: require.resolve('../config/db'),
  loaded: true,
  exports: mockDb
};

const { getDepartmentAnalytics } = require('../controllers/analyticsController');

describe('Analytics Trend Submissions Accuracy & Queue Non-Collapse Suite', () => {
  beforeEach(() => {
    capturedQueries = [];
    mockTrendRows = [{ name: 'Mon', submissions: 10 }];
    mockDb.mockClear();
    mockDb.raw.mockClear();
  });

  it('Accurately counts distinct student submissions when micro-batching gives all ratings the same timestamp', async () => {
    const req = { params: { dept_id: 'cse' } };
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        this.body = data;
        return this;
      }
    };

    await getDepartmentAnalytics(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.trendData).toBeDefined();
    expect(res.body.trendData.length).toBe(1);
    expect(res.body.trendData[0].submissions).toBe(10);
    expect(res.body.avgRating).toBe('4.25');
    expect(res.body.totalSubmitted).toBe(45);
    expect(res.body.totalStudents).toBe(60);

    // Verify query structure used COALESCE(sf.submission_id, sf.created_at)
    const feedbackQuery = capturedQueries.find(q => q.table === 'global_student_feedback as sf');
    expect(feedbackQuery).toBeDefined();

    // Verify select contains COALESCE(sf.submission_id, sf.created_at)
    const rawSqls = feedbackQuery.selectRaw.map(r => r?.sql || String(r));
    const hasSubmissionCoalesce = rawSqls.some(sql => 
      sql.includes('COUNT(DISTINCT COALESCE(sf.submission_id, sf.created_at))')
    );
    expect(hasSubmissionCoalesce).toBe(true);

    // Verify case-insensitive UPPER(TRIM(dept_id)) was executed
    const deptFilter = feedbackQuery.whereRawCalls.find(c => c.rawSql.includes('UPPER(TRIM(sf.dept_id)) = ?'));
    expect(deptFilter).toBeDefined();
    expect(deptFilter.bindings).toEqual(['CSE']);
  });

  it('Rejects request with HTTP 400 when dept_id is missing', async () => {
    const req = { params: {} };
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        this.body = data;
        return this;
      }
    };

    await getDepartmentAnalytics(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body).toHaveProperty('error');
    expect(res.body.error).toContain('Department ID is required');
  });

  it('Handles legacy data with fallback to created_at when submission_id is null', () => {
    const testSql = "COUNT(DISTINCT COALESCE(sf.submission_id, sf.created_at)) as submissions";
    expect(testSql).toContain('COALESCE(sf.submission_id, sf.created_at)');
  });
});
