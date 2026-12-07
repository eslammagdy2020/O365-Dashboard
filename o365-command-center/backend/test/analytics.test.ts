import Database from 'better-sqlite3';
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { applyMigrations } from '../src/db/db.js';
import { createAnalyticsRoutes } from '../src/routes/analyticsRoutes.js';
import { getGroups, resolveAnalyticsRange } from '../src/services/analyticsService.js';

const databases: Database.Database[] = [];
const fixedNow = new Date('2026-11-29T12:00:00.000Z');
const me = 'local-user@example.test';

function createDatabase(): Database.Database {
  const database = new Database(':memory:');
  databases.push(database);
  applyMigrations(database);
  database
    .prepare('INSERT INTO folders (id, display_name, well_known) VALUES (?, ?, ?)')
    .run('inbox', 'Inbox', 'inbox');
  return database;
}

function appFor(database: Database.Database) {
  const app = express();
  app.use('/api/analytics', createAnalyticsRoutes(database));
  return app;
}

function insertMessage(
  database: Database.Database,
  values: {
    id: string;
    received?: string;
    effective?: string;
    from?: string;
    name?: string;
    conversation?: string;
    sentByMe?: boolean;
    read?: boolean;
    score?: number | null;
    subject?: string;
    to?: string[];
    manual?: string[];
    automatic?: string[];
  },
): void {
  const sentByMe = values.sentByMe ?? false;
  const received = values.received ?? '2026-11-28T12:00:00.000Z';
  const effective = values.effective ?? received;
  const from = values.from ?? (sentByMe ? me : 'sender@example.test');
  database
    .prepare(
      `INSERT INTO messages (
      id, conversation_id, folder_id, from_address, from_name, subject, to_json, received_at, effective_at,
      is_read, importance, has_attachments, flag_status, is_draft, is_from_me, base_score, score,
      categories_json, auto_categories_json, body_preview, web_link
    ) VALUES (?, ?, 'inbox', ?, ?, ?, ?, ?, ?, ?, 'normal', 0, 'notFlagged', 0, ?, ?, ?, ?, ?, '', '')`,
    )
    .run(
      values.id,
      values.conversation ?? values.id,
      from,
      values.name ?? 'Synthetic sender',
      values.subject ?? 'Synthetic subject',
      JSON.stringify((values.to ?? [me]).map((address) => ({ emailAddress: { address } }))),
      received,
      effective,
      values.read === false ? 0 : 1,
      sentByMe ? 1 : 0,
      values.score ?? 10,
      values.score ?? 10,
      JSON.stringify(values.manual ?? []),
      JSON.stringify(values.automatic ?? []),
    );
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

describe('analytics endpoints', () => {
  it('returns aggregate values for every chart family over the requested local dates', async () => {
    const database = createDatabase();
    insertMessage(database, {
      id: 'volume-one',
      from: 'sender@example.test',
      name: 'Sender A',
      read: false,
      score: 90,
      manual: ['Project', 'Project'],
      automatic: ['Important'],
    });
    insertMessage(database, {
      id: 'volume-two',
      from: 'sender@example.test',
      name: 'Sender A',
      received: '2026-11-29T08:00:00.000Z',
      read: true,
      score: 65,
      manual: ['Project'],
      automatic: ['Follow-up'],
    });
    insertMessage(database, {
      id: 'sender-b',
      from: 'other@external.test',
      name: 'Sender B',
      read: false,
      score: 25,
      manual: ['Finance'],
    });
    for (const [index, hours] of [0.5, 2, 4, 24, 10].entries()) {
      const inboundAt = `2026-11-23T0${index + 1}:00:00.000Z`;
      const sentAt = new Date(Date.parse(inboundAt) + hours * 3_600_000).toISOString();
      insertMessage(database, {
        id: `in-${index}`,
        conversation: `response-${index}`,
        received: inboundAt,
        effective: inboundAt,
        from: 'responder@example.test',
        name: 'Responder',
      });
      insertMessage(database, {
        id: `out-${index}`,
        conversation: `response-${index}`,
        received: sentAt,
        effective: sentAt,
        sentByMe: true,
        to: ['recipient@example.test'],
        from: me,
      });
    }
    insertMessage(database, {
      id: 'self-in',
      conversation: 'self-only',
      received: '2026-11-23T10:00:00.000Z',
      effective: '2026-11-23T10:00:00.000Z',
      name: 'Self recipient',
      from: 'self@example.test',
    });
    insertMessage(database, {
      id: 'self-out',
      conversation: 'self-only',
      received: '2026-11-23T11:00:00.000Z',
      effective: '2026-11-23T11:00:00.000Z',
      sentByMe: true,
      to: [me],
      from: me,
    });
    insertMessage(database, {
      id: 'auto-in',
      conversation: 'auto-reply',
      received: '2026-11-23T10:00:00.000Z',
      effective: '2026-11-23T10:00:00.000Z',
      name: 'Auto sender',
      from: 'auto@example.test',
    });
    insertMessage(database, {
      id: 'auto-out',
      conversation: 'auto-reply',
      received: '2026-11-23T11:00:00.000Z',
      effective: '2026-11-23T11:00:00.000Z',
      sentByMe: true,
      subject: 'Automatic reply: away',
      to: ['recipient@example.test'],
      from: me,
    });
    database
      .prepare('INSERT INTO vip (pattern, kind, label, group_name) VALUES (?, ?, ?, ?)')
      .run('sender@example.test', 'address', 'Synthetic VIP', 'Manager');
    database
      .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)')
      .run('mailbox_domain', JSON.stringify('example.test'));

    const app = express();
    app.use('/api/analytics', createAnalyticsRoutes(database, fixedNow));
    const query = '?from=2026-11-23&to=2026-11-29';
    const [volume, senders, responseTime, categories, priority, groups] = await Promise.all([
      request(app).get(`/api/analytics/volume${query}`),
      request(app).get(`/api/analytics/senders${query}`),
      request(app).get(`/api/analytics/response-time${query}`),
      request(app).get(`/api/analytics/categories${query}`),
      request(app).get(`/api/analytics/priority-trend${query}`),
      request(app).get(`/api/analytics/groups${query}`),
    ]);

    expect(volume.status).toBe(200);
    expect(volume.body.data).toHaveLength(7);
    expect(volume.body.data.find((row: { date: string }) => row.date === '2026-11-28').count).toBe(
      2,
    );
    expect(volume.body.data.find((row: { date: string }) => row.date === '2026-11-29').count).toBe(
      1,
    );
    expect(senders.body.data).toContainEqual({ sender: 'Sender A', count: 2, unreadCount: 1 });
    expect(senders.body.data).toContainEqual({ sender: 'Sender B', count: 1, unreadCount: 1 });
    expect(senders.body.data).toContainEqual({ sender: 'Responder', count: 5, unreadCount: 0 });
    expect(responseTime.body.data.weekly).toHaveLength(1);
    expect(responseTime.body.data.weekly[0]).toMatchObject({
      week: '2026-11-23',
      count: 5,
      medianHours: 4,
    });
    expect(responseTime.body.data.weekly[0].p90Hours).toBeCloseTo(18.4);
    expect(responseTime.body.data.buckets).toEqual({
      under1h: 1,
      from1to4h: 1,
      from4to24h: 2,
      over24h: 1,
    });
    expect(responseTime.body.data.unit).toBe('calendar-hours');
    expect(categories.body.data).toEqual([
      { category: 'Finance', manual: 1, automatic: 0 },
      { category: 'Follow-up', manual: 0, automatic: 1 },
      { category: 'Important', manual: 0, automatic: 1 },
      { category: 'Project', manual: 2, automatic: 0 },
    ]);
    expect(priority.body.data.find((row: { date: string }) => row.date === '2026-11-28')).toEqual({
      date: '2026-11-28',
      critical: 1,
      high: 0,
      medium: 0,
      low: 1,
    });
    expect(priority.body.data.find((row: { date: string }) => row.date === '2026-11-29')).toEqual({
      date: '2026-11-29',
      critical: 0,
      high: 1,
      medium: 0,
      low: 0,
    });
    expect(groups.body.data).toContainEqual({
      group: 'Manager (internal)',
      classification: 'internal',
      count: 2,
      unreadCount: 1,
    });
    expect(
      groups.body.data.some((row: { classification: string }) => row.classification === 'external'),
    ).toBe(true);
    expect(JSON.stringify(groups.body)).not.toContain('@');
  });

  it('converts Cairo local day boundaries to UTC and rejects malformed and reversed ranges', async () => {
    const database = createDatabase();
    insertMessage(database, { id: 'before', received: '2026-11-24T21:59:59.999Z' });
    insertMessage(database, { id: 'at', received: '2026-11-24T22:00:00.000Z' });
    expect(() =>
      getGroups(
        database,
        resolveAnalyticsRange(database, { from: '2026-11-23', to: '2026-11-29' }, fixedNow),
      ),
    ).not.toThrow();

    const app = express();
    app.use('/api/analytics', createAnalyticsRoutes(database, fixedNow));
    const result = await request(app).get('/api/analytics/volume?from=2026-11-25&to=2026-11-25');
    expect(result.body.data).toEqual([{ date: '2026-11-25', count: 1 }]);
    for (const path of [
      '/api/analytics/volume?from=2026-02-30&to=2026-03-01',
      '/api/analytics/volume?from=2026-11-29&to=2026-11-28',
      '/api/analytics/volume?from=bad&to=2026-11-28',
      '/api/analytics/volume?from=2025-01-01&to=2026-11-29',
    ]) {
      const invalid = await request(app).get(path);
      expect(invalid.status).toBe(400);
      expect(invalid.body.error.code).toBe('validation_error');
    }
  });

  it('classifies absent mailbox domain as unclassified and gives Manager precedence over sender domain', async () => {
    const database = createDatabase();
    insertMessage(database, { id: 'grouped', from: 'manager@internal.example.test', read: false });
    database
      .prepare('INSERT INTO vip (pattern, kind, label, group_name) VALUES (?, ?, ?, ?)')
      .run('manager@internal.example.test', 'address', 'Fixture VIP', 'Manager');
    const app = appFor(database);
    const unclassified = await request(app).get(
      '/api/analytics/groups?from=2026-11-28&to=2026-11-29',
    );
    expect(unclassified.body.data).toEqual([
      { group: 'Manager (unclassified)', classification: 'unclassified', count: 1, unreadCount: 1 },
    ]);
    database
      .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)')
      .run('mailbox_domain', JSON.stringify('internal.example.test'));
    const classified = await request(app).get(
      '/api/analytics/groups?from=2026-11-28&to=2026-11-29',
    );
    expect(classified.body.data).toEqual([
      { group: 'Manager (internal)', classification: 'internal', count: 1, unreadCount: 1 },
    ]);
  });

  it('keeps all six endpoints efficient for a 50,000-message synthetic dataset', async () => {
    const database = createDatabase();
    const insert = database.prepare(`INSERT INTO messages (
      id, conversation_id, folder_id, from_address, from_name, subject, to_json, received_at, effective_at,
      is_read, importance, has_attachments, flag_status, is_draft, is_from_me, base_score, score,
      categories_json, auto_categories_json, body_preview, web_link
    ) VALUES (?, ?, 'inbox', ?, 'Synthetic benchmark sender', 'Synthetic benchmark', ?, ?, ?, ?, 'normal', 0, 'notFlagged', 0, 0, 10, ?, '["Bench"]', '["Generated"]', '', '')`);
    const seed = database.transaction(() => {
      for (let index = 0; index < 50_000; index += 1) {
        const date = new Date(Date.UTC(2026, 10, 1 + (index % 29), index % 24)).toISOString();
        insert.run(
          `perf-${index}`,
          `perf-conv-${index}`,
          `person${index % 5000}@synthetic.invalid`,
          JSON.stringify([{ emailAddress: { address: me } }]),
          date,
          date,
          index % 2,
          [10, 35, 65, 85][index % 4],
        );
      }
    });
    seed();
    const app = appFor(database);
    const endpoints = [
      'volume',
      'senders',
      'response-time',
      'categories',
      'priority-trend',
      'groups',
    ];
    const durations: number[] = [];
    for (const endpoint of endpoints) {
      const start = performance.now();
      const response = await request(app).get(
        `/api/analytics/${endpoint}?from=2026-11-01&to=2026-11-29`,
      );
      durations.push(performance.now() - start);
      expect(response.status).toBe(200);
    }
    expect(durations.every((duration) => duration < 3_000)).toBe(true);
    expect(durations).toHaveLength(6);
    console.info(
      `P9 synthetic 50k endpoint ms: ${durations.map((value) => value.toFixed(1)).join(', ')}`,
    );
  }, 30_000);

  it('uses the supplied clock when deciding sync-window response coverage', async () => {
    const database = createDatabase();
    database
      .prepare('INSERT INTO sync_state (folder_id, window_days) VALUES (?, ?)')
      .run('inbox', 30);
    const responseApp = express();
    responseApp.use('/api/analytics', createAnalyticsRoutes(database, fixedNow));
    const response = await request(responseApp).get(
      '/api/analytics/response-time?from=2026-10-01&to=2026-11-29',
    );
    expect(response.body.data.coverage.isPartial).toBe(true);
    expect(response.body.data.coverage.note).toContain('2026-10-30');
    expect(fixedNow.toISOString()).toBe('2026-11-29T12:00:00.000Z');
  });
});
