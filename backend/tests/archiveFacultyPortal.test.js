import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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
  }
});

let dbCalls = 0;
const createQueryBuilder = (tableName) => {
  const builder = {
    where: vi.fn(() => builder),
    whereRaw: vi.fn(() => builder),
    andWhere: vi.fn(() => builder),
    orWhere: vi.fn(() => builder),
    select: vi.fn(() => builder),
    insert: vi.fn(async () => [1]),
    first: vi.fn(async () => {
      if (tableName === 'department') {
        return {
          dept_id: 'CSE',
          dept_name: 'Computer Science',
          logo_url: null,
          brand_color: null,
          brand_accent: null,
          logo_lqip: null,
          is_active: 1
        };
      }
      return null;
    })
  };
  return builder;
};

const mockDb = vi.fn((tableName) => {
  dbCalls += 1;
  return createQueryBuilder(tableName);
});
mockDb.fn = { now: () => '2026-12-19 12:00:00' };
mockDb.raw = vi.fn((sql) => ({ sql }));

require.cache[require.resolve('../config/db')] = {
  id: require.resolve('../config/db'),
  filename: require.resolve('../config/db'),
  loaded: true,
  exports: mockDb
};

const logger = require('../utils/logger');
const logActivitySpy = vi.fn(async () => {});
logger.logActivity = logActivitySpy;

const authController = require('../controllers/authController');
const facultyController = require('../controllers/facultyController');
const {
  isFaculty,
  isAdminOrFaculty,
  isAdminOrDepartmentOrFaculty
} = require('../middleware/authMiddleware');

