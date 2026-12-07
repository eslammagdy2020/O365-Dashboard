import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { MsalClientProvider } from '../src/auth/requireAuth.js';
import { rescoreAllMessages, rescoreMessages } from '../src/db/repositories/scoringRepository.js';
import { SyncService } from '../src/sync/syncService.js';
import { SyncScheduler } from '../src/sync/scheduler.js';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const server = setupServer();
const databases: Database.Database[] = [];
const services: SyncService[] = [];

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
afterEach(async () => {
  server.resetHandlers();
  vi.restoreAllMocks();
  for (const service of services.splice(0)) await service.shutdown();
  for (const database of databases.splice(0)) if (database.open) database.close();
});

function createDatabase(): Database.Database {
  const database = new Database(':memory:');
  databases.push(database);
  database.exec(
    readFileSync(
      fileURLToPath(new URL('../src/db/migrations/001_init.sql', import.meta.url)),
      'utf8',
    ),
  );
  database.exec(`
    INSERT INTO folders (id, display_name, well_known) VALUES
      ('inbox-id', 'Inbox', 'inbox'), ('sent-id', 'Sent Items', 'sentitems'), ('archive-id', 'Archive', 'archive');
  `);
  return database;
}

function insertMessage(
  database: Database.Database,
  id: string,
  values: Record<string, unknown> = {},
): void {
  const defaults = {
    folder_id: 'inbox-id',
    subject: 'Normal subject',
    from_address: 'sender@example.invalid',
    from_name: 'Sender',
    to_json: JSON.stringify([{ emailAddress: { address: 'me@example.invalid' } }]),
    cc_json: '[]',
    received_at: '2026-11-20T10:00:00.000Z',
    is_read: 0,
    importance: 'normal',
    has_attachments: 0,
    flag_status: 'notFlagged',
    body_preview: 'Preview',
    inference_class: 'focused',
    is_draft: 0,
    ...values,
  };
  database
    .prepare(
      `INSERT INTO messages (
    id, folder_id, subject, from_address, from_name, to_json, cc_json, received_at,
    is_read, importance, has_attachments, flag_status, body_preview, inference_class, is_draft
  ) VALUES (
    @id, @folder_id, @subject, @from_address, @from_name, @to_json, @cc_json, @received_at,
    @is_read, @importance, @has_attachments, @flag_status, @body_preview, @inference_class, @is_draft
  )`,
    )
    .run({ id, ...defaults });
}

function scoreRows(database: Database.Database) {
  return database
    .prepare(
      `SELECT id, base_score, score, score_breakdown_json,
    auto_categories_json, scored_at FROM messages ORDER BY id`,
    )
    .all();
}

describe('scoring pipeline', () => {
  it('is idempotent and recomputes the complete local score from cached inputs', () => {
    const database = createDatabase();
    insertMessage(database, 'one', { subject: 'Urgent review', importance: 'high' });
    const clock = new Date('2026-11-25T12:00:00.000Z');

    expect(rescoreAllMessages(database, { now: clock })).toBe(1);
    const first = scoreRows(database);
    expect(rescoreAllMessages(database, { now: clock })).toBe(1);
    expect(scoreRows(database)).toEqual(first);
    expect(first[0]).toMatchObject({ base_score: 100, score: 100 });
    expect(JSON.parse(String(first[0]?.score_breakdown_json))).toContainEqual({
      factor: 'urgency_subject',
      points: 20,
    });
    expect(first[0]?.scored_at).toBe(clock.toISOString());
  });

  it('rolls back a failed pass and recovers from scratch on the next pass', () => {
    const database = createDatabase();
    insertMessage(database, 'one');
    insertMessage(database, 'two');
    database.exec(`CREATE TRIGGER fail_second_score BEFORE UPDATE ON messages
      WHEN OLD.id = 'two' BEGIN SELECT RAISE(ABORT, 'injected scoring failure'); END;`);

    expect(() => rescoreAllMessages(database, { now: 1_795_600_000_000 })).toThrow(
      'injected scoring failure',
    );
    expect(
      scoreRows(database).every((row) => row.base_score === null && row.scored_at === null),
    ).toBe(true);
    database.exec('DROP TRIGGER fail_second_score');
    expect(rescoreAllMessages(database, { now: 1_795_600_000_000 })).toBe(2);
    expect(
      scoreRows(database).every((row) => row.base_score !== null && row.scored_at !== null),
    ).toBe(true);
  });

  it('reflects changed scoring settings and rules on the next pass', () => {
    const database = createDatabase();
    insertMessage(database, 'one', {
      subject: 'Priority word',
      is_read: 1,
      to_json: '[]',
      received_at: '2026-11-25T12:00:00.000Z',
    });
    database
      .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)')
      .run(
        'scoring',
        JSON.stringify({ weights: { urgencySubject: 7 }, keywords: { urgency: ['priority'] } }),
      );
    rescoreAllMessages(database, { now: 1_795_600_000_000 });
    expect(database.prepare('SELECT base_score FROM messages WHERE id = ?').get('one')).toEqual({
      base_score: 7,
    });

    database
      .prepare(
        `INSERT INTO rules (id, name, position, enabled, conditions_json, actions_json)
      VALUES (10, 'test floor', 1, 1, ?, ?)`,
      )
      .run(
        JSON.stringify([{ type: 'textContains', keywords: ['priority'] }]),
        JSON.stringify([{ type: 'setMinScore', score: 60 }]),
      );
    rescoreAllMessages(database, { now: 1_795_600_000_000 });
    expect(
      database.prepare('SELECT base_score, score FROM messages WHERE id = ?').get('one'),
    ).toEqual({ base_score: 7, score: 60 });
    database.prepare('DELETE FROM rules WHERE id = ?').run(10);
    rescoreAllMessages(database, { now: 1_795_600_000_000 });
    expect(
      database.prepare('SELECT base_score, score FROM messages WHERE id = ?').get('one'),
    ).toEqual({ base_score: 7, score: 7 });
  });

  it('clears Inbox-only scoring when the cached message has moved to Archive', () => {
    const database = createDatabase();
    insertMessage(database, 'moving', { subject: 'Urgent issue' });
    rescoreAllMessages(database, { now: 1_795_600_000_000 });
    database.prepare('UPDATE messages SET folder_id = ? WHERE id = ?').run('archive-id', 'moving');
    rescoreMessages(database, ['moving'], { now: 1_795_600_000_000 });
    expect(
      database
        .prepare(
          'SELECT base_score, score, score_breakdown_json, auto_categories_json FROM messages WHERE id = ?',
        )
        .get('moving'),
    ).toEqual({ base_score: 0, score: 0, score_breakdown_json: '[]', auto_categories_json: '[]' });
  });

  it('prevents hourly/nightly recomputation while sync is active and serializes repeated triggers', () => {
    const database = createDatabase();
    insertMessage(database, 'one');
    const sync = { isRunning: vi.fn(() => true) } as unknown as SyncService;
    const scheduler = new SyncScheduler(database, sync, () => new Date('2026-11-25T12:00:00Z'));
    const trigger = (
      scheduler as unknown as { runRecompute(full: boolean): void }
    ).runRecompute.bind(scheduler);
    trigger(false);
    trigger(true);
    expect(sync.isRunning).toHaveBeenCalledTimes(2);
    expect(database.prepare('SELECT scored_at FROM messages').get()).toEqual({ scored_at: null });

    (sync.isRunning as ReturnType<typeof vi.fn>).mockReturnValue(false);
    trigger(false);
    const first = scoreRows(database);
    trigger(true);
    expect(scoreRows(database)).toEqual(first);
  });
});

