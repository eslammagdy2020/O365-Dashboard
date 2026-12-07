import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import EmailGrid from '../components/EmailGrid.js';
import MessageDetailDrawer from '../components/MessageDetailDrawer.js';
import Navbar from '../components/Navbar.js';
import CachedDataBanner from '../components/CachedDataBanner.js';
import { apiService } from '../services/ApiService.js';
import type { MailFolder, MessageRow, SyncStatus } from '../services/ApiService.js';

const views = [
  ['inbox', 'Inbox'],
  ['unread', 'Unread'],
  ['priority', 'Priority'],
  ['flagged', 'Flagged'],
  ['waiting', 'Waiting for reply'],
  ['vip', 'Manager/VIP'],
  ['unread48', 'Unread over 48h'],
  ['attachments', 'Attachments'],
  ['today', 'Today'],
  ['awaiting-me', 'Awaiting my reply'],
];

export default function PriorityInbox() {
  const [params, setParams] = useSearchParams();
  const view = params.get('view') ?? 'inbox';
  const [category, setCategory] = useState('');
  const [folder, setFolder] = useState('');
  const [minScore, setMinScore] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [message, setMessage] = useState<MessageRow | null>(null);
  const [folders, setFolders] = useState<MailFolder[]>([]);
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [folderResult, syncResult] = await Promise.all([
          apiService.getFolders(),
          apiService.getSyncStatus(),
        ]);
        if (active) {
          setFolders(folderResult.data);
          setStatus(syncResult.data);
          setUnavailable(false);
        }
      } catch {
        if (active) setUnavailable(true);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)
        return;
      if (event.key !== 'j' && event.key !== 'k') return;
      const rows = Array.from(document.querySelectorAll<HTMLElement>('.ag-row[row-index]'));
      if (!rows.length) return;
      const selected = rows.findIndex((row) => row.classList.contains('ag-row-focus'));
      const next = Math.max(0, Math.min(rows.length - 1, selected + (event.key === 'j' ? 1 : -1)));
      rows[next]?.click();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  };

  return (
    <main className="mail-page">
      <Navbar />
      <section className="mail-content">
        <div className="mail-heading">
          <div>
            <p className="eyebrow">READ-ONLY MAIL</p>
            <h1>Priority Inbox</h1>
          </div>
          <p className="read-only-note">Open messages in Outlook to take action</p>
        </div>
        <CachedDataBanner status={status} unavailable={unavailable} />
        <p className="last-synced-time" aria-live="polite">
          Last synced:{' '}
          {status?.lastSuccessAt ? new Date(status.lastSuccessAt).toLocaleString() : 'Never'}
        </p>
        {status?.warnings.length ? (
          <aside className="cached-data-banner" role="alert">
            Sync warning. {status.warnings.join(' · ')}
          </aside>
        ) : null}
        {notice ? (
          <p role="status" className="error-snackbar">
            {notice}
          </p>
        ) : null}
        <div className="view-chips" role="group" aria-label="Message views">
          {views.map(([value, label]) => (
            <button
              type="button"
              className={view === value ? 'view-chip active' : 'view-chip'}
              key={value}
              aria-pressed={view === value}
              onClick={() => setFilter('view', value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="mail-toolbar" aria-label="Message filters">
          <label>
            Category{' '}
            <input
              aria-label="Category"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              placeholder="Any category"
            />
          </label>
          <label>
            Folder{' '}
            <select
              aria-label="Folder"
              value={folder}
              onChange={(event) => setFolder(event.target.value)}
            >
              <option value="">Default folder</option>
              {folders.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.displayName ?? item.wellKnown ?? 'Folder'}
                </option>
              ))}
            </select>
          </label>
          <label>
            Minimum score{' '}
            <select
              aria-label="Minimum score"
              value={minScore}
              onChange={(event) => setMinScore(event.target.value)}
            >
              <option value="">Any score</option>
              <option value="30">30+</option>
              <option value="60">60+</option>
              <option value="80">80+</option>
            </select>
          </label>
          <label>
            Search messages{' '}
            <input
              type="search"
              aria-label="Search messages"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={'Words or "phrase"'}
            />
          </label>
        </div>
        {view === 'waiting' ? (
          <aside className="waiting-help">
            Waiting uses local history, which may be incomplete. Unsynced folders can affect
            verification and results.
          </aside>
        ) : null}
        <EmailGrid
          key={`${refreshKey}:${view}:${query}:${category}:${minScore}:${folder}`}
          view={view}
          query={query}
          category={category || undefined}
          minScore={minScore ? Number(minScore) : undefined}
          folder={folder || undefined}
          onOpen={setMessage}
          onDismissed={() => setRefreshKey((value) => value + 1)}
          onNotice={setNotice}
        />
      </section>
      <MessageDetailDrawer message={message} onClose={() => setMessage(null)} />
    </main>
  );
}
