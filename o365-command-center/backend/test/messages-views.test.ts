import Database from 'better-sqlite3';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PublicClientApplication } from '@azure/msal-node';
import {
  createMessageDetailController,
  createMessageListController,
  createWaitingDismissalController,
} from '../src/controllers/messageController.js';
import { applyMigrations } from '../src/db/db.js';
import { createMailApi } from '../src/graph/mailApi.js';
import { GraphClient } from '../src/graph/graphClient.js';
import { getDashboardSummary } from '../src/services/dashboardService.js';
import { getWaitingResults } from '../src/services/waitingService.js';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const server = setupServer();
const databases: Database.Database[] = [];
const now = new Date('2026-11-26T12:00:00.000Z');
const localUser = 'local-user@example.test';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
  for (const database of databases.splice(0)) database.close();
});

function createDatabase(): Database.Database {
  const database = new Database(':memory:');
  databases.push(database);
  applyMigrations(database);
  database
    .prepare('INSERT INTO folders (id, display_name, well_known) VALUES (?, ?, ?)')
    .run('inbox-id', 'Inbox', 'inbox');
  database
    .prepare('INSERT INTO folders (id, display_name, well_known) VALUES (?, ?, ?)')
    .run('sent-id', 'Sent Items', 'sentitems');
  database
    .prepare('INSERT INTO folders (id, display_name, well_known) VALUES (?, ?, ?)')
    .run('archive-id', 'Archive', 'archive');
  database
    .prepare('INSERT INTO folders (id, display_name, well_known) VALUES (?, ?, ?)')
    .run('deleted-id', 'Deleted Items', 'deleteditems');
  return database;
}

function addMessage(
  database: Database.Database,
  values: {
    id: string;
    folder?: string;
    conversationId?: string;
    subject?: string;
    from?: string;
    fromMe?: number;
    to?: string[];
    read?: number;
    score?: number | null;
    categories?: string[];
    autoCategories?: string[];
    flagged?: boolean;
    attachments?: number;
    receivedAt?: string;
    effectiveAt?: string;
    draft?: number;
    breakdown?: string;
  },
): void {
  const fromMe = values.fromMe ?? 0;
  const receivedAt = values.receivedAt ?? now.toISOString();
  database
    .prepare(
      `INSERT INTO messages
       (id, conversation_id, folder_id, from_address, from_name, subject, to_json, received_at,
        effective_at, is_read, importance, has_attachments, flag_status, is_draft, is_from_me,
        base_score, score, categories_json, auto_categories_json, body_preview, web_link,
        score_breakdown_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'normal', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      values.id,
      values.conversationId ?? values.id,
      values.folder ?? 'inbox-id',
      values.from ?? (fromMe ? localUser : 'sender@example.test'),
      'Synthetic sender',
      values.subject ?? `Fixture ${values.id}`,
      JSON.stringify(
        (values.to ?? ['other@example.test']).map((address) => ({
          emailAddress: { address },
        })),
      ),
      receivedAt,
      values.effectiveAt ?? receivedAt,
      values.read ?? 1,
      values.attachments ?? 0,
      values.flagged ? 'flagged' : 'notFlagged',
      values.draft ?? 0,
      fromMe,
      values.score ?? null,
      values.score ?? null,
      JSON.stringify(values.categories ?? []),
      JSON.stringify(values.autoCategories ?? []),
      'preview',
      `https://outlook.example.test/${values.id}`,
      values.breakdown ?? '[]',
    );
}

function callList(
  database: Database.Database,
  query: Record<string, unknown>,
  mailApi?: (request: never) => Promise<never>,
) {
  const response = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  const controller = createMessageListController(database, mailApi as never, () => now);
  return Promise.resolve(controller({ query } as never, response as never)).then(() => response);
}

function listResult(response: { json: ReturnType<typeof vi.fn> }) {
  return response.json.mock.calls[0]?.[0] as {
    items: Array<{ id: string; score: number | null; tier: string | null }>;
    total: number;
  };
}

