'use client';

import * as React from 'react';
import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { chartTimeLabel, formatBps, type TimePrefs } from '@/lib/format';
import type { TrafficPoint } from '@/lib/types';
import { useTimePrefs, useSpeedUnit } from '@/lib/hooks';
import { useSettings } from '@/lib/store';

interface TooltipPayloadItem {
  name?: string;
  value?: number | string;
  color?: string;
  dataKey?: string | number;
}

function ChartTooltipContent({
  active,
  payload,
  label,
  unit,
  prefs,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string | number;
  unit: 'bits' | 'bytes';
  prefs: TimePrefs;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-[var(--radius)] border border-border bg-elevated px-2.5 py-1.5 text-[11px] shadow-md">
      <div className="mb-1 font-technical text-subtle">{label ? new Date(String(label)).toLocaleString() : ''}</div>
      {payload.map((p) => (
        <div key={String(p.dataKey ?? p.name)} className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span className="inline-block size-1.5 rounded-full" style={{ background: p.color }} />
            {p.name}
          </span>
          <span className="font-technical text-foreground">{formatBps(Number(p.value), unit, 2)}</span>
        </div>
      ))}
      <div className="mt-1 text-[10px] text-subtle">Time shown in {prefs.timezone === 'local' || !prefs.timezone ? 'local time' : prefs.timezone}</div>
    </div>
  );
}

/** Two-series throughput chart (download / upload). Fits its container. */
export function TrafficChart({
  points,
  range = '15m',
  height = '100%',
  showLegend = true,
  className,
}: {
  points: TrafficPoint[];
  range?: string;
  height?: number | string;
  showLegend?: boolean;
  className?: string;
}) {
  const prefs = useTimePrefs();
  const unit = useSpeedUnit();
  const chartStyle = useSettings()?.chartStyle ?? 'area';
  const [hidden, setHidden] = React.useState<Record<string, boolean>>({});
  const data = React.useMemo(
    () => points.map((p) => ({ ts: p.ts, rx: Math.round(p.rxBps), tx: Math.round(p.txBps) })),
    [points],
  );

  if (data.length === 0) {
    return (
      <div className={className} style={{ height }}>
        <div className="flex h-full items-center justify-center text-[11px] text-subtle">No samples in this range yet.</div>
      </div>
    );
  }

  return (
    <div className={className} style={{ height }}>
      {showLegend ? (
        <div className="mb-1 flex items-center gap-3 text-[10px]">
          <button type="button" onClick={() => setHidden((h) => ({ ...h, rx: !h.rx }))} className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground" aria-pressed={!hidden.rx}>
            <span className="inline-block h-1.5 w-3 rounded-full" style={{ background: 'var(--chart-download)', opacity: hidden.rx ? 0.3 : 1 }} />
            Download (in)
          </button>
          <button type="button" onClick={() => setHidden((h) => ({ ...h, tx: !h.tx }))} className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground" aria-pressed={!hidden.tx}>
            <span className="inline-block h-1.5 w-3 rounded-full" style={{ background: 'var(--chart-upload)', opacity: hidden.tx ? 0.3 : 1 }} />
            Upload (out)
          </button>
          <span className="ml-auto text-subtle">Measured on this computer</span>
        </div>
      ) : null}
      <div style={{ height: showLegend ? 'calc(100% - 18px)' : '100%' }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 4, right: 6, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="hnRxFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--chart-download)" stopOpacity={0.28} />
                <stop offset="100%" stopColor="var(--chart-download)" stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id="hnTxFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--chart-upload)" stopOpacity={0.22} />
                <stop offset="100%" stopColor="var(--chart-upload)" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="2 3" vertical={false} />
            <XAxis
              dataKey="ts"
              minTickGap={48}
              tick={{ fill: 'var(--subtle-foreground)', fontSize: 10, fontFamily: 'var(--font-mono)' }}
              axisLine={{ stroke: 'var(--chart-grid)' }}
              tickLine={false}
              tickFormatter={(v: string) => chartTimeLabel(v, range, prefs)}
            />
            <YAxis
              width={62}
              tick={{ fill: 'var(--subtle-foreground)', fontSize: 10, fontFamily: 'var(--font-mono)' }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v: number) => formatBps(v, unit, 0)}
            />
            <Tooltip content={<ChartTooltipContent unit={unit} prefs={prefs} />} cursor={{ stroke: 'var(--border)', strokeDasharray: '2 2' }} isAnimationActive={false} />
            <Area type="monotone" dataKey="rx" name="Download" stroke="var(--chart-download)" strokeWidth={1.6} fill={chartStyle === 'line' ? 'transparent' : 'url(#hnRxFill)'} dot={false} activeDot={{ r: 2.5 }} isAnimationActive={false} hide={hidden.rx} />
            <Area type="monotone" dataKey="tx" name="Upload" stroke="var(--chart-upload)" strokeWidth={1.4} fill={chartStyle === 'line' ? 'transparent' : 'url(#hnTxFill)'} dot={false} activeDot={{ r: 2.5 }} isAnimationActive={false} hide={hidden.tx} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** Generic single-value line chart used for latency, signal, etc. */
export function MetricChart({
  data,
  dataKey,
  label,
  formatValue,
  color = 'var(--primary)',
  height = '100%',
}: {
  data: Array<Record<string, string | number | null>>;
  dataKey: string;
  label: string;
  formatValue: (v: number) => string;
  color?: string;
  height?: number | string;
}) {
  const prefs = useTimePrefs();
  const hasData = data.some((d) => d[dataKey] !== null && d[dataKey] !== undefined);
  if (!hasData) {
    return (
      <div className="flex h-full items-center justify-center text-[11px] text-subtle" style={{ height }}>
        No measurements recorded in this range yet.
      </div>
    );
  }
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="2 3" vertical={false} />
          <XAxis dataKey="ts" minTickGap={44} tick={{ fill: 'var(--subtle-foreground)', fontSize: 10, fontFamily: 'var(--font-mono)' }} axisLine={{ stroke: 'var(--chart-grid)' }} tickLine={false} tickFormatter={(v: string) => chartTimeLabel(v, '24h', prefs)} />
          <YAxis width={48} tick={{ fill: 'var(--subtle-foreground)', fontSize: 10, fontFamily: 'var(--font-mono)' }} axisLine={false} tickLine={false} tickFormatter={(v: number) => formatValue(v)} />
          <Tooltip
            isAnimationActive={false}
            content={({ active, payload, label: l }) =>
              active && payload && payload.length > 0 ? (
                <div className="rounded-[var(--radius)] border border-border bg-elevated px-2 py-1 text-[11px] shadow-md">
                  <div className="font-technical text-subtle">{l ? new Date(String(l)).toLocaleString() : ''}</div>
                  <div className="text-foreground">
                    {label}: <span className="font-technical">{formatValue(Number(payload[0]?.value))}</span>
                  </div>
                </div>
              ) : null
            }
          />
          <Line type="monotone" dataKey={dataKey} stroke={color} strokeWidth={1.5} dot={false} connectNulls isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Tiny inline sparkline for tables and drawers. */
export function Sparkline({ values, color = 'var(--primary)', width = 72, height = 18 }: { values: number[]; color?: string; width?: number; height?: number }) {
  if (values.length < 2) return <span className="text-[10px] text-subtle">—</span>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * width},${height - 1 - ((v - min) / span) * (height - 2)}`).join(' ');
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden className="overflow-visible">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
