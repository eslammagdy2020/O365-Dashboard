import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AnalyticsVolume } from '../../services/ApiService.js';

export default function VolumeChart({ data }: { data: AnalyticsVolume[] }) {
  return (
    <div className="analytics-chart" role="img" aria-label="Emails received by day">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="date" />
          <YAxis allowDecimals={false} />
          <Tooltip />
          <Area type="monotone" dataKey="count" name="Received" stroke="#0b5cab" fill="#c9e2f8" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
