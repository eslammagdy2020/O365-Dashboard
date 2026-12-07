import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyMigrations } from '../src/db/db.js';
import {
  createDeleteVipController,
  createGetVipController,
  createPostVipController,
  createPutVipController,
} from '../src/controllers/vipController.js';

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
function call(
  controller: (request: never, response: never) => void,
  body?: unknown,
  pattern?: string,
) {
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
  controller({ body, params: { pattern } } as never, response as never);
  return { statusCode, payload };
}
function insertMessage(database: Database.Database) {
  database
    .prepare(
      `INSERT INTO messages (id, folder_id, from_address, subject, body_preview, is_read, received_at,
    has_attachments, importance, to_json, cc_json, is_draft) VALUES (?, ?, ?, '', '', 0, ?, 0, 'normal', '[]', '[]', 0)`,
    )
    .run('synthetic-message', 'inbox-local', 'person@example.test', new Date().toISOString());
}
afterEach(() => {
  for (const database of databases.splice(0)) database.close();
  vi.restoreAllMocks();
});

describe('local VIP editor endpoints', () => {
  it('adds, lists, edits and explicitly deletes a VIP entry', () => {
    const database = createDatabase();
    expect(
      call(createPostVipController(database), {
        pattern: '  person@example.test  ',
        kind: 'address',
        label: ' Person ',
        group_name: ' Manager ',
      }),
    ).toMatchObject({
      statusCode: 201,
      payload: {
        data: [
          {
            pattern: 'person@example.test',
            kind: 'address',
            label: 'Person',
            group_name: 'Manager',
          },
        ],
      },
    });
    expect(call(createGetVipController(database)).payload).toMatchObject({
      data: [{ pattern: 'person@example.test' }],
    });
    expect(
      call(
        createPutVipController(database),
        { pattern: '*.example.test', kind: 'domain', group_name: 'Vendors' },
        'person@example.test',
      ).statusCode,
    ).toBe(200);
    expect(database.prepare('SELECT pattern, kind, group_name FROM vip').get()).toEqual({
      pattern: '*.example.test',
      kind: 'domain',
      group_name: 'Vendors',
    });
    expect(call(createDeleteVipController(database), undefined, '*.example.test').statusCode).toBe(
      200,
    );
    expect(database.prepare('SELECT COUNT(*) AS count FROM vip').get()).toEqual({ count: 0 });
  });

  it('rejects duplicate patterns and malformed input with friendly client errors', () => {
    const database = createDatabase();
    call(createPostVipController(database), { pattern: 'same@example.test', kind: 'address' });
    expect(
      call(createPostVipController(database), { pattern: 'same@example.test', kind: 'address' })
        .statusCode,
    ).toBe(409);
    for (const body of [
      { pattern: '', kind: 'address' },
      { pattern: 'bad@example.test', kind: 'email' },
      { pattern: 'x'.repeat(321), kind: 'domain' },
      { pattern: 'ok@example.test', kind: 'address', unexpected: true },
    ])
      expect(call(createPostVipController(database), body).statusCode).toBe(400);
  });

  it('preserves unrelated owner rows and recomputes local scoring after add and remove', () => {
    const database = createDatabase();
    insertMessage(database);
    database
      .prepare('INSERT INTO vip (pattern, kind, label, group_name) VALUES (?, ?, ?, ?)')
      .run('owner@example.test', 'address', 'Owner-entered', 'Manager');
    expect(
      call(createPostVipController(database), { pattern: 'person@example.test', kind: 'address' })
        .statusCode,
    ).toBe(201);
    expect(database.prepare('SELECT pattern FROM vip ORDER BY pattern').all()).toEqual([
      { pattern: 'owner@example.test' },
      { pattern: 'person@example.test' },
    ]);
    const afterAdd = database
      .prepare('SELECT base_score, score FROM messages WHERE id = ?')
      .get('synthetic-message');
    expect(afterAdd).toEqual({ base_score: 60, score: 60 });
    call(createDeleteVipController(database), undefined, 'person@example.test');
    expect(
      database
        .prepare('SELECT base_score, score FROM messages WHERE id = ?')
        .get('synthetic-message'),
    ).toEqual({ base_score: 10, score: 10 });
    expect(database.prepare('SELECT pattern FROM vip').all()).toEqual([
      { pattern: 'owner@example.test' },
    ]);
  });
});
