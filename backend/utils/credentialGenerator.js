const crypto = require('crypto');

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const SYMBOLS = '@#%$&*!';
const ALL_CHARS = UPPER + LOWER + DIGITS + SYMBOLS;

/**
 * Generates a high-entropy readable temporary password with guaranteed character diversity.
 * @param {number} length
 * @returns {string}
 */
function generateTempPassword(length = 12) {
  const targetLen = Math.max(10, length);
  const chars = [
    UPPER[crypto.randomInt(0, UPPER.length)],
    LOWER[crypto.randomInt(0, LOWER.length)],
    DIGITS[crypto.randomInt(0, DIGITS.length)],
    SYMBOLS[crypto.randomInt(0, SYMBOLS.length)]
  ];

  while (chars.length < targetLen) {
    chars.push(ALL_CHARS[crypto.randomInt(0, ALL_CHARS.length)]);
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join('');
}

/**
 * Resolves an onboarding password from explicit user input, optional environment default,
 * or a newly generated cryptographically random one-time password.
 *
 * @param {string|undefined|null} explicitPassword
 * @param {string} envKey
 * @returns {{ password: string, isGenerated: boolean, isDefaultEnv: boolean }}
 */
function resolveOnboardingPassword(explicitPassword, envKey) {
  const cleanExplicit = typeof explicitPassword === 'string' ? explicitPassword.trim() : '';
  if (cleanExplicit) {
    return { password: cleanExplicit, isGenerated: false, isDefaultEnv: false };
  }

  const envVal = envKey && process.env[envKey] ? String(process.env[envKey]).trim() : '';
  if (envVal) {
    return { password: envVal, isGenerated: false, isDefaultEnv: true };
  }

  return { password: generateTempPassword(12), isGenerated: true, isDefaultEnv: false };
}

module.exports = {
  generateTempPassword,
  resolveOnboardingPassword
};
