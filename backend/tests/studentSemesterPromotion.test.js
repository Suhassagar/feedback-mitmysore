import { describe, it, expect, vi, beforeEach } from 'vitest';

let mockStudents = [];
let mockSessions = [];
let mockPromotions = [];
let mockCycleTracking = [];
let mockCycleSubmissions = [];
let mockDirectory = [];
let nextPromoId = 1;
let capturedSocketEvents = [];

const normalizeTable = (raw) => String(raw || '').split(/\s+as\s+/i)[0].trim();

const createMockQueryBuilder = (rawTableName) => {
  const tableName = normalizeTable(rawTableName);
  const filters = [];
  let inFilter = null;
  let notFilter = null;
  let hasPostPromoFilter = false;
  let joinHistoryMode = false;

  const matchesRow = (row) => {
    for (const f of filters) {
      if (f.type === 'obj') {
        for (const [k, v] of Object.entries(f.cond)) {
          const col = k.includes('.') ? k.split('.')[1] : k;
          if (v === undefined) continue;
          if (col === 'enrollment_status' && v === 'active') {
            if ((row.enrollment_status || 'active') !== 'active') return false;
          } else if (String(row[col] ?? '') !== String(v ?? '')) {
            return false;
          }
        }
      } else if (f.type === 'activeEnrollment') {
        if ((row.enrollment_status || 'active') !== 'active') return false;
      } else if (f.type === 'unarchived') {
        if (row.is_archived === 1 || row.is_archived === true || row.status === 'archived') return false;
      } else if (f.type === 'notArchivedStatus') {
        if (row.status === 'archived') return false;
      } else if (f.type === 'rawDept') {
        if (String(row.dept_id || '').trim().toUpperCase() !== String(f.dept || '').trim().toUpperCase()) return false;
      } else if (f.type === 'gteSubmitted') {
        if (!row.submitted_at || String(row.submitted_at) < String(f.val)) return false;
      }
    }

    if (inFilter) {
      const col = inFilter.col.includes('.') ? inFilter.col.split('.')[1] : inFilter.col;
      const val = String(row[col] ?? '');
      if (!inFilter.vals.map(String).includes(val)) return false;
    }

    if (notFilter) {
      for (const [k, v] of Object.entries(notFilter)) {
        if (String(row[k] ?? '') === String(v ?? '')) return false;
      }
    }

    return true;
  };

  const getDataset = () => {
    if (tableName === 'global_students') return mockStudents;
    if (tableName === 'global_sessions') return mockSessions;
    if (tableName === 'global_student_promotions') return mockPromotions;
    if (tableName === 'global_student_cycle_tracking') return mockCycleTracking;
    if (tableName === 'global_student_cycle_submissions') return mockCycleSubmissions;
    if (tableName === 'global_directory') return mockDirectory;
    if (tableName === 'department') return [{ dept_id: 'CSE', dept_name: 'Computer Science', is_active: 1 }];
    return [];
  };

  const resolveRows = () => {
    if (tableName === 'global_student_cycle_tracking' && joinHistoryMode) {
      const sessionFilter = filters.find(f => f.type === 'obj' && f.cond['tr.session_id']);
      const cycleFilter = filters.find(f => f.type === 'obj' && f.cond['tr.cycle_number'] !== undefined);
      const sid = sessionFilter?.cond['tr.session_id'];
      const cyc = cycleFilter?.cond['tr.cycle_number'];
      return mockCycleTracking
        .filter(tr => (!sid || tr.session_id === sid) && (cyc === undefined || tr.cycle_number === cyc))
        .map(tr => {
          const st = mockStudents.find(s => s.usn === tr.student_usn) || {};
          const sub = mockCycleSubmissions.find(sb => sb.session_id === tr.session_id && sb.student_usn === tr.student_usn && sb.cycle_number === tr.cycle_number);
          return {
            usn: tr.student_usn,
            name: st.name || tr.student_usn,
            email: st.email || null,
            sem: st.sem,
            section: st.section,
            status: sub || tr.status === 'done' ? 'done' : tr.status || 'missing',
            first_login_at: tr.first_login_at || null,
            completed_at: tr.completed_at || null
          };
        });
    }
    if (hasPostPromoFilter && tableName === 'global_student_cycle_submissions') {
      return [];
    }
    return getDataset().filter(matchesRow);
  };

  const builder = {
    where: vi.fn(function (cond, op, val) {
      if (typeof cond === 'function') {
        const subFilters = [];
        const subCtx = {
          where: (c) => { subFilters.push(c); return subCtx; },
          orWhereNull: (col) => { subFilters.push({ orNull: col }); return subCtx; }
        };
        cond.call(subCtx);
        if (subFilters.some(s => s.enrollment_status === 'active')) {
          filters.push({ type: 'activeEnrollment' });
        } else if (subFilters.some(s => s.is_archived === 0 || s['s.is_archived'] === 0)) {
          filters.push({ type: 'unarchived' });
        }
      } else if (typeof cond === 'string' && op === '>=' && cond === 'submitted_at') {
        hasPostPromoFilter = true;
        filters.push({ type: 'gteSubmitted', val });
      } else if (typeof cond === 'object' && cond !== null) {
        filters.push({ type: 'obj', cond });
      }
      return builder;
    }),
    andWhere: vi.fn(function (cond) {
      return builder.where(cond);
    }),
    whereRaw: vi.fn(function (sql, bindings = []) {
      if (/UPPER\(.*dept_id.*\)\s*=\s*\?/i.test(sql) && bindings[0]) {
        filters.push({ type: 'rawDept', dept: bindings[0] });
      }
      return builder;
    }),
    whereIn: vi.fn(function (col, vals) {
      inFilter = { col, vals: vals || [] };
      return builder;
    }),
    whereNot: vi.fn(function (arg1, arg2) {
      if (typeof arg1 === 'string' && arg1 === 'status' && arg2 === 'archived') {
        filters.push({ type: 'notArchivedStatus' });
      } else if (typeof arg1 === 'object') {
        notFilter = arg1;
      }
      return builder;
    }),
    leftJoin: vi.fn(function () {
      if (tableName === 'global_student_cycle_tracking') joinHistoryMode = true;
      return builder;
    }),
    select: vi.fn(function () { return builder; }),
    orderBy: vi.fn(function () { return builder; }),
    limit: vi.fn(function () { return builder; }),
    forUpdate: vi.fn(function () { return builder; }),
    first: vi.fn(async () => resolveRows()[0] || null),
    update: vi.fn(async (data) => {
      const matched = resolveRows();
      for (const row of matched) {
        Object.assign(row, data);
      }
      return matched.length;
    }),
    insert: vi.fn(function (payload) {
      const items = Array.isArray(payload) ? payload : [payload];
      const insertedIds = [];
      for (const item of items) {
        if (tableName === 'global_student_promotions') {
          const row = { ...item, promotion_id: nextPromoId++, created_at: '2026-12-15 19:30:00', reverted_at: null };
          mockPromotions.push(row);
          insertedIds.push(row.promotion_id);
        } else if (tableName === 'global_student_cycle_tracking') {
          const exists = mockCycleTracking.some(
            t => t.session_id === item.session_id && t.student_usn === item.student_usn && t.cycle_number === item.cycle_number
          );
          if (!exists) mockCycleTracking.push({ ...item });
        } else if (tableName === 'global_directory') {
          mockDirectory.push({ ...item });
        }
      }
      const res = {
        onConflict: () => ({ ignore: async () => insertedIds, merge: async () => insertedIds }),
        catch: () => Promise.resolve(insertedIds),
        then: (resolve, reject) => Promise.resolve(insertedIds).then(resolve, reject)
      };
      return res;
    }),
    then: function (resolve, reject) {
      return Promise.resolve(resolveRows()).then(resolve, reject);
    }
  };

  return builder;
};

