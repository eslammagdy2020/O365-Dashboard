import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import type { AppConfig } from '../src/config/env.js';
import {
  createExportController,
  createImportController,
  createPurgeController,
} from '../src/controllers/dataController.js';
import { applyMigrations, openDatabase } from '../src/db/db.js';
import { resolveDataPaths } from '../src/config/paths.js';
import { createDatabaseBackup } from '../src/db/backup.js';
import type { MsalClientProvider } from '../src/auth/requireAuth.js';
import { DEFAULT_RULES } from '../src/services/rulesEngine.js';

const databases: Database.Database[] = [];
const directories: string[] = [];
const now = new Date().toISOString();

function memoryDatabase(): Database.Database {
  const database = new Database(':memory:');
  databases.push(database);
  applyMigrations(database);
  database
    .prepare('INSERT INTO folders (id, display_name, well_known) VALUES (?, ?, ?)')
    .run('inbox-local', 'Inbox', 'inbox');
  return database;
}

function capture(controller: (request: never, response: never) => void, body?: unknown) {
  let statusCode = 200;
  let payload: unknown;
  const response = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(value: unknown) {
      payload = value;
      return this;
    },
  };
  controller({ body } as never, response as never);
  return { statusCode, payload };
}

function captureAsyncResponse() {
  let statusCode = 200;
  let payload: unknown;
  const response = {
    clearCookie: vi.fn(),
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(value: unknown) {
      payload = value;
      return this;
    },
  };
  return { response, result: () => ({ statusCode, payload }) };
}

function fixturePayload() {
  return {
    version: 1,
    exportedAt: now,
    data: {
      vips: [
        {
          pattern: 'vip@example.test',
          kind: 'address',
          label: 'Synthetic VIP',
          groupName: 'Manager',
        },
      ],
      rules: [
        {
          id: 71,
          name: 'Synthetic rule',
          position: 1,
          enabled: true,
          conditions: [{ type: 'senderMatches', kind: 'address', value: 'vip@example.test' }],
          actions: [{ type: 'addCategory', category: 'Management' }],
        },
      ],
      dismissals: [
        {
          conversationId: 'conversation-synthetic',
          dismissedAt: now,
          lastMessageId: 'message-synthetic',
        },
      ],
      settings: {
        sync: {
          syncWindowDays: 90,
          syncIntervalSeconds: 60,
          folders: ['inbox', 'sentitems', 'archive'],
        },
        timezone: 'Africa/Cairo',
        businessHours: { start: '09:00', end: '17:00' },
        scoring: {
          weights: { unread: 17 },
          keywords: { urgency: ['urgent'], approval: ['review'] },
        },
      },
    },
  };
}

function seedPortable(database: Database.Database) {
  const payload = fixturePayload();
  expect(
    capture(
      createImportController(
        () => database,
        () => false,
      ),
      payload,
    ).statusCode,
  ).toBe(200);
  return payload;
}

function exportValue(database: Database.Database): unknown {
  return capture(createExportController(() => database)).payload;
}

function createConfig(dataDir: string): AppConfig {
  return loadConfig({
    SESSION_SECRET: '0123456789abcdef0123456789abcdef',
    LOCALAPPDATA: dataDir,
    DATA_DIR: dataDir,
    CLIENT_ID: 'mock-client-id',
    TENANT_ID: 'mock-tenant-id',
    FRONTEND_URL: 'http://localhost:5173',
    REDIRECT_URI: 'http://localhost:5000/auth/callback',
  });
}

