import { describe, it, expect, vi, beforeEach } from 'vitest';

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

let queryLog = [];
let mockResponses = {};

const createMockBuilder = (tableName) => {
  const ops = {
    table: tableName,
    wheres: [],
    limitVal: null,
    offsetVal: null,
    countCalled: false,
    distinctCalled: false,
    groupByCols: []
  };

  const resolveRows = () => {
    if (tableName === 'global_students') {
      if (ops.countCalled && ops.groupByCols.length > 0) {
        if (ops.groupByCols.includes('sem')) {
          return mockResponses.semSecRows || [{ sem: 3, sec: 'A', cnt: 18 }, { sem: 3, sec: 'B', cnt: 12 }];
        }
        return mockResponses.studentStatusRows || [
          { status_key: 'active', cnt: 30 },
          { status_key: 'graduated', cnt: 4 }
        ];
      }
      if (ops.countCalled) {
        return [{ count: mockResponses.studentTotal ?? 30 }];
      }
      return mockResponses.studentRows || [];
    }

    if (tableName.startsWith('global_faculty')) {
      if (ops.countCalled) return [{ count: mockResponses.facultyTotal ?? 22 }];
      return mockResponses.facultyRows || [];
    }

    if (tableName.startsWith('global_sessions')) {
      if (ops.countCalled && ops.groupByCols.length > 0) {
        return mockResponses.sessionStatusRows || [
          { status_key: 'active', cnt: 6 },
          { status_key: 'inactive', cnt: 14 }
        ];
      }
      if (ops.countCalled) return [{ count: mockResponses.sessionTotal ?? 20 }];
      return mockResponses.sessionRows || [];
    }

    if (tableName === 'global_department_activity_logs') {
      if (ops.distinctCalled) return mockResponses.logDepts || [{ dept_id: 'CSE' }, { dept_id: 'ECE' }];
      if (ops.countCalled && ops.groupByCols.length > 0) {
        return mockResponses.deptLogStatusRows || [
          { st: 'SUCCESS', cnt: 28 },
          { st: 'FAILED', cnt: 3 }
        ];
      }
      if (ops.countCalled) return [{ count: mockResponses.logTotal ?? 31 }];
      return mockResponses.logRows || [];
    }

    return [];
  };

  const builder = {
    join: vi.fn(() => builder),
    where: vi.fn((arg) => {
      ops.wheres.push(arg);
      return builder;
    }),
    whereRaw: vi.fn((sql, bindings) => {
      ops.wheres.push({ sql, bindings });
      return builder;
    }),
    whereNot: vi.fn(() => builder),
    whereNotIn: vi.fn(() => builder),
    andWhere: vi.fn(() => builder),
    andWhereNot: vi.fn(() => builder),
    andWhereRaw: vi.fn(() => builder),
    select: vi.fn(() => builder),
    distinct: vi.fn(() => {
      ops.distinctCalled = true;
      return builder;
    }),
    count: vi.fn(() => {
      ops.countCalled = true;
      return builder;
    }),
    groupBy: vi.fn((...cols) => {
      ops.groupByCols.push(...cols);
      return builder;
    }),
    orderBy: vi.fn(() => builder),
    limit: vi.fn((n) => {
      ops.limitVal = n;
      queryLog.push({ table: tableName, limit: n, offset: ops.offsetVal });
      return builder;
    }),
    offset: vi.fn((n) => {
      ops.offsetVal = n;
      queryLog.push({ table: tableName, limit: ops.limitVal, offset: n });
      return builder;
    }),
    clone: vi.fn(() => createMockBuilder(tableName)),
    first: vi.fn(async () => {
      const list = resolveRows();
      return list[0] || null;
    }),
    then: (resolve, reject) => Promise.resolve(resolveRows()).then(resolve, reject)
  };

  return builder;
};

const mockDb = vi.fn((tableName) => createMockBuilder(tableName));
mockDb.raw = vi.fn((sql, bindings) => ({ sql, bindings }));
mockDb.fn = { now: () => '2026-12-20 13:30:00' };

require.cache[require.resolve('../config/db')] = {
  id: require.resolve('../config/db'),
  filename: require.resolve('../config/db'),
  loaded: true,
  exports: mockDb
};

const studentController = require('../controllers/studentController');
const adminController = require('../controllers/adminController');

