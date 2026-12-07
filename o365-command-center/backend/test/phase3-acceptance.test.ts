import { performance } from 'node:perf_hooks';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createMessageListController,
  createWaitingDismissalController,
} from '../src/controllers/messageController.js';
import { applyMigrations } from '../src/db/db.js';
import { rescoreAllMessages } from '../src/db/repositories/scoringRepository.js';
import { generate50kMessages } from './fixtures/generate-50k.js';
import { getDashboardSummary } from '../src/services/dashboardService.js';
import { evaluateRules } from '../src/services/rulesEngine.js';

const NOW = new Date('2026-11-28T12:00:00.000Z');
const LOCAL_USER = 'owner@synthetic.invalid';
const OTHER_USER = 'contact@synthetic.invalid';
const databases: Database.Database[] = [];

type MessageFixture = {
  id: string;
  folder?: string;
  conversationId?: string;
  from?: string;
  fromMe?: number;
  to?: string[];
  subject?: string;
  receivedAt?: string;
  effectiveAt?: string;
  read?: number;
  score?: number | null;
  flagged?: boolean;
  attachments?: number;
  draft?: number;
  categories?: string[];
  autoCategories?: string[];
};

function createDatabase(): Database.Database {
  const database = new Database(':memory:');
  databases.push(database);
  applyMigrations(database);
  const insertFolder = database.prepare(
    'INSERT INTO folders (id, display_name, well_known) VALUES (?, ?, ?)',
  );
  insertFolder.run('inbox-id', 'Inbox', 'inbox');
  insertFolder.run('sent-id', 'Sent Items', 'sentitems');
  insertFolder.run('archive-id', 'Archive', 'archive');
  return database;
}

function insertMessage(database: Database.Database, fixture: MessageFixture): void {
  const fromMe = fixture.fromMe ?? 0;
  const receivedAt = fixture.receivedAt ?? NOW.toISOString();
  database
    .prepare(
      `INSERT INTO messages (
        id, conversation_id, folder_id, subject, from_address, from_name, to_json, cc_json,
        received_at, effective_at, is_read, importance, has_attachments, flag_status,
        categories_json, auto_categories_json, body_preview, web_link, is_draft, is_from_me,
        base_score, score
      ) VALUES (
        @id, @conversationId, @folder, @subject, @from, 'Synthetic sender', @to, '[]',
        @receivedAt, @effectiveAt, @read, 'normal', @attachments, @flagStatus,
        @categories, @autoCategories, 'Synthetic preview', '', @draft, @fromMe,
        @score, @score
      )`,
    )
    .run({
      id: fixture.id,
      conversationId: fixture.conversationId ?? fixture.id,
      folder: fixture.folder ?? 'inbox-id',
      subject: fixture.subject ?? `Synthetic ${fixture.id}`,
      from: fixture.from ?? (fromMe ? LOCAL_USER : OTHER_USER),
      to: JSON.stringify(
        (fixture.to ?? [fromMe ? OTHER_USER : LOCAL_USER]).map((address) => ({
          emailAddress: { address },
        })),
      ),
      receivedAt,
      effectiveAt: fixture.effectiveAt ?? receivedAt,
      read: fixture.read ?? 1,
      attachments: fixture.attachments ?? 0,
      flagStatus: fixture.flagged ? 'flagged' : 'notFlagged',
      categories: JSON.stringify(fixture.categories ?? []),
      autoCategories: JSON.stringify(fixture.autoCategories ?? []),
      draft: fixture.draft ?? 0,
      fromMe,
      score: fixture.score ?? null,
    });
}

function callList(database: Database.Database, query: Record<string, unknown>) {
  const response = {
    status: () => response,
    json: (body: unknown) => (response.body = body),
    body: null as unknown,
  };
  const controller = createMessageListController(database, undefined, () => NOW);
  return Promise.resolve(controller({ query } as never, response as never)).then(() => response);
}

function listBody(response: { body: unknown }): {
  items: Array<{ id: string; verification?: string }>;
  total: number;
} {
  return response.body as { items: Array<{ id: string; verification?: string }>; total: number };
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : entry.isFile() ? [path] : [];
  });
}

function percentile95(samples: number[]): number {
  const sorted = [...samples].sort((left, right) => left - right);
  return sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0;
}

afterEach(() => {
  for (const database of databases.splice(0)) {
    if (database.open) database.close();
  }
});

