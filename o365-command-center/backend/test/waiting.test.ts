import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { GraphMessage } from '../src/graph/types.js';
import { dismissWaiting, getWaitingResults } from '../src/services/waitingService.js';

const now = new Date('2026-11-25T12:00:00.000Z');
const user = 'user@example.test';
const other = 'other@example.test';
const databases: Database.Database[] = [];

function createDatabase(): Database.Database {
  const database = new Database(':memory:');
  databases.push(database);
  database.exec(
    readFileSync(
      fileURLToPath(new URL('../src/db/migrations/001_init.sql', import.meta.url)),
      'utf8',
    ),
  );
  database
    .prepare('INSERT INTO folders (id, display_name, well_known) VALUES (?, ?, ?)')
    .run('inbox-id', 'Inbox', 'inbox');
  database
    .prepare('INSERT INTO folders (id, display_name, well_known) VALUES (?, ?, ?)')
    .run('sent-id', 'Sent Items', 'sentitems');
  database
    .prepare('INSERT INTO folders (id, display_name, well_known) VALUES (?, ?, ?)')
    .run('archive-id', 'Archive', 'archive');
  return database;
}

function insertMessage(
  database: Database.Database,
  values: {
    id: string;
    conversationId?: string | null;
    folder?: 'inbox-id' | 'sent-id' | 'archive-id';
    fromMe?: number;
    subject?: string;
    effectiveAt?: string;
    receivedAt?: string;
    to?: string[];
    cc?: string[];
    draft?: number;
  },
): void {
  const recipients = (addresses: string[] | undefined) =>
    JSON.stringify((addresses ?? []).map((address) => ({ emailAddress: { address } })));
  const isFromMe = values.fromMe ?? 1;
  database
    .prepare(
      `INSERT INTO messages
       (id, conversation_id, folder_id, subject, from_address, to_json, cc_json,
        received_at, sent_at, effective_at, is_draft, is_from_me)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      values.id,
      values.conversationId === undefined ? 'conversation-1' : values.conversationId,
      values.folder ?? 'inbox-id',
      values.subject ?? 'Project update',
      isFromMe === 1 ? user : other,
      recipients(values.to ?? (isFromMe === 1 ? [other] : [user])),
      recipients(values.cc),
      values.receivedAt ?? values.effectiveAt ?? '2026-11-23T11:59:59.999Z',
      isFromMe === 1 ? (values.effectiveAt ?? '2026-11-23T11:59:59.999Z') : null,
      values.effectiveAt ?? '2026-11-23T11:59:59.999Z',
      values.draft ?? 0,
      isFromMe,
    );
}

function options() {
  return { now, userAddresses: [user] };
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

describe('waiting and awaiting-my-reply', () => {
  it.each([
    ['automatic replies', { id: 'excluded', subject: 'Automatic reply: away' }],
    ['self-only messages', { id: 'excluded', to: [user] }],
    ['draft messages', { id: 'excluded', draft: 1 }],
  ] as const)('excludes %s', async (_scenario, message) => {
    const database = createDatabase();
    insertMessage(database, { ...message, conversationId: 'excluded-conversation' });

    const result = await getWaitingResults(database, options());

    expect(result.waiting).toEqual([]);
  });

  it('orders across Inbox, Sent Items and Archive by effective_at, including Archive replies', async () => {
    const database = createDatabase();
    insertMessage(database, {
      id: 'old-sent',
      folder: 'sent-id',
      effectiveAt: '2026-11-22T10:00:00.000Z',
      receivedAt: '2026-11-25T11:00:00.000Z',
    });
    insertMessage(database, {
      id: 'new-archive-reply',
      folder: 'archive-id',
      fromMe: 0,
      effectiveAt: '2026-11-25T10:00:00.000Z',
    });

    const result = await getWaitingResults(database, options());

    expect(result.waiting).toEqual([]);
    expect(result.awaitingMyReply.map(({ id }) => id)).toEqual(['new-archive-reply']);
  });

  it('falls back to local history as unverified when verification fails, and distinguishes successful verification', async () => {
    const database = createDatabase();
    insertMessage(database, { id: 'local-candidate' });
    const verificationMessages: GraphMessage[] = [
      {
        id: 'local-candidate',
        conversationId: 'conversation-1',
        subject: 'Project update',
        from: { emailAddress: { address: user } },
        toRecipients: [{ emailAddress: { address: other } }],
        sentDateTime: '2026-11-23T11:59:59.999Z',
        isDraft: false,
      },
    ];

    const unverified = await getWaitingResults(database, {
      ...options(),
      verifyConversation: async () => {
        throw new Error('InefficientFilter');
      },
    });
    const verified = await getWaitingResults(database, {
      ...options(),
      verifyConversation: async () => verificationMessages,
    });

    expect(unverified.waiting.map(({ verification }) => verification)).toEqual(['unverified']);
    expect(verified.waiting.map(({ verification }) => verification)).toEqual(['verified']);
  });

  it('suppresses a local candidate when verification finds a newer reply outside local history', async () => {
    const database = createDatabase();
    insertMessage(database, { id: 'local-candidate' });

    const result = await getWaitingResults(database, {
      ...options(),
      verifyConversation: async () => [
        {
          id: 'local-candidate',
          conversationId: 'conversation-1',
          subject: 'Project update',
          from: { emailAddress: { address: user } },
          toRecipients: [{ emailAddress: { address: other } }],
          sentDateTime: '2026-11-23T11:59:59.999Z',
          isDraft: false,
        },
        {
          id: 'remote-reply',
          conversationId: 'conversation-1',
          subject: 'Re: Project update',
          from: { emailAddress: { address: other } },
          toRecipients: [{ emailAddress: { address: user } }],
          receivedDateTime: '2026-11-25T10:00:00.000Z',
          isDraft: false,
        },
      ],
    });

    expect(result.waiting).toEqual([]);
  });

  it('uses a strict greater-than threshold boundary and injected time', async () => {
    const database = createDatabase();
    insertMessage(database, {
      id: 'exactly-threshold',
      effectiveAt: '2026-11-23T12:00:00.000Z',
    });
    expect((await getWaitingResults(database, options())).waiting).toEqual([]);

    database
      .prepare('UPDATE messages SET effective_at = ? WHERE id = ?')
      .run('2026-11-23T11:59:59.999Z', 'exactly-threshold');
    expect(
      (await getWaitingResults(database, options())).waiting.map(({ message }) => message.id),
    ).toEqual(['exactly-threshold']);
  });

  it('selects equal timestamps deterministically by ascending message id', async () => {
    const database = createDatabase();
    insertMessage(database, {
      id: 'z-reply',
      fromMe: 0,
      effectiveAt: '2026-11-22T10:00:00.000Z',
    });
    insertMessage(database, {
      id: 'a-sent',
      effectiveAt: '2026-11-22T10:00:00.000Z',
    });

    const result = await getWaitingResults(database, options());

    expect(result.awaitingMyReply).toEqual([]);
    expect(result.waiting.map(({ message }) => message.id)).toEqual(['a-sent']);
  });

  it('keeps missing conversation IDs isolated rather than merging unrelated messages', async () => {
    const database = createDatabase();
    insertMessage(database, { id: 'missing-conversation-one', conversationId: null });
    insertMessage(database, {
      id: 'missing-conversation-two',
      conversationId: null,
      fromMe: 0,
      effectiveAt: '2026-11-25T10:00:00.000Z',
    });

    const result = await getWaitingResults(database, options());

    expect(result.waiting.map(({ message }) => message.id)).toEqual(['missing-conversation-one']);
    expect(result.awaitingMyReply.map(({ id }) => id)).toEqual(['missing-conversation-two']);
  });

  it.each([
    ['a reply arrives', 0, 'awaitingMyReply', '2026-11-25T10:00:00.000Z'],
    ['I send a later message', 1, 'waiting', '2026-11-22T10:00:00.000Z'],
  ] as const)(
    'clears a waiting dismissal when %s',
    async (_scenario, fromMe, expected, newMessageDate) => {
      const database = createDatabase();
      insertMessage(database, {
        id: 'latest-sent',
        effectiveAt: '2026-11-20T10:00:00.000Z',
      });
      expect(dismissWaiting(database, 'conversation-1', 'older-message', { now })).toEqual({
        dismissed: false,
        reason: 'message_not_latest',
      });
      expect(dismissWaiting(database, 'conversation-1', 'latest-sent', { now })).toEqual({
        dismissed: true,
        conversationId: 'conversation-1',
        dismissedAt: now.toISOString(),
        lastMessageId: 'latest-sent',
      });
      expect((await getWaitingResults(database, options())).waiting).toEqual([]);

      insertMessage(database, {
        id: 'new-message',
        fromMe,
        effectiveAt: newMessageDate,
      });
      const result = await getWaitingResults(database, options());
      const visible =
        expected === 'waiting'
          ? result.waiting.map(({ message }) => message.id)
          : result.awaitingMyReply.map(({ id }) => id);
      expect(visible).toEqual(['new-message']);
      expect(
        database
          .prepare(
            'SELECT dismissed_waiting, dismissed_at, last_message_id FROM conversation_state',
          )
          .get(),
      ).toEqual({ dismissed_waiting: 0, dismissed_at: null, last_message_id: null });
    },
  );

  it.each([
    ['Inbox to Sent Items', 'inbox-id', 'sent-id'],
    ['Sent Items to Inbox', 'sent-id', 'inbox-id'],
  ] as const)(
    'preserves the same waiting result when a message moves %s',
    async (_label, first, movedTo) => {
      const database = createDatabase();
      insertMessage(database, {
        id: 'immutable-message-id',
        folder: first,
        effectiveAt: '2026-11-23T11:59:59.999Z',
      });
      const beforeMove = await getWaitingResults(database, options());

      database
        .prepare('UPDATE messages SET folder_id = ? WHERE id = ?')
        .run(movedTo, 'immutable-message-id');
      const afterMove = await getWaitingResults(database, options());

      expect(afterMove.waiting.map(({ message }) => message.id)).toEqual(
        beforeMove.waiting.map(({ message }) => message.id),
      );
    },
  );
});