describe('message views and filters', () => {
  it('supports every view with full filtered counts, empty results, and derived tiers', async () => {
    const database = createDatabase();
    database
      .prepare('INSERT INTO vip (pattern, kind) VALUES (?, ?)')
      .run('vip@example.test', 'address');
    addMessage(database, {
      id: 'priority',
      read: 0,
      score: 90,
      from: 'vip@example.test',
      attachments: 1,
      flagged: true,
      receivedAt: '2026-11-25T12:00:00Z',
    });
    addMessage(database, { id: 'unread', read: 0, score: 60, receivedAt: '2026-11-20T10:00:00Z' });
    addMessage(database, {
      id: 'flagged',
      flagged: true,
      score: 30,
      receivedAt: '2026-11-25T12:00:00Z',
    });
    addMessage(database, { id: 'normal', score: 29, receivedAt: '2026-11-24T12:00:00Z' });
    addMessage(database, { id: 'null-score', score: null });
    addMessage(database, { id: 'archive', folder: 'archive-id', read: 0, score: 85 });
    addMessage(database, { id: 'draft', read: 0, score: 100, draft: 1 });
    addMessage(database, {
      id: 'waiting-old',
      folder: 'sent-id',
      conversationId: 'waiting-thread',
      fromMe: 1,
      to: ['external@example.test'],
      effectiveAt: '2026-11-20T00:00:00Z',
    });
    addMessage(database, {
      id: 'waiting-latest',
      folder: 'sent-id',
      conversationId: 'waiting-thread',
      fromMe: 1,
      to: ['external@example.test'],
      effectiveAt: '2026-11-21T00:00:00Z',
      score: 70,
    });
    addMessage(database, {
      id: 'awaiting',
      folder: 'archive-id',
      fromMe: 0,
      to: [localUser],
      effectiveAt: '2026-11-26T11:00:00Z',
    });

    const expected: Record<string, string[]> = {
      inbox: ['flagged', 'normal', 'null-score', 'priority', 'unread'],
      priority: ['priority', 'unread'],
      unread: ['priority', 'unread'],
      flagged: ['flagged', 'priority'],
      vip: ['priority'],
      waiting: [],
      'awaiting-me': [],
      unread48: ['unread'],
      attachments: ['priority'],
      today: ['null-score'],
    };
    for (const [view, ids] of Object.entries(expected)) {
      const response = await callList(database, { view });
      expect(response.status).not.toHaveBeenCalled();
      expect(
        listResult(response)
          .items.map(({ id }) => id)
          .sort(),
        `view=${view}`,
      ).toEqual(ids.sort());
      expect(listResult(response).total).toBe(ids.length);
    }
    const archiveAwaiting = listResult(
      await callList(database, { view: 'awaiting-me', folder: 'archive-id' }),
    );
    expect(archiveAwaiting.items.map(({ id }) => id)).toEqual(['awaiting']);
    const rows = listResult(await callList(database, { view: 'inbox' })).items;
    expect(rows.find(({ id }) => id === 'priority')?.tier).toBe('critical');
    expect(rows.find(({ id }) => id === 'unread')?.tier).toBe('high');
    expect(rows.find(({ id }) => id === 'flagged')?.tier).toBe('medium');
    expect(rows.find(({ id }) => id === 'normal')?.tier).toBe('low');
    expect(rows.find(({ id }) => id === 'null-score')?.tier).toBeNull();
    const empty = listResult(await callList(database, { view: 'vip', q: 'no-such-message' }));
    expect(empty).toMatchObject({ items: [], total: 0 });
  });

  it('validates folder names and ids, rejects other folders, and filters category/minScore with FTS', async () => {
    const database = createDatabase();
    addMessage(database, {
      id: 'inbox-row',
      subject: 'quarterly results update',
      score: 70,
      categories: ['Finance'],
    });
    addMessage(database, {
      id: 'sent-row',
      folder: 'sent-id',
      subject: 'quarterly results sent',
      score: 90,
      autoCategories: ['Finance'],
    });
    addMessage(database, {
      id: 'archive-row',
      folder: 'archive-id',
      subject: 'quarterly results archive',
      score: 80,
    });
    for (const folder of [
      'Inbox',
      'inbox-id',
      'Sent Items',
      'sentitems',
      'sent-id',
      'Archive',
      'archive-id',
    ]) {
      const response = await callList(database, { folder });
      expect(response.status).not.toHaveBeenCalled();
    }
    for (const folder of ['Deleted Items', 'deleted-id', 'junk']) {
      const response = await callList(database, { folder });
      expect(response.status).toHaveBeenCalledWith(400);
    }
    for (const minScore of ['', '-1', '101', '60.5', 'not-a-number']) {
      const response = await callList(database, { minScore });
      expect(response.status).toHaveBeenCalledWith(400);
    }
    const category = listResult(
      await callList(database, { category: 'Finance', minScore: '60', q: '"quarterly results"' }),
    );
    expect(category.items.map(({ id }) => id)).toEqual(['inbox-row']);
    const sent = listResult(await callList(database, { folder: 'sent-id' }));
    expect(sent.items.map(({ id }) => id)).toEqual(['sent-row']);
    const archive = listResult(await callList(database, { folder: 'archive' }));
    expect(archive.items.map(({ id }) => id)).toEqual(['archive-row']);
  });

  it('preserves FTS escaping and phrases, rejects hostile sort input, and pages ties deterministically', async () => {
    const database = createDatabase();
    for (const id of ['tie-z', 'tie-a', 'tie-m'])
      addMessage(database, { id, subject: 'Quarterly results review', score: 75 });
    addMessage(database, { id: 'different', subject: 'Quarterly numbers', score: 75 });
    addMessage(database, { id: 'unscored', subject: 'Quarterly results review', score: null });
    const phrase = listResult(await callList(database, { q: '"quarterly results"' }));
    expect(phrase.total).toBe(4);
    expect(listResult(await callList(database, { q: 'quarterly OR * results' })).total).toBe(4);
    const invalid = await callList(database, { sort: 'score; DROP TABLE messages' });
    expect(invalid.status).toHaveBeenCalledWith(400);
    const firstPage = listResult(
      await callList(database, { sort: 'score', order: 'desc', limit: 2 }),
    );
    const secondPage = listResult(
      await callList(database, { sort: 'score', order: 'desc', offset: 2, limit: 2 }),
    );
    const thirdPage = listResult(
      await callList(database, { sort: 'score', order: 'desc', offset: 4, limit: 2 }),
    );
    expect(firstPage.total).toBe(5);
    expect(firstPage.items.map(({ id }) => id)).toEqual(['different', 'tie-a']);
    expect(secondPage.items.map(({ id }) => id)).toEqual(['tie-m', 'tie-z']);
    expect(thirdPage.items.map(({ id }) => id)).toEqual(['unscored']);
    expect(listResult(await callList(database, { sort: 'receivedAt', limit: 1 })).total).toBe(5);
  });

  it('uses configured Cairo day boundaries for today', async () => {
    const database = createDatabase();
    database
      .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)')
      .run('timezone', JSON.stringify('Africa/Cairo'));
    addMessage(database, { id: 'before-cairo-midnight', receivedAt: '2026-11-25T21:59:59.999Z' });
    addMessage(database, { id: 'at-cairo-midnight', receivedAt: '2026-11-25T22:00:00.000Z' });
    const result = listResult(await callList(database, { view: 'today' }));
    expect(result.items.map(({ id }) => id)).toEqual(['at-cairo-midnight']);
  });

  it('returns an empty list when a supported folder has not been synced yet', async () => {
    const database = createDatabase();
    database.prepare("DELETE FROM folders WHERE well_known = 'inbox'").run();
    const defaultFolder = await callList(database, {});
    expect(defaultFolder.status).not.toHaveBeenCalled();
    expect(listResult(defaultFolder)).toMatchObject({ items: [], total: 0 });
    const archive = await callList(database, { folder: 'archive' });
    expect(archive.status).not.toHaveBeenCalled();
    expect(listResult(archive)).toMatchObject({ items: [], total: 0 });
  });

  it('matches dashboard waiting representative folder semantics and does not impose Inbox scope', async () => {
    const database = createDatabase();
    addMessage(database, {
      id: 'waiting-inbox-old',
      folder: 'inbox-id',
      conversationId: 'thread-sent',
      fromMe: 1,
      to: ['other@example.test'],
      effectiveAt: '2026-11-20T00:00:00Z',
    });
    addMessage(database, {
      id: 'waiting-sent-latest',
      folder: 'sent-id',
      conversationId: 'thread-sent',
      fromMe: 1,
      to: ['other@example.test'],
      effectiveAt: '2026-11-21T00:00:00Z',
    });
    addMessage(database, {
      id: 'waiting-archive',
      folder: 'archive-id',
      conversationId: 'thread-archive',
      fromMe: 1,
      to: ['other@example.test'],
      effectiveAt: '2026-11-22T00:00:00Z',
    });
    const sentGrid = listResult(
      await callList(database, { view: 'waiting', folder: 'Sent Items' }),
    );
    const archiveGrid = listResult(
      await callList(database, { view: 'waiting', folder: 'archive-id' }),
    );
    const dashboard = await getDashboardSummary(database, { now, userAddresses: [localUser] });
    expect(sentGrid.items.map(({ id }) => id)).toEqual(['waiting-sent-latest']);
    expect(archiveGrid.items.map(({ id }) => id)).toEqual(['waiting-archive']);
    expect(sentGrid.total).toBe(1);
    expect(archiveGrid.total).toBe(1);
    expect(dashboard.data.counts.waiting).toBe(2);
  });

  it('exposes verification only on waiting rows and distinguishes verified from failed verification', async () => {
    const database = createDatabase();
    addMessage(database, {
      id: 'local-waiting',
      folder: 'sent-id',
      conversationId: 'verified-thread',
      fromMe: 1,
      to: ['other@example.test'],
      effectiveAt: '2026-11-20T00:00:00Z',
    });
    const verified = await getWaitingResults(database, {
      now,
      userAddresses: [localUser],
      verifyConversation: async () => [
        {
          id: 'local-waiting',
          conversationId: 'verified-thread',
          from: { emailAddress: { address: localUser } },
          toRecipients: [{ emailAddress: { address: 'other@example.test' } }],
          sentDateTime: '2026-11-20T00:00:00Z',
          isDraft: false,
        },
      ],
    });
    const unverified = await getWaitingResults(database, {
      now,
      userAddresses: [localUser],
      verifyConversation: async () => {
        throw new Error('synthetic Graph failure');
      },
    });
    expect(verified.waiting).toHaveLength(1);
    expect(verified.waiting[0]?.verification).toBe('verified');
    expect(unverified.waiting).toHaveLength(1);
    expect(unverified.waiting[0]?.verification).toBe('unverified');
    const apiRows = listResult(
      await callList(
        database,
        { view: 'waiting', folder: 'sent-id' },
        async () =>
          ({
            getConversationMessages: async () => {
              throw new Error('synthetic Graph failure');
            },
          }) as never,
      ),
    ).items;
    expect(apiRows[0]?.verification).toBe('unverified');
    const verifiedRows = listResult(
      await callList(
        database,
        { view: 'waiting', folder: 'sent-id' },
        async () => ({
          getConversationMessages: async () => [
            {
              id: 'local-waiting',
              conversationId: 'verified-thread',
              from: { emailAddress: { address: localUser } },
              toRecipients: [{ emailAddress: { address: 'other@example.test' } }],
              sentDateTime: '2026-11-20T00:00:00Z',
              isDraft: false,
            },
          ],
        }) as never,
      ),
    ).items;
    expect(verifiedRows[0]?.verification).toBe('verified');
    const inboxRows = listResult(await callList(database, { view: 'inbox', folder: 'sent-id' })).items;
    expect(inboxRows[0]).not.toHaveProperty('verification');
  });

  it('returns local score breakdown on detail with live body, and never adds breakdown to list rows', async () => {
    const database = createDatabase();
    addMessage(database, {
      id: 'detail-row',
      score: 85,
      breakdown: JSON.stringify([{ factor: 'vip', points: 50 }]),
    });
    const list = listResult(await callList(database, {}));
    expect(list.items[0]).not.toHaveProperty('breakdown');
    const response = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const getMailApi = vi.fn(async () => ({
      getMessageBody: vi.fn().mockResolvedValue({ content: '<p>body</p>' }),
    }));
    await createMessageDetailController(database, getMailApi as never)(
      { params: { id: 'detail-row' } } as never,
      response as never,
    );
    expect(response.json).toHaveBeenCalledWith({
      data: expect.objectContaining({
        breakdown: [{ factor: 'vip', points: 50 }],
        bodyHtml: '<p>body</p>',
        tier: 'critical',
      }),
    });
  });
});

