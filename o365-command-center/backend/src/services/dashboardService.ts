import type Database from 'better-sqlite3';
import { selectWaitingMessages } from './sharedFilters.js';
import {
  ATTACHMENTS,
  FLAGGED,
  INBOX_NON_DRAFT,
  PRIORITY,
  UNREAD,
  localDateAt,
  localDateOffset,
  localDayStartUtc,
  resolveTimezone,
  vipSenderPredicate,
} from './sharedFilters.js';

export type DashboardStoredMessage = {
  id: string;
  conversation_id: string | null;
  folder_id: string;
  subject: string | null;
  from_name: string | null;
  from_address: string | null;
  received_at: string | null;
  is_read: number | null;
  importance: 'low' | 'normal' | 'high' | null;
  has_attachments: number | null;
  flag_status: 'notFlagged' | 'flagged' | 'complete' | null;
  categories_json: string | null;
  auto_categories_json: string | null;
  base_score: number | null;
  score: number | null;
  body_preview: string | null;
  web_link: string | null;
};

export type DashboardMessageRow = {
  id: string;
  conversationId: string;
  folderId: string;
  subject: string;
  fromName: string;
  fromAddress: string;
  receivedAt: string;
  isRead: boolean;
  importance: 'low' | 'normal' | 'high';
  hasAttachments: boolean;
  flagStatus: 'notFlagged' | 'flagged' | 'complete';
  categories: string[];
  autoCategories: string[];
  baseScore: number | null;
  score: number | null;
  tier: null;
  bodyPreview: string;
  webLink: string;
};

type DashboardCounts = {
  unread: number;
  priority: number;
  flagged: number;
  waiting: number;
  vip: number;
  unread48: number;
  attachments: number;
  today: number;
};

function parseStringArray(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.every((item) => typeof item === 'string') ? parsed : [];
  } catch {
    return [];
  }
}

export function toDashboardMessageRow(row: DashboardStoredMessage): DashboardMessageRow {
  return {
    id: row.id,
    conversationId: row.conversation_id ?? '',
    folderId: row.folder_id,
    subject: row.subject ?? '',
    fromName: row.from_name ?? '',
    fromAddress: row.from_address ?? '',
    receivedAt: row.received_at ?? '',
    isRead: row.is_read === 1,
    importance: row.importance ?? 'normal',
    hasAttachments: row.has_attachments === 1,
    flagStatus: row.flag_status ?? 'notFlagged',
    categories: parseStringArray(row.categories_json),
    autoCategories: parseStringArray(row.auto_categories_json),
    baseScore: row.base_score,
    score: row.score,
    tier: null,
    bodyPreview: row.body_preview ?? '',
    webLink: row.web_link ?? '',
  };
}

function count(
  database: Database.Database,
  predicate: string,
  parameters: Array<string | number>,
): number {
  const row = database
    .prepare(`SELECT COUNT(*) AS count FROM messages AS m WHERE ${predicate}`)
    .get(...parameters) as { count: number };
  return row.count;
}

function listRows(
  database: Database.Database,
  predicate: string,
  parameters: Array<string | number>,
  limit: number,
): DashboardStoredMessage[] {
  return database
    .prepare(
      `SELECT m.id, m.conversation_id, m.folder_id, m.subject, m.from_name, m.from_address,
        m.received_at, m.is_read, m.importance, m.has_attachments, m.flag_status,
        m.categories_json, m.auto_categories_json, m.base_score, m.score, m.body_preview, m.web_link
       FROM messages AS m WHERE ${predicate}
       ORDER BY CASE WHEN m.score IS NULL THEN 1 ELSE 0 END ASC, m.score DESC,
         m.received_at DESC, m.id ASC LIMIT ?`,
    )
    .all(...parameters, limit) as DashboardStoredMessage[];
}

function comparePriority(left: DashboardStoredMessage, right: DashboardStoredMessage): number {
  if (left.score === null && right.score !== null) return 1;
  if (left.score !== null && right.score === null) return -1;
  if (left.score !== right.score) return (right.score ?? 0) - (left.score ?? 0);
  const dateOrder = (right.received_at ?? '').localeCompare(left.received_at ?? '');
  return dateOrder || left.id.localeCompare(right.id);
}

function getInboxId(database: Database.Database): string | undefined {
  const row = database
    .prepare("SELECT id FROM folders WHERE well_known = 'inbox' LIMIT 1")
    .get() as { id: string } | undefined;
  return row?.id;
}

