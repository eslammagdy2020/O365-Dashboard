import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AnalyticsGroup } from '../../services/ApiService.js';

export default function GroupsChart({ data }: { data: AnalyticsGroup[] }) {
  const unclassified = data.some(({ classification }) => classification === 'unclassified');
  if (!data.length)
    return (
      <p className="analytics-empty" role="status">
        No sender groups are available for this range.
      </p>
    );
  return (
    <>
      {unclassified ? (
        <p className="analytics-note" role="note">
          Internal versus external is unclassified because no mailbox-domain proxy is configured.
        </p>
      ) : null}
      <div
        className="analytics-chart"
        role="img"
        aria-label="Traffic by sender group and classification"
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="group" />
            <YAxis allowDecimals={false} />
            <Tooltip />
            <Bar dataKey="count" name="Messages" fill="#0b5cab" />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}