describe('waiting dismissal route', () => {
  it('handles success, stale message and unknown conversation locally', async () => {
    const database = createDatabase();
    addMessage(database, {
      id: 'latest',
      conversationId: 'thread',
      folder: 'sent-id',
      fromMe: 1,
      to: ['other@example.test'],
      effectiveAt: '2026-11-26T10:00:00Z',
    });
    const invoke = (conversationId: string, messageId: string) => {
      const response = { status: vi.fn().mockReturnThis(), json: vi.fn() };
      createWaitingDismissalController(database, () => now)(
        { params: { conversationId }, body: { messageId } } as never,
        response as never,
      );
      return response;
    };
    const success = invoke('thread', 'latest');
    expect(success.json).toHaveBeenCalledWith({
      data: expect.objectContaining({
        dismissed: true,
        conversationId: 'thread',
        lastMessageId: 'latest',
      }),
    });
    const stale = invoke('thread', 'stale');
    expect(stale.status).toHaveBeenCalledWith(409);
    expect(stale.json).toHaveBeenCalledWith({
      error: expect.objectContaining({ code: 'message_not_latest' }),
    });
    const unknown = invoke('unknown', 'latest');
    expect(unknown.status).toHaveBeenCalledWith(404);
    expect(unknown.json).toHaveBeenCalledWith({
      error: expect.objectContaining({ code: 'conversation_not_found' }),
    });
  });
});

