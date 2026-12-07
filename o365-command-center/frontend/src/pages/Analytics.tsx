import { useEffect, useState } from 'react';
import CategoriesChart from '../components/charts/CategoriesChart.js';
import GroupsChart from '../components/charts/GroupsChart.js';
import PriorityTrendChart from '../components/charts/PriorityTrendChart.js';
import ResponseTimeChart from '../components/charts/ResponseTimeChart.js';
import SendersChart from '../components/charts/SendersChart.js';
import VolumeChart from '../components/charts/VolumeChart.js';
import Navbar from '../components/Navbar.js';
import type {
  AnalyticsCategory,
  AnalyticsData,
  AnalyticsGroup,
  AnalyticsPriority,
  AnalyticsResponseTime,
  AnalyticsSender,
  AnalyticsVolume,
} from '../services/ApiService.js';
import { apiService } from '../services/ApiService.js';

type AnalyticsResults = {
  volume: AnalyticsVolume[];
  senders: AnalyticsSender[];
  'response-time': AnalyticsResponseTime;
  categories: AnalyticsCategory[];
  'priority-trend': AnalyticsPriority[];
  groups: AnalyticsGroup[];
};

function todayInCairo(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const fields = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

function defaultRange() {
  const to = todayInCairo();
  const [year = 1970, month = 1, day = 1] = to.split('-').map(Number);
  const from = new Date(Date.UTC(year, month - 1, day - 29)).toISOString().slice(0, 10);
  return { from, to };
}

export default function Analytics() {
  const initialRange = defaultRange();
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [appliedRange, setAppliedRange] = useState(initialRange);
  const [results, setResults] = useState<AnalyticsResults | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const charts = [
      'volume',
      'senders',
      'response-time',
      'categories',
      'priority-trend',
      'groups',
    ] as const;
    void Promise.all(charts.map((chart) => apiService.getAnalytics<unknown>(chart, appliedRange)))
      .then((responses) => {
        if (!active) return;
        const [volume, senders, responseTime, categories, priorityTrend, groups] = responses as [
          AnalyticsData<AnalyticsVolume[]>,
          AnalyticsData<AnalyticsSender[]>,
          AnalyticsData<AnalyticsResponseTime>,
          AnalyticsData<AnalyticsCategory[]>,
          AnalyticsData<AnalyticsPriority[]>,
          AnalyticsData<AnalyticsGroup[]>,
        ];
        setResults({
          volume: volume.data,
          senders: senders.data,
          'response-time': responseTime.data,
          categories: categories.data,
          'priority-trend': priorityTrend.data,
          groups: groups.data,
        });
      })
      .catch(() => {
        if (active)
          setError('Analytics data is unavailable. Try again when the local service is online.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [appliedRange.from, appliedRange.to]);

  const validRange = from <= to;
  return (
    <main className="mail-page">
      <Navbar />
      <section className="mail-content">
        <div className="mail-heading">
          <div>
            <p className="eyebrow">LOCAL MAILBOX TRENDS</p>
            <h1>Analytics</h1>
          </div>
          <p className="read-only-note">Read-only local cache</p>
        </div>
        <div className="analytics-range" aria-label="Analytics date range">
          <label>
            From{' '}
            <input
              aria-label="From date"
              type="date"
              value={from}
              max={to}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <button type="button" onClick={() => setAppliedRange({ from, to })} disabled={from > to}>
            Apply range
          </button>
          <label>
            To{' '}
            <input
              aria-label="To date"
              type="date"
              value={to}
              min={from}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>
        </div>
        {!validRange ? (
          <p className="error-snackbar" role="alert">
            Start date must be on or before end date.
          </p>
        ) : null}
        {error ? (
          <p className="error-snackbar" role="alert">
            {error}
          </p>
        ) : null}
        <p className="analytics-note">
          Priority trend reflects current scores grouped by received date; it is not historical
          scoring.
        </p>
        {loading ? (
          <div className="loading-skeleton" role="status" aria-label="Loading analytics">
            Loading analytics…
          </div>
        ) : null}
        {!loading && results ? (
          <div className="analytics-grid">
            <section className="panel">
              <h2>Emails received by day</h2>
              <VolumeChart data={results.volume} />
            </section>
            <section className="panel">
              <h2>Top senders</h2>
              <SendersChart data={results.senders} />
            </section>
            <section className="panel">
              <h2>Response time</h2>
              <ResponseTimeChart data={results['response-time']} />
            </section>
            <section className="panel">
              <h2>Category distribution</h2>
              <CategoriesChart data={results.categories} />
            </section>
            <section className="panel">
              <h2>Priority trend</h2>
              <PriorityTrendChart data={results['priority-trend']} />
            </section>
            <section className="panel">
              <h2>Traffic by sender group</h2>
              <GroupsChart data={results.groups} />
            </section>
          </div>
        ) : null}
      </section>
    </main>
  );
}
