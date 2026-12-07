import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyMigrations } from '../src/db/db.js';
import { createPreviewRulesController } from '../src/controllers/rulesController.js';
import {
  recomputeAllRuleEffects,
  recomputeMessageCategoriesAndScore,
} from '../src/services/categoryService.js';
import { evaluateRules, rulesSchema, type Rule } from '../src/services/rulesEngine.js';

const databases: Database.Database[] = [];
const now = new Date('2026-11-25T12:00:00.000Z');

function createDatabase() {
  const database = new Database(':memory:');
  databases.push(database);
  applyMigrations(database);
  database
    .prepare('INSERT INTO folders (id, display_name, well_known) VALUES (?, ?, ?)')
    .run('inbox-test', 'Inbox', 'inbox');
  return database;
}

function addMessage(
  database: Database.Database,
  values: {
    id: string;
    from?: string;
    subject?: string;
    read?: number;
    receivedAt?: string;
    baseScore?: number;
    breakdown?: string;
  },
) {
  database
    .prepare(
      `INSERT INTO messages (id, folder_id, from_address, subject, body_preview, is_read,
      received_at, has_attachments, importance, to_json, base_score, score, score_breakdown_json,
      auto_categories_json)
     VALUES (?, 'inbox-test', ?, ?, '', ?, ?, 0, 'normal', '[]', ?, ?, ?, '[]')`,
    )
    .run(
      values.id,
      values.from ?? 'sender@example.test',
      values.subject ?? '',
      values.read ?? 1,
      values.receivedAt ?? now.toISOString(),
      values.baseScore ?? 10,
      values.baseScore ?? 10,
      values.breakdown ?? '[]',
    );
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

describe('rules engine', () => {
  it('validates action payloads and rejects negative score bonuses', () => {
    const invalid = rulesSchema.safeParse([
      {
        id: 1,
        name: 'Invalid bonus',
        enabled: true,
        conditions: [{ type: 'hasAttachments', value: true }],
        actions: [{ type: 'addScoreBonus', points: -1 }],
      },
    ]);
    expect(invalid.success).toBe(false);
    expect(
      rulesSchema.safeParse([
        {
          id: 1,
          name: 'Not managed',
          enabled: true,
          conditions: [{ type: 'hasAttachments', value: true }],
          actions: [{ type: 'addCategory', category: 'Unknown' }],
        },
      ]).success,
    ).toBe(false);
  });

  it('combines overlapping rules, sums bonuses, applies the highest floor and clamps', () => {
    const rules: Rule[] = [
      {
        id: 1,
        name: 'bonus one',
        enabled: true,
        conditions: [{ type: 'textContains', keywords: ['urgent'] }],
        actions: [
          { type: 'addScoreBonus', points: 12 },
          { type: 'addCategory', category: 'Urgent' },
          { type: 'setMinScore', score: 40 },
        ],
      },
      {
        id: 2,
        name: 'bonus two',
        enabled: true,
        conditions: [{ type: 'textContains', keywords: ['urgent'] }],
        actions: [
          { type: 'addScoreBonus', points: 8 },
          { type: 'addCategory', category: 'Urgent' },
          { type: 'setMinScore', score: 70 },
        ],
      },
      {
        id: 3,
        name: 'over cap',
        enabled: true,
        conditions: [{ type: 'textContains', keywords: ['urgent'] }],
        actions: [{ type: 'addScoreBonus', points: 100 }],
      },
    ];
    const result = evaluateRules({ subject: 'URGENT', body_preview: 'urgent' }, 10, rules, { now });
    expect(result.matchedRuleIds).toEqual([1, 2, 3]);
    expect(result.categories).toEqual(['Urgent']);
    expect(result.score).toBe(100);
    expect(result.breakdown).toEqual([
      { factor: 'rule:1:addScoreBonus', points: 12 },
      { factor: 'rule:2:addScoreBonus', points: 8 },
      { factor: 'rule:3:addScoreBonus', points: 100 },
    ]);

    const floorResult = evaluateRules({ subject: 'urgent' }, 10, rules.slice(0, 2), { now });
    expect(floorResult.score).toBe(70);
    expect(floorResult.breakdown).toContainEqual({ factor: 'rule:2:setMinScore', points: 40 });
  });

  it('restricts the seeded VIP rule to locally grouped Manager VIP entries', () => {
    const database = createDatabase();
    database
      .prepare('INSERT INTO vip (pattern, kind, label, group_name) VALUES (?, ?, ?, ?)')
      .run('manager@manager.test', 'address', 'Synthetic manager', 'Manager');
    database
      .prepare('INSERT INTO vip (pattern, kind, label, group_name) VALUES (?, ?, ?, ?)')
      .run('other@manager.test', 'address', 'Synthetic non-manager', 'Other');
    addMessage(database, { id: 'manager', from: 'MANAGER@manager.test' });
    addMessage(database, { id: 'other', from: 'other@manager.test' });

    recomputeAllRuleEffects(database, { now });
    const row = database
      .prepare('SELECT score, auto_categories_json FROM messages WHERE id = ?')
      .get('manager') as { score: number; auto_categories_json: string };
    const other = database
      .prepare('SELECT score, auto_categories_json FROM messages WHERE id = ?')
      .get('other') as { score: number; auto_categories_json: string };
    expect(row.score).toBe(60);
    expect(JSON.parse(row.auto_categories_json)).toEqual(['Management']);
    expect(other.score).toBe(10);
    expect(JSON.parse(other.auto_categories_json)).toEqual([]);
  });

  it('seeds once without overwriting owner-edited rules', () => {
    const database = createDatabase();
    recomputeAllRuleEffects(database, { now });
    expect(database.prepare('SELECT COUNT(*) AS count FROM rules').get()).toEqual({ count: 4 });
    const editedActions = JSON.stringify([{ type: 'addCategory', category: 'Management' }]);
    database
      .prepare(
        "UPDATE rules SET actions_json = ? WHERE name = 'VIP Manager category and score floor'",
      )
      .run(editedActions);
    recomputeAllRuleEffects(database, { now });
    expect(
      database
        .prepare(
          "SELECT actions_json FROM rules WHERE name = 'VIP Manager category and score floor'",
        )
        .get(),
    ).toEqual({
      actions_json: editedActions,
    });
    expect(database.prepare('SELECT COUNT(*) AS count FROM rules').get()).toEqual({ count: 4 });
  });

  it('recomputes idempotently, removes stale categories and score adjustments after rule removal', () => {
    const database = createDatabase();
    addMessage(database, { id: 'rule-removal', subject: 'Urgent approval', baseScore: 20 });
    recomputeAllRuleEffects(database, { now });
    const first = database
      .prepare(
        'SELECT score, score_breakdown_json, auto_categories_json FROM messages WHERE id = ?',
      )
      .get('rule-removal');
    recomputeAllRuleEffects(database, { now });
    const second = database
      .prepare(
        'SELECT score, score_breakdown_json, auto_categories_json FROM messages WHERE id = ?',
      )
      .get('rule-removal');
    expect(second).toEqual(first);

    database.prepare("UPDATE rules SET enabled = 0 WHERE name = 'Urgency keywords'").run();
    database.prepare("UPDATE rules SET enabled = 0 WHERE name = 'Approval keywords'").run();
    expect(recomputeMessageCategoriesAndScore(database, 'rule-removal', { now })).toBe(true);
    const afterRemoval = database
      .prepare(
        'SELECT base_score, score, score_breakdown_json, auto_categories_json FROM messages WHERE id = ?',
      )
      .get('rule-removal') as {
      base_score: number;
      score: number;
      score_breakdown_json: string;
      auto_categories_json: string;
    };
    expect(afterRemoval.base_score).toBe(20);
    expect(afterRemoval.score).toBe(20);
    expect(JSON.parse(afterRemoval.auto_categories_json)).toEqual([]);
    expect(JSON.parse(afterRemoval.score_breakdown_json)).toEqual([]);
  });

  it('evaluates unread age and approval/urgency keyword families through P1 matching', () => {
    const rules: Rule[] = [
      {
        id: 4,
        name: 'urgency',
        enabled: true,
        conditions: [{ type: 'textContains', keywords: ['urgent'] }],
        actions: [{ type: 'addCategory', category: 'Urgent' }],
      },
      {
        id: 5,
        name: 'approval',
        enabled: true,
        conditions: [
          { type: 'textContains', keywords: ['approval', 'approve', 'review', 'signoff'] },
        ],
        actions: [{ type: 'addCategory', category: 'Action Required' }],
      },
      {
        id: 6,
        name: 'age',
        enabled: true,
        conditions: [{ type: 'unreadOlderThanHours', hours: 48 }],
        actions: [{ type: 'addCategory', category: 'Action Required' }],
      },
    ];
    const result = evaluateRules(
      { subject: 'Approve: urgent', is_read: 0, received_at: '2026-11-23T11:59:59.999Z' },
      4,
      rules,
      { now },
    );
    expect(result.categories).toEqual(['Urgent', 'Action Required']);
    expect(result.matchedRuleIds).toEqual([4, 5, 6]);
  });

  it('evaluates sender, attachment, importance, folder and direct-recipient conditions', () => {
    const rule: Rule = {
      id: 8,
      name: 'all supported field conditions',
      enabled: true,
      conditions: [
        { type: 'senderMatches', kind: 'domain', value: 'example.test' },
        { type: 'hasAttachments', value: true },
        { type: 'importance', value: 'high' },
        { type: 'folder', value: 'inbox-test' },
        { type: 'toMeDirectly', value: true },
      ],
      actions: [{ type: 'addCategory', category: 'Finance' }],
    };
    const message = {
      from_address: 'person@example.test',
      has_attachments: 1,
      importance: 'HIGH',
      folder_id: 'inbox-test',
      to_json: JSON.stringify([{ emailAddress: { address: 'me@local.test' } }]),
    };
    expect(
      evaluateRules(message, 12, [rule], { userAddresses: ['ME@LOCAL.TEST'], now }).categories,
    ).toEqual(['Finance']);
    expect(
      evaluateRules({ ...message, folder_id: 'archive-test' }, 12, [rule], {
        userAddresses: ['me@local.test'],
        now,
      }).matchedRuleIds,
    ).toEqual([]);
  });

  it('previews match counts and a bounded sample without writing proposed rules or categories', () => {
    const database = createDatabase();
    addMessage(database, { id: 'preview-1', subject: 'Urgent update' });
    addMessage(database, { id: 'preview-2', subject: 'Urgent follow-up' });
    const proposedRules: Rule[] = [
      {
        id: 50,
        name: 'Preview-only urgency',
        enabled: true,
        conditions: [{ type: 'textContains', keywords: ['urgent'] }],
        actions: [
          { type: 'addCategory', category: 'Urgent' },
          { type: 'addScoreBonus', points: 5 },
        ],
      },
    ];
    const response = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    createPreviewRulesController(database)(
      { body: { rules: proposedRules, sampleLimit: 1 } } as never,
      response as never,
    );
    expect(response.json).toHaveBeenCalledWith({
      data: {
        matchCounts: { '50': 2 },
        sample: [{ messageId: 'preview-1', matchedRuleIds: [50], categories: ['Urgent'] }],
      },
    });
    expect(database.prepare('SELECT COUNT(*) AS count FROM rules').get()).toEqual({ count: 0 });
    expect(
      database.prepare("SELECT auto_categories_json FROM messages WHERE id = 'preview-1'").get(),
    ).toEqual({ auto_categories_json: '[]' });
  });
});
