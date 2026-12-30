import { describe, it, expect, vi } from 'vitest';
const fs = require('fs');
const path = require('path');

describe('Startup DB Pool Contention Fix', () => {
  it('1. db.js runs core table bootstrap sequentially inside ensureCoreTables() before vault init', () => {
    const dbSrc = fs.readFileSync(path.join(__dirname, '../config/db.js'), 'utf8');
    const serverSrc = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');

    expect(dbSrc).toContain('async function ensureCoreTables()');
    expect(dbSrc).toContain('await db.raw(\'SELECT 1\');');
    expect(dbSrc).toContain('await ensureCoreTables();');
    expect(dbSrc).not.toMatch(/^db\.schema\.hasTable\(/m);
    expect(dbSrc).toContain('min: 0');
    expect(dbSrc).toContain('max: 12');
    expect(dbSrc).toContain('acquireTimeoutMillis: 45000');
    expect(serverSrc).toContain('connectionLimit: 5');
  });

  it('2. vaultController awaits db.ensureReady and skips system_vault_operators check if boot connectivity failed', async () => {
    const schemaHasTable = vi.fn(async () => true);
    let resolveBoot;
    const ensureReady = new Promise((resolve) => {
      resolveBoot = resolve;
    });

    const mockDb = vi.fn(() => ({
      whereRaw: vi.fn(() => ({ first: vi.fn(async () => null) }))
    }));
    mockDb.schema = { hasTable: schemaHasTable };
    mockDb.ensureReady = ensureReady;

    const dbPath = require.resolve('../config/db');
    const vaultPath = require.resolve('../controllers/vaultController');
    const origDb = require.cache[dbPath];
    const origVault = require.cache[vaultPath];

    delete require.cache[vaultPath];
    require.cache[dbPath] = {
      id: dbPath,
      filename: dbPath,
      loaded: true,
      exports: mockDb
    };

    try {
      const vaultCtrl = require('../controllers/vaultController');
      // Immediately upon loading vaultController, hasTable must NOT have run before ensureReady resolves
      expect(schemaHasTable).not.toHaveBeenCalled();

      resolveBoot({ ok: false, error: 'offline' });
      await new Promise((r) => setTimeout(r, 20));
      expect(schemaHasTable).not.toHaveBeenCalled();

      // Now verify when ensureReady resolves ok: true, ensureVaultOperatorsTable proceeds
      mockDb.ensureReady = Promise.resolve({ ok: true });
      await vaultCtrl.ensureVaultOperatorsTable();
      expect(schemaHasTable).toHaveBeenCalledWith('system_vault_operators');
    } finally {
      if (origDb) require.cache[dbPath] = origDb;
      else delete require.cache[dbPath];
      if (origVault) require.cache[vaultPath] = origVault;
      else delete require.cache[vaultPath];
    }
  });
});
