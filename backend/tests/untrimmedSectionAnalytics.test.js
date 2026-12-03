import { describe, it, expect, beforeEach, vi } from 'vitest';

let capturedQueries = [];

const createBuilder = (tableName) => {
  const queryContext = { 
    table: tableName, 
    selectRaw: [], 
    whereRawCalls: [], 
    joinCalls: [],
    andWhereCalls: []
  };
  capturedQueries.push(queryContext);

  const builder = {
    where: vi.fn().mockReturnThis(),
    whereRaw: vi.fn((rawSql, bindings) => {
      queryContext.whereRawCalls.push({ rawSql, bindings });
      return builder;
    }),
    andWhere: vi.fn(function (predicate) {
      if (typeof predicate === 'function') {
        const subBuilder = {
          whereRaw: vi.fn((rawSql, bindings) => {
            queryContext.whereRawCalls.push({ rawSql, bindings });
            return subBuilder;
          }),
          andWhere: vi.fn((col, val) => {
            queryContext.andWhereCalls.push({ col, val });
            return subBuilder;
          }),
          andWhereRaw: vi.fn((rawSql, bindings) => {
            queryContext.whereRawCalls.push({ rawSql, bindings });
            return subBuilder;
          })
        };
        predicate.call(subBuilder);
      }
      return builder;
    }),
    andWhereRaw: vi.fn((rawSql, bindings) => {
      queryContext.whereRawCalls.push({ rawSql, bindings });
      return builder;
    }),
    join: vi.fn((joinTable, joinFn) => {
      const joinContext = {
        on: vi.fn().mockReturnThis(),
        andOn: vi.fn().mockReturnThis()
      };
      if (typeof joinFn === 'function') {
        joinFn.call(joinContext);
      }
      queryContext.joinCalls.push({ table: joinTable, context: joinContext });
      return builder;
    }),
    leftJoin: vi.fn((joinTable, joinFn) => {
      const joinContext = {
        on: vi.fn().mockReturnThis(),
        andOn: vi.fn().mockReturnThis()
      };
      if (typeof joinFn === 'function') {
        joinFn.call(joinContext);
      }
      queryContext.joinCalls.push({ table: joinTable, isLeft: true, context: joinContext });
      return builder;
    }),
    select: vi.fn((...args) => {
      queryContext.selectRaw.push(...args);
      return builder;
    }),
    groupBy: vi.fn().mockReturnThis(),
    groupByRaw: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    orderByRaw: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    then: vi.fn((resolve) => resolve([])),
    first: vi.fn(async () => {
      if (tableName === 'global_faculty') {
        return { faculty_id: 'FAC001', name: 'Dr. Ramesh', email: 'ramesh@mitmysore.in', dept_id: 'CSE', position: 'Professor' };
      }
      if (tableName === 'global_faculty as f') {
        return { faculty_id: 'FAC001', name: 'Dr. Ramesh', email: 'ramesh@mitmysore.in', dept_id: 'CSE', position: 'Professor', dept_name: 'CSE' };
      }
      if (tableName === 'global_faculty_scorecards as sc') {
        return { avg_rating: '4.65', total_feedback: 80, excellent: 50, good: 20, average: 8, poor: 2 };
      }
      return { active_sessions: 2 };
    })
  };

  // Make query object thenable for `await query`
  builder[Symbol.toStringTag] = 'Promise';
  builder.then = (onFulfilled) => {
    if (tableName === 'global_assign as a') {
      return Promise.resolve([
        { course_code: '21CS51', course_name: 'Management & Entrepreneurship', sem: 5, section: 'A ', total_students: 65, completed_students: 60 }
      ]).then(onFulfilled);
    }
    return Promise.resolve([]).then(onFulfilled);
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

const { getFacultyAnalytics, getTopFaculties } = require('../controllers/analyticsController');

describe('Untrimmed Section & Course Mismatch Analytics Suite', () => {
  beforeEach(() => {
    capturedQueries = [];
    mockDb.mockClear();
    mockDb.raw.mockClear();
  });

  it('1. Sanitizes filter parameters and enforces UPPER(TRIM()) on section and course_id', async () => {
    const req = {
      params: { faculty_id: '  fac001  ' },
      query: { course_id: '  21cs51  ', sem: '5', section: '  a  ' },
      session: { role: 'admin' }
    };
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

    await getFacultyAnalytics(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.avgRating).toBe('4.65');

    // Verify scorecard filter applied UPPER(TRIM(sc.course_id)) and UPPER(TRIM(s.section))
    const scorecardFilters = capturedQueries.filter(q => 
      q.whereRawCalls.some(call => call.rawSql && call.rawSql.includes('UPPER(TRIM(sc.course_id)) = ?'))
    );
    expect(scorecardFilters.length).toBeGreaterThanOrEqual(1);

    const matchCall = scorecardFilters[0].whereRawCalls.find(c => c.rawSql.includes('UPPER(TRIM(sc.course_id)) = ?'));
    expect(matchCall.bindings).toEqual(['21CS51']);

    const sectionCall = scorecardFilters[0].whereRawCalls.find(c => c.rawSql.includes('UPPER(TRIM(s.section)) = ?'));
    expect(sectionCall.bindings).toEqual(['A']);
  });

  it('2. Tolerates section whitespace in assigned subjects total & completed subqueries', async () => {
    const req = {
      params: { faculty_id: 'FAC001' },
      query: {},
      session: { role: 'department', dept_id: 'CSE' }
    };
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

    await getFacultyAnalytics(req, res);

    const assignQuery = capturedQueries.find(q => q.table === 'global_assign as a');
    expect(assignQuery).toBeDefined();

    // Check raw SQL selections for UPPER(TRIM(s.section)) = UPPER(TRIM(a.section))
    const rawSqls = assignQuery.selectRaw.map(item => item?.sql || String(item));
    const hasTrimmedSectionSubquery = rawSqls.some(sql => 
      sql && sql.includes('UPPER(TRIM(s.section)) = UPPER(TRIM(a.section))')
    );
    expect(hasTrimmedSectionSubquery).toBe(true);
  });

  it('3. Joins activeSessionsQuery with UPPER(TRIM(a.section)) = UPPER(TRIM(s.section))', async () => {
    const req = {
      params: { faculty_id: 'FAC001' },
      query: {},
      session: { role: 'admin' }
    };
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

    await getFacultyAnalytics(req, res);

    const activeSessionQueries = capturedQueries.filter(q => 
      q.table === 'global_assign as a' && q.whereRawCalls.some(c => c.rawSql && c.rawSql.includes('s.status = ?'))
    );
    expect(activeSessionQueries.length).toBe(1);

    // Check mockDb.raw invocations for UPPER(TRIM(a.section)) = UPPER(TRIM(s.section))
    const rawCalls = mockDb.raw.mock.calls.map(call => call[0]);
    const hasTrimmedJoin = rawCalls.some(sql => 
      typeof sql === 'string' && sql.includes('UPPER(TRIM(a.section)) = UPPER(TRIM(s.section))')
    );
    expect(hasTrimmedJoin).toBe(true);
  });

  it('4. Joins getTopFaculties with case and trim normalization across all tables', async () => {
    const req = {
      session: { dept_id: 'CSE' }
    };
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

    await getTopFaculties(req, res);

    expect(res.statusCode).toBe(200);

    const topFacultyQuery = capturedQueries.find(q => q.table === 'global_faculty as f');
    expect(topFacultyQuery).toBeDefined();

    // Verify mockDb.raw joins normalize faculty_id, course_code, and session_id
    const rawCalls = mockDb.raw.mock.calls.map(call => call[0]);
    expect(rawCalls.some(sql => typeof sql === 'string' && sql.includes('UPPER(TRIM(f.faculty_id)) = UPPER(TRIM(fc.faculty_id))'))).toBe(true);
    expect(rawCalls.some(sql => typeof sql === 'string' && sql.includes('UPPER(TRIM(fc.course_code)) = UPPER(TRIM(c.course_code))'))).toBe(true);
    expect(rawCalls.some(sql => typeof sql === 'string' && sql.includes('UPPER(TRIM(fr.session_id)) = UPPER(TRIM(s.session_id))'))).toBe(true);
  });
});

