import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import ActionQueue from '../components/ActionQueue.js';
import CachedDataBanner from '../components/CachedDataBanner.js';
import DailyVolumeChart from '../components/DailyVolumeChart.js';
import Navbar from '../components/Navbar.js';
import PriorityCard from '../components/PriorityCard.js';
import type { DashboardSummary, SyncStatus } from '../services/ApiService.js';
import { apiService } from '../services/ApiService.js';

const cards: Array<{ key: keyof DashboardSummary['counts']; label: string; view: string }> = [
  { key: 'unread', label: 'Unread', view: 'unread' },
  { key: 'priority', label: 'Priority', view: 'priority' },
  { key: 'flagged', label: 'Flagged', view: 'flagged' },
  { key: 'waiting', label: 'Waiting For Reply', view: 'waiting' },
  { key: 'vip', label: 'Manager/VIP unread', view: 'vip' },
  { key: 'unread48', label: 'Unread over 48h', view: 'unread48' },
  { key: 'attachments', label: 'With attachments', view: 'attachments' },
  { key: 'today', label: "Today's emails", view: 'today' },
];

export default function Home() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [summaryResult, syncResult] = await Promise.all([
          apiService.getDashboardSummary(),
          apiService.getSyncStatus(),
        ]);
        if (!active) return;
        setSummary(summaryResult.data);
        setStatus(syncResult.data);
        setUnavailable(false);
      } catch {
        if (active) {
          setUnavailable(true);
          setError('Dashboard data is unavailable. Try again when the local service is online.');
        }
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  return (
    <main className="mail-page">
      <Navbar />
      <section className="mail-content">
        <div className="mail-heading">
          <div>
            <p className="eyebrow">OVERVIEW</p>
            <h1>Home</h1>
          </div>
          <p className="read-only-note">Read-only local cache</p>
        </div>
        <CachedDataBanner status={status} unavailable={unavailable} />
        {status?.warnings.length ? (
          <aside className="cached-data-banner" role="alert">
            Sync warning. {status.warnings.join(' · ')}
          </aside>
        ) : null}
        <p className="last-synced-time" aria-live="polite">
          Last synced:{' '}
          {status?.lastSuccessAt ? new Date(status.lastSuccessAt).toLocaleString() : 'Never'}
        </p>
        {error ? (
          <p role="alert" className="error-snackbar">
            {error}
          </p>
        ) : null}
        {summary ? (
          <>
            <section className="metric-grid" aria-label="Mailbox metrics">
              {cards.map(({ key, label, view }) => (
                <Link className="metric-card" key={key} to={`/priority?view=${view}`}>
                  <span>{label}</span>
                  <strong>{summary.counts[key]}</strong>
                </Link>
              ))}
            </section>
            <div className="home-panels">
              <section className="panel">
                <div className="section-heading">
                  <h2>Action queue</h2>
                  <Link to="/priority?view=unread">View inbox</Link>
                </div>
                <ActionQueue items={summary.actionQueue} />
              </section>
              <section className="panel">
                <div className="section-heading">
                  <h2>Top priority</h2>
                  <Link to="/priority?view=priority">View all</Link>
                </div>
                <div className="priority-list">
                  {summary.topPriority.slice(0, 5).map((message) => (
                    <PriorityCard key={message.id} message={message} />
                  ))}
                </div>
              </section>
            </div>
            <section className="panel volume-panel">
              <div className="section-heading">
                <h2>Daily email volume</h2>
                <span>Last 30 days</span>
              </div>
              <DailyVolumeChart data={summary.dailyVolume} />
            </section>
          </>
        ) : (
          <div className="loading-skeleton" role="status" aria-label="Loading dashboard">
            Loading dashboard…
          </div>
        )}
      </section>
    </main>
  );
}
