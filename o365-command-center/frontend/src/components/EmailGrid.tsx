import { useCallback, useMemo } from 'react';
import { AgGridReact } from '@ag-grid-community/react';
import { ModuleRegistry } from '@ag-grid-community/core';
import type { ColDef, GridReadyEvent, IDatasource, IGetRowsParams } from '@ag-grid-community/core';
import { InfiniteRowModelModule } from '@ag-grid-community/infinite-row-model';
import 'ag-grid-community/styles/ag-grid.css';
import 'ag-grid-community/styles/ag-theme-quartz.css';
import { apiService } from '../services/ApiService.js';
import type { MessageRow } from '../services/ApiService.js';

const PAGE_SIZE = 100;
ModuleRegistry.registerModules([InfiniteRowModelModule]);

type EmailGridProps = {
  view: string;
  query: string;
  onOpen: (message: MessageRow) => void;
  category?: string;
  minScore?: number;
  folder?: string;
  onDismissed?: () => void;
  onNotice?: (notice: string) => void;
};

export default function EmailGrid({
  view,
  query,
  onOpen,
  category,
  minScore,
  folder,
  onDismissed,
  onNotice,
}: EmailGridProps) {
  const columnDefs = useMemo<ColDef<MessageRow>[]>(
    () => [
      {
        field: 'score',
        headerName: 'Priority',
        minWidth: 115,
        tooltipValueGetter: ({ data }) =>
          data?.breakdown?.map(({ factor, points }) => `${factor}: ${points}`).join(' · ') ?? '',
        cellRenderer: ({ data }: { data?: MessageRow }) =>
          data ? (
            <span className={`priority-score ${data.tier ?? 'unscored'}`}>{data.score ?? '—'}</span>
          ) : (
            ''
          ),
      },
      { field: 'fromName', headerName: 'Sender', flex: 1, minWidth: 180 },
      { field: 'subject', headerName: 'Subject', flex: 2, minWidth: 240 },
      {
        field: 'receivedAt',
        headerName: 'Received',
        minWidth: 190,
        valueFormatter: ({ value }) => (value ? new Date(value).toLocaleString() : ''),
      },
      { field: 'importance', headerName: 'Importance', minWidth: 120 },
      {
        headerName: 'Category',
        minWidth: 140,
        sortable: false,
        valueGetter: ({ data }) => data?.categories.join(', ') ?? '',
      },
      {
        headerName: 'Attachment',
        minWidth: 100,
        sortable: false,
        valueGetter: ({ data }) => (data?.hasAttachments ? '📎' : ''),
      },
      {
        headerName: 'Flag',
        minWidth: 90,
        sortable: false,
        valueGetter: ({ data }) => (data?.flagStatus === 'flagged' ? 'Flagged' : ''),
      },
      {
        headerName: 'Open in Outlook',
        minWidth: 145,
        sortable: false,
        cellRenderer: ({ data }: { data?: MessageRow }) =>
          data?.webLink ? (
            <a
              href={data.webLink}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => event.stopPropagation()}
            >
              Open in Outlook
            </a>
          ) : (
            ''
          ),
      },
      ...(view === 'waiting'
        ? [
            {
              headerName: 'Verification',
              minWidth: 125,
              valueGetter: (params: { data?: MessageRow }) =>
                params.data?.verification === 'verified' ? 'Verified' : 'Unverified',
            },
            {
              headerName: 'Dismiss',
              minWidth: 115,
              sortable: false,
              cellRenderer: ({ data }: { data?: MessageRow }) =>
                data ? (
                  <button
                    type="button"
                    aria-label={`Dismiss ${data.subject || 'waiting conversation'}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      void apiService
                        .dismissWaiting(data.conversationId, data.id)
                        .then(() => {
                          onNotice?.('Waiting conversation dismissed.');
                          onDismissed?.();
                        })
                        .catch((error: unknown) => {
                          onNotice?.(
                            error instanceof Error
                              ? error.message
                              : 'Could not dismiss this waiting conversation.',
                          );
                          onDismissed?.();
                        });
                    }}
                  >
                    Dismiss
                  </button>
                ) : (
                  ''
                ),
            },
          ]
        : []),
    ],
    [onDismissed, onNotice, view],
  );

  const datasource = useMemo<IDatasource>(
    () => ({
      getRows: async (params: IGetRowsParams) => {
        const sort = params.sortModel[0];
        try {
          const result = await apiService.listMessages({
            offset: params.startRow,
            limit: PAGE_SIZE,
            view,
            q: query,
            ...(category ? { category } : {}),
            ...(minScore !== undefined ? { minScore } : {}),
            ...(folder ? { folder } : {}),
            ...(sort?.colId ? { sort: sort.colId } : {}),
            ...(sort?.sort ? { order: sort.sort } : {}),
          });
          params.successCallback(result.items, result.total);
          window.requestAnimationFrame(() => {
            const grid = document.querySelector('.email-grid');
            if (grid) grid.dispatchEvent(new Event('grid-rows-loaded'));
          });
        } catch {
          params.failCallback();
        }
      },
    }),
    [category, folder, minScore, query, view],
  );
  const onGridReady = useCallback(
    (event: GridReadyEvent<MessageRow>) => {
      event.api.setGridOption('datasource', datasource);
      event.api.sizeColumnsToFit?.();
      const grid = document.querySelector('.email-grid');
      grid?.addEventListener('grid-rows-loaded', () => {
        event.api.sizeColumnsToFit?.();
        event.api.redrawRows();
      });
    },
    [datasource],
  );

  return (
    <div className="email-grid ag-theme-quartz" aria-label="Inbox messages">
      <AgGridReact<MessageRow>
        columnDefs={columnDefs}
        rowModelType="infinite"
        defaultColDef={{
          sortable: true,
          resizable: true,
          tooltipComponentParams: { color: '#fff' },
        }}
        cacheBlockSize={PAGE_SIZE}
        maxBlocksInCache={5}
        onGridReady={onGridReady}
        onRowClicked={({ data }) => {
          if (data) onOpen(data);
        }}
        onRowDoubleClicked={({ data }) => {
          if (data) onOpen(data);
        }}
        overlayNoRowsTemplate="<span>No cached inbox messages</span>"
      />
    </div>
  );
}
