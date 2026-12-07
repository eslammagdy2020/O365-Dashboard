import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AnalyticsCategory } from '../../services/ApiService.js';

export default function CategoriesChart({ data }: { data: AnalyticsCategory[] }) {
  return (
    <div
      className="analytics-chart"
      role="img"
      aria-label="Manual and automatic category distribution"
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="category" />
          <YAxis allowDecimals={false} />
          <Tooltip />
          <Bar dataKey="manual" name="Manual" fill="#0b5cab" />
          <Bar dataKey="automatic" name="Automatic" fill="#8b5fbf" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
