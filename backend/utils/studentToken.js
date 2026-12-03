const crypto = require('crypto');

/**
 * Ephemeral Student Token Utility for Safari / iOS ITP Cross-Site Resilience
 * Generates and verifies HMAC-SHA256 signed bearer tokens for student sessions.
 */

const TOKEN_EXPIRY_MS = 4 * 60 * 60 * 1000; // 4 hours

function getSecret() {
  return process.env.SESSION_SECRET || 'mitm_student_token_secret_fallback_key_2026';
}

function base64UrlEncode(str) {
  return Buffer.from(str)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(str) {
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  return Buffer.from(base64, 'base64').toString('utf8');
}

/**
 * Generates an HMAC-SHA256 signed ephemeral token for student authentication.
 * @param {Object} data - Student payload { usn, dept_id, session_id, name, sem, section }
 * @returns {string} Signed token in format header.payload.signature
 */
function generateStudentToken(data) {
  const header = {
    alg: 'HS256',
    typ: 'JWT'
  };

  const payload = {
    role: 'student',
    usn: data.usn,
    dept_id: data.dept_id,
    session_id: data.session_id,
    name: data.name,
    sem: data.sem,
    section: data.section,
    feedback_start_time: data.feedback_start_time || Date.now(),
    exp: Date.now() + TOKEN_EXPIRY_MS,
    iat: Date.now()
  };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const dataToSign = `${encodedHeader}.${encodedPayload}`;

  const signature = crypto
    .createHmac('sha256', getSecret())
    .update(dataToSign)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  return `${dataToSign}.${signature}`;
}

/**
 * Verifies and decodes a student ephemeral token.
 * @param {string} token - Signed token
 * @returns {Object|null} Decoded student data or null if invalid / expired
 */
function verifyStudentToken(token) {
  if (!token || typeof token !== 'string') return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [encodedHeader, encodedPayload, signature] = parts;
  const dataToSign = `${encodedHeader}.${encodedPayload}`;

  const expectedSignature = crypto
    .createHmac('sha256', getSecret())
    .update(dataToSign)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  // Constant-time comparison to prevent timing attacks
  const sigBuffer = Buffer.from(signature);
  const expectedSigBuffer = Buffer.from(expectedSignature);

  if (sigBuffer.length !== expectedSigBuffer.length) {
    return null;
  }

  if (!crypto.timingSafeEqual(sigBuffer, expectedSigBuffer)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(encodedPayload));

    // Expiry check
    if (!payload.exp || Date.now() > payload.exp) {
      return null;
    }

    // Role & USN validation
    if (payload.role !== 'student' || !payload.usn) {
      return null;
    }

    return payload;
  } catch (err) {
    return null;
  }
}

module.exports = {
  generateStudentToken,
  verifyStudentToken
};

