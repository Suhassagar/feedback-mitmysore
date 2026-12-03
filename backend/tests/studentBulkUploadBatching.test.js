import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = require('../config/db');
const logger = require('../utils/logger');
const { bulkUploadStudents } = require('../controllers/systemController');

describe('Student Bulk Upload N+1 Elimination & Batch Upsert Suite', () => {
  let mockActiveSessions = [];
  let mockExistingStudents = [];
  let capturedStudentInserts = [];
  let capturedDirectoryInserts = [];
  let totalTrxCalls = 0;
  let mockTrxCommitCalled = false;
  let mockTrxRollbackCalled = false;

  const createQueryBuilder = (tableName) => {
    let currentInsertedData = null;

    const builder = {
      whereRaw: vi.fn().mockReturnThis(),
      whereIn: vi.fn().mockReturnThis(),
      select: vi.fn(async () => {
        if (tableName === 'global_sessions') {
          return mockActiveSessions;
        }
        if (tableName === 'global_students') {
          return mockExistingStudents;
        }
        return [];
      }),
      insert: vi.fn((data) => {
        currentInsertedData = data;
        return builder;
      }),
      onConflict: vi.fn(() => builder),
      merge: vi.fn(async () => {
        if (tableName === 'global_students') {
          capturedStudentInserts.push(...(Array.isArray(currentInsertedData) ? currentInsertedData : [currentInsertedData]));
        } else if (tableName === 'global_directory') {
          capturedDirectoryInserts.push(...(Array.isArray(currentInsertedData) ? currentInsertedData : [currentInsertedData]));
        }
        return currentInsertedData;
      })
    };
    return builder;
  };

  const mockTrx = vi.fn((tableName) => {
    totalTrxCalls++;
    return createQueryBuilder(tableName);
  });
  mockTrx.commit = vi.fn(async () => {
    mockTrxCommitCalled = true;
  });
  mockTrx.rollback = vi.fn(async () => {
    mockTrxRollbackCalled = true;
  });

  beforeEach(() => {
    mockActiveSessions = [];
    mockExistingStudents = [];
    capturedStudentInserts = [];
    capturedDirectoryInserts = [];
    totalTrxCalls = 0;
    mockTrxCommitCalled = false;
    mockTrxRollbackCalled = false;
    mockTrx.mockClear();
    mockTrx.commit.mockClear();
    mockTrx.rollback.mockClear();

    Object.defineProperty(db, 'transaction', {
      value: vi.fn(async () => mockTrx),
      configurable: true,
      writable: true
    });

    logger.logActivity = vi.fn(async () => {});
  });

  it('1. Verifies batch query count is <= 10 for a 250-student roster instead of 1,000+ sequential roundtrips', async () => {
    mockActiveSessions = [
      { session_id: 'SESS_5A', sem: 5, section: 'A' },
      { session_id: 'SESS_5B', sem: 5, section: 'B' }
    ];

    // Mock 100 existing students out of 250
    mockExistingStudents = Array.from({ length: 100 }, (_, i) => ({
      usn: `4MH21CS${String(i + 1).padStart(3, '0')}`,
      name: `Existing Student ${i + 1}`,
      sem: 5,
      section: 'A',
      email: `student${i + 1}@mitmysore.in`,
      session_id: 'SESS_5A',
      feedback_given: 'done'
    }));

    // Payload of 250 students (100 existing + 150 new)
    const studentsPayload = Array.from({ length: 250 }, (_, i) => ({
      usn: `4MH21CS${String(i + 1).padStart(3, '0')}`,
      name: `Student Name ${i + 1}`,
      sem: '5',
      section: 'A',
      email: `student${i + 1}@mitmysore.in`
    }));

    const req = {
      body: { dept_id: 'CSE', students: studentsPayload },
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

    await bulkUploadStudents(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.message).toBe("Bulk upload successful");
    expect(res.body.inserted).toBe(150); // Exactly 150 new students
    expect(mockTrxCommitCalled).toBe(true);

    // Verify all 250 students were upserted into both tables
    expect(capturedStudentInserts.length).toBe(250);
    expect(capturedDirectoryInserts.length).toBe(250);

    // Crucial: Total trx calls should be 1 sessions query + 1 students query + 3 chunks global_students + 3 chunks global_directory = 8 calls!
    expect(totalTrxCalls).toBeLessThanOrEqual(10);
  });

  it('2. In-Memory Deduplication: Deduplicates duplicate USN entries within the payload', async () => {
    const studentsPayload = [
      { usn: '4MH21CS001', name: 'Original Entry', sem: '5', section: 'A', email: 'old@mitmysore.in' },
      { usn: '4MH21CS001', name: 'Updated Entry', sem: '5', section: 'A', email: 'updated@mitmysore.in' }
    ];

    const req = {
      body: { dept_id: 'CSE', students: studentsPayload },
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

    await bulkUploadStudents(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.inserted).toBe(1);
    expect(capturedStudentInserts.length).toBe(1);
    expect(capturedStudentInserts[0].name).toBe('Updated Entry');
    expect(capturedStudentInserts[0].email).toBe('updated@mitmysore.in');
  });

  it('3. Feedback State Preservation: Preserves completed ("done") feedback on active session re-upload', async () => {
    mockActiveSessions = [
      { session_id: 'SESS_ACTIVE_5A', sem: 5, section: 'A' }
    ];

    mockExistingStudents = [
      {
        usn: '4MH21CS001',
        name: 'Already Completed Student',
        sem: 5,
        section: 'A',
        email: 'done@mitmysore.in',
        session_id: 'SESS_ACTIVE_5A',
        feedback_given: 'done'
      },
      {
        usn: '4MH21CS002',
        name: 'Incomplete Student',
        sem: 5,
        section: 'A',
        email: 'missing@mitmysore.in',
        session_id: 'SESS_OLD',
        feedback_given: 'missing'
      }
    ];

    const studentsPayload = [
      { usn: '4MH21CS001', name: 'Already Completed Student', sem: '5', section: 'A' },
      { usn: '4MH21CS002', name: 'Incomplete Student', sem: '5', section: 'A' }
    ];

    const req = {
      body: { dept_id: 'CSE', students: studentsPayload },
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

    await bulkUploadStudents(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.inserted).toBe(0); // 0 new, both existing

    const student1 = capturedStudentInserts.find(s => s.usn === '4MH21CS001');
    const student2 = capturedStudentInserts.find(s => s.usn === '4MH21CS002');

    // Completed feedback status is safely preserved
    expect(student1.session_id).toBe('SESS_ACTIVE_5A');
    expect(student1.feedback_given).toBe('done');

    // Incomplete student is bound to the new active session with 'missing' status
    expect(student2.session_id).toBe('SESS_ACTIVE_5A');
    expect(student2.feedback_given).toBe('missing');
  });

  it('4. Active Session Auto-Binding: Automatically binds new students when session is active, null when inactive', async () => {
    mockActiveSessions = [
      { session_id: 'SESS_ACTIVE_5A', sem: 5, section: 'A' }
    ];

    const studentsPayload = [
      { usn: '4MH21CS101', name: 'Sem 5 Student', sem: '5', section: 'A' },
      { usn: '4MH21CS202', name: 'Sem 3 Student (No Active Session)', sem: '3', section: 'B' }
    ];

    const req = {
      body: { dept_id: 'CSE', students: studentsPayload },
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

    await bulkUploadStudents(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.inserted).toBe(2);

    const activeBound = capturedStudentInserts.find(s => s.usn === '4MH21CS101');
    const inactiveBound = capturedStudentInserts.find(s => s.usn === '4MH21CS202');

    expect(activeBound.session_id).toBe('SESS_ACTIVE_5A');
    expect(activeBound.feedback_given).toBe('missing');

    expect(inactiveBound.session_id).toBeNull();
    expect(inactiveBound.feedback_given).toBeNull();
  });

  it('5. Returns early with 0 inserted when payload contains no valid student records', async () => {
    const studentsPayload = [
      { usn: '', name: '' },
      { usn: null, name: 'Missing USN' }
    ];

    const req = {
      body: { dept_id: 'CSE', students: studentsPayload },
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

    await bulkUploadStudents(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.inserted).toBe(0);
    expect(res.body.message).toBe("No valid student records to process");
    expect(totalTrxCalls).toBe(0); // Trx was never invoked
  });
});