describe('Phase 3 acceptance matrix', () => {
  it('scores cached messages, combines rules, and persists an idempotent rescore', () => {
    const database = createDatabase();
    database
      .prepare('INSERT INTO vip (pattern, kind, label, group_name) VALUES (?, ?, ?, ?)')
      .run('manager@synthetic.invalid', 'address', 'Synthetic Manager', 'Manager');
    insertMessage(database, {
      id: 'manager-message',
      from: 'manager@synthetic.invalid',
      read: 0,
      subject: 'urgent approval request',
      receivedAt: '2026-11-24T10:00:00.000Z',
    });

    const firstUpdated = rescoreAllMessages(database, { now: NOW });
    const first = database
      .prepare(
        'SELECT base_score, score, score_breakdown_json, auto_categories_json, scored_at FROM messages WHERE id = ?',
      )
      .get('manager-message');
    const secondUpdated = rescoreAllMessages(database, { now: NOW });
    const second = database
      .prepare(
        'SELECT base_score, score, score_breakdown_json, auto_categories_json, scored_at FROM messages WHERE id = ?',
      )
      .get('manager-message');

    expect(firstUpdated).toBe(1);
    expect(secondUpdated).toBe(1);
    expect(first).toEqual(second);
    expect(first).toMatchObject({ base_score: 100, score: 100, scored_at: NOW.toISOString() });
    expect(first).toMatchObject({ auto_categories_json: expect.stringContaining('Management') });
    expect(
      JSON.parse(String((first as { score_breakdown_json: string }).score_breakdown_json)),
    ).toEqual(
      expect.arrayContaining([
        { factor: 'vip', points: 50 },
        { factor: 'unread', points: 10 },
        { factor: 'urgency_subject', points: 20 },
        { factor: 'approval_subject', points: 25 },
        { factor: 'unread_over_48_hours', points: 15 },
      ]),
    );

    const combined = evaluateRules(
      { subject: 'urgent budget review' },
      20,
      [
        {
          id: 1,
          name: 'synthetic bonus and floor',
          enabled: true,
          conditions: [{ type: 'textContains', keywords: ['urgent'] }],
          actions: [
            { type: 'addScoreBonus', points: 12 },
            { type: 'setMinScore', score: 50 },
          ],
        },
        {
          id: 2,
          name: 'synthetic second floor',
          enabled: true,
          conditions: [{ type: 'textContains', keywords: ['budget'] }],
          actions: [{ type: 'setMinScore', score: 70 }],
        },
      ],
      { now: NOW },
    );
    expect(combined.score).toBe(70);
    expect(combined.breakdown).toContainEqual({ factor: 'rule:1:addScoreBonus', points: 12 });
    expect(combined.breakdown).toContainEqual({ factor: 'rule:2:setMinScore', points: 38 });
  });

  it('covers the ten views, combined filters, waiting verification fallback, and local dismissal', async () => {
    const database = createDatabase();
    database
      .prepare('INSERT INTO vip (pattern, kind, label) VALUES (?, ?, ?)')
      .run('vip@synthetic.invalid', 'address', 'Synthetic VIP');
    insertMessage(database, {
      id: 'priority',
      subject: 'quarterly budget review',
      read: 0,
      score: 80,
      receivedAt: '2026-11-25T10:00:00.000Z',
      categories: ['Finance'],
    });
    insertMessage(database, {
      id: 'unread',
      read: 0,
      score: 20,
      receivedAt: '2026-11-27T10:00:00.000Z',
    });
    insertMessage(database, { id: 'flagged', flagged: true, score: 40 });
    insertMessage(database, {
      id: 'vip',
      from: 'vip@synthetic.invalid',
      read: 0,
      score: 45,
      receivedAt: '2026-11-28T11:00:00.000Z',
    });
    insertMessage(database, {
      id: 'attachment',
      read: 0,
      attachments: 1,
      score: 30,
      receivedAt: '2026-11-28T11:00:00.000Z',
    });
    insertMessage(database, { id: 'today', score: 5 });
    insertMessage(database, {
      id: 'waiting-row',
      folder: 'sent-id',
      conversationId: 'waiting-thread',
      fromMe: 1,
      effectiveAt: '2026-11-20T10:00:00.000Z',
      receivedAt: '2026-11-20T10:00:00.000Z',
    });
    insertMessage(database, {
      id: 'awaiting-row',
      folder: 'archive-id',
      conversationId: 'awaiting-thread',
      fromMe: 0,
      to: [LOCAL_USER],
      effectiveAt: '2026-11-28T11:00:00.000Z',
    });

    const expectedViews: Record<string, string[]> = {
      inbox: ['attachment', 'flagged', 'priority', 'today', 'unread', 'vip'],
      priority: ['priority'],
      unread: ['attachment', 'priority', 'unread', 'vip'],
      flagged: ['flagged'],
      vip: ['vip'],
      waiting: ['waiting-row'],
      'awaiting-me': ['awaiting-row'],
      unread48: ['priority'],
      attachments: ['attachment'],
      today: ['attachment', 'flagged', 'today', 'vip'],
    };
    for (const [view, expected] of Object.entries(expectedViews)) {
      const folder =
        view === 'waiting' ? 'sent-id' : view === 'awaiting-me' ? 'archive-id' : undefined;
      const result = listBody(await callList(database, { view, ...(folder ? { folder } : {}) }));
      expect(result.items.map(({ id }) => id).sort(), `view=${view}`).toEqual([...expected].sort());
      expect(result.total, `view=${view}`).toBe(expected.length);
    }
    const waiting = listBody(await callList(database, { view: 'waiting', folder: 'sent-id' }));
    expect(waiting.items).toMatchObject([{ id: 'waiting-row', verification: 'unverified' }]);

    const filtered = listBody(
      await callList(database, {
        view: 'inbox',
        category: 'Finance',
        minScore: '60',
        q: '"quarterly budget"',
      }),
    );
    expect(filtered.items.map(({ id }) => id)).toEqual(['priority']);
    expect(filtered.total).toBe(1);

    const response = {
      status: () => response,
      json: (body: unknown) => (response.body = body),
      body: null as unknown,
    };
    createWaitingDismissalController(database, () => NOW)(
      { params: { conversationId: 'waiting-thread' }, body: { messageId: 'waiting-row' } } as never,
      response as never,
    );
    expect(response.body).toMatchObject({
      data: { dismissed: true, conversationId: 'waiting-thread', lastMessageId: 'waiting-row' },
    });
    expect(
      listBody(await callList(database, { view: 'waiting', folder: 'sent-id' })).items,
    ).toEqual([]);
  });

  it('matches all eight dashboard cards against direct SQL and independent expected counts', async () => {
    const database = createDatabase();
    database
      .prepare('INSERT INTO vip (pattern, kind, label) VALUES (?, ?, ?)')
      .run('manager@synthetic.invalid', 'address', 'Synthetic Manager');
    insertMessage(database, {
      id: 'unread-vip-attachment',
      from: 'manager@synthetic.invalid',
      read: 0,
      score: 75,
      attachments: 1,
      receivedAt: '2026-11-25T10:00:00.000Z',
    });
    insertMessage(database, {
      id: 'unread-old',
      read: 0,
      score: 20,
      receivedAt: '2026-11-26T10:00:00.000Z',
    });
    insertMessage(database, { id: 'read-flagged', read: 1, score: 80, flagged: true });
    insertMessage(database, { id: 'today-read', read: 1, score: 10 });
    insertMessage(database, {
      id: 'waiting-sent',
      folder: 'sent-id',
      conversationId: 'dashboard-waiting-one',
      fromMe: 1,
      effectiveAt: '2026-11-20T10:00:00.000Z',
      receivedAt: '2026-11-20T10:00:00.000Z',
    });
    insertMessage(database, {
      id: 'waiting-archive',
      folder: 'archive-id',
      conversationId: 'dashboard-waiting-two',
      fromMe: 1,
      effectiveAt: '2026-11-21T10:00:00.000Z',
      receivedAt: '2026-11-21T10:00:00.000Z',
    });
    insertMessage(database, {
      id: 'draft-excluded',
      read: 0,
      score: 100,
      flagged: true,
      attachments: 1,
      draft: 1,
    });

    const direct = database
      .prepare(
        `SELECT
           SUM(CASE WHEN m.is_read = 0 THEN 1 ELSE 0 END) AS unread,
           SUM(CASE WHEN m.score >= 60 AND (m.is_read = 0 OR m.flag_status = 'flagged') THEN 1 ELSE 0 END) AS priority,
           SUM(CASE WHEN m.flag_status = 'flagged' THEN 1 ELSE 0 END) AS flagged,
           SUM(CASE WHEN m.is_read = 0 AND EXISTS (
             SELECT 1 FROM vip v WHERE v.kind = 'address' AND lower(v.pattern) = lower(m.from_address)
           ) THEN 1 ELSE 0 END) AS vip,
           SUM(CASE WHEN m.is_read = 0 AND datetime(m.received_at) < datetime(?) THEN 1 ELSE 0 END) AS unread48,
           SUM(CASE WHEN m.has_attachments = 1 AND m.is_read = 0 THEN 1 ELSE 0 END) AS attachments,
           SUM(CASE WHEN datetime(m.received_at) >= datetime('2026-11-28T00:00:00.000Z') THEN 1 ELSE 0 END) AS today
         FROM messages m JOIN folders f ON f.id = m.folder_id
         WHERE f.well_known = 'inbox' AND m.is_draft = 0`,
      )
      .get(new Date(NOW.getTime() - 48 * 60 * 60 * 1_000).toISOString()) as Record<string, number>;
    const waitingDirect = database
      .prepare(
        `WITH ranked AS (
           SELECT m.*, ROW_NUMBER() OVER (
             PARTITION BY m.conversation_id ORDER BY julianday(m.effective_at) DESC, m.id ASC
           ) AS position
           FROM messages m JOIN folders f ON f.id = m.folder_id
           WHERE f.well_known IN ('inbox', 'sentitems', 'archive') AND m.is_draft = 0
             AND m.effective_at IS NOT NULL
         )
         SELECT COUNT(*) AS count FROM ranked m
         WHERE m.position = 1 AND m.is_from_me = 1
           AND julianday(m.effective_at) < julianday(?)
           AND EXISTS (SELECT 1 FROM json_each(m.to_json) r
             WHERE lower(json_extract(r.value, '$.emailAddress.address')) <> lower(?))
           AND NOT EXISTS (SELECT 1 FROM conversation_state s
             WHERE s.conversation_id = m.conversation_id AND s.dismissed_waiting = 1
               AND s.last_message_id = m.id)`,
      )
      .get(new Date(NOW.getTime() - 48 * 60 * 60 * 1_000).toISOString(), LOCAL_USER) as {
      count: number;
    };
    const summary = await getDashboardSummary(database, {
      now: NOW,
      timezone: 'UTC',
      userAddresses: [LOCAL_USER],
    });
    expect(summary.data.counts).toEqual({ ...direct, waiting: waitingDirect.count });
    expect(summary.data.counts).toEqual({
      unread: 2,
      priority: 2,
      flagged: 1,
      waiting: 2,
      vip: 1,
      unread48: 2,
      attachments: 1,
      today: 2,
    });
  });

  it('guards read-only Graph usage, scope strings, and frozen-file markers', () => {
    const backendSource = resolve(process.cwd(), 'backend/src');
    const graphFiles = sourceFiles(resolve(backendSource, 'graph')).filter((path) =>
      path.endsWith('.ts'),
    );
    const graphCode = graphFiles.map((path) => readFileSync(path, 'utf8')).join('\n');
    expect(graphCode).not.toMatch(
      /(?:method\s*:\s*['"]|method\s*===?\s*['"])(?:PATCH|PUT|DELETE)['"]/i,
    );
    expect(graphCode.match(/method\s*:\s*['"]POST['"]/gi)).toHaveLength(1);
    expect(graphCode).toContain("method === 'POST' && url === '/$batch'");
    expect(graphCode).toMatch(/every\([\s\S]*?method[\s\S]*?===\s*['"]GET['"]/);

    const appAndTestFiles = [
      ...sourceFiles(resolve(process.cwd(), 'backend/src')),
      ...sourceFiles(resolve(process.cwd(), 'backend/test')),
      ...sourceFiles(resolve(process.cwd(), 'frontend/src')),
      ...sourceFiles(resolve(process.cwd(), 'frontend/test')),
    ].filter((path) => /\.(?:ts|tsx|js|jsx|json)$/i.test(path));
    const forbiddenScope = ['Mail', 'ReadWrite'].join('.');
    for (const path of appAndTestFiles) {
      expect(readFileSync(path, 'utf8'), `read-only scope string in ${path}`).not.toContain(
        forbiddenScope,
      );
    }

    const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    const frozenMarkers: Array<[string, string[]]> = [
      [
        resolve(repositoryRoot, '..', 'Office 365 Command Center Build Specification.md'),
        [
          '### 10.2 Score',
          '- Importance high +30, low -10.',
          '- VIP match +50',
          '## 18. Testing',
          '**Appendix A: Safety Contracts',
        ],
      ],
      [
        resolve(backendSource, 'db/migrations/001_init.sql'),
        ['T0 FROZEN SCHEMA (CONFIRMED FROZEN)', 'CREATE TABLE messages (', 'CREATE TABLE vip ('],
      ],
      [
        resolve(process.cwd(), 'docs/contracts/M1-frozen.md'),
        [
          '# Milestone 1 — Frozen contracts (CONFIRMED FROZEN)',
          'Frozen safety invariant A1 — conditional sync removal',
          'Frozen safety invariant A2 — batches count inner requests',
        ],
      ],
      [
        resolve(process.cwd(), 'backend/test/contracts.test.ts'),
        [
          "describe('T0 frozen contracts'",
          'freezes safety invariant A1',
          'freezes safety invariant A2',
        ],
      ],
      [
        resolve(backendSource, 'graph/types.ts'),
        ['T0 FROZEN GRAPH SHAPES (CONFIRMED FROZEN)', 'export type GraphMessage'],
      ],
    ];
    for (const [path, markers] of frozenMarkers) {
      const content = readFileSync(path, 'utf8');
      for (const marker of markers)
        expect(content, `frozen marker missing: ${marker}`).toContain(marker);
    }
  });

  it('benchmarks received-date, score-sorted and FTS grid queries on the prescribed 50k fixture', async () => {
    const database = new Database(':memory:');
    databases.push(database);
    generate50kMessages(database);
    database.exec('UPDATE messages SET score = rowid % 101');
    expect(database.prepare('SELECT COUNT(*) AS count FROM messages').get()).toEqual({
      count: 50_000,
    });
    expect(
      database.prepare('SELECT COUNT(DISTINCT from_address) AS count FROM messages').get(),
    ).toEqual({ count: 5_000 });
    expect(
      database
        .prepare(
          'SELECT MIN(length(body_preview)) AS min, MAX(length(body_preview)) AS max FROM messages',
        )
        .get(),
    ).toEqual({ min: 255, max: 255 });
    expect(
      database
        .prepare("SELECT COUNT(*) AS count FROM messages WHERE folder_id = 'synthetic-inbox'")
        .get(),
    ).toEqual({ count: 30_000 });
    expect(
      database
        .prepare("SELECT COUNT(*) AS count FROM messages WHERE folder_id = 'synthetic-sent'")
        .get(),
    ).toEqual({ count: 15_000 });
    expect(
      database
        .prepare("SELECT COUNT(*) AS count FROM messages WHERE folder_id = 'synthetic-other'")
        .get(),
    ).toEqual({ count: 5_000 });

    const receivedQuery = {
      view: 'inbox',
      offset: '0',
      limit: '100',
      sort: 'receivedAt',
      order: 'desc',
    };
    const scoreQuery = {
      ...receivedQuery,
      sort: 'score',
      minScore: '60',
    };
    const ftsQuery = { ...receivedQuery, q: 'mailsearch' };
    const prepareQuery = (query: Record<string, string>) => {
      const response = {
        body: undefined as unknown,
        json(body: unknown) {
          this.body = body;
        },
      };
      return async () => {
        response.body = undefined;
        const start = performance.now();
        await createMessageListController(database)({ query } as never, response as never);
        return { elapsed: performance.now() - start, body: response.body };
      };
    };
    const measureReceived = prepareQuery(receivedQuery);
    const measureScore = prepareQuery(scoreQuery);
    const measureFts = prepareQuery(ftsQuery);
    for (let index = 0; index < 5; index += 1) {
      await measureReceived();
      await measureScore();
      await measureFts();
    }
    const samples = { received: [], score: [], fts: [] };
    for (let index = 0; index < 40; index += 1) {
      const received = await measureReceived();
      const score = await measureScore();
      const fts = await measureFts();
      expect((received.body as { items: unknown[] }).items).toHaveLength(100);
      expect((score.body as { items: unknown[] }).items).toHaveLength(100);
      expect((fts.body as { items: unknown[] }).items).toHaveLength(100);
      samples.received.push(received.elapsed);
      samples.score.push(score.elapsed);
      samples.fts.push(fts.elapsed);
    }
    const p95 = {
      received: percentile95(samples.received),
      score: percentile95(samples.score),
      fts: percentile95(samples.fts),
    };
    console.info(
      `Phase 3 50k query p95 (ms): received-date=${p95.received.toFixed(2)}, score-filtered=${p95.score.toFixed(2)}, FTS=${p95.fts.toFixed(2)}`,
    );
    expect(p95.received).toBeLessThan(200);
    expect(p95.score).toBeLessThan(200);
    expect(p95.fts).toBeLessThan(200);
  }, 120_000);
});
