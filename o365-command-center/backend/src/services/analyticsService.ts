import type Database from 'better-sqlite3';
import {
  localDateAt,
  localDateOffset,
  localDayStartUtc,
  resolveTimezone,
} from './sharedFilters.js';

export type AnalyticsRange = { from?: string; to?: string };

export class AnalyticsRangeError extends Error {
  constructor() {
    super('Invalid analytics range');
    this.name = 'AnalyticsRangeError';
  }
}

const DAY_MS = 24 * 60 * 60 * 1_000;
const DAY_LIMIT = 366;

function validDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function resolveAnalyticsRange(
  database: Database.Database,
  range: AnalyticsRange = {},
  now = new Date(),
) {
  const timezone = resolveTimezone(database);
  const today = localDateAt(now, timezone);
  const from = range.from ?? localDateOffset(today, -29);
  const to = range.to ?? today;
  if (!validDate(from) || !validDate(to) || from > to) throw new AnalyticsRangeError();
  const days =
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
  if (days > DAY_LIMIT) throw new AnalyticsRangeError();
  return {
    from,
    to,
    days,
    timezone,
    startUtc: localDayStartUtc(from, timezone),
    endUtc: localDayStartUtc(localDateOffset(to, 1), timezone),
  };
}

function dateBuckets(range: ReturnType<typeof resolveAnalyticsRange>) {
  return Array.from({ length: range.days }, (_, index) => {
    const date = localDateOffset(range.from, index);
    return {
      date,
      start: localDayStartUtc(date, range.timezone),
      end: localDayStartUtc(localDateOffset(date, 1), range.timezone),
    };
  });
}

function bucketCase(buckets: ReturnType<typeof dateBuckets>, column: string) {
  const cases = buckets.map(() => `WHEN ${column} >= ? AND ${column} < ? THEN ?`).join(' ');
  return {
    sql: `CASE ${cases} ELSE NULL END`,
    parameters: buckets.flatMap(({ start, end, date }) => [start, end, date]),
  };
}

function coverage(
  database: Database.Database,
  range: ReturnType<typeof resolveAnalyticsRange>,
  now: Date,
) {
  const states = database
    .prepare('SELECT window_days FROM sync_state WHERE window_days IS NOT NULL')
    .all() as Array<{ window_days: number }>;
  if (!states.length || states.some(({ window_days }) => window_days === 0)) {
    return { isPartial: false, availableFrom: null, note: null as string | null };
  }
  const shortestWindow = Math.min(...states.map(({ window_days }) => window_days));
  const availableFrom = localDateAt(now.getTime() - shortestWindow * DAY_MS, range.timezone);
  const isPartial = range.from < availableFrom;
  return {
    isPartial,
    availableFrom,
    note: isPartial
      ? `Local sync coverage starts around ${availableFrom}; earlier requested data may be incomplete.`
      : null,
  };
}

function readDomainSetting(database: Database.Database): string | null {
  const row = database
    .prepare('SELECT value_json FROM settings WHERE key = ?')
    .get('mailbox_domain') as { value_json: string } | undefined;
  if (!row) return null;
  try {
    const value: unknown = JSON.parse(row.value_json);
    return typeof value === 'string' && /^[a-z0-9.-]+$/iu.test(value) ? value.toLowerCase() : null;
  } catch {
    return null;
  }
}

export function getVolume(
  database: Database.Database,
  range: ReturnType<typeof resolveAnalyticsRange>,
) {
  const buckets = dateBuckets(range);
  const date = bucketCase(buckets, 'm.received_at');
  const rows = database
    .prepare(
      `SELECT ${date.sql} AS date, COUNT(*) AS count FROM messages AS m
    WHERE m.is_draft = 0 AND m.is_from_me = 0 AND m.received_at >= ? AND m.received_at < ?
    GROUP BY date`,
    )
    .all(...date.parameters, range.startUtc, range.endUtc) as Array<{
    date: string | null;
    count: number;
  }>;
  const counts = new Map(
    rows.filter((row) => row.date).map((row) => [row.date as string, row.count]),
  );
  return { data: buckets.map(({ date: day }) => ({ date: day, count: counts.get(day) ?? 0 })) };
}

export function getSenders(
  database: Database.Database,
  range: ReturnType<typeof resolveAnalyticsRange>,
) {
  const rows = database
    .prepare(
      `SELECT COALESCE(NULLIF(m.from_name, ''),
      CASE WHEN instr(m.from_address, '@') > 0 THEN substr(m.from_address, instr(m.from_address, '@') + 1) ELSE 'Unknown sender' END) AS sender,
      COUNT(*) AS count, SUM(CASE WHEN m.is_read = 0 THEN 1 ELSE 0 END) AS unreadCount
    FROM messages AS m WHERE m.is_draft = 0 AND m.is_from_me = 0
      AND m.received_at >= ? AND m.received_at < ? AND m.from_address IS NOT NULL
    GROUP BY lower(m.from_address) ORDER BY count DESC, lower(m.from_address) ASC LIMIT 15`,
    )
    .all(range.startUtc, range.endUtc) as Array<{
    sender: string;
    count: number;
    unreadCount: number;
  }>;
  return { data: rows };
}