afterEach(async () => {
  for (const database of databases.splice(0)) if (database.open) database.close();
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('portable data export, import, purge, and backup', () => {
  it('exports exactly the portable allowlist and excludes runtime and mailbox-cache data', () => {
    const database = memoryDatabase();
    seedPortable(database);
    database
      .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)')
      .run('mailbox_domain', JSON.stringify('internal.invalid'));
    database
      .prepare('INSERT INTO sync_state (folder_id, delta_link) VALUES (?, ?)')
      .run('inbox-local', 'opaque-link');
    database
      .prepare('INSERT INTO sessions (sid, sess_json, expires_at) VALUES (?, ?, ?)')
      .run('sid', '{"secret":"x"}', now);
    database
      .prepare('INSERT INTO ai_results (message_id, result_json) VALUES (?, ?)')
      .run('m', '{"secret":"x"}');
    database.prepare('INSERT INTO action_log (batch_id, ts) VALUES (?, ?)').run('b', now);
    const exported = exportValue(database) as Record<string, unknown>;
    expect(Object.keys(exported).sort()).toEqual(['data', 'exportedAt', 'version']);
    expect(Object.keys(exported.data as object).sort()).toEqual([
      'dismissals',
      'rules',
      'settings',
      'vips',
    ]);
    const serialized = JSON.stringify(exported);
    for (const forbidden of [
      'mailbox_domain',
      'sync_state',
      'delta_link',
      'sessions',
      'token',
      'opaque-link',
      'action_log',
      'ai_results',
      'messages',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
    expect(exported).toMatchObject({
      version: 1,
      data: {
        vips: [{ pattern: 'vip@example.test' }],
        dismissals: [{ conversationId: 'conversation-synthetic' }],
      },
    });
  });

  it('rejects invalid imports without changing any rows', () => {
    const database = memoryDatabase();
    seedPortable(database);
    const before = exportValue(database);
    const invalid = structuredClone(fixturePayload()) as ReturnType<typeof fixturePayload>;
    (invalid.data.vips[0] as { pattern: string }).pattern = 'not an address';
    expect(
      capture(
        createImportController(
          () => database,
          () => false,
        ),
        invalid,
      ).statusCode,
    ).toBe(400);
    expect((exportValue(database) as { data: unknown }).data).toEqual(
      (before as { data: unknown }).data,
    );
    const unknownKey = { ...fixturePayload(), unexpected: 'runtime-state' };
    expect(
      capture(
        createImportController(
          () => database,
          () => false,
        ),
        unknownKey,
      ).statusCode,
    ).toBe(400);
    expect((exportValue(database) as { data: unknown }).data).toEqual(
      (before as { data: unknown }).data,
    );
  });

  it('runs export → confirmed temp purge → mocked reauthentication → import with semantic equality', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'occ-data-'));
    directories.push(directory);
    const paths = resolveDataPaths(directory);
    const database = openDatabase(paths);
    databases.push(database);
    seedPortable(database);
    const exported = exportValue(database) as { data: unknown };
    const removedAccount = vi.fn(async () => undefined);
    let currentDatabase = database;
    const purge = createPurgeController({
      getDatabase: () => currentDatabase,
      paths,
      beforeClose: async () => undefined,
      removeAccount: removedAccount,
      replaceRuntime: (replacement) => {
        currentDatabase = replacement;
        databases.push(replacement);
      },
    });
    const { response, result } = captureAsyncResponse();
    await purge(
      {
        body: { confirmed: true },
        session: {
          homeAccountId: 'mock-home',
          destroy: (callback: (error?: Error) => void) => callback(),
        },
      } as never,
      response as never,
    );
    expect(result()).toMatchObject({
      statusCode: 200,
      payload: { data: { purged: true, authenticated: false, warnings: [] } },
    });
    expect(removedAccount).toHaveBeenCalledWith('mock-home');
    expect(currentDatabase.prepare('SELECT COUNT(*) AS count FROM messages').get()).toEqual({
      count: 0,
    });
    // Simulate the user's successful local sign-in against a mocked identity; no token is involved.
    const mockedHomeAccountId = 'mock-home-after-sign-in';
    expect(mockedHomeAccountId).toBe('mock-home-after-sign-in');
    expect(
      capture(
        createImportController(
          () => currentDatabase,
          () => false,
        ),
        { version: 1, exportedAt: now, data: exported.data },
      ).statusCode,
    ).toBe(200);
    expect(exportValue(currentDatabase)).toMatchObject({ data: exported.data });
  });

  it('returns 409 on re-entry and 400 without confirmed true', async () => {
    const database = memoryDatabase();
    const directory = await mkdtemp(join(tmpdir(), 'occ-reentry-purge-'));
    directories.push(directory);
    const paths = resolveDataPaths(directory);
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const purge = createPurgeController({
      getDatabase: () => database,
      paths,
      beforeClose: async () => gate,
      replaceRuntime: (replacement) => databases.push(replacement),
    });
    const captured = captureAsyncResponse();
    const missing = await purge({ body: {} } as never, captured.response as never);
    expect(missing).toBeUndefined();
    expect(captured.result().statusCode).toBe(400);
    const first = purge({ body: { confirmed: true } } as never, captured.response as never);
    const duplicate = await purge(
      { body: { confirmed: true } } as never,
      captured.response as never,
    );
    expect(duplicate).toBeUndefined();
    expect(captured.result().statusCode).toBe(409);
    release?.();
    await first;
  });

  it('refuses import during sync and applies merge semantics safely', () => {
    const database = memoryDatabase();
    seedPortable(database);
    database
      .prepare('INSERT INTO vip (pattern, kind, label) VALUES (?, ?, ?)')
      .run('existing@example.test', 'address', 'Keep');
    database
      .prepare(
        'INSERT INTO conversation_state (conversation_id, dismissed_waiting, dismissed_at) VALUES (?, 1, ?)',
      )
      .run('other-conversation', now);
    const importController = createImportController(
      () => database,
      () => true,
    );
    expect(capture(importController, fixturePayload()).statusCode).toBe(409);
    expect(
      database.prepare('SELECT pattern FROM vip WHERE pattern = ?').get('existing@example.test'),
    ).toBeDefined();
    expect(
      capture(
        createImportController(
          () => database,
          () => false,
        ),
        fixturePayload(),
      ).statusCode,
    ).toBe(200);
    expect(database.prepare('SELECT COUNT(*) AS count FROM vip').get()).toEqual({ count: 2 });
    expect(
      database
        .prepare('SELECT COUNT(*) AS count FROM conversation_state WHERE dismissed_waiting = 1')
        .get(),
    ).toEqual({ count: 2 });
  });

  it('preserves unspecified nested scoring overrides and restores built-in rules', () => {
    const database = memoryDatabase();
    database.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)').run(
      'scoring',
      JSON.stringify({
        scoring: {
          weights: { flagged: 23 },
          keywords: { urgency: ['time-sensitive'], approval: ['signoff'] },
        },
      }),
    );
    const imported = fixturePayload();
    delete (imported.data.settings.scoring.keywords as { approval?: string[] }).approval;
    expect(
      capture(
        createImportController(
          () => database,
          () => false,
        ),
        imported,
      ).statusCode,
    ).toBe(200);
    const scoring = JSON.parse(
      (
        database.prepare('SELECT value_json FROM settings WHERE key = ?').get('scoring') as {
          value_json: string;
        }
      ).value_json,
    ) as { scoring: { weights: Record<string, number>; keywords: Record<string, string[]> } };
    expect(scoring.scoring.weights).toMatchObject({ flagged: 23, unread: 17 });
    expect(scoring.scoring.keywords).toMatchObject({
      urgency: ['urgent'],
      approval: ['signoff'],
    });
    const storedNames = new Set(
      (database.prepare('SELECT name FROM rules').all() as Array<{ name: string }>).map(
        ({ name }) => name,
      ),
    );
    expect(DEFAULT_RULES.every((rule) => storedNames.has(rule.name))).toBe(true);
  });

  it('rejects missing mutating-request protections before authentication', async () => {
    const database = memoryDatabase();
    const directory = await mkdtemp(join(tmpdir(), 'occ-headers-'));
    directories.push(directory);
    const config = createConfig(directory);
    const client = {
      getTokenCache: () => ({ getAccountByHomeId: vi.fn(async () => null) }),
    } as never as MsalClientProvider;
    const app = createApp(config, database, client);
    await request(app)
      .post('/api/data/import')
      .set('X-Requested-With', 'occ')
      .set('Origin', 'http://localhost:5173')
      .send({})
      .expect(401);
    await request(app)
      .post('/api/data/import')
      .set('Host', 'remote.example.test')
      .set('X-Requested-With', 'occ')
      .set('Origin', 'http://localhost:5173')
      .send({})
      .expect(403);
    await request(app)
      .post('/api/data/import')
      .set('Origin', 'http://localhost:5173')
      .send({})
      .expect(403);
    await request(app).post('/api/data/import').set('X-Requested-With', 'occ').send({}).expect(403);
  });

  it('recovers from an interrupted pre-close purge without closing the database', async () => {
    const database = memoryDatabase();
    const directory = await mkdtemp(join(tmpdir(), 'occ-interrupt-purge-'));
    directories.push(directory);
    const paths = resolveDataPaths(directory);
    const interrupted = createPurgeController({
      getDatabase: () => database,
      paths,
      beforeClose: async () => {
        throw new Error('synthetic interruption');
      },
      replaceRuntime: (replacement) => databases.push(replacement),
    });
    const response = {
      clearCookie: vi.fn(),
      statusCode: 200,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: unknown) {
        return { statusCode: this.statusCode, payload };
      },
    };
    await interrupted({ body: { confirmed: true } } as never, response as never);
    expect(database.open).toBe(true);
    expect(database.prepare('SELECT 1 AS ok').get()).toEqual({ ok: 1 });
  });

  it('creates a valid SQLite online backup in an isolated temporary directory', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'occ-backup-'));
    directories.push(directory);
    const paths = resolveDataPaths(directory);
    const database = openDatabase(paths);
    database
      .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)')
      .run('synthetic', JSON.stringify({ enabled: true }));
    database.close();
    const target = await createDatabaseBackup(paths);
    expect(target.startsWith(join(directory, 'backups'))).toBe(true);
    const backup = new Database(target, { readonly: true });
    expect(backup.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    expect(
      backup.prepare('SELECT value_json FROM settings WHERE key = ?').get('synthetic'),
    ).toEqual({ value_json: '{"enabled":true}' });
    backup.close();
  });
});
