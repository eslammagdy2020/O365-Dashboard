/** @vitest-environment jsdom */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App.js';
import Settings from '../src/pages/Settings.js';

vi.mock('../src/components/Navbar.js', () => ({
  default: () => React.createElement('nav', null, 'Navigation'),
}));

const rule = {
  id: 91,
  name: 'Synthetic review',
  enabled: true,
  conditions: [{ type: 'textContains', keywords: ['urgent'] }],
  actions: [{ type: 'addCategory', category: 'Urgent' }],
};
const scoring = {
  weights: {
    importanceHigh: 30,
    importanceLow: -10,
    unread: 10,
    attachments: 10,
    vip: 50,
    urgencySubject: 20,
    urgencyPreview: 10,
    approvalSubject: 25,
    approvalPreview: 12,
    flagged: 15,
    unreadOver48Hours: 15,
    directlyToMe: 10,
    onlyCc: -5,
    inferenceOther: -15,
  },
  keywords: { urgency: ['urgent'], approval: ['approve'] },
};
const settings = {
  syncWindowDays: 90,
  syncIntervalSeconds: 60,
  folders: ['inbox', 'archive'],
  timezone: 'Africa/Cairo',
  businessHours: { start: '09:00', end: '17:00' },
};
const payloads: Record<string, unknown> = {
  '/api/vip': {
    data: [
      {
        pattern: 'vip@example.test',
        kind: 'address',
        label: 'Synthetic VIP',
        group_name: 'Manager',
      },
    ],
  },
  '/api/rules': { data: [rule] },
  '/api/settings/scoring': { data: scoring },
  '/api/settings': { data: settings },
};
function setupFetch() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/api/rules/preview'))
      return new Response(
        JSON.stringify({
          data: {
            matchCounts: { '91': 3 },
            sample: [{ messageId: 'sample-local', matchedRuleIds: [91], categories: ['Urgent'] }],
          },
        }),
        { status: 200 },
      );
    if (
      method === 'PUT' &&
      url === '/api/settings' &&
      JSON.parse(String(init?.body)).timezone === 'Invalid/Zone'
    )
      return new Response(
        JSON.stringify({
          error: { code: 'validation_error', message: 'Settings values are invalid' },
        }),
        { status: 400 },
      );
    if (method === 'POST' && url === '/api/vip')
      return new Response(
        JSON.stringify({
          data: [
            ...(payloads['/api/vip'] as { data: unknown[] }).data,
            JSON.parse(String(init?.body)),
          ],
        }),
        { status: 201 },
      );
    if (method === 'GET') return new Response(JSON.stringify(payloads[url]), { status: 200 });
    return new Response(JSON.stringify({ data: JSON.parse(String(init?.body ?? '{}')) }), {
      status: 200,
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});

describe('Settings editors', () => {
  it('renders current values and saves VIP, rules, scoring, and sync settings through the API', async () => {
    const fetchMock = setupFetch();
    render(React.createElement(Settings));
    expect(await screen.findByText('vip@example.test')).toBeTruthy();
    expect(screen.getByDisplayValue('Synthetic review')).toBeTruthy();
    expect(screen.getByLabelText('Scoring weight unread')).toHaveProperty('value', '10');
    expect(screen.getByLabelText('Timezone')).toHaveProperty('value', 'Africa/Cairo');

    fireEvent.change(screen.getByLabelText('VIP pattern'), {
      target: { value: 'new@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add VIP' }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => String(url) === '/api/vip' && init?.method === 'POST',
        ),
      ).toBe(true),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save all rules' }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url) === '/api/rules' &&
            init?.method === 'PUT' &&
            JSON.parse(String(init.body))[0]?.id === 91,
        ),
      ).toBe(true),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save scoring' }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => String(url) === '/api/settings/scoring' && init?.method === 'PUT',
        ),
      ).toBe(true),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save sync settings' }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => String(url) === '/api/settings' && init?.method === 'PUT',
        ),
      ).toBe(true),
    );
  });

  it('surfaces local validation errors and friendly server validation rejections', async () => {
    setupFetch();
    render(React.createElement(Settings));
    await screen.findByText('vip@example.test');
    fireEvent.change(screen.getByLabelText('VIP pattern'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add VIP' }));
    expect(await screen.findByText('Pattern must contain 1–320 characters.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Timezone'), { target: { value: 'Invalid/Zone' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save sync settings' }));
    expect(
      await screen.findByText(
        'Settings were rejected. Check timezone, sync values, and business hours.',
      ),
    ).toBeTruthy();
  });

  it('previews counts and a bounded sample without persisting rule drafts', async () => {
    const fetchMock = setupFetch();
    render(React.createElement(Settings));
    await screen.findByDisplayValue('Synthetic review');
    fireEvent.change(screen.getByLabelText('Rule 1 name'), { target: { value: 'Preview only' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview drafts' }));
    expect(await screen.findByText(/Rule 91: 3/)).toBeTruthy();
    expect(screen.getByText(/sample-local: Urgent/)).toBeTruthy();
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => String(url).endsWith('/api/rules/preview') && init?.method === 'POST',
        ),
      ).toBe(true),
    );
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) => String(url) === '/api/rules' && init?.method === 'PUT',
      ),
    ).toBe(false);
  });

  it('reaches the Settings page at /settings', async () => {
    setupFetch();
    window.history.replaceState({}, '', '/settings');
    render(React.createElement(App));
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy();
    expect(screen.getByText('VIPs and groups')).toBeTruthy();
  });
});
