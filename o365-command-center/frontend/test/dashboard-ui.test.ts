/** @vitest-environment jsdom */
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Home from '../src/pages/Home.js';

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

const summary = {
  counts: {
    unread: 11,
    priority: 12,
    flagged: 13,
    waiting: 14,
    vip: 15,
    unread48: 16,
    attachments: 17,
    today: 18,
  },
  actionQueue: [],
  topPriority: [],
  dailyVolume: [{ date: '2026-11-26', count: 4 }],
};
const status = {
  phase: 'idle',
  folder: null,
  counts: { cached: 25 },
  lastSuccessAt: '2026-11-26T12:00:00.000Z',
  lastError: null,
  nextRunAt: null,
  warnings: [],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Home dashboard', () => {
  it('shows all eight counts as links to their matching views', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        return new Response(
          JSON.stringify(url.includes('/dashboard/summary') ? { data: summary } : { data: status }),
          { status: 200 },
        );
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
            element: React.createElement('div', null, 'Priority view'),
          }),
        ),
      ),
    );

    const expectations = [
      ['Unread', 11, 'unread'],
      ['Priority', 12, 'priority'],
      ['Flagged', 13, 'flagged'],
      ['Waiting For Reply', 14, 'waiting'],
      ['Manager/VIP unread', 15, 'vip'],
      ['Unread over 48h', 16, 'unread48'],
      ['With attachments', 17, 'attachments'],
      ["Today's emails", 18, 'today'],
    ];
    await waitFor(() => expect(screen.getByRole('link', { name: /Unread\s+11/ })).toBeTruthy());
    for (const [label, count, view] of expectations) {
      const card = screen.getByRole('link', { name: new RegExp(`${label}\\s+${count}`) });
      expect(card.getAttribute('href')).toBe(`/priority?view=${view}`);
      expect(card.textContent).toContain(String(count));
    }
    expect(screen.getByRole('heading', { name: 'Action queue' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Top priority' })).toBeTruthy();
    expect(
      screen.getByRole('img', { name: 'Daily email volume over the last 30 days' }),
    ).toBeTruthy();
  });

  it('marks unavailable cached dashboard data as not current', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    render(React.createElement(MemoryRouter, null, React.createElement(Home)));
    await waitFor(() => expect(screen.getByText(/Cached data, not current/)).toBeTruthy());
    expect(screen.getByText(/Last synced: Never/)).toBeTruthy();
  });
});
