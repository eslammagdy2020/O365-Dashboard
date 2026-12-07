import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AnalyticsPriority } from '../../services/ApiService.js';

export default function PriorityTrendChart({ data }: { data: AnalyticsPriority[] }) {
  return (
    <div
      className="analytics-chart"
      role="img"
      aria-label="Daily priority trend by current score tier"
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="date" />
          <YAxis allowDecimals={false} />
          <Tooltip />
          <Bar dataKey="critical" stackId="tier" fill="#b42318" />
          <Bar dataKey="high" stackId="tier" fill="#d97706" />
          <Bar dataKey="medium" stackId="tier" fill="#0b5cab" />
          <Bar dataKey="low" stackId="tier" fill="#238636" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
