/** @vitest-environment jsdom */
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Home from '../src/pages/Home.js';
import PriorityInbox from '../src/pages/PriorityInbox.js';

vi.mock('recharts', () => {
  const Placeholder = () => React.createElement('div');
  return {
    ResponsiveContainer: Placeholder,
    AreaChart: Placeholder,
    Area: Placeholder,
    CartesianGrid: Placeholder,
    Tooltip: Placeholder,
    XAxis: Placeholder,
    YAxis: Placeholder,
  };
});

vi.mock('@ag-grid-community/react', () => ({
  AgGridReact: () => React.createElement('div', { role: 'grid', 'aria-label': 'Message grid' }),
}));

const summary = {
  counts: {
    unread: 2,
    priority: 2,
    flagged: 1,
    waiting: 2,
    vip: 1,
    unread48: 2,
    attachments: 1,
    today: 3,
  },
  actionQueue: [],
  topPriority: [],
  dailyVolume: [{ date: '2026-11-28', count: 3 }],
};
const syncStatus = {
  phase: 'idle',
  folder: null,
  counts: { cached: 8 },
  lastSuccessAt: '2026-11-28T11:55:00.000Z',
  lastError: null,
  nextRunAt: null,
  warnings: [],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Phase 3 dashboard and grid acceptance', () => {
  it('renders all eight dashboard counts as links to their corresponding grid views', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const body = url.includes('/dashboard/summary') ? { data: summary } : { data: syncStatus };
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
    render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/'] },
        React.createElement(
          Routes,
          null,
          React.createElement(Route, { path: '/', element: React.createElement(Home) }),
          React.createElement(Route, {
            path: '/priority',
            element: React.createElement(PriorityInbox),
          }),
        ),
      ),
    );

    const cards = [
      ['Unread', 2, 'unread'],
      ['Priority', 2, 'priority'],
      ['Flagged', 1, 'flagged'],
      ['Waiting For Reply', 2, 'waiting'],
      ['Manager/VIP unread', 1, 'vip'],
      ['Unread over 48h', 2, 'unread48'],
      ['With attachments', 1, 'attachments'],
      ["Today's emails", 3, 'today'],
    ] as const;
    await waitFor(() => expect(screen.getByRole('link', { name: /Unread\s+2/ })).toBeTruthy());
    for (const [label, count, view] of cards) {
      const card = screen.getByRole('link', { name: new RegExp(`${label}\\s+${count}`) });
      expect(card.textContent).toContain(String(count));
      expect(card.getAttribute('href')).toBe(`/priority?view=${view}`);
    }
  });

  it('retains the expected view in the grid and shows freshness in both dashboard and grid', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        let body: unknown = { data: syncStatus };
        if (url.includes('/dashboard/summary')) body = { data: summary };
        if (url.includes('/folders')) {
          body = {
            data: [{ id: 'inbox-id', displayName: 'Inbox', wellKnown: 'inbox' }],
          };
        }
        if (url.includes('/messages?')) {
          const search = new URL(url, window.location.origin).searchParams;
          expect(search.get('view')).toBe('waiting');
          body = { items: [], total: 2, offset: 0, limit: 100 };
        }
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
    render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/priority?view=waiting'] },
        React.createElement(PriorityInbox),
      ),
    );
    expect(await screen.findByRole('grid', { name: 'Message grid' })).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/Last synced:/)).toBeTruthy());
    expect(
      screen.getByRole('button', { name: 'Waiting for reply' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(screen.getByText(/Waiting uses local history, which may be incomplete/)).toBeTruthy();
    expect(screen.getByText(/Last synced:/).textContent).not.toContain('Never');
  });

  it('presents stale-data and never-synced state when the local API is unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    render(React.createElement(MemoryRouter, null, React.createElement(PriorityInbox)));
    await waitFor(() => expect(screen.getByText(/Cached data, not current/)).toBeTruthy());
    expect(screen.getByText(/Last synced: Never/)).toBeTruthy();
  });
});
