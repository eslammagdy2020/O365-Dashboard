import type Database from 'better-sqlite3';
import { getRuleContext } from '../../services/categoryService.js';
import { evaluateRules } from '../../services/rulesEngine.js';
import { scorePriority, type PriorityScoringOptions } from '../../services/priorityService.js';

type ScoringRow = Record<string, unknown> & {
  id: string;
  folder_well_known: string | null;
  is_draft: number | null;
};

function readScoringSettings(database: Database.Database): PriorityScoringOptions['scoring'] {
  const row = database.prepare('SELECT value_json FROM settings WHERE key = ?').get('scoring') as
    { value_json: string } | undefined;
  if (!row) return undefined;
  try {
    const parsed: unknown = JSON.parse(row.value_json);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
    const value = parsed as Record<string, unknown>;
    const scoring = value.scoring;
    if (typeof scoring === 'object' && scoring !== null && !Array.isArray(scoring)) {
      return scoring as PriorityScoringOptions['scoring'];
    }
    return value as PriorityScoringOptions['scoring'];
  } catch {
    return undefined;
  }
}

function readCachedUserAddresses(database: Database.Database): string[] {
  const addresses = database
    .prepare(
      'SELECT DISTINCT from_address FROM messages WHERE is_from_me = 1 AND from_address IS NOT NULL',
    )
    .all() as Array<{ from_address: string }>;
  return addresses.map(({ from_address }) => from_address.trim().toLowerCase()).filter(Boolean);
}

function recompute(
  database: Database.Database,
  ids: readonly string[] | undefined,
  options: { now?: Date | number; userAddresses?: readonly string[] } = {},
): number {
  const context = getRuleContext(database);
  const scoring = readScoringSettings(database);
  const userAddresses = options.userAddresses ?? readCachedUserAddresses(database);
  const now = options.now ?? new Date();
  const rows: ScoringRow[] = ids
    ? ids.flatMap((id) => {
        const row = database
          .prepare(
            `SELECT messages.*, folders.well_known AS folder_well_known
             FROM messages LEFT JOIN folders ON folders.id = messages.folder_id
             WHERE messages.id = ?`,
          )
          .get(id) as ScoringRow | undefined;
        return row ? [row] : [];
      })
    : (database
        .prepare(
          `SELECT messages.*, folders.well_known AS folder_well_known
           FROM messages LEFT JOIN folders ON folders.id = messages.folder_id`,
        )
        .all() as ScoringRow[]);
  const update = database.prepare(
    `UPDATE messages SET base_score = ?, score = ?, score_breakdown_json = ?,
       auto_categories_json = ?, scored_at = ? WHERE id = ?`,
  );
  const scoredAt = (now instanceof Date ? now : new Date(now)).toISOString();
  let count = 0;
  for (const source of rows) {
    if (source.folder_well_known !== 'inbox' || source.is_draft === 1) {
      update.run(0, 0, '[]', '[]', scoredAt, source.id);
      count += 1;
      continue;
    }
    const base = scorePriority(source, {
      scoring,
      vipEntries: context.vipEntries,
      userAddresses,
      now,
    });
    const evaluated = evaluateRules(source, base.base_score, context.rules, {
      vipEntries: context.vipEntries,
      vipGroups: context.vipGroups,
      userAddresses,
      now,
      baseBreakdown: JSON.parse(base.score_breakdown_json) as Array<{
        factor: string;
        points: number;
      }>,
    });
    update.run(
      base.base_score,
      evaluated.score,
      JSON.stringify(evaluated.breakdown),
      JSON.stringify(evaluated.categories),
      scoredAt,
      source.id,
    );
    count += 1;
  }
  return count;
}

/** Recomputes selected cached rows in one transaction; an interrupted batch rolls back completely. */
export function rescoreMessages(
  database: Database.Database,
  ids: readonly string[],
  options: { now?: Date | number; userAddresses?: readonly string[] } = {},
): number {
  return database.transaction(() => recompute(database, ids, options))();
}

/** Recomputes the entire local cache in one transaction, including time-based factors. */
export function rescoreAllMessages(
  database: Database.Database,
  options: { now?: Date | number; userAddresses?: readonly string[] } = {},
): number {
  return database.transaction(() => recompute(database, undefined, options))();
}
