import type Database from 'better-sqlite3';
import {
  DEFAULT_RULES,
  MANAGED_CATEGORIES,
  evaluateRules,
  singleRuleSchema,
  type Rule,
} from './rulesEngine.js';
import type { ScoreBreakdownEntry, VipEntry } from './priorityService.js';

type StoredRule = {
  id: number;
  name: string;
  enabled: number;
  conditions_json: string;
  actions_json: string;
};

type StoredVip = { pattern: string; kind: string; group_name: string | null };

function readRules(database: Database.Database): Rule[] {
  const rows = database
    .prepare(
      'SELECT id, name, enabled, conditions_json, actions_json FROM rules ORDER BY position, id',
    )
    .all() as StoredRule[];
  const decoded = rows.flatMap((row) => {
    try {
      const parsed = singleRuleSchema.safeParse({
        id: row.id,
        name: row.name,
        enabled: row.enabled === 1,
        conditions: JSON.parse(row.conditions_json) as unknown,
        actions: JSON.parse(row.actions_json) as unknown,
      });
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
  return decoded;
}

export function ensureSeedRules(database: Database.Database): Rule[] {
  const insert = database.prepare(
    'INSERT INTO rules (name, position, enabled, conditions_json, actions_json) VALUES (?, ?, 1, ?, ?)',
  );
  const ensure = database.transaction(() => {
    const marker = database
      .prepare("SELECT value_json FROM settings WHERE key = 'p2_seed_rules_initialized'")
      .get() as { value_json: string } | undefined;
    if (marker) return;
    const existing = new Set(
      (database.prepare('SELECT name FROM rules').all() as Array<{ name: string | null }>).flatMap(
        ({ name }) => (name ? [name] : []),
      ),
    );
    DEFAULT_RULES.forEach((rule, index) => {
      if (existing.has(rule.name)) return;
      insert.run(
        rule.name,
        index + 1,
        JSON.stringify(rule.conditions),
        JSON.stringify(rule.actions),
      );
    });
    database
      .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)')
      .run('p2_seed_rules_initialized', JSON.stringify(true));
  });
  ensure();
  return readRules(database);
}

export function getVipContext(database: Database.Database) {
  const vipRows = database
    .prepare('SELECT pattern, kind, group_name FROM vip')
    .all() as StoredVip[];
  const vipEntries: VipEntry[] = vipRows.flatMap((row) =>
    row.kind === 'address' || row.kind === 'domain'
      ? [{ kind: row.kind, pattern: row.pattern }]
      : [],
  );
  const vipGroups = new Map(
    vipRows.map((row) => [row.pattern.toLowerCase(), row.group_name ?? '']),
  );
  return { vipEntries, vipGroups };
}

export function getRuleContext(database: Database.Database) {
  return { rules: ensureSeedRules(database), ...getVipContext(database) };
}

export function recomputeMessageCategoriesAndScore(
  database: Database.Database,
  messageId: string,
  options: { now?: Date | number } = {},
): boolean {
  const message = database
    .prepare(
      `SELECT id, from_address, subject, body_preview, is_read, received_at,
            has_attachments, importance, folder_id, to_json, base_score, score_breakdown_json
     FROM messages WHERE id = ?`,
    )
    .get(messageId) as
    | (Record<string, unknown> & { base_score: number | null; score_breakdown_json: string | null })
    | undefined;
  if (!message) return false;
  const context = getRuleContext(database);
  let previousBreakdown: ScoreBreakdownEntry[] = [];
  try {
    const decoded = JSON.parse(message.score_breakdown_json ?? '[]') as unknown;
    if (Array.isArray(decoded)) {
      previousBreakdown = decoded.filter(
        (entry): entry is ScoreBreakdownEntry =>
          typeof entry === 'object' &&
          entry !== null &&
          typeof (entry as ScoreBreakdownEntry).factor === 'string' &&
          typeof (entry as ScoreBreakdownEntry).points === 'number' &&
          !(entry as ScoreBreakdownEntry).factor.startsWith('rule:'),
      );
    }
  } catch {
    previousBreakdown = [];
  }
  const evaluation = evaluateRules(message, message.base_score ?? 0, context.rules, {
    vipEntries: context.vipEntries,
    vipGroups: context.vipGroups,
    now: options.now,
    baseBreakdown: previousBreakdown,
  });
  const managedCategories = evaluation.categories.filter((category) =>
    (MANAGED_CATEGORIES as readonly string[]).includes(category),
  );
  database
    .prepare(
      'UPDATE messages SET score = ?, score_breakdown_json = ?, auto_categories_json = ? WHERE id = ?',
    )
    .run(
      evaluation.score,
      JSON.stringify(evaluation.breakdown),
      JSON.stringify(managedCategories),
      messageId,
    );
  return true;
}

export function recomputeAllRuleEffects(
  database: Database.Database,
  options: { now?: Date | number } = {},
): number {
  ensureSeedRules(database);
  const rows = database.prepare('SELECT id FROM messages').all() as Array<{ id: string }>;
  const recompute = database.transaction(() => {
    let count = 0;
    for (const row of rows) {
      if (recomputeMessageCategoriesAndScore(database, row.id, options)) count += 1;
    }
    return count;
  });
  return recompute();
}

export function loadRules(database: Database.Database): Rule[] {
  return ensureSeedRules(database);
}

export function saveRules(database: Database.Database, rules: readonly Rule[]): Rule[] {
  ensureSeedRules(database);
  const replace = database.transaction(() => {
    database.prepare('DELETE FROM rules').run();
    const insert = database.prepare(
      'INSERT INTO rules (id, name, position, enabled, conditions_json, actions_json) VALUES (?, ?, ?, ?, ?, ?)',
    );
    rules.forEach((rule, index) => {
      insert.run(
        rule.id,
        rule.name,
        index + 1,
        rule.enabled ? 1 : 0,
        JSON.stringify(rule.conditions),
        JSON.stringify(rule.actions),
      );
    });
  });
  replace();
  return ensureSeedRules(database);
}
