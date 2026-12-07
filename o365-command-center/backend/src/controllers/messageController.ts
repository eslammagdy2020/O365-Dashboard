import type { Request, Response } from 'express';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import type { MailApi } from '../graph/mailApi.js';
import { GraphError } from '../graph/graphClient.js';
import {
  ATTACHMENTS,
  FLAGGED,
  INBOX_NON_DRAFT,
  PRIORITY,
  UNREAD,
  localDateAt,
  localDayStartUtc,
  resolveTimezone,
  selectWaitingMessages,
  vipSenderPredicate,
} from '../services/sharedFilters.js';
import { dismissWaiting, getWaitingResults } from '../services/waitingService.js';

const querySchema = z.object({
  view: z
    .enum([
      'inbox',
      'priority',
      'unread',
      'flagged',
      'vip',
      'waiting',
      'awaiting-me',
      'unread48',
      'attachments',
      'today',
    ])
    .default('inbox'),
  folder: z.string().optional(),
  category: z.string().min(1).max(100).optional(),
  minScore: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() !== '' ? Number(value) : value),
    z.number().int().min(0).max(100).optional(),
  ),
  q: z.string().max(500).optional().default(''),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  sort: z
    .enum(['receivedAt', 'subject', 'fromName', 'importance', 'isRead', 'score'])
    .default('receivedAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

const dismissalSchema = z.object({ messageId: z.string().trim().min(1).max(512) }).strict();

const SORT_COLUMNS = {
  receivedAt: 'm.received_at',
  subject: 'm.subject',
  fromName: 'm.from_name',
  importance: 'm.importance',
  isRead: 'm.is_read',
  score: 'm.score',
} as const;

type StoredMessage = {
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
  score_breakdown_json: string | null;
  body_preview: string | null;
  web_link: string | null;
};

type MessageRow = {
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
  tier: 'critical' | 'high' | 'medium' | 'low' | null;
  bodyPreview: string;
  webLink: string;
  verification?: 'verified' | 'unverified';
};

const MESSAGE_COLUMNS = `m.id, m.conversation_id, m.folder_id, m.subject, m.from_name, m.from_address,
  m.received_at, m.is_read, m.importance, m.has_attachments, m.flag_status,
  m.categories_json, m.auto_categories_json, m.base_score, m.score,
  m.score_breakdown_json, m.body_preview, m.web_link`;

export function buildFtsQuery(input: string): string {
  const chunks = input.match(/"[^"]*"|\S+/gu) ?? [];
  const terms: Array<{ value: string; phrase: boolean }> = [];
  for (const chunk of chunks) {
    const phrase = chunk.startsWith('"') && chunk.endsWith('"');
    const content = phrase ? chunk.slice(1, -1) : chunk;
    if (!phrase && /^(?:AND|OR|NOT|NEAR)$/iu.test(content)) continue;
    const words = content.match(/[\p{L}\p{N}_]+/gu) ?? [];
    if (phrase) {
      if (words.length) terms.push({ value: words.join(' '), phrase: true });
    } else {
      terms.push(...words.map((word) => ({ value: word, phrase: false })));
    }
  }
  return terms
    .map(({ value, phrase }, index) => {
      const prefix = !phrase && index === terms.length - 1 ? '*' : '';
      return `"${value.replaceAll('"', '""')}"${prefix}`;
    })
    .join(' AND ');
}

function readUserAddresses(database: Database.Database): string[] {
  const rows = database
    .prepare(
      'SELECT DISTINCT from_address FROM messages WHERE is_from_me = 1 AND from_address IS NOT NULL',
    )
    .all() as Array<{ from_address: string }>;
  return rows.map(({ from_address }) => from_address.trim().toLowerCase()).filter(Boolean);
}

function findFolder(database: Database.Database, requested?: string): { id: string } | undefined {
  if (requested === undefined) {
    return database.prepare("SELECT id FROM folders WHERE well_known = 'inbox' LIMIT 1").get() as
      { id: string } | undefined;
  }
  const aliases: Record<string, string> = {
    inbox: 'inbox',
    'sent items': 'sentitems',
    sentitems: 'sentitems',
    archive: 'archive',
  };
  const normalized = requested.trim().toLowerCase();
  const wellKnown = aliases[normalized];
  if (wellKnown) {
    return database
      .prepare('SELECT id FROM folders WHERE well_known = ? LIMIT 1')
      .get(wellKnown) as { id: string } | undefined;
  }
  return database
    .prepare(
      "SELECT id FROM folders WHERE id = ? AND well_known IN ('inbox', 'sentitems', 'archive')",
    )
    .get(requested) as { id: string } | undefined;
}

function parseBreakdown(value: string | null): Array<{ factor: string; points: number }> | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter(
      (item): item is { factor: string; points: number } =>
        typeof item === 'object' &&
        item !== null &&
        'factor' in item &&
        typeof item.factor === 'string' &&
        'points' in item &&
        typeof item.points === 'number' &&
        Number.isFinite(item.points),
    );
  } catch {
    return null;
  }
}

