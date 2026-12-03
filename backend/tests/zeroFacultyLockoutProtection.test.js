import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('Zero-Faculty Lockout Defense Suite', () => {
  let feedbackController;

  beforeEach(() => {
    vi.resetModules();
  });

  it('submitFeedback rejects empty facultyList ([]) with HTTP 400 and descriptive error', async () => {
    const { submitFeedback } = require('../controllers/feedbackController');

    const req = {
      session: {
        role: 'student',
        usn: '4MH21CS001',
        session_id: 'SES_TEST_101',
        dept_id: 'CSE'
      },
      body: {
        session_id: 'SES_TEST_101',
        facultyList: [], // Empty faculty array
        department_remark: 'General suggestion',
        idempotency_key: 'test-token-uuid-123'
      }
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

    await submitFeedback(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body).toHaveProperty('error');
    expect(res.body.error).toContain('No faculty evaluations provided');
  }, 15000);

  it('submitFeedback rejects non-array facultyList with HTTP 400', async () => {
    const { submitFeedback } = require('../controllers/feedbackController');

    const req = {
      session: {
        role: 'student',
        usn: '4MH21CS001',
        session_id: 'SES_TEST_101',
        dept_id: 'CSE'
      },
      body: {
        session_id: 'SES_TEST_101',
        facultyList: null,
        idempotency_key: 'test-token-uuid-123'
      }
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

    await submitFeedback(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body).toHaveProperty('error');
    expect(res.body.error).toContain('Missing required data');
  });
});
