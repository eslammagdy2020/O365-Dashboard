import type Database from 'better-sqlite3';
import { getWaitingResults, type WaitingServiceOptions } from './waitingService.js';

export const DEFAULT_TIMEZONE = 'Africa/Cairo';

export const INBOX_NON_DRAFT = 'm.is_draft = 0 AND m.folder_id = ?';
export const UNREAD = 'm.is_read = 0';
export const PRIORITY = "m.score >= 60 AND (m.is_read = 0 OR m.flag_status = 'flagged')";
export const FLAGGED = "m.flag_status = 'flagged'";
export const ATTACHMENTS = 'm.has_attachments = 1 AND m.is_read = 0';

export type SqlPredicate = { sql: string; parameters: Array<string | number> };

/** Validates IANA timezone names without coupling read APIs to the sync scheduler. */
export function isIanaTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Uses the configured JSON-string setting, matching scheduler fallback semantics. */
export function readConfiguredTimezone(database: Database.Database): string {
  const row = database.prepare('SELECT value_json FROM settings WHERE key = ?').get('timezone') as
    { value_json: string } | undefined;
  if (row) {
    try {
      const value: unknown = JSON.parse(row.value_json);
      if (typeof value === 'string' && isIanaTimezone(value)) return value;
    } catch {
      // Invalid local settings use the documented default.
    }
  }
  return DEFAULT_TIMEZONE;
}

/** A valid query override wins; invalid or absent values fall back to the saved setting. */
export function resolveTimezone(database: Database.Database, requested?: unknown): string {
  return typeof requested === 'string' && isIanaTimezone(requested)
    ? requested
    : readConfiguredTimezone(database);
}

export function localDateAt(instant: Date | number, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant instanceof Date ? instant : new Date(instant));
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

/** Converts a local calendar date's midnight to UTC, including DST offset changes. */
export function localDayStartUtc(date: string, timezone: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date);
  if (!match) throw new Error('Invalid local calendar date');
  const targetDate = `${match[1]}-${match[2]}-${match[3]}`;
  const target = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  let low = target - 48 * 60 * 60 * 1_000;
  let high = target + 48 * 60 * 60 * 1_000;
  while (high - low > 1_000) {
    const middle = Math.floor((low + high) / 2 / 1_000) * 1_000;
    if (localDateAt(middle, timezone) < targetDate) low = middle;
    else high = middle;
  }
  return new Date(high).toISOString();
}

export function localDateOffset(date: string, days: number): string {
  const [year = 1970, month = 1, day = 1] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** Produces the SQL predicate for VIP senders using §10.1 exact address/domain rules. */
export function vipSenderPredicate(): SqlPredicate {
  return {
    sql: `EXISTS (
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
    parameters: [],
  };
}

/**
 * Uses P3's canonical latest-message/verification/dismissal logic. A folder constraint,
 * when supplied by a grid, applies to the representative message only; totals count rows
 * (one representative per waiting conversation), never constituent messages.
 */
export async function selectWaitingMessages(
  database: Database.Database,
  options: WaitingServiceOptions & { folderId?: string } = {},
): Promise<Awaited<ReturnType<typeof getWaitingResults>>['waiting']> {
  const results = await getWaitingResults(database, options);
  if (options.folderId === undefined) return results.waiting;
  const rows = database
    .prepare('SELECT id FROM messages WHERE folder_id = ?')
    .all(options.folderId) as Array<{ id: string }>;
  const folderMessageIds = new Set(rows.map(({ id }) => id));
  return results.waiting.filter(({ message }) => folderMessageIds.has(message.id));
}
