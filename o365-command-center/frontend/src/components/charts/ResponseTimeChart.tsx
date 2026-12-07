import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AnalyticsResponseTime } from '../../services/ApiService.js';

export default function ResponseTimeChart({ data }: { data: AnalyticsResponseTime }) {
  const buckets = [
    { bucket: '<1 h', count: data.buckets.under1h },
    { bucket: '1–4 h', count: data.buckets.from1to4h },
    { bucket: '4–24 h', count: data.buckets.from4to24h },
    { bucket: '>24 h', count: data.buckets.over24h },
  ];
  return (
    <>
      <div
        className="analytics-chart"
        role="img"
        aria-label="Weekly response time median and 90th percentile"
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data.weekly}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="week" />
            <YAxis />
            <Tooltip />
            <Bar dataKey="medianHours" name="Median hours" fill="#0b5cab" />
            <Bar dataKey="p90Hours" name="90th percentile hours" fill="#8b5fbf" />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div
        className="analytics-chart analytics-chart-compact"
        role="img"
        aria-label="Response-time bucket counts"
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={buckets}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="bucket" />
            <YAxis allowDecimals={false} />
            <Tooltip />
            <Bar dataKey="count" name="Conversations" fill="#238636" />
          </BarChart>
        </ResponsiveContainer>
      </div>
      {data.coverage.note ? (
        <p className="analytics-note" role="note">
          {data.coverage.note}
        </p>
      ) : null}
    </>
  );
}
