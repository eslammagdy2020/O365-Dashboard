import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { applyMigrations } from '../src/db/db.js';
import { getDashboardSummary } from '../src/services/dashboardService.js';
import { localDateAt, localDayStartUtc, resolveTimezone } from '../src/services/sharedFilters.js';

const databases: Database.Database[] = [];
const now = new Date('2026-11-25T12:00:00.000Z');
const userAddress = 'local-user@example.test';
const otherAddress = 'contact@example.test';

function createDatabase(): Database.Database {
  const database = new Database(':memory:');
  databases.push(database);
  applyMigrations(database);
  database
    .prepare('INSERT INTO folders (id, display_name, well_known) VALUES (?, ?, ?)')
    .run('inbox-fixture', 'Inbox', 'inbox');
  database
    .prepare('INSERT INTO folders (id, display_name, well_known) VALUES (?, ?, ?)')
    .run('sent-fixture', 'Sent Items', 'sentitems');
  database
    .prepare('INSERT INTO folders (id, display_name, well_known) VALUES (?, ?, ?)')
    .run('archive-fixture', 'Archive', 'archive');
  return database;
}

function insertMessage(
  database: Database.Database,
  values: {
    id: string;
    folder?: 'inbox-fixture' | 'sent-fixture' | 'archive-fixture';
    conversationId?: string;
    fromAddress?: string;
    fromMe?: number;
    to?: string[];
    read?: number;
    score?: number | null;
    flagged?: boolean;
    attachments?: number;
    receivedAt?: string;
    effectiveAt?: string;
    draft?: number;
  },
): void {
  const fromMe = values.fromMe ?? 0;
  const receivedAt = values.receivedAt ?? now.toISOString();
  const effectiveAt = values.effectiveAt ?? receivedAt;
  const recipients = values.to ?? (fromMe === 1 ? [otherAddress] : [userAddress]);
  database
    .prepare(
      `INSERT INTO messages
       (id, conversation_id, folder_id, from_address, from_name, subject, to_json, received_at,
        effective_at, is_read, importance, has_attachments, flag_status, is_draft, is_from_me,
        base_score, score, categories_json, auto_categories_json, body_preview, web_link)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'normal', ?, ?, ?, ?, ?, ?, '[]', '[]', '', '')`,
    )
    .run(
      values.id,
      values.conversationId ?? values.id,
      values.folder ?? 'inbox-fixture',
      values.fromAddress ?? (fromMe === 1 ? userAddress : otherAddress),
      'Fixture sender',
      `Fixture ${values.id}`,
      JSON.stringify(recipients.map((address) => ({ emailAddress: { address } }))),
      receivedAt,
      effectiveAt,
      values.read ?? 1,
      values.attachments ?? 0,
      values.flagged ? 'flagged' : 'notFlagged',
      values.draft ?? 0,
      fromMe,
      values.score ?? 10,
      values.score ?? 10,
    );
}

function insertCardFixtures(database: Database.Database): void {
  database
    .prepare('INSERT INTO vip (pattern, kind, label) VALUES (?, ?, ?)')
    .run('vip-person@example.test', 'address', 'Synthetic VIP');
  database
    .prepare('INSERT INTO vip (pattern, kind, label) VALUES (?, ?, ?)')
    .run('*.vip.example.test', 'domain', 'Synthetic VIP subdomain');
  insertMessage(database, {
    id: 'unread-priority-vip-attachment',
    fromAddress: 'vip-person@example.test',
    read: 0,
    score: 80,
    attachments: 1,
    receivedAt: '2026-11-22T11:59:59.999Z',
  });
  insertMessage(database, {
    id: 'read-flagged-priority',
    read: 1,
    score: 70,
    flagged: true,
  });
  insertMessage(database, {
    id: 'unread-subdomain-vip',
    fromAddress: 'person@team.vip.example.test',
    read: 0,
    score: 35,
  });
  insertMessage(database, {
    id: 'unread-exact-domain-not-subdomain',
    fromAddress: 'person@vip.example.test',
    read: 0,
    score: 20,
  });
  insertMessage(database, { id: 'read-ordinary', read: 1, score: 5 });
  insertMessage(database, {
    id: 'draft-excluded',
    fromAddress: 'vip-person@example.test',
    read: 0,
    score: 100,
    flagged: true,
    attachments: 1,
    draft: 1,
  });
  insertMessage(database, {
    id: 'outside-inbox',
    folder: 'archive-fixture',
    read: 0,
    score: 100,
    flagged: true,
    attachments: 1,
  });
}

