/** @vitest-environment jsdom */
import React, { useEffect, useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

type GridRow = {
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
type Column = {
  field?: string;
  headerName?: string;
  valueGetter?: (params: { data?: GridRow }) => unknown;
  cellRenderer?: (params: { data?: GridRow }) => React.ReactNode;
};
type GridParams = {
  startRow: number;
  sortModel: Array<{ colId: string; sort: string }>;
  successCallback: (rows: GridRow[], total: number) => void;
  failCallback: () => void;
};
type GridProps = {
  columnDefs: Column[];
  onGridReady: (event: {
    api: {
      setGridOption: (key: string, value: unknown) => void;
      sizeColumnsToFit: () => void;
      redrawRows: () => void;
    };
  }) => void;
  onRowClicked: (event: { data?: GridRow }) => void;
};

vi.mock('@ag-grid-community/react', () => ({
  AgGridReact: (props: GridProps) => {
    const [rows, setRows] = useState<GridRow[]>([]);
    useEffect(() => {
      let datasource: { getRows: (params: GridParams) => void } | undefined;
      props.onGridReady({
        api: {
          setGridOption: (_key, value) => {
            datasource = value as typeof datasource;
          },
          sizeColumnsToFit: () => undefined,
          redrawRows: () => undefined,
        },
      });
      void datasource?.getRows({
        startRow: 0,
        sortModel: [],
        successCallback: (loaded) => setRows(loaded),
        failCallback: () => setRows([]),
      });
    }, []);
    return React.createElement(
      'div',
      { role: 'grid', 'aria-label': 'Mock message grid' },
      ...props.columnDefs.map((column, index) =>
        React.createElement(
          'span',
          { role: 'columnheader', key: `${column.headerName}-${index}` },
          column.headerName,
        ),
      ),
      ...rows.map((row) =>
        React.createElement(
          'div',
          { role: 'row', key: row.id, onClick: () => props.onRowClicked({ data: row }) },
          ...props.columnDefs.map((column, index) => {
            const content =
              column.cellRenderer?.({ data: row }) ??
              column.valueGetter?.({ data: row }) ??
              (column.field ? row[column.field as keyof GridRow] : '');
            return React.createElement(
              'span',
              { key: `${row.id}-${index}` },
              content as React.ReactNode,
            );
          }),
        ),
      ),
    );
  },
}));

import PriorityInbox from '../src/pages/PriorityInbox.js';

const syncStatus = {
  phase: 'idle',
  folder: null,
  counts: {},
  lastSuccessAt: '2026-11-26T12:00:00.000Z',
  lastError: null,
  nextRunAt: null,
  warnings: [],
};
const baseRow: GridRow = {
  id: 'synthetic-message',
  conversationId: 'synthetic-conversation',
  folderId: 'sent-id',
  subject: 'Synthetic subject',
  fromName: 'Synthetic Sender',
  fromAddress: 'sender@example.invalid',
  receivedAt: '2026-11-26T10:00:00Z',
  isRead: false,
  importance: 'normal',
  hasAttachments: false,
  flagStatus: 'notFlagged',
  categories: [],
  autoCategories: [],
  baseScore: 70,
  score: 70,
  tier: 'high',
  bodyPreview: 'preview',
  webLink: 'https://outlook.example.invalid/message',
};

function setupFetch(
  options: { verification?: 'verified' | 'unverified'; dismissStatus?: number } = {},
) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.startsWith('/api/sync/status'))
        return new Response(JSON.stringify({ data: syncStatus }), { status: 200 });
      if (url.startsWith('/api/folders'))
        return new Response(
          JSON.stringify({
            data: [{ id: 'sent-id', displayName: 'Sent Items', wellKnown: 'sentitems' }],
          }),
          { status: 200 },
        );
      if (url.startsWith('/api/conversations/'))
        return new Response('{}', { status: options.dismissStatus ?? 200 });
      if (url.startsWith('/api/messages')) {
        const row = options.verification
          ? { ...baseRow, verification: options.verification }
          : baseRow;
        return new Response(JSON.stringify({ items: [row], total: 1, offset: 0, limit: 100 }), {
          status: 200,
        });
      }
      return new Response('{}', { status: 200 });
    }),
  );
  return calls;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Priority Inbox', () => {
  it('sends toolbar view, category, score and search filters to the messages API', async () => {
    const calls = setupFetch();
    render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/priority'] },
        React.createElement(PriorityInbox),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Waiting for reply' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Category' }), {
      target: { value: 'Project' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Minimum score' }), {
      target: { value: '60' },
    });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search messages' }), {
      target: { value: 'budget review' },
    });
    await waitFor(() => {
      const listCall = calls.find(
        ({ url }) => url.startsWith('/api/messages?') && url.includes('q=budget'),
      );
      expect(listCall).toBeTruthy();
      const query = new URLSearchParams(listCall?.url.split('?')[1]);
      expect(query.get('view')).toBe('waiting');
      expect(query.get('category')).toBe('Project');
      expect(query.get('minScore')).toBe('60');
      expect(query.get('q')).toBe('budget review');
    });
  });

  it.each([
    ['verified', 'Verified'],
    ['unverified', 'Unverified'],
  ] as const)('shows the waiting verification state: %s', async (verification, label) => {
    setupFetch({ verification });
    render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/priority?view=waiting'] },
        React.createElement(PriorityInbox),
      ),
    );
    await waitFor(() => expect(screen.getByText(label)).toBeTruthy());
    expect(screen.getByText(/Waiting uses local history, which may be incomplete/)).toBeTruthy();
  });

  it.each([
    [200, 'Waiting conversation dismissed.'],
    [409, 'This conversation changed. The waiting list was refreshed.'],
    [404, 'This conversation is no longer available. The waiting list was refreshed.'],
  ])('handles local waiting dismissal status %i', async (dismissStatus, notice) => {
    const calls = setupFetch({ verification: 'unverified', dismissStatus });
    render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/priority?view=waiting'] },
        React.createElement(PriorityInbox),
      ),
    );
    const button = await screen.findByRole('button', { name: 'Dismiss Synthetic subject' });
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByText(notice)).toBeTruthy());
    const dismissal = calls.find(({ url }) => url.includes('/waiting-dismissal'));
    expect(dismissal?.init?.method).toBe('POST');
    expect(dismissal?.init?.body).toBe(JSON.stringify({ messageId: baseRow.id }));
  });

  it('does not expose mailbox action buttons in the regular inbox', async () => {
    setupFetch();
    render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/priority'] },
        React.createElement(PriorityInbox),
      ),
    );
    await screen.findByText('Synthetic subject');
    const labels = screen.getAllByRole('button').map((button) => button.textContent?.trim());
    expect(labels).not.toContain('Delete');
    expect(labels).not.toContain('Archive');
    expect(labels).not.toContain('Move');
    expect(labels).not.toContain('Flag');
    expect(labels).not.toContain('Mark read');
    expect(labels).not.toContain('Bulk actions');
    expect(screen.getByRole('link', { name: 'Open in Outlook' }).getAttribute('rel')).toContain(
      'noopener',
    );
  });
});
