import { describe, it, expect, afterEach } from 'vitest';
const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');
const { generateTempPassword, resolveOnboardingPassword } = require('../utils/credentialGenerator');

describe('Secrets, Seeded Operators & Default Password Hardening', () => {
  const origEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it('1. credentialGenerator generates strong random temporary passwords without static defaults', () => {
    const pwdA = generateTempPassword(12);
    const pwdB = generateTempPassword(12);

    expect(pwdA.length).toBeGreaterThanOrEqual(12);
    expect(pwdA).not.toBe(pwdB);
    expect(pwdA).toMatch(/[A-Z]/);
    expect(pwdA).toMatch(/[a-z]/);
    expect(pwdA).toMatch(/[0-9]/);
    expect(pwdA).toMatch(/[@#%$&*!]/);
  });

  it('2. resolveOnboardingPassword prioritizes explicit input > env override > random generated', () => {
    process.env.DEFAULT_FACULTY_PASSWORD = 'EnvFacultyPassword#1';

    const explicit = resolveOnboardingPassword('CustomPass!99', 'DEFAULT_FACULTY_PASSWORD');
    expect(explicit).toEqual({ password: 'CustomPass!99', isGenerated: false, isDefaultEnv: false });

    const fromEnv = resolveOnboardingPassword('', 'DEFAULT_FACULTY_PASSWORD');
    expect(fromEnv).toEqual({ password: 'EnvFacultyPassword#1', isGenerated: false, isDefaultEnv: true });

    delete process.env.DEFAULT_FACULTY_PASSWORD;
    const generated = resolveOnboardingPassword('', 'DEFAULT_FACULTY_PASSWORD');
    expect(generated.isGenerated).toBe(true);
    expect(generated.isDefaultEnv).toBe(false);
    expect(generated.password.length).toBeGreaterThanOrEqual(12);
  });

  it('3. vaultRoutes stealthGatekeeper fails closed (404) when VAULT_GATE_SECRET is unset', async () => {
    delete process.env.VAULT_GATE_SECRET;
    const vaultRoutes = require('../routes/vaultRoutes');
    const app = express();
    app.use('/vault', vaultRoutes);

    const resNoSecret = await request(app)
      .get('/vault/overview')
      .set('X-Vault-Stealth-Gate', 'Mitm@AirGap@Stealth@2026');

    expect(resNoSecret.status).toBe(404);
  });

  it('4. Source code contains zero hardcoded default passwords, operator passwords, or vault secret fallbacks', () => {
    const forbiddenLiterals = [
      'Dept@123',
      'Fac@2007',
      'suhas@6767',
      'santosh@6767',
      'Mitm@AirGap@Stealth@2026',
      'Mitm@Vault2026!BreakGlass',
      'mitm-vault-isolated-secret-salt'
    ];

    const filesToScan = [
      path.join(__dirname, '../routes/vaultRoutes.js'),
      path.join(__dirname, '../controllers/vaultController.js'),
      path.join(__dirname, '../controllers/systemController.js'),
      path.join(__dirname, '../controllers/facultyController.js'),
      path.join(__dirname, '../controllers/authController.js'),
      path.join(__dirname, '../controllers/copilotController.js'),
      path.join(__dirname, '../../frontend/src/pages/admin/AdminDepartments.jsx')
    ];

    for (const filePath of filesToScan) {
      const content = fs.readFileSync(filePath, 'utf8');
      for (const secret of forbiddenLiterals) {
        expect(content, `${path.basename(filePath)} must not contain "${secret}"`).not.toContain(secret);
      }
    }
  });
});
