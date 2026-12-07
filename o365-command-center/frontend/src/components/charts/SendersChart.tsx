import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AnalyticsSender } from '../../services/ApiService.js';

export default function SendersChart({ data }: { data: AnalyticsSender[] }) {
  return (
    <div className="analytics-chart" role="img" aria-label="Top senders and unread messages">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ left: 20 }}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis type="number" allowDecimals={false} />
          <YAxis type="category" dataKey="sender" width={120} />
          <Tooltip />
          <Bar dataKey="count" name="Received" fill="#0b5cab" />
          <Bar dataKey="unreadCount" name="Unread" fill="#f0a202" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
