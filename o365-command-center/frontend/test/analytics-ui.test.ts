/** @vitest-environment jsdom */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Analytics from '../src/pages/Analytics.js';

vi.mock('../src/components/Navbar.js', () => ({
  default: () => React.createElement('nav', null, 'Navigation'),
}));
vi.mock('recharts', () => {
  const Chart = ({ data, children }: { data?: unknown; children?: React.ReactNode }) =>
    React.createElement('div', null, data ? JSON.stringify(data) : null, children);
  const Leaf = () => null;
  return {
    ResponsiveContainer: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('div', null, children),
    AreaChart: Chart,
    BarChart: Chart,
    Area: Leaf,
    Bar: Leaf,
    CartesianGrid: Leaf,
    Tooltip: Leaf,
    XAxis: Leaf,
    YAxis: Leaf,
  };
});

const datasets: Record<string, unknown> = {
  volume: [{ date: '2026-11-28', count: 8 }],
  senders: [{ sender: 'Synthetic sender', count: 3, unreadCount: 1 }],
  'response-time': {
    weekly: [{ week: '2026-11-23', count: 2, medianHours: 1, p90Hours: 3 }],
    buckets: { under1h: 1, from1to4h: 1, from4to24h: 0, over24h: 0 },
    coverage: { isPartial: false, availableFrom: null, note: null },
    unit: 'calendar-hours',
  },
  categories: [{ category: 'Project', manual: 2, automatic: 1 }],
  'priority-trend': [{ date: '2026-11-28', critical: 1, high: 2, medium: 3, low: 4 }],
  groups: [{ group: 'Manager (internal)', classification: 'internal', count: 2, unreadCount: 1 }],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Analytics page', () => {
  it('renders all six chart families from API responses and states current-score semantics', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const chart = String(input).split('/api/analytics/')[1]?.split('?')[0] ?? '';
      return new Response(
        JSON.stringify({
          data: datasets[chart],
          range: { from: '2026-11-01', to: '2026-11-29', timezone: 'Africa/Cairo' },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    render(React.createElement(MemoryRouter, null, React.createElement(Analytics)));

    expect(await screen.findByRole('img', { name: 'Emails received by day' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Top senders and unread messages' })).toBeTruthy();
    expect(
      screen.getByRole('img', { name: 'Weekly response time median and 90th percentile' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('img', { name: 'Manual and automatic category distribution' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('img', { name: 'Daily priority trend by current score tier' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('img', { name: 'Traffic by sender group and classification' }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Priority trend reflects current scores grouped by received date; it is not historical scoring\./,
      ),
    ).toBeTruthy();
    expect(document.body.textContent).toContain('Synthetic sender');
    expect(document.body.textContent).toContain('Manager (internal)');
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('uses date-picker values in all API range queries', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const chart = String(input).split('/api/analytics/')[1]?.split('?')[0] ?? '';
      return new Response(
        JSON.stringify({
          data: datasets[chart],
          range: { from: '2026-11-01', to: '2026-11-29', timezone: 'Africa/Cairo' },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    render(React.createElement(MemoryRouter, null, React.createElement(Analytics)));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(6));
    fireEvent.change(screen.getByLabelText('From date'), {
      target: { value: '2026-11-10' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply range' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(12));
    expect(
      fetchMock.mock.calls.slice(6).every(([input]) => String(input).includes('from=2026-11-10')),
    ).toBe(true);
    expect(fetchMock.mock.calls.slice(6).every(([input]) => String(input).includes('to='))).toBe(
      true,
    );
  });

  it('shows the unclassified sender coverage state when mailbox-domain metadata is absent', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const chart = String(input).split('/api/analytics/')[1]?.split('?')[0] ?? '';
      const data =
        chart === 'groups'
          ? [
              {
                group: 'synthetic.invalid (unclassified)',
                classification: 'unclassified',
                count: 1,
                unreadCount: 0,
              },
            ]
          : datasets[chart];
      return new Response(
        JSON.stringify({
          data,
          range: { from: '2026-11-01', to: '2026-11-29', timezone: 'Africa/Cairo' },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    render(React.createElement(MemoryRouter, null, React.createElement(Analytics)));
    expect(await screen.findByRole('note')).toBeTruthy();
    expect(
      screen.getByText(
        /Internal versus external is unclassified because no mailbox-domain proxy is configured\./,
      ),
    ).toBeTruthy();
  });
});