describe('read-only conversation verification API', () => {
  function makeMailApi() {
    const account = { homeAccountId: 'home-id' };
    const msal = {
      getTokenCache: () => ({ getAccountByHomeId: vi.fn(async () => account) }),
      acquireTokenSilent: vi.fn(async () => ({ accessToken: 'access-token' })),
    } as unknown as PublicClientApplication;
    const api = createMailApi(msal, 'home-id');
    (api as unknown as { client: GraphClient }).client = new GraphClient(msal, 'home-id', {
      sleep: async () => undefined,
    });
    return api;
  }

  it('uses GET, selects verification fields, follows paging, and preserves InefficientFilter for P3 fallback', async () => {
    const urls: string[] = [];
    server.use(
      http.get(`${GRAPH}/me/messages`, ({ request: graphRequest }) => {
        urls.push(graphRequest.url);
        expect(graphRequest.method).toBe('GET');
        expect(new URL(graphRequest.url).searchParams.get('$select')).toContain('conversationId');
        expect(new URL(graphRequest.url).searchParams.get('$select')).toContain('toRecipients');
        return HttpResponse.json({
          value: [{ id: 'graph-message', conversationId: "thread'escaped", isDraft: false }],
          '@odata.nextLink': `${GRAPH}/next-page`,
        });
      }),
      http.get(`${GRAPH}/next-page`, ({ request: graphRequest }) => {
        urls.push(graphRequest.url);
        return HttpResponse.json({
          value: [{ id: 'graph-message-2', conversationId: "thread'escaped", isDraft: false }],
        });
      }),
    );
    await expect(makeMailApi().getConversationMessages("thread'escaped")).resolves.toHaveLength(2);
    expect(new URL(urls[0] ?? '').searchParams.get('$filter')).toBe(
      "conversationId eq 'thread''escaped'",
    );

    server.resetHandlers();
    server.use(
      http.get(`${GRAPH}/me/messages`, () =>
        HttpResponse.json(
          { error: { code: 'InefficientFilter', message: 'Use local cache' } },
          { status: 400 },
        ),
      ),
    );
    await expect(makeMailApi().getConversationMessages('thread')).rejects.toMatchObject({
      code: 'InefficientFilter',
    });
  });
});
