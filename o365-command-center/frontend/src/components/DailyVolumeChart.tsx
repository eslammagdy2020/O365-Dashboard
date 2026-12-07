import {
  ResponsiveContainer,
  AreaChart,
  Area,
  CartesianGrid,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export default function DailyVolumeChart({
  data,
}: {
  data: Array<{ date: string; count: number }>;
}) {
  return (
    <div
      className="daily-volume-chart"
      role="img"
      aria-label="Daily email volume over the last 30 days"
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="date" tickFormatter={(date: string) => date.slice(5)} minTickGap={28} />
          <YAxis allowDecimals={false} />
          <Tooltip labelFormatter={(date) => String(date)} />
          <Area type="monotone" dataKey="count" name="Emails" stroke="#0b5cab" fill="#c9e2f8" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
