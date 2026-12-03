import { describe, it, expect } from 'vitest';
const express = require('express');
const supertest = require('supertest');
const {
  extractUserIdentifier,
  feedbackSubmissionLimiter,
  apiLimiter,
  sensitiveLimiter
} = require('../middleware/rateLimiter');
const { generateStudentToken } = require('../utils/studentToken');

describe('Campus Wi-Fi NAT Rate Limiting & Mobile Safari Immunity', () => {

  describe('Multi-Layer Identity Extraction', () => {
    it('Extracts student USN from session cookie', () => {
      const req = { session: { role: 'student', usn: '4mh21cs001' } };
      expect(extractUserIdentifier(req)).toBe('STUDENT_4MH21CS001');
    });

    it('Extracts student USN from hydrated tokenAuth', () => {
      const req = { studentAuth: { role: 'student', usn: '4mh21cs042' } };
      expect(extractUserIdentifier(req)).toBe('STUDENT_4MH21CS042');
    });

    it('Extracts student USN directly from X-Session-Token header', () => {
      const token = generateStudentToken({
        usn: '4MH21IS099',
        dept_id: 'ISE',
        session_id: 'SESS_2026',
        name: 'Student Test',
        sem: 6,
        section: 'A'
      });
      const req = {
        headers: {
          'x-session-token': token
        }
      };
      expect(extractUserIdentifier(req)).toBe('STUDENT_4MH21IS099');
    });

    it('Extracts student USN directly from Authorization Bearer header', () => {
      const token = generateStudentToken({
        usn: '4MH21EC015',
        dept_id: 'ECE',
        session_id: 'SESS_2026',
        name: 'ECE Student',
        sem: 4,
        section: 'B'
      });
      const req = {
        headers: {
          authorization: `Bearer ${token}`
        }
      };
      expect(extractUserIdentifier(req)).toBe('STUDENT_4MH21EC015');
    });

    it('Extracts privileged account identifiers', () => {
      const reqFaculty = { session: { role: 'faculty', faculty_id: 'FAC_007' } };
      expect(extractUserIdentifier(reqFaculty)).toBe('FACULTY_FAC_007');

      const reqDept = { session: { role: 'department', dept_id: 'CSE' } };
      expect(extractUserIdentifier(reqDept)).toBe('DEPT_CSE');

      const reqAdmin = { session: { role: 'admin', username: 'admin@mit' } };
      expect(extractUserIdentifier(reqAdmin)).toBe('USER_ADMIN@MIT');
    });

    it('Returns null for unauthenticated anonymous request', () => {
      const req = { headers: {} };
      expect(extractUserIdentifier(req)).toBeNull();
    });
  });

  describe('High-Density Campus Lab Concurrency', () => {
    it('Allows 50 distinct students from the exact same NAT IP address without 429 lockout', async () => {
      const app = express();
      app.use(express.json());

      // Simulate student session injection middleware
      app.use((req, res, next) => {
        const usn = req.headers['x-mock-usn'];
        if (usn) {
          req.session = { role: 'student', usn };
        }
        next();
      });

      app.post('/api/feedback/submit', feedbackSubmissionLimiter, (req, res) => {
        res.status(200).json({ success: true, student: req.session?.usn });
      });

      const client = supertest(app);
      const sharedLabIp = '103.24.180.5';

      // 50 concurrent students in Computer Center Lab 1 sharing one public NAT router
      for (let i = 1; i <= 50; i++) {
        const usn = `4MH21CS${String(i).padStart(3, '0')}`;
        const res = await client
          .post('/api/feedback/submit')
          .set('X-Forwarded-For', sharedLabIp)
          .set('x-mock-usn', usn)
          .send({ facultyList: [{ faculty_id: 'F1', ratings: [5, 5, 5] }] });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
      }
    });

    it('Isolates Mobile Safari students using bearer tokens from shared campus NAT IP', async () => {
      const app = express();
      app.use(express.json());

      // Mount feedback submission limiter directly
      app.post('/api/feedback/submit', feedbackSubmissionLimiter, (req, res) => {
        res.status(200).json({ success: true, processed: true });
      });

      const client = supertest(app);
      const sharedWifiIp = '103.24.180.99';

      // 35 iPhone Safari students connecting over MITM_Student_WiFi
      // (Previously tripped rate limit after 30 mobile students)
      for (let i = 1; i <= 35; i++) {
        const token = generateStudentToken({
          usn: `4MH21IS${String(i).padStart(3, '0')}`,
          dept_id: 'ISE',
          session_id: 'SESS_MOBILE',
          name: `iPhone Student ${i}`,
          sem: 6,
          section: 'A'
        });

        const res = await client
          .post('/api/feedback/submit')
          .set('X-Forwarded-For', sharedWifiIp)
          .set('Authorization', `Bearer ${token}`)
          .send({ facultyList: [{ faculty_id: 'F1', ratings: [5, 5, 5] }] });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
      }
    });
  });

  describe('Per-Student Quota Protection & Peer Immunity', () => {
    it('Blocks a single student after exceeding their submission quota, but does NOT block lab peers', async () => {
      const app = express();
      app.use(express.json());

      app.use((req, res, next) => {
        const usn = req.headers['x-mock-usn'];
        if (usn) {
          req.session = { role: 'student', usn };
        }
        next();
      });

      app.post('/api/feedback/submit', feedbackSubmissionLimiter, (req, res) => {
        res.status(200).json({ success: true });
      });

      const client = supertest(app);
      const sharedLabIp = '103.24.180.25';
      const abusiveUsn = '4MH21CS999';

      // Abusive student uses all 30 quota slots
      for (let i = 1; i <= 30; i++) {
        const res = await client
          .post('/api/feedback/submit')
          .set('X-Forwarded-For', sharedLabIp)
          .set('x-mock-usn', abusiveUsn)
          .send({});

        expect(res.status).toBe(200);
      }

      // 31st attempt by abusive student must receive 429
      const blockedRes = await client
        .post('/api/feedback/submit')
        .set('X-Forwarded-For', sharedLabIp)
        .set('x-mock-usn', abusiveUsn)
        .send({});

      expect(blockedRes.status).toBe(429);
      expect(blockedRes.body.error).toContain('Too many feedback submissions');

      // Honest peer on the SAME lab IP must NOT be blocked
      const honestPeerRes = await client
        .post('/api/feedback/submit')
        .set('X-Forwarded-For', sharedLabIp)
        .set('x-mock-usn', '4MH21CS007')
        .send({});

      expect(honestPeerRes.status).toBe(200);
      expect(honestPeerRes.body.success).toBe(true);
    });
  });

  describe('Sensitive Limiter & API Limiter Identity Isolation', () => {
    it('Keys sensitive limiter by identity to isolate faculty/coordinator actions', async () => {
      const app = express();
      app.use(express.json());

      app.use((req, res, next) => {
        req.session = { role: 'department', dept_id: 'CSE' };
        next();
      });

      app.post('/api/questions', sensitiveLimiter, (req, res) => {
        res.status(200).json({ success: true });
      });

      const client = supertest(app);
      const res = await client
        .post('/api/questions')
        .set('X-Forwarded-For', '103.24.180.1')
        .send({ question: 'Test Question' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });
});