describe('15-Per-Page Server Pagination & Lightweight Summary Suite', () => {
  beforeEach(() => {
    queryLog = [];
    mockResponses = {};
  });

  it('1. studentController.getStudents returns 15-row paginated data and lightweight summary when requested', async () => {
    const sample15 = Array.from({ length: 15 }, (_, idx) => ({
      usn: `4MH23CS${String(idx + 1).padStart(3, '0')}`,
      name: `Student ${idx + 1}`,
      sem: 3,
      section: 'A'
    }));
    mockResponses.studentRows = sample15;
    mockResponses.studentTotal = 30;

    const req = {
      params: { dept_id: 'cse' },
      query: { page: '1', limit: '15', sem: '3', section: 'A', include_summary: 'true' }
    };
    const res = createMockRes();

    await studentController.getStudents(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.data).toHaveLength(15);
    expect(res.body.pagination).toEqual({
      total: 30,
      page: 1,
      limit: 15,
      totalPages: 2
    });
    expect(res.body.summary).toEqual({
      semCounts: { 3: 30 },
      sectionsBySem: { 3: ['A', 'B'] },
      sections: ['A', 'B'],
      activeTotal: 30,
      graduatedTotal: 4
    });
    expect(queryLog.some((q) => q.table === 'global_students' && q.limit === 15 && q.offset === 0)).toBe(true);
  });

  it('2. studentController.getStudents preserves legacy unpaginated array response when page/limit omitted', async () => {
    mockResponses.studentRows = [{ usn: '4MH23CS001', name: 'Asha' }];
    const res = createMockRes();

    await studentController.getStudents({ params: { dept_id: 'CSE' }, query: {} }, res);

    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toHaveLength(1);
  });

  it('3. adminController.getGlobalFaculties supports 15-per-page pagination and backward-compatible array', async () => {
    mockResponses.facultyRows = Array.from({ length: 7 }, (_, i) => ({
      faculty_id: `FAC${i + 16}`,
      name: `Faculty ${i + 16}`,
      dept_id: 'CSE',
      avg_rating: '4.50'
    }));
    mockResponses.facultyTotal = 22;

    const pagedRes = createMockRes();
    await adminController.getGlobalFaculties(
      { query: { page: '2', limit: '15', dept_id: 'CSE', search: 'Faculty' } },
      pagedRes
    );

    expect(pagedRes.statusCode).toBe(200);
    expect(pagedRes.body.data).toHaveLength(7);
    expect(pagedRes.body.pagination).toEqual({
      total: 22,
      page: 2,
      limit: 15,
      totalPages: 2
    });
    expect(queryLog.some((q) => q.limit === 15 && q.offset === 15)).toBe(true);

    const legacyRes = createMockRes();
    await adminController.getGlobalFaculties({ query: {} }, legacyRes);
    expect(Array.isArray(legacyRes.body)).toBe(true);
  });

  it('4. adminController.getGlobalSessions returns paginated rows + active/closed counts when page is given', async () => {
    mockResponses.sessionRows = [
      { session_id: 'S1', sem: 3, section: 'A', status: 'active', total_students: 60, completed_students: 45 }
    ];
    mockResponses.sessionTotal = 20;

    const res = createMockRes();
    await adminController.getGlobalSessions({ query: { page: '1', limit: '15', status: 'active' } }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.data[0].turnout_pct).toBe(75);
    expect(res.body.pagination).toEqual({ total: 20, page: 1, limit: 15, totalPages: 2 });
    expect(res.body.summary).toEqual({ activeCount: 6, closedCount: 14 });
  });

  it('5. adminController.getDepartmentLogs and getAdminAuditLogs support 15-row pagination with metrics', async () => {
    mockResponses.logRows = [{ log_id: 99, action_type: 'UPDATE', status: 'SUCCESS' }];
    mockResponses.logTotal = 31;

    const deptRes = createMockRes();
    await adminController.getDepartmentLogs(
      { params: { dept_id: 'CSE' }, query: { page: '1', limit: '15' }, session: { role: 'department', dept_id: 'CSE' } },
      deptRes
    );

    expect(deptRes.statusCode).toBe(200);
    expect(deptRes.body.pagination).toEqual({ total: 31, page: 1, limit: 15, totalPages: 3 });
    expect(deptRes.body.metrics).toEqual({ total: 31, success: 28, security: 3 });

    const adminRes = createMockRes();
    await adminController.getAdminAuditLogs({ query: { page: '2', limit: '15' } }, adminRes);

    expect(adminRes.statusCode).toBe(200);
    expect(adminRes.body.pagination).toEqual({ total: 31, page: 2, limit: 15, totalPages: 3 });
    expect(adminRes.body.departments).toEqual(['CSE', 'ECE']);
    expect(adminRes.body.metrics.uniqueUsers).toBe(2);
  });
});
