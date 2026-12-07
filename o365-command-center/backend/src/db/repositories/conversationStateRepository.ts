import type Database from 'better-sqlite3';

export type ConversationState = {
  conversation_id: string;
  dismissed_waiting: number;
  dismissed_at: string | null;
  last_message_id: string | null;
};

export function listConversationStates(database: Database.Database): ConversationState[] {
  return database
    .prepare(
      'SELECT conversation_id, dismissed_waiting, dismissed_at, last_message_id FROM conversation_state',
    )
    .all() as ConversationState[];
}

export function saveWaitingDismissal(
  database: Database.Database,
  conversationId: string,
  dismissedAt: string,
  lastMessageId: string,
): void {
  database
    .prepare(
      `INSERT INTO conversation_state (conversation_id, dismissed_waiting, dismissed_at, last_message_id)
       VALUES (?, 1, ?, ?)
       ON CONFLICT(conversation_id) DO UPDATE SET
         dismissed_waiting = 1, dismissed_at = excluded.dismissed_at, last_message_id = excluded.last_message_id`,
    )
    .run(conversationId, dismissedAt, lastMessageId);
}

export function clearWaitingDismissal(database: Database.Database, conversationId: string): void {
  database
    .prepare(
      `UPDATE conversation_state
       SET dismissed_waiting = 0, dismissed_at = NULL, last_message_id = NULL
       WHERE conversation_id = ?`,
    )
    .run(conversationId);
}
