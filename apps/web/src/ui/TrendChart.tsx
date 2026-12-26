import type { Stats } from "@fixmyjilla/shared";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const day = (d: unknown) => new Date(`${String(d)}T00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

export default function TrendChart({ data }: { data: Stats["daily"] }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={data} margin={{ left: -24, right: 8, top: 4 }}>
        <CartesianGrid stroke="var(--line)" vertical={false} />
        <XAxis dataKey="day" tickFormatter={day} minTickGap={40} stroke="var(--muted)" fontSize={12} tickLine={false} />
        <YAxis allowDecimals={false} stroke="var(--muted)" fontSize={12} tickLine={false} axisLine={false} />
        <Tooltip labelFormatter={day} contentStyle={{ background: "var(--sheet)", border: "1px solid var(--line)", borderRadius: 6, color: "var(--ink)" }} />
        <Legend iconType="plainline" />
        <Line name="Reported" dataKey="reported" stroke="var(--ink)" strokeWidth={2} dot={false} isAnimationActive={false} />
        <Line name="Resolved" dataKey="resolved" stroke="var(--good)" strokeWidth={2} strokeDasharray="5 3" dot={false} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}