describe('Faculty Portal Archival Feature Flag Suite', () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    dbCalls = 0;
    logActivitySpy.mockReset();
    logActivitySpy.mockImplementation(async () => {});
    delete process.env.ENABLE_FACULTY_PORTAL;
  });

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it('1. config/env defaults ENABLE_FACULTY_PORTAL to "false" and accepts "true"', () => {
    const envPath = require.resolve('../config/env');
    process.env.NODE_ENV = 'test';
    process.env.SESSION_SECRET = 'test-session-secret-minimum-16-chars';

    delete process.env.ENABLE_FACULTY_PORTAL;
    delete require.cache[envPath];
    const parsedDefault = require('../config/env');
    expect(parsedDefault.ENABLE_FACULTY_PORTAL).toBe('false');

    process.env.ENABLE_FACULTY_PORTAL = 'true';
    delete require.cache[envPath];
    const parsedEnabled = require('../config/env');
    expect(parsedEnabled.ENABLE_FACULTY_PORTAL).toBe('true');

    delete require.cache[envPath];
  });

  it('2. facultyLogin blocks requests with 403 PORTAL_ARCHIVED when disabled and proceeds when enabled', async () => {
    const req = { body: { identifier: 'FAC001', password: 'secret' } };
    const resDisabled = createMockRes();

    await authController.facultyLogin(req, resDisabled);
    expect(resDisabled.statusCode).toBe(403);
    expect(resDisabled.body.code).toBe('PORTAL_ARCHIVED');
    expect(dbCalls).toBe(0);
    expect(logActivitySpy).toHaveBeenCalledWith(
      req,
      'FACULTY',
      'BLOCKED_LOGIN',
      'SECURITY',
      'Faculty login attempted while portal is archived',
      'WARNING'
    );

    process.env.ENABLE_FACULTY_PORTAL = 'true';
    const resEnabledMissingCreds = createMockRes();
    await authController.facultyLogin({ body: {} }, resEnabledMissingCreds);
    expect(resEnabledMissingCreds.statusCode).toBe(200);
    expect(resEnabledMissingCreds.body).toEqual({
      success: false,
      message: 'Email/ID and password are required'
    });
  });

  it('3. registerFaculty remains live (runs validation/db) even when ENABLE_FACULTY_PORTAL is disabled', async () => {
    const resMissingFields = createMockRes();
    await facultyController.registerFaculty({ body: {} }, resMissingFields);
    expect(resMissingFields.statusCode).toBe(200);
    expect(resMissingFields.body).toEqual({ success: false, message: 'All fields required' });

    const reqValidShape = {
      body: {
        faculty_id: 'FAC999',
        name: 'Dr. Test',
        email: 'test@mitmysore.in',
        dept_id: 'CSE'
      }
    };
    const resValidShape = createMockRes();
    await facultyController.registerFaculty(reqValidShape, resValidShape);
    expect(resValidShape.statusCode).toBe(200);
    expect(resValidShape.body.success).toBe(true);
    expect(dbCalls).toBeGreaterThan(0);
  });

  it('4. checkSession invalidates stale faculty sessions while keeping admin and department active', async () => {
    let destroyed = false;
    const facultyReq = {
      session: {
        role: 'faculty',
        faculty_id: 'FAC001',
        destroy: vi.fn((cb) => {
          destroyed = true;
          cb(null);
        })
      }
    };
    const facultyRes = createMockRes();

    await authController.checkSession(facultyReq, facultyRes);
    expect(destroyed).toBe(true);
    expect(facultyRes.clearedCookies).toContain('connect.sid');
    expect(facultyRes.statusCode).toBe(403);
    expect(facultyRes.body.code).toBe('PORTAL_ARCHIVED');

    const deptReq = {
      session: {
        role: 'department',
        dept_id: 'CSE',
        dept_name: 'Computer Science'
      }
    };
    const deptRes = createMockRes();
    await authController.checkSession(deptReq, deptRes);
    expect(deptRes.statusCode).toBe(200);
    expect(deptRes.body.success).toBe(true);
    expect(deptRes.body.user.role).toBe('department');
  });

  it('5. isFaculty preserves 401 when unauthenticated, returns 403 when archived, and allows when enabled', () => {
    const nextUnauth = vi.fn();
    const resUnauth = createMockRes();
    isFaculty({ session: {}, params: {}, query: {} }, resUnauth, nextUnauth);
    expect(resUnauth.statusCode).toBe(401);
    expect(nextUnauth).not.toHaveBeenCalled();

    const nextArchived = vi.fn();
    const resArchived = createMockRes();
    isFaculty({ session: { role: 'faculty', faculty_id: 'FAC001' }, params: {}, query: {} }, resArchived, nextArchived);
    expect(resArchived.statusCode).toBe(403);
    expect(resArchived.body.code).toBe('PORTAL_ARCHIVED');
    expect(nextArchived).not.toHaveBeenCalled();

    process.env.ENABLE_FACULTY_PORTAL = 'true';
    const nextEnabled = vi.fn();
    const resEnabled = createMockRes();
    isFaculty({ session: { role: 'faculty', faculty_id: 'FAC001' }, params: {}, query: {} }, resEnabled, nextEnabled);
    expect(nextEnabled).toHaveBeenCalledTimes(1);
  });

  it('6. isAdminOrFaculty and isAdminOrDepartmentOrFaculty still allow admin/department while blocking faculty', () => {
    const nextAdminA = vi.fn();
    isAdminOrFaculty({ session: { role: 'admin', username: 'admin' }, params: {}, query: {} }, createMockRes(), nextAdminA);
    expect(nextAdminA).toHaveBeenCalledTimes(1);

    const nextFacA = vi.fn();
    const resFacA = createMockRes();
    isAdminOrFaculty({ session: { role: 'faculty', faculty_id: 'FAC001' }, params: {}, query: {} }, resFacA, nextFacA);
    expect(resFacA.statusCode).toBe(403);
    expect(resFacA.body.code).toBe('PORTAL_ARCHIVED');
    expect(nextFacA).not.toHaveBeenCalled();

    const nextDeptB = vi.fn();
    isAdminOrDepartmentOrFaculty(
      { session: { role: 'department', dept_id: 'CSE' }, params: {}, query: {} },
      createMockRes(),
      nextDeptB
    );
    expect(nextDeptB).toHaveBeenCalledTimes(1);

    const nextFacB = vi.fn();
    const resFacB = createMockRes();
    isAdminOrDepartmentOrFaculty(
      { session: { role: 'faculty', faculty_id: 'FAC001' }, params: {}, query: {} },
      resFacB,
      nextFacB
    );
    expect(resFacB.statusCode).toBe(403);
    expect(resFacB.body.code).toBe('PORTAL_ARCHIVED');
    expect(nextFacB).not.toHaveBeenCalled();
  });
});
