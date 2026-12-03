import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = require('../config/db');
const cloudinary = require('cloudinary').v2;
const logger = require('../utils/logger');
const { deleteFaculty } = require('../controllers/facultyController');

describe('Single Faculty Deletion Cascade & Media Cleanup Suite', () => {
  let currentFaculty = null;
  let deletedTables = [];
  let destroyedMedia = [];
  let mockTrxCommitCalled = false;
  let mockTrxRollbackCalled = false;

  const createQueryBuilder = () => ({
    where: vi.fn().mockReturnThis(),
    whereRaw: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    andWhereRaw: vi.fn().mockReturnThis(),
    forUpdate: vi.fn().mockReturnThis(),
    first: vi.fn(async () => currentFaculty),
    del: vi.fn(async () => 1)
  });

  const mockTrx = vi.fn((tableName) => {
    deletedTables.push(tableName);
    return createQueryBuilder();
  });
  mockTrx.commit = vi.fn(async () => {
    mockTrxCommitCalled = true;
  });
  mockTrx.rollback = vi.fn(async () => {
    mockTrxRollbackCalled = true;
  });

  beforeEach(() => {
    deletedTables = [];
    destroyedMedia = [];
    mockTrxCommitCalled = false;
    mockTrxRollbackCalled = false;
    mockTrx.mockClear();
    mockTrx.commit.mockClear();
    mockTrx.rollback.mockClear();
    process.env.CLOUDINARY_API_KEY = 'test_key';

    // Mock db.transaction
    Object.defineProperty(db, 'transaction', {
      value: vi.fn(async () => mockTrx),
      configurable: true,
      writable: true
    });

    // Mock cloudinary uploader destroy
    cloudinary.uploader.destroy = vi.fn(async (publicId) => {
      destroyedMedia.push(publicId);
      return { result: 'ok' };
    });

    // Mock logger
    logger.logActivity = vi.fn(async () => {});
  });

  it('Cascades deletion across all 8 dependent tables and destroys Cloudinary avatar', async () => {
    currentFaculty = {
      faculty_id: 'MH23CS225',
      dept_id: 'CSE',
      name: 'Harish H',
      email: 'harish.h@mit.edu.in',
      profile_picture_url: 'https://res.cloudinary.com/dep3ok4l/image/upload/v1/faculty_profiles/test_avatar_123.jpg'
    };

    const req = {
      params: { faculty_id: 'mh23cs225' }, // Lowercase input testing case-insensitivity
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

    await deleteFaculty(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toContain('Faculty deleted permanently');

    // Verify all 8 tables were targeted
    expect(deletedTables).toContain('global_directory');
    expect(deletedTables).toContain('global_assign');
    expect(deletedTables).toContain('global_student_feedback');
    expect(deletedTables).toContain('global_faculty_scorecards');
    expect(deletedTables).toContain('global_faculty_remarks');
    expect(deletedTables).toContain('global_section_remarks');
    expect(deletedTables).toContain('global_faculty_notes');
    expect(deletedTables).toContain('global_pending_faculty_registrations');
    expect(deletedTables).toContain('global_faculty');

    // Verify transaction committed
    expect(mockTrxCommitCalled).toBe(true);

    // Verify Cloudinary photo destroyed
    expect(destroyedMedia).toContain('faculty_profiles/test_avatar_123');
  });

  it('Rejects deletion with HTTP 404 if faculty does not exist', async () => {
    currentFaculty = null;

    const req = {
      params: { faculty_id: 'UNKNOWN_FACULTY' },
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

    await deleteFaculty(req, res);

    expect(res.statusCode).toBe(404);
    expect(res.body.success).toBe(false);
    expect(mockTrxRollbackCalled).toBe(true);
  });

  it('Enforces Tenant Isolation: Blocks department from deleting another department faculty with 403 Forbidden', async () => {
    currentFaculty = {
      faculty_id: 'MH23EC101',
      dept_id: 'ECE', // Belongs to ECE
      name: 'ECE Faculty',
      email: 'ece@mit.edu.in'
    };

    // CSE department account attempts to delete ECE faculty
    const req = {
      params: { faculty_id: 'MH23EC101' },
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

    await deleteFaculty(req, res);

    expect(res.statusCode).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toContain('Forbidden');
    expect(mockTrxRollbackCalled).toBe(true);
  });

  it('Rejects request with HTTP 400 if faculty_id is missing or non-string', async () => {
    const req = {
      params: {},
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

    await deleteFaculty(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toContain('Valid faculty_id is required');
  });
});