export async function getDashboardSummary(
  database: Database.Database,
  options: { timezone?: unknown; now?: Date | number; userAddresses?: readonly string[] } = {},
) {
  const now = options.now instanceof Date ? options.now : new Date(options.now ?? Date.now());
  const timezone = resolveTimezone(database, options.timezone);
  const nowIso = now.toISOString();
  const today = localDateAt(now, timezone);
  const todayStart = localDayStartUtc(today, timezone);
  const unread48Start = new Date(now.getTime() - 48 * 60 * 60 * 1_000).toISOString();
  const inboxId = getInboxId(database);
  const inboxPredicate = inboxId ? INBOX_NON_DRAFT : '0 = 1';
  const inboxParameters: Array<string | number> = inboxId ? [inboxId] : [];
  const waiting = await selectWaitingMessages(database, {
    now,
    userAddresses: options.userAddresses ?? [],
  });
  const vip = vipSenderPredicate();
  const counts: DashboardCounts = {
    unread: count(database, `${inboxPredicate} AND ${UNREAD}`, inboxParameters),
    priority: count(database, `${inboxPredicate} AND ${PRIORITY}`, inboxParameters),
    flagged: count(database, `${inboxPredicate} AND ${FLAGGED}`, inboxParameters),
    waiting: waiting.length,
    vip: count(database, `${inboxPredicate} AND ${UNREAD} AND ${vip.sql}`, inboxParameters),
    unread48: count(database, `${inboxPredicate} AND ${UNREAD} AND m.received_at < ?`, [
      ...inboxParameters,
      unread48Start,
    ]),
    attachments: count(database, `${inboxPredicate} AND ${ATTACHMENTS}`, inboxParameters),
    today: count(database, `${inboxPredicate} AND m.received_at >= ?`, [
      ...inboxParameters,
      todayStart,
    ]),
  };

  const inboxPriorityPredicate = inboxId ? INBOX_NON_DRAFT : '0 = 1';
  const topPriorityRows = listRows(database, inboxPriorityPredicate, inboxParameters, 5);
  const waitingIds = waiting.map(({ message }) => message.id);
  const queueById = new Map<string, DashboardStoredMessage>();
  if (inboxId) {
    for (const row of listRows(
      database,
      `${INBOX_NON_DRAFT} AND (m.is_read = 0 OR m.flag_status = 'flagged')`,
      [inboxId],
      10,
    )) {
      queueById.set(row.id, row);
    }
  }
  const getMessage = database.prepare(
    `SELECT m.id, m.conversation_id, m.folder_id, m.subject, m.from_name, m.from_address,
      m.received_at, m.is_read, m.importance, m.has_attachments, m.flag_status,
      m.categories_json, m.auto_categories_json, m.base_score, m.score, m.body_preview, m.web_link
     FROM messages AS m WHERE m.id = ?`,
  );
  for (const id of waitingIds) {
    const row = getMessage.get(id) as DashboardStoredMessage | undefined;
    if (row) queueById.set(row.id, row);
  }
  const actionQueue = [...queueById.values()]
    .sort(comparePriority)
    .slice(0, 10)
    .map(toDashboardMessageRow);

  const rangeStartDate = localDateOffset(today, -29);
  const rangeStart = localDayStartUtc(rangeStartDate, timezone);
  const volumeRows = inboxId
    ? (database
        .prepare(
          `SELECT m.received_at FROM messages AS m
           WHERE ${INBOX_NON_DRAFT} AND m.received_at >= ? AND m.received_at <= ?`,
        )
        .all(inboxId, rangeStart, nowIso) as Array<{ received_at: string | null }>)
    : [];
  const volumeCounts = new Map<string, number>();
  for (const row of volumeRows) {
    if (!row.received_at || !Number.isFinite(Date.parse(row.received_at))) continue;
    const date = localDateAt(Date.parse(row.received_at), timezone);
    volumeCounts.set(date, (volumeCounts.get(date) ?? 0) + 1);
  }
  const dailyVolume = Array.from({ length: 30 }, (_, index) => {
    const date = localDateOffset(rangeStartDate, index);
    return { date, count: volumeCounts.get(date) ?? 0 };
  });

  return {
    data: {
      counts,
      actionQueue,
      topPriority: topPriorityRows.map(toDashboardMessageRow),
      dailyVolume,
    },
  };
}