describe('sync scoring handoff', () => {
  it('stores only the successful getMe mailbox domain and rescales changed Inbox rows', async () => {
    const database = createDatabase();
    database.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)').run('scoring', '{}');
    const account = {
      homeAccountId: 'home-id',
      localAccountId: 'object-id',
      environment: 'login.microsoftonline.com',
      tenantId: 'tenant-id',
      username: 'owner@synthetic.invalid',
    };
    const client = {
      getTokenCache: () => ({ getAccountByHomeId: vi.fn(async () => account) }),
      acquireTokenSilent: vi.fn(async () => ({ account, accessToken: 'synthetic-token' })),
    };
    const provider = vi.fn(async () => client) as unknown as MsalClientProvider;
    const service = new SyncService(database, provider, () => new Date('2026-11-25T12:00:00Z'));
    services.push(service);
    server.use(
      http.get(`${GRAPH}/me`, () =>
        HttpResponse.json({ id: 'object-id', mail: 'owner@synthetic.invalid' }),
      ),
      http.get(`${GRAPH}/me/mailFolders/archive`, () =>
        HttpResponse.json({ id: 'archive-id', displayName: 'Archive' }),
      ),
      http.get(`${GRAPH}/me/mailFolders/inbox`, () =>
        HttpResponse.json({ id: 'inbox-id', displayName: 'Inbox' }),
      ),
      http.get(`${GRAPH}/me/mailFolders/sentitems`, () =>
        HttpResponse.json({ id: 'sent-id', displayName: 'Sent Items' }),
      ),
      http.get(`${GRAPH}/me/mailFolders/inbox-id/messages/delta`, () =>
        HttpResponse.json({
          value: [
            {
              id: 'synced',
              subject: 'Urgent update',
              from: { emailAddress: { address: 'sender@example.invalid' } },
              receivedDateTime: '2026-11-25T10:00:00Z',
              isRead: false,
              importance: 'normal',
              hasAttachments: false,
              flag: { flagStatus: 'notFlagged' },
              bodyPreview: 'Preview',
              parentFolderId: 'inbox-id',
              isDraft: false,
            },
          ],
          '@odata.deltaLink': `${GRAPH}/delta?opaque=inbox`,
        }),
      ),
      http.get(`${GRAPH}/me/mailFolders/sent-id/messages/delta`, () =>
        HttpResponse.json({ value: [], '@odata.deltaLink': `${GRAPH}/delta?opaque=sent` }),
      ),
      http.get(`${GRAPH}/me/mailFolders/archive-id/messages/delta`, () =>
        HttpResponse.json({ value: [], '@odata.deltaLink': `${GRAPH}/delta?opaque=archive` }),
      ),
    );
    service.start('home-id');
    for (
      let attempt = 0;
      attempt < 100 && service.status().phase !== 'idle' && service.status().phase !== 'error';
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(service.status().phase).toBe('idle');
    expect(
      database.prepare('SELECT value_json FROM settings WHERE key = ?').get('mailbox_domain'),
    ).toEqual({ value_json: '"synthetic.invalid"' });
    expect(
      database.prepare('SELECT base_score, score FROM messages WHERE id = ?').get('synced'),
    ).toEqual({ base_score: 30, score: 30 });
  });
});
