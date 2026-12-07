import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyMigrations } from '../src/db/db.js';
import {
  createGetScoringController,
  createGetSettingsController,
  createPutScoringController,
  createPutSettingsController,
  createRestoreScoringController,
} from '../src/controllers/settingsController.js';
import { rescoreAllMessages } from '../src/db/repositories/scoringRepository.js';

const databases: Database.Database[] = [];
function createDatabase() {
  const database = new Database(':memory:');
  databases.push(database);
  applyMigrations(database);
  database
    .prepare('INSERT INTO folders (id, display_name, well_known) VALUES (?, ?, ?)')
    .run('inbox-local', 'Inbox', 'inbox');
  return database;
}
function call(controller: (request: never, response: never) => void, body?: unknown) {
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
function insertMessage(database: Database.Database) {
  database
    .prepare(
      `INSERT INTO messages (id, folder_id, subject, from_address, body_preview, received_at, is_read,
    importance, has_attachments, flag_status, to_json, cc_json, is_draft) VALUES (?, ?, ?, ?, '', ?, 0, 'normal', 0, 'notFlagged', '[]', '[]', 0)`,
    )
    .run(
      'score-local',
      'inbox-local',
      'PriorityWord',
      'sender@example.test',
      new Date().toISOString(),
    );
}
afterEach(() => {
  for (const database of databases.splice(0)) database.close();
  vi.restoreAllMocks();
});

describe('local settings editors', () => {
  it('round-trips scoring overrides and restores defaults', () => {
    const database = createDatabase();
    const override = {
      weights: { unread: 17, urgencySubject: 8 },
      keywords: { urgency: ['priorityword'], approval: ['verify'] },
    };
    expect(call(createPutScoringController(database), override).statusCode).toBe(200);
    expect(call(createGetScoringController(database)).payload).toMatchObject({ data: override });
    expect(call(createRestoreScoringController(database)).statusCode).toBe(200);
    expect(
      database.prepare('SELECT value_json FROM settings WHERE key = ?').get('scoring'),
    ).toBeUndefined();
    expect(
      database.prepare('SELECT key FROM settings WHERE key = ?').get('scoring'),
    ).toBeUndefined();
    expect(call(createGetScoringController(database)).payload).toMatchObject({
      data: {
        weights: { unread: 10 },
        keywords: { urgency: ['urgent', 'asap', 'critical', 'escalation', 'immediate'] },
      },
    });
  });

  it('changes base scoring after recompute while rule actions only affect effective score', () => {
    const database = createDatabase();
    insertMessage(database);
    call(createPutScoringController(database), {
      weights: { unread: 25, urgencySubject: 0 },
      keywords: { urgency: ['priorityword'], approval: [] },
    });
    database
      .prepare(
        `INSERT INTO rules (id, name, position, enabled, conditions_json, actions_json) VALUES (?, ?, ?, 1, ?, ?)`,
      )
      .run(
        44,
        'Synthetic floor',
        1,
        JSON.stringify([{ type: 'textContains', keywords: ['priorityword'] }]),
        JSON.stringify([{ type: 'setMinScore', score: 60 }]),
      );
    rescoreAllMessages(database, { now: new Date() });
    expect(
      database.prepare('SELECT base_score, score FROM messages WHERE id = ?').get('score-local'),
    ).toEqual({ base_score: 25, score: 60 });
    call(createPutScoringController(database), {
      weights: { unread: 35, urgencySubject: 0 },
      keywords: { urgency: ['priorityword'], approval: [] },
    });
    rescoreAllMessages(database, { now: new Date() });
    expect(
      database.prepare('SELECT base_score, score FROM messages WHERE id = ?').get('score-local'),
    ).toEqual({ base_score: 35, score: 60 });
    database.prepare('DELETE FROM rules WHERE id = ?').run(44);
    rescoreAllMessages(database, { now: new Date() });
    expect(
      database.prepare('SELECT base_score, score FROM messages WHERE id = ?').get('score-local'),
    ).toEqual({ base_score: 35, score: 35 });
  });

  it('rejects invalid scoring, timezone and business-hour settings', () => {
    const database = createDatabase();
    expect(
      call(createPutScoringController(database), {
        weights: { unread: 1.5 },
        keywords: { urgency: ['ok'], approval: [] },
      }).statusCode,
    ).toBe(400);
    expect(
      call(createPutScoringController(database), {
        weights: { invalidWeight: 2 },
        keywords: { urgency: [], approval: [] },
      }).statusCode,
    ).toBe(400);
    for (const body of [
      { timezone: 'Not/AZone' },
      { businessHours: { start: '9am', end: '17:00' } },
      { businessHours: { start: '09:00', end: '24:00' } },
    ])
      expect(call(createPutSettingsController(database), body).statusCode).toBe(400);
  });

  it('round-trips sync settings and preserves window resync and cleanup behavior locally', () => {
    const database = createDatabase();
    const scheduler = { settingsChanged: vi.fn() };
    const put = (body: unknown) =>
      call(createPutSettingsController(database, scheduler as never), body);
    expect(call(createGetSettingsController(database)).payload).toMatchObject({
      data: { timezone: 'Africa/Cairo', businessHours: { start: '09:00', end: '17:00' } },
    });
    expect(
      put({
        syncWindowDays: 90,
        syncIntervalSeconds: 90,
        folders: ['inbox', 'archive'],
        timezone: 'Africa/Cairo',
        businessHours: { start: '08:30', end: '16:30' },
      }).statusCode,
    ).toBe(200);
    expect(call(createGetSettingsController(database)).payload).toMatchObject({
      data: {
        syncWindowDays: 90,
        syncIntervalSeconds: 90,
        folders: ['inbox', 'archive'],
        timezone: 'Africa/Cairo',
        businessHours: { start: '08:30', end: '16:30' },
      },
    });
    database
      .prepare('INSERT INTO sync_state (folder_id, delta_link, status) VALUES (?, ?, ?)')
      .run('inbox-local', 'synthetic-delta', 'idle');
    expect(put({ syncWindowDays: 365 }).statusCode).toBe(200);
    expect(
      database
        .prepare('SELECT delta_link, status FROM sync_state WHERE folder_id = ?')
        .get('inbox-local'),
    ).toEqual({ delta_link: null, status: 'resyncing' });
    database
      .prepare('INSERT INTO messages (id, folder_id, effective_at) VALUES (?, ?, ?)')
      .run('old-local', 'inbox-local', '2000-01-01T00:00:00.000Z');
    expect(put({ syncWindowDays: 30 }).statusCode).toBe(200);
    expect(
      database.prepare('SELECT id FROM messages WHERE id = ?').get('old-local'),
    ).toBeUndefined();
    expect(scheduler.settingsChanged).toHaveBeenCalledWith(true);
  });
});
