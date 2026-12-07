import type Database from 'better-sqlite3';
import type { GraphMessage } from '../graph/types.js';
import {
  clearWaitingDismissal,
  listConversationStates,
  saveWaitingDismissal,
} from '../db/repositories/conversationStateRepository.js';

const DEFAULT_WAITING_THRESHOLD_HOURS = 48;
const HOUR_MS = 60 * 60 * 1_000;

type MessageRow = {
  id: string;
  conversation_id: string | null;
  subject: string | null;
  to_json: string | null;
  cc_json: string | null;
  effective_at: string | null;
  is_draft: number | null;
  is_from_me: number | null;
};

export type WaitingCandidate = {
  message: MessageRow;
  verification: 'verified' | 'unverified';
};

export type WaitingResult = {
  waiting: WaitingCandidate[];
  awaitingMyReply: MessageRow[];
};

export type WaitingServiceOptions = {
  now?: Date | number;
  waitingThresholdHours?: number;
  userAddresses?: readonly string[];
  verifyConversation?: (conversationId: string) => Promise<readonly GraphMessage[]>;
};

export type DismissWaitingResult =
  | {
      dismissed: true;
      conversationId: string;
      dismissedAt: string;
      lastMessageId: string;
    }
  | { dismissed: false; reason: 'conversation_not_found' | 'message_not_latest' };

function parseList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function recipientAddresses(value: unknown): string[] {
  return parseList(value).flatMap((recipient) => {
    if (typeof recipient !== 'object' || recipient === null || Array.isArray(recipient)) return [];
    const emailAddress = (recipient as { emailAddress?: unknown }).emailAddress;
    if (typeof emailAddress !== 'object' || emailAddress === null || Array.isArray(emailAddress))
      return [];
    const address = (emailAddress as { address?: unknown }).address;
    return typeof address === 'string' && address.trim() ? [address.trim().toLowerCase()] : [];
  });
}

function graphRecipientAddresses(value: GraphMessage['toRecipients']): string[] {
  return (value ?? []).flatMap((recipient) => {
    const address = recipient.emailAddress?.address;
    return typeof address === 'string' && address.trim() ? [address.trim().toLowerCase()] : [];
  });
}

function graphHasOtherRecipient(
  message: GraphMessage,
  userAddresses: ReadonlySet<string>,
): boolean {
  const recipients = [
    ...graphRecipientAddresses(message.toRecipients),
    ...graphRecipientAddresses(message.ccRecipients),
  ];
  return recipients.some((address) => !userAddresses.has(address));
}

function timeValue(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : undefined;
}

function isLater(
  left: { id: string; effective_at: string },
  right: { id: string; effective_at: string },
): boolean {
  const leftTime = timeValue(left.effective_at) ?? Number.NEGATIVE_INFINITY;
  const rightTime = timeValue(right.effective_at) ?? Number.NEGATIVE_INFINITY;
  if (leftTime !== rightTime) return leftTime > rightTime;
  return left.id < right.id;
}

function chooseLatest<T extends { id: string; effective_at: string | null }>(
  rows: readonly T[],
): T | undefined {
  let latest: T | undefined;
  for (const row of rows) {
    if (timeValue(row.effective_at) === undefined) continue;
    if (
      !latest ||
      isLater(row as T & { effective_at: string }, latest as T & { effective_at: string })
    ) {
      latest = row;
    }
  }
  return latest;
}

function conversationKey(row: MessageRow): string {
  const id = row.conversation_id?.trim();
  return id ? `conversation:${id}` : `message:${row.id}`;
}