const NON_DRAFT_FOLDER_FILTER = INBOX_NON_DRAFT.replace(
  'm.is_draft = 0',
  'COALESCE(m.is_draft, 0) = 0',
);

function toMessageRow(row: StoredMessage): MessageRow {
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
    tier:
      row.score === null
        ? null
        : row.score >= 80
          ? 'critical'
          : row.score >= 60
            ? 'high'
            : row.score >= 30
              ? 'medium'
              : 'low',
    bodyPreview: row.body_preview ?? '',
    webLink: row.web_link ?? '',
  };
}

export function createMessageListController(
  database: Database.Database,
  getMailApi?: (request: Request) => Promise<MailApi>,
  now: () => Date = () => new Date(),
) {
  return async (request: Request, response: Response): Promise<void> => {
    const query = querySchema.safeParse(request.query);
    if (!query.success) {
      response.status(400).json({
        error: { code: 'validation_error', message: 'Invalid message list parameters' },
      });
      return;
    }
    try {
      const folder = findFolder(database, query.data.folder);
      if (!folder) {
        const normalizedFolder = query.data.folder?.trim().toLowerCase();
        if (
          query.data.folder === undefined ||
          normalizedFolder === 'inbox' ||
          normalizedFolder === 'sent items' ||
          normalizedFolder === 'sentitems' ||
          normalizedFolder === 'archive'
        ) {
          response.json({
            items: [],
            total: 0,
            offset: query.data.offset,
            limit: query.data.limit,
          });
          return;
        }
        response.status(400).json({
          error: {
            code: 'validation_error',
            message: 'Only Inbox, Sent Items and Archive folders are supported',
          },
        });
        return;
      }

      const { offset, limit, sort, order, view, q, category, minScore } = query.data;
      const clock = now();
      const userAddresses = readUserAddresses(database);
      let mailApiPromise: Promise<MailApi> | undefined;
      let representatives: string[] | undefined;
      const waitingVerification = new Map<string, 'verified' | 'unverified'>();
      if (view === 'waiting') {
        const selected = await selectWaitingMessages(database, {
          now: clock,
          userAddresses,
          folderId: folder.id,
          ...(getMailApi
            ? {
                verifyConversation: async (conversationId: string) =>
                  (await (mailApiPromise ??= getMailApi(request))).getConversationMessages(
                    conversationId,
                  ),
              }
            : {}),
        });
        representatives = selected.map(({ message, verification }) => {
          waitingVerification.set(message.id, verification);
          return message.id;
        });
      } else if (view === 'awaiting-me') {
        const awaiting = await getWaitingResults(database, { now: clock, userAddresses });
        representatives = awaiting.awaitingMyReply.map(({ id }) => id);
      }

      const filters: string[] = [];
      const values: Array<string | number> = [];
      if (representatives) {
        if (representatives.length === 0) {
          filters.push('0 = 1');
        } else {
          filters.push(`m.id IN (${representatives.map(() => '?').join(', ')})`);
          values.push(...representatives);
        }
        filters.push('COALESCE(m.is_draft, 0) = 0', 'm.folder_id = ?');
        values.push(folder.id);
      } else {
        filters.push(NON_DRAFT_FOLDER_FILTER);
        values.push(folder.id);
        if (view === 'priority') filters.push(PRIORITY);
        if (view === 'unread') filters.push(UNREAD);
        if (view === 'flagged') filters.push(FLAGGED);
        if (view === 'vip') {
          filters.push(UNREAD);
          const vip = vipSenderPredicate();
          filters.push(vip.sql);
          values.push(...vip.parameters);
        }
        if (view === 'unread48') {
          filters.push(UNREAD, 'datetime(m.received_at) < datetime(?)');
          values.push(new Date(clock.getTime() - 48 * 60 * 60 * 1_000).toISOString());
        }
        if (view === 'attachments') filters.push(ATTACHMENTS);
        if (view === 'today') {
          const timezone = resolveTimezone(database);
          filters.push('datetime(m.received_at) >= datetime(?)');
          values.push(localDayStartUtc(localDateAt(clock, timezone), timezone));
        }
      }
      if (category !== undefined) {
        filters.push(`(
        EXISTS (SELECT 1 FROM json_each(COALESCE(m.categories_json, '[]')) AS category WHERE category.value = ?)
        OR EXISTS (SELECT 1 FROM json_each(COALESCE(m.auto_categories_json, '[]')) AS auto_category WHERE auto_category.value = ?)
      )`);
        values.push(category, category);
      }
      if (minScore !== undefined) {
        filters.push('m.score >= ?');
        values.push(minScore);
      }
      const ftsQuery = buildFtsQuery(q);
      if (ftsQuery) {
        filters.push('m.rowid IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)');
        values.push(ftsQuery);
      }
      const where = filters.join(' AND ');
      const total = database
        .prepare(`SELECT COUNT(*) AS total FROM messages AS m WHERE ${where}`)
        .get(...values) as { total: number };
      const scoreNullOrder =
        sort === 'score' ? 'CASE WHEN m.score IS NULL THEN 1 ELSE 0 END ASC, ' : '';
      const rows = database
        .prepare(
          `SELECT ${MESSAGE_COLUMNS} FROM messages AS m WHERE ${where}
         ORDER BY ${scoreNullOrder}${SORT_COLUMNS[sort]} ${order.toUpperCase()}, m.id ASC LIMIT ? OFFSET ?`,
        )
        .all(...values, limit, offset) as StoredMessage[];
      const items = rows.map((row) => {
        const message = toMessageRow(row);
        const verification = waitingVerification.get(message.id);
        return verification ? { ...message, verification } : message;
      });
      response.json({ items, total: total.total, offset, limit });
    } catch {
      // Express 4 does not catch rejected promises from async handlers.
      response
        .status(500)
        .json({ error: { code: 'internal_error', message: 'Unable to load cached messages' } });
    }
  };
}

