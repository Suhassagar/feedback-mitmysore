const STEALTH_SECRET = process.env.VAULT_GATE_SECRET || 'test-vault-stealth-gate-secret-123456';
const MASTER_KEY = process.env.MASTER_VAULT_KEY || 'test-master-vault-breakglass-123456';
const TEST_OPERATOR_USER = process.env.VAULT_ADMIN_USERNAME || 'vault_test_operator';
const TEST_OPERATOR_PASS = process.env.VAULT_ADMIN_PASSWORD || 'VaultTestPass#2026';

process.env.VAULT_GATE_SECRET = STEALTH_SECRET;
process.env.MASTER_VAULT_KEY = MASTER_KEY;
process.env.VAULT_ADMIN_USERNAME = TEST_OPERATOR_USER;
process.env.VAULT_ADMIN_PASSWORD = TEST_OPERATOR_PASS;

const request = require('supertest');
const { app } = require('../server');
const db = require('../config/db');
const { ensureVaultOperatorsTable } = require('../controllers/vaultController');

describe('Air-Gapped Vault: Stealth Gatekeeper & God-Mode Engine Operations', () => {
  beforeAll(async () => {
    await ensureVaultOperatorsTable();
  });

  afterAll(async () => {
    await db('system_vault_operators').where({ username: TEST_OPERATOR_USER }).del().catch(() => {});
  });

  it('Stealth Cloaking: Request without X-Vault-Stealth-Gate returns HTTP 404 Not Found', async () => {
    const res = await request(app)
      .post('/vault/auth')
      .send({
        masterKey: MASTER_KEY,
        username: TEST_OPERATOR_USER,
        password: 'any'
      });

    expect(res.status).toBe(404);
    expect(res.body).toHaveProperty('status', 404);
    expect(res.body.message).toContain('Cannot POST /vault/auth');
  });

  it('Stealth Gatekeeper: Request with valid X-Vault-Stealth-Gate bypasses 404 and checks auth', async () => {
    const res = await request(app)
      .post('/vault/auth')
      .set('X-Vault-Stealth-Gate', STEALTH_SECRET)
      .send({
        masterKey: 'WrongMasterKey',
        username: TEST_OPERATOR_USER,
        password: 'any'
      });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toContain('Invalid Master Vault Key');
  });

  it('Triple-Factor Authentication: returns Bearer token when credentials match', async () => {
    const res = await request(app)
      .post('/vault/auth')
      .set('X-Vault-Stealth-Gate', STEALTH_SECRET)
      .send({
        masterKey: MASTER_KEY,
        username: TEST_OPERATOR_USER,
        password: TEST_OPERATOR_PASS
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body).toHaveProperty('token');
    expect(res.body.operator).toHaveProperty('username', TEST_OPERATOR_USER);
  });

  it('God-Mode Engine Telemetry: GET /vault/engine returns live operational metrics', async () => {
    // 1. Authenticate to get token
    const authRes = await request(app)
      .post('/vault/auth')
      .set('X-Vault-Stealth-Gate', STEALTH_SECRET)
      .send({
        masterKey: MASTER_KEY,
        username: TEST_OPERATOR_USER,
        password: TEST_OPERATOR_PASS
      });

    const token = authRes.body.token;

    // 2. Fetch Engine status
    const engineRes = await request(app)
      .get('/vault/engine')
      .set('X-Vault-Stealth-Gate', STEALTH_SECRET)
      .set('Authorization', `Bearer ${token}`);

    expect(engineRes.status).toBe(200);
    expect(engineRes.body.success).toBe(true);
    expect(engineRes.body.engine).toHaveProperty('uptime');
    expect(engineRes.body.engine).toHaveProperty('memory');
    expect(engineRes.body.engine).toHaveProperty('queue');
  });

  it('God-Mode Queue Drain & Cache Purge: executes safely under vault authentication', async () => {
    const authRes = await request(app)
      .post('/vault/auth')
      .set('X-Vault-Stealth-Gate', STEALTH_SECRET)
      .send({
        masterKey: MASTER_KEY,
        username: TEST_OPERATOR_USER,
        password: TEST_OPERATOR_PASS
      });

    const token = authRes.body.token;

    // Force Queue Drain
    const drainRes = await request(app)
      .post('/vault/engine/drain-queue')
      .set('X-Vault-Stealth-Gate', STEALTH_SECRET)
      .set('Authorization', `Bearer ${token}`)
      .send();

    expect(drainRes.status).toBe(200);
    expect(drainRes.body.success).toBe(true);

    // Cache Purge
    const purgeRes = await request(app)
      .post('/vault/engine/purge-cache')
      .set('X-Vault-Stealth-Gate', STEALTH_SECRET)
      .set('Authorization', `Bearer ${token}`)
      .send();

    expect(purgeRes.status).toBe(200);
    expect(purgeRes.body.success).toBe(true);
  });
});