export function getCategories(
  database: Database.Database,
  range: ReturnType<typeof resolveAnalyticsRange>,
) {
  const rows = database
    .prepare(
      `WITH categories AS (
      SELECT DISTINCT m.id, json_each.value AS category, 'manual' AS source FROM messages AS m,
        json_each(CASE WHEN json_valid(m.categories_json) THEN m.categories_json ELSE '[]' END)
      WHERE m.is_draft = 0 AND m.is_from_me = 0 AND m.received_at >= ? AND m.received_at < ?
        AND json_each.type = 'text' AND json_each.value <> ''
      UNION ALL
      SELECT DISTINCT m.id, json_each.value AS category, 'automatic' AS source FROM messages AS m,
        json_each(CASE WHEN json_valid(m.auto_categories_json) THEN m.auto_categories_json ELSE '[]' END)
      WHERE m.is_draft = 0 AND m.is_from_me = 0 AND m.received_at >= ? AND m.received_at < ?
        AND json_each.type = 'text' AND json_each.value <> ''
    ) SELECT category,
        SUM(CASE WHEN source = 'manual' THEN 1 ELSE 0 END) AS manual,
        SUM(CASE WHEN source = 'automatic' THEN 1 ELSE 0 END) AS automatic
      FROM categories GROUP BY category ORDER BY category`,
    )
    .all(range.startUtc, range.endUtc, range.startUtc, range.endUtc) as Array<{
    category: string;
    manual: number;
    automatic: number;
  }>;
  return { data: rows };
}

function weekStart(date: string): string {
  const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  return localDateOffset(date, -((weekday + 6) % 7));
}

function percentile(values: number[], quantile: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * quantile;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower]! + (sorted[upper]! - sorted[lower]!) * (position - lower);
}

export function getResponseTime(
  database: Database.Database,
  range: ReturnType<typeof resolveAnalyticsRange>,
  now = new Date(),
) {
  const rows = database
    .prepare(
      `WITH user_addresses AS (
      SELECT DISTINCT lower(from_address) AS address FROM messages WHERE is_from_me = 1 AND from_address IS NOT NULL
    ), matched AS (
      SELECT inbound.conversation_id AS conversationId, inbound.effective_at AS receivedAt,
        (SELECT outbound.effective_at FROM messages AS outbound
         WHERE outbound.conversation_id = inbound.conversation_id AND outbound.is_from_me = 1
           AND outbound.is_draft = 0 AND outbound.effective_at > inbound.effective_at
           AND lower(COALESCE(outbound.subject, '')) NOT LIKE 'automatic reply%'
           AND (EXISTS (SELECT 1 FROM json_each(COALESCE(outbound.to_json, '[]')) AS recipient
               WHERE lower(json_extract(recipient.value, '$.emailAddress.address')) NOT IN (SELECT address FROM user_addresses))
             OR EXISTS (SELECT 1 FROM json_each(COALESCE(outbound.cc_json, '[]')) AS recipient
               WHERE lower(json_extract(recipient.value, '$.emailAddress.address')) NOT IN (SELECT address FROM user_addresses)))
         ORDER BY julianday(outbound.effective_at), outbound.id LIMIT 1) AS sentAt
       FROM messages AS inbound WHERE inbound.is_from_me = 0 AND inbound.is_draft = 0
         AND inbound.conversation_id IS NOT NULL AND inbound.effective_at IS NOT NULL
         AND inbound.effective_at >= ? AND inbound.effective_at < ?
         AND lower(COALESCE(inbound.subject, '')) NOT LIKE 'automatic reply%'
         AND NOT EXISTS (
           SELECT 1 FROM messages AS earlier
           WHERE earlier.conversation_id = inbound.conversation_id
             AND earlier.is_from_me = 0 AND earlier.is_draft = 0
             AND earlier.effective_at IS NOT NULL
             AND earlier.effective_at >= ? AND earlier.effective_at < inbound.effective_at
             AND lower(COALESCE(earlier.subject, '')) NOT LIKE 'automatic reply%'
         )
     ) SELECT * FROM matched WHERE sentAt IS NOT NULL`,
    )
    .all(range.startUtc, range.endUtc, range.startUtc) as Array<{
    conversationId: string;
    receivedAt: string;
    sentAt: string;
  }>;
  const weeks = new Map<string, number[]>();
  const buckets = { under1h: 0, from1to4h: 0, from4to24h: 0, over24h: 0 };
  for (const row of rows) {
    const hours = (Date.parse(row.sentAt) - Date.parse(row.receivedAt)) / 3_600_000;
    if (!Number.isFinite(hours) || hours < 0) continue;
    const week = weekStart(localDateAt(Date.parse(row.receivedAt), range.timezone));
    const values = weeks.get(week) ?? [];
    values.push(hours);
    weeks.set(week, values);
    if (hours < 1) buckets.under1h += 1;
    else if (hours < 4) buckets.from1to4h += 1;
    else if (hours < 24) buckets.from4to24h += 1;
    else buckets.over24h += 1;
  }
  const weekly = [...weeks]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, values]) => ({
      week,
      count: values.length,
      medianHours: percentile(values, 0.5),
      p90Hours: percentile(values, 0.9),
    }));
  return {
    data: {
      weekly,
      buckets,
      coverage: coverage(database, range, now),
      unit: 'calendar-hours' as const,
    },
  };
}

