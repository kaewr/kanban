"use client";

import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

// Single-series bars: one colour (--chart-bar, validated in light and dark), no legend box,
// thin bars with a 4px rounded data end, hairline grid, tooltip on hover (dataviz spec).
const BAR = "var(--chart-bar)";
const GRID = "var(--chart-grid)";
const TICK = { fill: "var(--muted-foreground)", fontSize: 12 };

type TipProps = { active?: boolean; payload?: readonly { value?: unknown }[]; label?: unknown };

function ChartTooltip({ active, payload, label }: TipProps) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10">
      <p className="font-medium">{String(label)}</p>
      <p className="text-muted-foreground tabular-nums">เสร็จ {String(payload[0].value)} งาน</p>
    </div>
  );
}

export function MonthlyDoneChart({ data }: { data: { label: string; done: number }[] }) {
  return (
    <div className="h-64 w-full" role="img" aria-label="กราฟแท่งจำนวนงานที่เสร็จรายเดือน">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="label" tick={TICK} tickLine={false} axisLine={{ stroke: GRID }} interval="preserveStartEnd" minTickGap={8} />
          <YAxis allowDecimals={false} tick={TICK} tickLine={false} axisLine={false} width={40} />
          <Tooltip content={(props) => <ChartTooltip {...props} />} cursor={{ fill: "var(--muted)", opacity: 0.6 }} />
          <Bar dataKey="done" fill={BAR} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function CategoryDoneChart({ data }: { data: { name: string; done: number }[] }) {
  const height = Math.max(120, data.length * 40 + 24);
  return (
    <div className="w-full" style={{ height }} role="img" aria-label="กราฟแท่งจำนวนงานที่เสร็จแยกตามหมวดหมู่">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 32, bottom: 0, left: 0 }}>
          <CartesianGrid horizontal={false} stroke={GRID} />
          <XAxis type="number" allowDecimals={false} tick={TICK} tickLine={false} axisLine={false} />
          <YAxis type="category" dataKey="name" tick={TICK} tickLine={false} axisLine={false} width={110} />
          <Tooltip content={(props) => <ChartTooltip {...props} />} cursor={{ fill: "var(--muted)", opacity: 0.6 }} />
          <Bar
            dataKey="done"
            fill={BAR}
            radius={[0, 4, 4, 0]}
            maxBarSize={24}
            isAnimationActive={false}
            label={{ position: "right", fill: "var(--foreground)", fontSize: 12 }}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// FR-32: done / not-done per title preset. One hue in two steps (--chart-done / --chart-open,
// validated light and dark); 2px surface gap between segments; total labelled at the bar end.
const DONE = "var(--chart-done)";
const OPEN = "var(--chart-open)";
const GAP = "var(--card)";

type PresetDatum = { label: string; done: number; open: number; total: number };
type PresetTipProps = { active?: boolean; payload?: readonly { payload?: unknown }[] };

function PresetTooltip({ active, payload }: PresetTipProps) {
  const d = payload?.[0]?.payload as PresetDatum | undefined;
  if (!active || !d) return null;
  return (
    <div className="rounded-lg bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10">
      <p className="font-medium">{d.label}</p>
      <p className="text-muted-foreground tabular-nums">
        ทั้งหมด {d.total} งาน · เสร็จ {d.done} · ยังไม่เสร็จ {d.open}
      </p>
    </div>
  );
}

function LegendSwatch({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="size-2.5 rounded-sm" style={{ background: color }} aria-hidden />
      {label}
    </span>
  );
}

export function PresetChart({ data }: { data: PresetDatum[] }) {
  const height = Math.max(120, data.length * 32 + 24);
  const rows = data.map((d) => ({
    ...d,
    totalIfOpen: d.open > 0 ? d.total : null,
    totalIfAllDone: d.open > 0 ? null : d.total,
  }));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-4 text-xs text-muted-foreground" data-testid="preset-legend">
        <LegendSwatch color={DONE} label="เสร็จ" />
        <LegendSwatch color={OPEN} label="ยังไม่เสร็จ" />
      </div>
      <div className="w-full" style={{ height }} role="img" aria-label="กราฟแท่งจำนวนงานแยกตามหัวข้องาน เสร็จและยังไม่เสร็จ">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 36, bottom: 0, left: 0 }}>
            <CartesianGrid horizontal={false} stroke={GRID} />
            <XAxis type="number" allowDecimals={false} tick={TICK} tickLine={false} axisLine={false} />
            <YAxis type="category" dataKey="label" tick={TICK} tickLine={false} axisLine={false} width={170} />
            <Tooltip content={(props) => <PresetTooltip {...props} />} cursor={{ fill: "var(--muted)", opacity: 0.6 }} />
            <Bar dataKey="done" stackId="p" fill={DONE} stroke={GAP} strokeWidth={2} maxBarSize={22} isAnimationActive={false}>
              {/* The total sits at the end of the last visible segment. */}
              <LabelList dataKey="totalIfAllDone" position="right" fill="var(--foreground)" fontSize={12} />
            </Bar>
            <Bar
              dataKey="open"
              stackId="p"
              fill={OPEN}
              stroke={GAP}
              strokeWidth={2}
              radius={[0, 4, 4, 0]}
              maxBarSize={22}
              isAnimationActive={false}
            >
              <LabelList dataKey="totalIfOpen" position="right" fill="var(--foreground)" fontSize={12} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
