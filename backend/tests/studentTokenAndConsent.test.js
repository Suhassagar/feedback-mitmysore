import { describe, it, expect, vi, beforeEach } from 'vitest';
const { generateStudentToken, verifyStudentToken } = require('../utils/studentToken');
const { tokenAuthMiddleware, isStudent } = require('../middleware/authMiddleware');

describe('Student Ephemeral Token & Safari ITP Bypass Suite', () => {
  const sampleStudent = {
    usn: '4MH21CS001',
    dept_id: 'CSE',
    session_id: 'SES_TEST_101',
    name: 'Student One',
    sem: 6,
    section: 'A'
  };

  it('generates a valid 3-part HMAC-SHA256 signed token', () => {
    const token = generateStudentToken(sampleStudent);
    expect(typeof token).toBe('string');
    const parts = token.split('.');
    expect(parts.length).toBe(3);
  });

  it('successfully verifies and decodes valid student token', () => {
    const token = generateStudentToken(sampleStudent);
    const decoded = verifyStudentToken(token);

    expect(decoded).not.toBeNull();
    expect(decoded.role).toBe('student');
    expect(decoded.usn).toBe(sampleStudent.usn);
    expect(decoded.dept_id).toBe(sampleStudent.dept_id);
    expect(decoded.session_id).toBe(sampleStudent.session_id);
    expect(decoded.name).toBe(sampleStudent.name);
    expect(decoded.sem).toBe(sampleStudent.sem);
    expect(decoded.section).toBe(sampleStudent.section);
    expect(decoded.exp).toBeGreaterThan(Date.now());
  });

  it('rejects tampered tokens', () => {
    const token = generateStudentToken(sampleStudent);
    const parts = token.split('.');
    
    // Tamper with payload (middle part)
    const tamperedPayload = Buffer.from(JSON.stringify({
      role: 'student',
      usn: '4MH21CS999', // Altered USN
      dept_id: 'CSE',
      session_id: 'SES_TEST_101',
      exp: Date.now() + 100000
    })).toString('base64').replace(/=/g, '');

    const tamperedToken = `${parts[0]}.${tamperedPayload}.${parts[2]}`;
    const decoded = verifyStudentToken(tamperedToken);

    expect(decoded).toBeNull();
  });

  it('rejects expired tokens', () => {
    // Generate token with negative expiry
    const originalNow = Date.now;
    Date.now = vi.fn(() => 1000000); // Mock past time

    const token = generateStudentToken(sampleStudent);

    // Fast-forward time past 4 hours
    Date.now = vi.fn(() => 1000000 + (5 * 60 * 60 * 1000));

    const decoded = verifyStudentToken(token);
    expect(decoded).toBeNull();

    Date.now = originalNow; // Restore
  });

  it('rejects malformed token strings safely', () => {
    expect(verifyStudentToken(null)).toBeNull();
    expect(verifyStudentToken('')).toBeNull();
    expect(verifyStudentToken('invalid-token-without-dots')).toBeNull();
    expect(verifyStudentToken('part1.part2')).toBeNull();
    expect(verifyStudentToken('part1.part2.part3.part4')).toBeNull();
  });
});

describe('tokenAuthMiddleware & isStudent Integration', () => {
  const sampleStudent = {
    usn: '4MH21CS042',
    dept_id: 'ISE',
    session_id: 'SES_ISE_202',
    name: 'Deepa K',
    sem: 4,
    section: 'B'
  };

  it('hydrates req.session from X-Session-Token when cookies are stripped', () => {
    const token = generateStudentToken(sampleStudent);
    const req = {
      session: {}, // Empty session from express-session when cookie missing
      headers: {
        'x-session-token': token
      }
    };
    const res = {};
    const next = vi.fn();

    tokenAuthMiddleware(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.session.role).toBe('student');
    expect(req.session.usn).toBe(sampleStudent.usn);
    expect(req.session.session_id).toBe(sampleStudent.session_id);
    expect(req.session.dept_id).toBe(sampleStudent.dept_id);
    expect(req.studentAuth).toBeDefined();
    expect(req.studentAuth.usn).toBe(sampleStudent.usn);
  });

  it('hydrates req.session from Authorization: Bearer <token>', () => {
    const token = generateStudentToken(sampleStudent);
    const req = {
      session: {},
      headers: {
        'authorization': `Bearer ${token}`
      }
    };
    const res = {};
    const next = vi.fn();

    tokenAuthMiddleware(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.session.role).toBe('student');
    expect(req.session.usn).toBe(sampleStudent.usn);
  });

  it('preserves existing active session role without overriding', () => {
    const req = {
      session: {
        role: 'admin',
        username: 'admin'
      },
      headers: {
        'x-session-token': 'ignored_token'
      }
    };
    const res = {};
    const next = vi.fn();

    tokenAuthMiddleware(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.session.role).toBe('admin');
  });

  it('isStudent authorizes request with hydrated token and enforces session matching', () => {
    const req = {
      session: {
        role: 'student',
        usn: '4MH21CS042',
        session_id: 'SES_ISE_202',
        dept_id: 'ISE'
      },
      params: { session_id: 'SES_ISE_202' }
    };
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn()
    };
    const next = vi.fn();

    isStudent(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('isStudent blocks cross-session probes (BOLA security defense)', () => {
    const req = {
      session: {
        role: 'student',
        usn: '4MH21CS042',
        session_id: 'SES_ISE_202',
        dept_id: 'ISE'
      },
      params: { session_id: 'FOREIGN_SESSION_999' }
    };
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn()
    };
    const next = vi.fn();

    isStudent(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: expect.stringContaining("Forbidden") }));
  });
});