function rowsByConversation(rows: readonly MessageRow[]): Map<string, MessageRow[]> {
  const groups = new Map<string, MessageRow[]>();
  for (const row of rows) {
    const key = conversationKey(row);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return groups;
}

function safeNow(value: Date | number | undefined): number {
  const now = value instanceof Date ? value.getTime() : value;
  return typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
}

function effectiveThreshold(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : DEFAULT_WAITING_THRESHOLD_HOURS;
}

function isAutomaticReply(subject: string | null): boolean {
  return (subject ?? '').trimStart().toLowerCase().startsWith('automatic reply');
}

function hasOtherRecipient(row: MessageRow, userAddresses: ReadonlySet<string>): boolean {
  if (userAddresses.size === 0) return false;
  return [...recipientAddresses(row.to_json), ...recipientAddresses(row.cc_json)].some(
    (address) => !userAddresses.has(address),
  );
}

function graphIsFromMe(
  message: GraphMessage,
  userAddresses: ReadonlySet<string>,
): boolean | undefined {
  const address = (message.from ?? message.sender)?.emailAddress?.address;
  if (typeof address !== 'string' || !address.trim()) return undefined;
  return userAddresses.has(address.trim().toLowerCase());
}

function graphLatestIsWaiting(
  messages: readonly GraphMessage[],
  conversationId: string,
  userAddresses: ReadonlySet<string>,
  now: number,
  thresholdHours: number,
): { messageId: string; waiting: boolean } | undefined {
  const conversationMessages = messages.filter(
    (message) => message.conversationId === conversationId,
  );
  if (
    conversationMessages.some(
      (message) => message.isDraft === false && graphIsFromMe(message, userAddresses) === undefined,
    )
  ) {
    return undefined;
  }
  const eligible = conversationMessages.flatMap((message) => {
    if (message.isDraft !== false || !message.conversationId) return [];
    const fromMe = graphIsFromMe(message, userAddresses);
    if (fromMe === undefined) return [];
    const effectiveAt = fromMe ? message.sentDateTime : message.receivedDateTime;
    return effectiveAt ? [{ message, fromMe, effectiveAt }] : [];
  });
  const latest = chooseLatest(
    eligible.map(({ message, effectiveAt }) => ({ id: message.id, effective_at: effectiveAt })),
  );
  if (!latest) return undefined;
  const latestMessage = eligible.find(({ message }) => message.id === latest.id);
  if (!latestMessage) return undefined;
  if (!latestMessage.fromMe || isAutomaticReply(latestMessage.message.subject ?? null)) {
    return { messageId: latest.id, waiting: false };
  }
  const age = now - (timeValue(latestMessage.effectiveAt) ?? now);
  return {
    messageId: latest.id,
    waiting:
      graphHasOtherRecipient(latestMessage.message, userAddresses) &&
      age > thresholdHours * HOUR_MS,
  };
}

function loadRows(database: Database.Database): MessageRow[] {
  return database
    .prepare(
      `SELECT m.id, m.conversation_id, m.subject,
              m.to_json, m.cc_json, m.effective_at,
              m.is_draft, m.is_from_me
       FROM messages AS m
       JOIN folders AS f ON f.id = m.folder_id
       WHERE f.well_known IN ('inbox', 'sentitems', 'archive')
         AND m.is_draft = 0`,
    )
    .all() as MessageRow[];
}

function clearStaleDismissals(
  database: Database.Database,
  groups: Map<string, MessageRow[]>,
): void {
  const latestByConversation = new Map<string, string>();
  for (const [key, rows] of groups) {
    if (!key.startsWith('conversation:')) continue;
    const latest = chooseLatest(rows);
    if (latest) latestByConversation.set(key.slice('conversation:'.length), latest.id);
  }
  for (const state of listConversationStates(database)) {
    const latestMessageId = latestByConversation.get(state.conversation_id);
    if (
      state.dismissed_waiting === 1 &&
      latestMessageId !== undefined &&
      latestMessageId !== state.last_message_id
    ) {
      clearWaitingDismissal(database, state.conversation_id);
    }
  }
}

export async function getWaitingResults(
  database: Database.Database,
  options: WaitingServiceOptions = {},
): Promise<WaitingResult> {
  const rows = loadRows(database);
  const groups = rowsByConversation(rows);
  if (rows.length > 0) clearStaleDismissals(database, groups);
  const now = safeNow(options.now);
  const threshold = effectiveThreshold(options.waitingThresholdHours);
  const userAddresses = new Set(
    (options.userAddresses ?? []).map((address) => address.trim().toLowerCase()).filter(Boolean),
  );
  const waiting: WaitingCandidate[] = [];
  const awaitingMyReply: MessageRow[] = [];
  const states = new Map(
    listConversationStates(database).map((state) => [state.conversation_id, state]),
  );

  for (const conversationRows of groups.values()) {
    const latest = chooseLatest(conversationRows);
    if (!latest) continue;
    if (
      latest.is_from_me === 0 &&
      recipientAddresses(latest.to_json).some((address) => userAddresses.has(address))
    ) {
      awaitingMyReply.push(latest);
    }
    if (latest.is_from_me !== 1 || isAutomaticReply(latest.subject)) continue;
    const effectiveAt = timeValue(latest.effective_at);
    if (effectiveAt === undefined || now - effectiveAt <= threshold * HOUR_MS) continue;
    if (!hasOtherRecipient(latest, userAddresses)) continue;

    const conversationId = latest.conversation_id?.trim();
    if (conversationId) {
      const state = states.get(conversationId);
      if (state?.dismissed_waiting === 1 && state.last_message_id === latest.id) continue;
    }

    let verification: WaitingCandidate['verification'] = 'unverified';
    if (conversationId && options.verifyConversation) {
      try {
        const messages = await options.verifyConversation(conversationId);
        const graphLatest = graphLatestIsWaiting(
          messages,
          conversationId,
          userAddresses,
          now,
          threshold,
        );
        if (graphLatest) {
          if (graphLatest.messageId !== latest.id || !graphLatest.waiting) continue;
          verification = 'verified';
        }
      } catch {
        // Keep the locally computed result, but never report failed verification as verified.
      }
    }
    waiting.push({ message: latest, verification });
  }
  return { waiting, awaitingMyReply };
}

export function dismissWaiting(
  database: Database.Database,
  conversationId: string,
  messageId: string,
  options: { now?: Date | number } = {},
): DismissWaitingResult {
  const normalizedConversationId = conversationId.trim();
  const normalizedMessageId = messageId.trim();
  if (!normalizedConversationId || !normalizedMessageId) {
    return { dismissed: false, reason: 'conversation_not_found' };
  }
  return database.transaction(() => {
    const rows = loadRows(database).filter(
      (row) => row.conversation_id?.trim() === normalizedConversationId,
    );
    const latest = chooseLatest(rows);
    if (!latest) return { dismissed: false, reason: 'conversation_not_found' } as const;
    if (latest.id !== normalizedMessageId) {
      return { dismissed: false, reason: 'message_not_latest' } as const;
    }
    const dismissedAt = new Date(safeNow(options.now)).toISOString();
    saveWaitingDismissal(database, normalizedConversationId, dismissedAt, latest.id);
    return {
      dismissed: true,
      conversationId: normalizedConversationId,
      dismissedAt,
      lastMessageId: latest.id,
    } as const;
  })();
}