const mockDb = vi.fn((table) => createMockQueryBuilder(table));
mockDb.fn = { now: () => '2026-12-15 19:30:00' };
mockDb.raw = vi.fn((sql, bindings) => ({ sql, bindings }));
mockDb.transaction = vi.fn(async () => {
  const trx = vi.fn((table) => createMockQueryBuilder(table));
  trx.fn = mockDb.fn;
  trx.raw = mockDb.raw;
  trx.commit = vi.fn(async () => {});
  trx.rollback = vi.fn(async () => {});
  return trx;
});

require.cache[require.resolve('../config/db')] = {
  id: require.resolve('../config/db'),
  filename: require.resolve('../config/db'),
  loaded: true,
  exports: mockDb
};

const logger = require('../utils/logger');
logger.logActivity = vi.fn(async () => {});
logger.logSecurityAlert = vi.fn(async () => {});

const studentController = require('../controllers/studentController');
const sessionController = require('../controllers/sessionController');
const authController = require('../controllers/authController');

const makeRes = () => ({
  statusCode: 200,
  headers: {},
  body: null,
  setHeader(k, v) { this.headers[k] = v; },
  status(code) { this.statusCode = code; return this; },
  json(data) { this.body = data; return this; }
});

describe('Student Semester Promotion & Academic Rollover Suite', () => {
  const mockIo = {
    emit: vi.fn((eventName, payload) => {
      capturedSocketEvents.push({ eventName, payload });
    })
  };

  beforeEach(() => {
    mockStudents = [
      { usn: '4MH21CS001', dept_id: 'CSE', name: 'Asha', sem: 3, section: 'A', session_id: 'SESS_3A', feedback_given: 'done', enrollment_status: 'active' },
      { usn: '4MH21CS002', dept_id: 'CSE', name: 'Bala', sem: 3, section: 'A', session_id: 'SESS_3A', feedback_given: 'missing', enrollment_status: 'active' },
      { usn: '4MH21CS003', dept_id: 'CSE', name: 'Charan', sem: 3, section: 'A', session_id: 'SESS_3A', feedback_given: 'pending', enrollment_status: 'active' },
      { usn: '4MH20CS010', dept_id: 'CSE', name: 'Divya', sem: 7, section: 'A', session_id: null, feedback_given: null, enrollment_status: 'active' },
      { usn: '4MH19CS020', dept_id: 'CSE', name: 'Esha', sem: 8, section: 'A', session_id: null, feedback_given: null, enrollment_status: 'active' }
    ];
    mockSessions = [
      { session_id: 'SESS_3A', dept_id: 'CSE', sem: 3, section: 'A', status: 'inactive', is_archived: 0, current_cycle: 1, total_cycles: 4 }
    ];
    mockPromotions = [];
    mockCycleTracking = [
      { session_id: 'SESS_3A', dept_id: 'CSE', student_usn: '4MH21CS001', cycle_number: 1, status: 'done' },
      { session_id: 'SESS_3A', dept_id: 'CSE', student_usn: '4MH21CS002', cycle_number: 1, status: 'missing' }
    ];
    mockCycleSubmissions = [
      { session_id: 'SESS_3A', dept_id: 'CSE', student_usn: '4MH21CS001', cycle_number: 1 }
    ];
    mockDirectory = [
      { user_id: '4MH19CS020', role: 'student', dept_id: 'CSE' }
    ];
    nextPromoId = 1;
    capturedSocketEvents = [];
  });

  it('1. Promotes feedback-done & feedback-missing students together while honoring hold-back exclusions', async () => {
    const req = {
      session: { role: 'department', dept_id: 'CSE' },
      body: {
        dept_id: 'CSE',
        mappings: [{ from_sem: 3, to_sem: 4, section_strategy: 'override', target_section: 'B' }],
        exclude_usns: ['4MH21CS003']
      },
      app: { get: () => mockIo }
    };
    const res = makeRes();

    await studentController.promoteStudents(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.promoted_count).toBe(2);
    expect(res.body.excluded_count).toBe(1);

    const s1 = mockStudents.find(s => s.usn === '4MH21CS001');
    const s2 = mockStudents.find(s => s.usn === '4MH21CS002');
    const s3 = mockStudents.find(s => s.usn === '4MH21CS003');

    expect(s1.sem).toBe(4);
    expect(s1.section).toBe('B');
    expect(s1.session_id).toBeNull();
    expect(s1.feedback_given).toBeNull();

    expect(s2.sem).toBe(4);
    expect(s2.section).toBe('B');

    // Held-back student stayed in Sem 3
    expect(s3.sem).toBe(3);
    expect(s3.section).toBe('A');
  });

  it('2. Descending Batch Rollover promotes 8->Graduated, 7->8, 3->4 cleanly with zero double-jumps', async () => {
    const req = {
      session: { role: 'department', dept_id: 'CSE' },
      body: {
        dept_id: 'CSE',
        mode: 'batch',
        mappings: [
          { from_sem: 3, to_sem: 4, section_strategy: 'keep' },
          { from_sem: 7, to_sem: 8, section_strategy: 'keep' },
          { from_sem: 8, to_sem: 'graduated', section_strategy: 'keep' }
        ]
      },
      app: { get: () => mockIo }
    };
    const res = makeRes();

    await studentController.promoteStudents(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.promoted_count).toBe(5);

    expect(mockStudents.find(s => s.usn === '4MH19CS020').enrollment_status).toBe('graduated');
    expect(mockStudents.find(s => s.usn === '4MH20CS010').sem).toBe(8);
    expect(mockStudents.find(s => s.usn === '4MH20CS010').enrollment_status).toBe('active');
    expect(mockStudents.find(s => s.usn === '4MH21CS001').sem).toBe(4);
  });

  it('3. Blocks promotion with 409 when active session exists unless auto_archive_sessions is true', async () => {
    mockSessions[0].status = 'active';

    const blockedReq = {
      session: { role: 'department', dept_id: 'CSE' },
      body: {
        dept_id: 'CSE',
        mappings: [{ from_sem: 3, to_sem: 4, section_strategy: 'keep' }]
      },
      app: { get: () => mockIo }
    };
    const blockedRes = makeRes();
    await studentController.promoteStudents(blockedReq, blockedRes);

    expect(blockedRes.statusCode).toBe(409);
    expect(blockedRes.body.code).toBe('ACTIVE_SESSION_BLOCKER');

    // Now enable safe Auto-Archive
    const archiveReq = {
      ...blockedReq,
      body: { ...blockedReq.body, auto_archive_sessions: true }
    };
    const archiveRes = makeRes();
    await studentController.promoteStudents(archiveReq, archiveRes);

    expect(archiveRes.statusCode).toBe(200);
    expect(archiveRes.body.archived_sessions_count).toBe(1);
    expect(mockSessions[0].status).toBe('archived');
    expect(mockSessions[0].is_archived).toBe(1);
    expect(capturedSocketEvents[0].eventName).toBe('SESSION_STATUS_CHANGED');
    expect(capturedSocketEvents[0].payload.status).toBe('archived');
  });

  it('4. Detects target semester collisions and rejects until allow_target_merge is set', async () => {
    mockStudents.push({
      usn: '4MH20CS099', dept_id: 'CSE', name: 'Existing Sem 4', sem: 4, section: 'A',
      session_id: null, feedback_given: null, enrollment_status: 'active'
    });

    const req = {
      session: { role: 'department', dept_id: 'CSE' },
      body: {
        dept_id: 'CSE',
        mappings: [{ from_sem: 3, to_sem: 4, section_strategy: 'keep' }]
      },
      app: { get: () => mockIo }
    };

    const resBlocked = makeRes();
    await studentController.promoteStudents(req, resBlocked);
    expect(resBlocked.statusCode).toBe(409);
    expect(resBlocked.body.code).toBe('TARGET_COLLISION');

    const resMerged = makeRes();
    await studentController.promoteStudents({ ...req, body: { ...req.body, allow_target_merge: true } }, resMerged);
    expect(resMerged.statusCode).toBe(200);
  });

  it('5. Blocks graduated alumni students from student login with HTTP 403', async () => {
    mockStudents.find(s => s.usn === '4MH19CS020').enrollment_status = 'graduated';

    const req = {
      body: { usn: '4MH19CS020', session_id: 'SESS_3A' },
      session: {}
    };
    const res = makeRes();
    await authController.studentLogin(req, res);

    expect(res.statusCode).toBe(403);
    expect(res.body.message).toContain('Graduated');
  });

  it('6. Undo / Revert Promotion restores previous sem, section, session link, and enrollment status', async () => {
    const promoteReq = {
      session: { role: 'department', dept_id: 'CSE' },
      body: {
        dept_id: 'CSE',
        mappings: [
          { from_sem: 3, to_sem: 4, section_strategy: 'override', target_section: 'B' },
          { from_sem: 8, to_sem: 'graduated', section_strategy: 'keep' }
        ]
      },
      app: { get: () => mockIo }
    };
    const promoteRes = makeRes();
    await studentController.promoteStudents(promoteReq, promoteRes);
    expect(promoteRes.statusCode).toBe(200);

    const promoId = promoteRes.body.promotion_id;
    const revertReq = {
      session: { role: 'department', dept_id: 'CSE' },
      params: { promotion_id: String(promoId) }
    };
    const revertRes = makeRes();
    await studentController.revertPromotion(revertReq, revertRes);

    expect(revertRes.statusCode).toBe(200);
    expect(revertRes.body.reverted_count).toBe(4);

    const s1 = mockStudents.find(s => s.usn === '4MH21CS001');
    expect(s1.sem).toBe(3);
    expect(s1.section).toBe('A');
    expect(s1.session_id).toBe('SESS_3A');
    expect(s1.feedback_given).toBe('done');

    const grad = mockStudents.find(s => s.usn === '4MH19CS020');
    expect(grad.enrollment_status).toBe('active');
    expect(mockPromotions[0].reverted_at).toBeTruthy();
  });

  it('7. Preserves archived session tracking roster after students promote to Sem 4', async () => {
    mockSessions[0].status = 'archived';
    mockSessions[0].is_archived = 1;

    await studentController.promoteStudents({
      session: { role: 'department', dept_id: 'CSE' },
      body: { dept_id: 'CSE', mappings: [{ from_sem: 3, to_sem: 4, section_strategy: 'keep' }] },
      app: { get: () => mockIo }
    }, makeRes());

    const trackReq = {
      params: { session_id: 'SESS_3A' },
      query: {},
      session: { role: 'department', dept_id: 'CSE' }
    };
    const trackRes = makeRes();
    await sessionController.trackSession(trackReq, trackRes);

    expect(trackRes.statusCode).toBe(200);
    expect(trackRes.body.students.length).toBe(2);
    expect(trackRes.body.students.find(s => s.usn === '4MH21CS001').status).toBe('done');
  });
});