export function getPriorityTrend(
  database: Database.Database,
  range: ReturnType<typeof resolveAnalyticsRange>,
) {
  const date = bucketCase(dateBuckets(range), 'm.received_at');
  const rows = database
    .prepare(
      `SELECT ${date.sql} AS date,
      CASE WHEN m.score >= 80 THEN 'critical' WHEN m.score >= 60 THEN 'high'
        WHEN m.score >= 30 THEN 'medium' ELSE 'low' END AS tier, COUNT(*) AS count
    FROM messages AS m WHERE m.is_draft = 0 AND m.is_from_me = 0 AND m.score IS NOT NULL
      AND m.received_at >= ? AND m.received_at < ? GROUP BY date, tier`,
    )
    .all(...date.parameters, range.startUtc, range.endUtc) as Array<{
    date: string | null;
    tier: string;
    count: number;
  }>;
  const keyed = new Map(
    rows.filter((row) => row.date).map((row) => [`${row.date}:${row.tier}`, row.count]),
  );
  return {
    data: dateBuckets(range).map(({ date: day }) => ({
      date: day,
      critical: keyed.get(`${day}:critical`) ?? 0,
      high: keyed.get(`${day}:high`) ?? 0,
      medium: keyed.get(`${day}:medium`) ?? 0,
      low: keyed.get(`${day}:low`) ?? 0,
    })),
  };
}

export function getGroups(
  database: Database.Database,
  range: ReturnType<typeof resolveAnalyticsRange>,
) {
  const mailboxDomain = readDomainSetting(database);
  const rows = database
    .prepare(
      `WITH sender_groups AS (
      SELECT m.id, m.is_read,
        COALESCE((SELECT v.group_name FROM vip AS v
          WHERE v.group_name IS NOT NULL AND v.group_name <> '' AND (
            (v.kind = 'address' AND lower(v.pattern) = lower(m.from_address))
            OR (v.kind = 'domain' AND instr(m.from_address, '@') > 0 AND (
              lower(substr(m.from_address, instr(m.from_address, '@') + 1)) = lower(v.pattern)
              OR (substr(v.pattern, 1, 2) = '*.'
                AND lower(m.from_address) LIKE '%@%.' || lower(substr(v.pattern, 3)))
            ))
          ) ORDER BY v.id LIMIT 1),
          CASE WHEN ? IS NULL THEN 'Unclassified sender'
            WHEN instr(m.from_address, '@') > 0 THEN lower(substr(m.from_address, instr(m.from_address, '@') + 1)) END,
          'Unclassified sender') AS sender_group,
        CASE WHEN ? IS NULL THEN 'unclassified'
          WHEN instr(m.from_address, '@') = 0 THEN 'unclassified'
          WHEN lower(substr(m.from_address, instr(m.from_address, '@') + 1)) = ? THEN 'internal'
          ELSE 'external' END AS classification
      FROM messages AS m WHERE m.is_draft = 0 AND m.is_from_me = 0 AND m.from_address IS NOT NULL
        AND m.received_at >= ? AND m.received_at < ?
    ) SELECT sender_group || ' (' || classification || ')' AS "group", classification, COUNT(*) AS count,
        SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END) AS unreadCount
      FROM sender_groups GROUP BY sender_group, classification ORDER BY sender_group, classification`,
    )
    .all(mailboxDomain, mailboxDomain, mailboxDomain, range.startUtc, range.endUtc) as Array<{
    group: string;
    classification: string;
    count: number;
    unreadCount: number;
  }>;
  return { data: rows };
}

export const analyticsFunctions = {
  volume: getVolume,
  senders: getSenders,
  categories: getCategories,
  'response-time': getResponseTime,
  'priority-trend': getPriorityTrend,
  groups: getGroups,
};

export function getAnalytics(
  database: Database.Database,
  chart: keyof typeof analyticsFunctions,
  input: AnalyticsRange = {},
  now = new Date(),
) {
  const range = resolveAnalyticsRange(database, input, now);
  const result =
    chart === 'response-time'
      ? getResponseTime(database, range, now)
      : analyticsFunctions[chart](database, range);
  return { ...result, range: { from: range.from, to: range.to, timezone: range.timezone } };
}