function directInboxCounts(database: Database.Database, at: Date, timezone: string) {
  const inboxId = 'inbox-fixture';
  const startOfToday = localDayStartUtc(localDateAt(at, timezone), timezone);
  const unread48 = new Date(at.getTime() - 48 * 60 * 60 * 1_000).toISOString();
  const sqlCount = (predicate: string, ...parameters: Array<string | number>) =>
    (
      database
        .prepare(
          `SELECT COUNT(*) AS count FROM messages AS m
         JOIN folders AS f ON f.id = m.folder_id
         WHERE f.well_known = 'inbox' AND m.folder_id = ? AND m.is_draft = 0 AND ${predicate}`,
        )
        .get(inboxId, ...parameters) as { count: number }
    ).count;
  const vipCount = (
    database
      .prepare(
        `SELECT COUNT(*) AS count FROM messages AS m JOIN folders AS f ON f.id = m.folder_id
       WHERE f.well_known = 'inbox' AND m.folder_id = ? AND m.is_draft = 0 AND m.is_read = 0
        AND EXISTS (
          SELECT 1 FROM vip AS v
          WHERE (v.kind = 'address' AND lower(m.from_address) = lower(v.pattern))
             OR (v.kind = 'domain' AND instr(m.from_address, '@') > 0 AND (
               lower(substr(m.from_address, instr(m.from_address, '@') + 1)) = lower(v.pattern)
               OR (substr(v.pattern, 1, 2) = '*.'
                 AND length(substr(m.from_address, instr(m.from_address, '@') + 1)) > length(substr(v.pattern, 3))
                 AND substr(lower(substr(m.from_address, instr(m.from_address, '@') + 1)), -length(substr(v.pattern, 3))) = lower(substr(v.pattern, 3))
                 AND substr(lower(substr(m.from_address, instr(m.from_address, '@') + 1)), -(length(substr(v.pattern, 3)) + 1), 1) = '.')
             ))
        )`,
      )
      .get(inboxId) as { count: number }
  ).count;
  const waitingConversations = (
    database
      .prepare(
        `WITH ranked AS (
           SELECT m.*,
             ROW_NUMBER() OVER (
               PARTITION BY COALESCE(NULLIF(TRIM(m.conversation_id), ''), 'message:' || m.id)
               ORDER BY julianday(m.effective_at) DESC, m.id ASC
             ) AS position
           FROM messages AS m JOIN folders AS f ON f.id = m.folder_id
           WHERE f.well_known IN ('inbox', 'sentitems', 'archive') AND m.is_draft = 0
             AND m.effective_at IS NOT NULL
         )
         SELECT COUNT(*) AS count FROM ranked AS latest
         WHERE latest.position = 1 AND latest.is_from_me = 1
           AND julianday(latest.effective_at) < julianday(?)
           AND lower(COALESCE(latest.subject, '')) NOT LIKE 'automatic reply%'
           AND (
             EXISTS (SELECT 1 FROM json_each(latest.to_json) AS recipient
               WHERE lower(json_extract(recipient.value, '$.emailAddress.address')) <> lower(?))
             OR EXISTS (SELECT 1 FROM json_each(latest.cc_json) AS recipient
               WHERE lower(json_extract(recipient.value, '$.emailAddress.address')) <> lower(?))
           )
           AND NOT EXISTS (SELECT 1 FROM conversation_state AS state
             WHERE state.conversation_id = latest.conversation_id AND state.dismissed_waiting = 1
               AND state.last_message_id = latest.id)`,
      )
      .get(
        new Date(at.getTime() - 48 * 60 * 60 * 1_000).toISOString(),
        userAddress,
        userAddress,
      ) as { count: number }
  ).count;
  return {
    unread: sqlCount('m.is_read = 0'),
    priority: sqlCount("m.score >= 60 AND (m.is_read = 0 OR m.flag_status = 'flagged')"),
    flagged: sqlCount("m.flag_status = 'flagged'"),
    waiting: waitingConversations,
    vip: vipCount,
    unread48: sqlCount('m.is_read = 0 AND m.received_at < ?', unread48),
    attachments: sqlCount('m.has_attachments = 1 AND m.is_read = 0'),
    today: sqlCount('m.received_at >= ?', startOfToday),
  };
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

describe('dashboard summary', () => {
  it('counts each card from Inbox non-drafts using direct SQL and independent expected fixture', async () => {
    const database = createDatabase();
    insertCardFixtures(database);
    insertMessage(database, {
      id: 'waiting-old',
      conversationId: 'waiting-conversation',
      fromMe: 1,
      folder: 'sent-fixture',
      effectiveAt: '2026-11-22T10:00:00.000Z',
      receivedAt: '2026-11-22T10:00:00.000Z',
    });
    insertMessage(database, {
      id: 'waiting-latest',
      conversationId: 'waiting-conversation',
      fromMe: 1,
      folder: 'inbox-fixture',
      effectiveAt: '2026-11-22T11:00:00.000Z',
      receivedAt: '2026-11-22T11:00:00.000Z',
    });
    insertMessage(database, {
      id: 'waiting-other-conversation',
      conversationId: 'waiting-other-conversation',
      fromMe: 1,
      folder: 'archive-fixture',
      effectiveAt: '2026-11-22T11:00:00.000Z',
      receivedAt: '2026-11-22T11:00:00.000Z',
    });

    const response = await getDashboardSummary(database, {
      now,
      timezone: 'Africa/Cairo',
      userAddresses: [userAddress],
    });
    const direct = directInboxCounts(database, now, 'Africa/Cairo');
    const expected = {
      unread: 3,
      priority: 2,
      flagged: 1,
      waiting: 2,
      vip: 2,
      unread48: 1,
      attachments: 1,
      today: 4,
    };

    expect(response.data.counts).toEqual(direct);
    expect(response.data.counts).toEqual(expected);
  });

  it('uses Cairo local midnight boundaries, including the instant before midnight', async () => {
    const database = createDatabase();
    const midnightUtc = localDayStartUtc('2026-11-25', 'Africa/Cairo');
    const before = new Date(Date.parse(midnightUtc) - 1).toISOString();
    const after = midnightUtc;
    insertMessage(database, { id: 'just-before-midnight', receivedAt: before });
    insertMessage(database, { id: 'at-cairo-midnight', receivedAt: after });

    const response = await getDashboardSummary(database, {
      now: new Date('2026-11-25T12:00:00.000Z'),
      timezone: 'Africa/Cairo',
      userAddresses: [userAddress],
    });

    expect(response.data.counts.today).toBe(1);
    expect(midnightUtc).toBe('2026-11-24T22:00:00.000Z');
  });

  it('counts several waiting messages in one conversation once and selects the latest representative', async () => {
    const database = createDatabase();
    for (const [id, effectiveAt] of [
      ['waiting-first', '2026-11-21T10:00:00.000Z'],
      ['waiting-second', '2026-11-22T10:00:00.000Z'],
      ['waiting-latest', '2026-11-23T10:00:00.000Z'],
    ]) {
      insertMessage(database, {
        id,
        conversationId: 'one-waiting-conversation',
        folder: 'sent-fixture',
        fromMe: 1,
        effectiveAt,
      });
    }
    const response = await getDashboardSummary(database, {
      now,
      userAddresses: [userAddress],
    });

    expect(response.data.counts.waiting).toBe(1);
    expect(response.data.actionQueue.map(({ id }) => id)).toEqual(['waiting-latest']);
  });

  it('orders null scores last in topPriority and breaks equal scores deterministically', async () => {
    const database = createDatabase();
    insertMessage(database, { id: 'score-null', score: null });
    insertMessage(database, { id: 'score-low', score: 20 });
    insertMessage(database, { id: 'score-high-z', score: 90, receivedAt: '2026-11-25T11:00:00Z' });
    insertMessage(database, { id: 'score-high-a', score: 90, receivedAt: '2026-11-25T11:00:00Z' });

    const response = await getDashboardSummary(database, { now, userAddresses: [userAddress] });

    expect(response.data.topPriority.map(({ id }) => id)).toEqual([
      'score-high-a',
      'score-high-z',
      'score-low',
      'score-null',
    ]);
  });

  it('falls back to the configured timezone when a requested timezone is invalid', async () => {
    const database = createDatabase();
    database
      .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)')
      .run('timezone', JSON.stringify('Asia/Tokyo'));
    const nowTokyo = new Date('2026-11-25T16:00:00.000Z');
    const tokyoStart = localDayStartUtc('2026-11-26', 'Asia/Tokyo');
    insertMessage(database, {
      id: 'tokyo-just-before-midnight',
      receivedAt: new Date(Date.parse(tokyoStart) - 1).toISOString(),
    });
    insertMessage(database, { id: 'tokyo-today', receivedAt: tokyoStart });

    const invalid = await getDashboardSummary(database, {
      now: nowTokyo,
      timezone: 'not/a-timezone',
      userAddresses: [userAddress],
    });
    const configured = await getDashboardSummary(database, {
      now: nowTokyo,
      userAddresses: [userAddress],
    });

    expect(resolveTimezone(database, 'not/a-timezone')).toBe('Asia/Tokyo');
    expect(invalid.data.counts.today).toBe(1);
    expect(invalid).toEqual(configured);
  });

  it('returns the spec envelope and exactly 30 local dates of daily volume', async () => {
    const database = createDatabase();
    insertMessage(database, { id: 'daily-volume-today' });

    const response = await getDashboardSummary(database, { now, userAddresses: [userAddress] });

    expect(Object.keys(response.data)).toEqual([
      'counts',
      'actionQueue',
      'topPriority',
      'dailyVolume',
    ]);
    expect(response.data.dailyVolume).toHaveLength(30);
    expect(response.data.dailyVolume.at(-1)).toEqual({ date: '2026-11-25', count: 1 });
  });
});