export function createMessageDetailController(
  database: Database.Database,
  getMailApi?: (request: Request) => Promise<MailApi>,
) {
  return async (request: Request, response: Response): Promise<void> => {
    const id = z.string().min(1).max(512).safeParse(request.params.id);
    if (!id.success) {
      response
        .status(400)
        .json({ error: { code: 'validation_error', message: 'Invalid message id' } });
      return;
    }
    const row = database
      .prepare(
        `SELECT ${MESSAGE_COLUMNS.replaceAll('m.', '')} FROM messages
         WHERE id = ? AND COALESCE(is_draft, 0) = 0`,
      )
      .get(id.data) as StoredMessage | undefined;
    if (!row) {
      response.status(404).json({ error: { code: 'not_found', message: 'Message not found' } });
      return;
    }
    if (!getMailApi) {
      response.status(503).json({
        error: { code: 'internal_error', message: 'Live message details are unavailable' },
      });
      return;
    }
    try {
      const body = await (await getMailApi(request)).getMessageBody(id.data);
      response.json({
        data: {
          ...toMessageRow(row),
          breakdown: parseBreakdown(row.score_breakdown_json),
          bodyHtml: body.content ?? '',
        },
      });
    } catch (error) {
      // Express 4 does not catch rejected promises from async handlers, so an
      // unexpected error must be answered here rather than propagated.
      if (!(error instanceof GraphError)) {
        response.status(500).json({
          error: { code: 'internal_error', message: 'Unable to load the message detail' },
        });
        return;
      }
      const status = error.status === 401 ? 401 : error.status === 429 ? 429 : 502;
      response.status(status).json({
        error: {
          code:
            error.code === 'login_required'
              ? 'login_required'
              : status === 429
                ? 'throttled'
                : 'graph_error',
          message: status === 401 ? 'Sign in is required' : 'Unable to load the live message body',
          ...(error.requestId ? { requestId: error.requestId } : {}),
        },
      });
    }
  };
}

export function createWaitingDismissalController(
  database: Database.Database,
  now: () => Date = () => new Date(),
) {
  return (request: Request, response: Response): void => {
    const conversationId = z
      .string()
      .trim()
      .min(1)
      .max(512)
      .safeParse(request.params.conversationId);
    const body = dismissalSchema.safeParse(request.body);
    if (!conversationId.success || !body.success) {
      response.status(400).json({
        error: { code: 'validation_error', message: 'Invalid waiting dismissal request' },
      });
      return;
    }
    const result = dismissWaiting(database, conversationId.data, body.data.messageId, {
      now: now(),
    });
    if (result.dismissed) {
      response.json({ data: result });
      return;
    }
    if (result.reason === 'message_not_latest') {
      response.status(409).json({
        error: {
          code: 'message_not_latest',
          message: 'Message is no longer the latest in this conversation',
        },
      });
      return;
    }
    response
      .status(404)
      .json({ error: { code: 'conversation_not_found', message: 'Conversation was not found' } });
  };
}

function parseStringArray(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.every((item) => typeof item === 'string') ? parsed : [];
  } catch {
    return [];
  }
}
