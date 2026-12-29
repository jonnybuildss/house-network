'use client';

import * as React from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Activity, BarChart3, Download, FileJson, FileText, Gauge, Printer, RefreshCw, ShieldCheck, TrendingUp } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { RangePicker } from '@/components/time-range';
import { EmptyState, ErrorState, InfoRow, LoadingBlock, Metric, Page, PageBar, Panel, SourceBadge } from '@/components/common';
import { apiDownload } from '@/lib/api';
import { formatBps, formatBytes, formatClock, formatCount, formatDateTime, formatMs, formatNumber } from '@/lib/format';
import { useApi, useRange, useTimePrefs } from '@/lib/hooks';
import type { ReportPayload } from '@/lib/types';

interface UsageDatum {
  bucket: string;
  label: string;
  rxBytes: number;
  txBytes: number;
  rxBps: number;
  txBps: number;
}

interface HealthDatum {
  ts: string;
  latencyMs: number | null;
  lossPct: number | null;
}

export default function ReportsPage() {
  const { range, params, setRange, setCustom, label } = useRange('24h');
  const prefs = useTimePrefs();
  const [groupBy, setGroupBy] = React.useState('auto');
  const [exporting, setExporting] = React.useState<string | null>(null);

  const fullParams = React.useMemo(() => (groupBy === 'auto' ? params : `${params}&groupBy=${groupBy}`), [params, groupBy]);
  const { data, error, isLoading, refetch, isFetching } = useApi<ReportPayload>(['report', fullParams], `/api/v1/reports?${fullParams}`, {
    refetchInterval: 60000,
  });

  const usage: UsageDatum[] = React.useMemo(
    () =>
      (data?.usage ?? []).map((u) => ({
        bucket: u.bucket,
        label: data?.groupBy === 'day' ? new Date(u.bucket).toLocaleDateString([], { month: 'short', day: 'numeric' }) : formatClock(u.bucket, prefs),
        rxBytes: u.rxBytes + u.txBytes,
        txBytes: u.txBytes,
        rxBps: u.avgRxBps,
        txBps: u.avgTxBps,
      })),
    [data?.usage, data?.groupBy, prefs],
  );

  const health: HealthDatum[] = React.useMemo(
    () => (data?.health ?? []).map((h) => ({ ts: h.ts, latencyMs: h.latencyMs, lossPct: h.lossPct })),
    [data?.health],
  );

  const avgLatency = React.useMemo(() => {
    const vals = (data?.health ?? []).map((h) => h.latencyMs).filter((v): v is number => v !== null && v !== undefined);
    if (vals.length === 0) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  }, [data?.health]);
  const avgLoss = React.useMemo(() => {
    const vals = (data?.health ?? []).map((h) => h.lossPct).filter((v): v is number => v !== null && v !== undefined);
    if (vals.length === 0) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  }, [data?.health]);

  const exportReport = async (format: 'csv' | 'json') => {
    setExporting(format);
    try {
      await apiDownload(`/api/v1/reports/export?${fullParams}&format=${format}`, `house-network-report.${format}`);
      toast.success(`Report exported as ${format.toUpperCase()}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(null);
    }
  };

  const summary = data?.summary;
  const hasUsage = usage.length > 0;
  const hasHealth = health.some((h) => h.latencyMs !== null || h.lossPct !== null);

  return (
    <Page>
      <PageBar title="Reports" description="Historical analytics from locally stored measurements. Hourly and daily rollups are written after each bucket completes.">
        <Select value={groupBy} onValueChange={setGroupBy}>
          <SelectTrigger className="h-7 w-[120px] text-[11px]" aria-label="Group data by"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">Auto group</SelectItem>
            <SelectItem value="hour">Hourly</SelectItem>
            <SelectItem value="day">Daily</SelectItem>
          </SelectContent>
        </Select>
        <RangePicker range={range} onChange={setRange} onCustom={setCustom} />
        <Button variant="outline" size="sm" onClick={() => void exportReport('csv')} disabled={exporting !== null}><Download /> CSV</Button>
        <Button variant="outline" size="sm" onClick={() => void exportReport('json')} disabled={exporting !== null}><FileJson /> JSON</Button>
        <Button variant="outline" size="sm" onClick={() => window.print()}><Printer /> Print</Button>
        <Button variant="outline" size="icon-sm" onClick={() => void refetch()} disabled={isFetching} aria-label="Refresh report"><RefreshCw className={isFetching ? 'animate-spin' : ''} /></Button>
      </PageBar>

      {error && !data ? (
        <div className="min-h-0 flex-1"><ErrorState message={error.message} onRetry={() => void refetch()} /></div>
      ) : isLoading || !data || !summary ? (
        <div className="min-h-0 flex-1"><LoadingBlock rows={8} /></div>
      ) : (
        <>
          <div className="grid shrink-0 grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
            <Metric label="Total downloaded" value={summary.available ? formatBytes(summary.totalRxBytes) : 'No samples'} sub={`${label.toLowerCase()} · ${summary.available ? summary.source : 'nothing recorded in range'}`} icon={Download} tone="success" />
            <Metric label="Total uploaded" value={summary.available ? formatBytes(summary.totalTxBytes) : 'No samples'} sub={`${formatNumber(summary.samples)} samples`} icon={TrendingUp} tone="info" />
            <Metric label="Average download" value={summary.available ? formatBps(summary.avgRxBps) : 'Unavailable'} sub={summary.available ? `avg upload ${formatBps(summary.avgTxBps)}` : 'no samples'} icon={Activity} />
            <Metric label="Peak download" value={summary.available ? formatBps(summary.peakRxBps) : 'Unavailable'} sub={summary.available ? `peak upload ${formatBps(summary.peakTxBps)}` : 'no samples'} icon={Gauge} tone="warning" />
            <Metric label="Internet uptime" value={data.uptimePct !== null ? `${data.uptimePct.toFixed(1)}%` : 'Not measured'} sub={data.uptimePct !== null ? `${data.outages} outage(s) in range` : 'internet checks off or no data'} icon={ShieldCheck} tone={data.uptimePct === null ? 'default' : data.uptimePct >= 99 ? 'success' : data.uptimePct >= 95 ? 'warning' : 'destructive'} />
            <Metric label="Avg latency / loss" value={avgLatency !== null ? formatMs(avgLatency) : 'Unavailable'} sub={avgLoss !== null ? `${avgLoss.toFixed(2)}% loss` : 'no health samples'} icon={Activity} tone="default" />
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-12 grid-rows-2 gap-2.5">
            <Panel
              title={`Data usage (${data.groupBy === 'hour' ? 'hourly' : 'daily'} buckets)`}
              icon={BarChart3}
              className="col-span-12 lg:col-span-8"
              bodyClassName="flex min-h-0 flex-col p-2.5"
              actions={<span className="flex items-center gap-2 text-[10px] text-subtle"><span className="flex items-center gap-1"><span className="inline-block size-2 rounded-[1px] bg-primary" /> downloaded</span><span className="flex items-center gap-1"><span className="inline-block size-2 rounded-[1px] bg-accent-2" /> uploaded</span><SourceBadge source="measured" /></span>}
              footer={<span>Stacked bytes per bucket from interface counters. Current partial bucket is included from raw samples when available. {data.note}</span>}
            >
              {!hasUsage || !summary.available ? (
                <EmptyState icon={BarChart3} title="No traffic recorded in this range" detail="Pick a wider time range or check that monitoring is running and an interface is selected. Historical buckets are written as time passes." />
              ) : (
                <div className="min-h-0 flex-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={usage} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="2 3" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: 'var(--subtle-foreground)', fontSize: 10, fontFamily: 'var(--font-mono)' }} axisLine={{ stroke: 'var(--chart-grid)' }} tickLine={false} minTickGap={18} />
                      <YAxis width={58} tick={{ fill: 'var(--subtle-foreground)', fontSize: 10, fontFamily: 'var(--font-mono)' }} axisLine={false} tickLine={false} tickFormatter={(v: number) => formatBytes(v)} />
                      <Tooltip
                        cursor={{ fill: 'var(--elevated)', opacity: 0.4 }}
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const d = payload[0]?.payload as UsageDatum | undefined;
                          if (!d) return null;
                          return (
                            <div className="rounded-[var(--radius)] border border-border bg-elevated px-2 py-1.5 text-[11px] shadow-md">
                              <div className="font-technical text-foreground">{formatDateTime(d.bucket, prefs)}</div>
                              <div className="text-primary">Download: {formatBytes(d.rxBytes - d.txBytes)}</div>
                              <div className="text-accent-2">Upload: {formatBytes(d.txBytes)}</div>
                              <div className="text-muted-foreground">Avg ↓ {formatBps(d.rxBps)} · Avg ↑ {formatBps(d.txBps)}</div>
                            </div>
                          );
                        }}
                      />
                      <Bar dataKey="rxBytes" stackId="usage" fill="var(--chart-download)" fillOpacity={0.8} isAnimationActive={false} />
                      <Bar dataKey="txBytes" stackId="usage" fill="var(--chart-upload)" fillOpacity={0.85} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Panel>

            <Panel title="Peak usage periods" icon={TrendingUp} className="col-span-12 lg:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-2.5">
              {data.peakPeriods.length === 0 ? (
                <EmptyState icon={TrendingUp} title="No peak periods yet" detail="Peak periods are the buckets with the largest measured traffic in this range." />
              ) : (
                <div className="flex flex-col gap-1.5">
                  {data.peakPeriods.map((p, i) => {
                    const total = p.rxBytes + p.txBytes;
                    const max = Math.max(1, ...data.peakPeriods.map((q) => q.rxBytes + q.txBytes));
                    return (
                      <div key={p.bucket} className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 text-[11px] text-foreground"><span className="font-technical text-[10px] text-subtle">#{i + 1}</span>{formatDateTime(p.bucket, prefs)}</span>
                          <span className="font-technical text-[11px] text-primary">{formatBytes(total)}</span>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-[1px] bg-elevated">
                          <div className="h-full bg-primary/70" style={{ width: `${Math.max(2, (total / max) * 100)}%` }} />
                        </div>
                        <div className="mt-1 font-technical text-[10px] text-subtle">↓ {formatBytes(p.rxBytes)} · ↑ {formatBytes(p.txBytes)} · avg ↓ {formatBps(p.avgRxBps)} · peak ↓ {formatBps(p.peakRxBps)}</div>
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="mt-2">
                <div className="hn-label mb-1">Device activity</div>
                <div className="grid grid-cols-3 gap-1.5 text-center">
                  <div className="rounded-[var(--radius)] border border-border bg-surface px-2 py-1.5"><div className="font-technical text-sm text-foreground">{data.deviceCount}</div><div className="text-[10px] text-subtle">devices known</div></div>
                  <div className="rounded-[var(--radius)] border border-border bg-surface px-2 py-1.5"><div className="font-technical text-sm text-foreground">{data.findingsTotal}</div><div className="text-[10px] text-subtle">findings</div></div>
                  <div className="rounded-[var(--radius)] border border-border bg-surface px-2 py-1.5"><div className="font-technical text-sm text-foreground">{formatCount(data.alertCounts.active ?? 0)}</div><div className="text-[10px] text-subtle">active alerts</div></div>
                </div>
                <p className="mt-1.5 text-[10px] leading-snug text-subtle">Per-device history is stored when a router integration reports per-client usage. {data.perDeviceAvailable ? 'Per-device traffic is currently available.' : 'No per-device traffic source is active, so device comparisons are not shown.'}</p>
              </div>
            </Panel>

            <Panel title="Latency and packet loss trend" icon={Activity} className="col-span-12 lg:col-span-5" bodyClassName="flex min-h-0 flex-col p-2.5" actions={<SourceBadge source="measured" />} footer={<span>Health samples collected while internet checks were enabled. Gaps mean checks were paused or disabled.</span>}>
              {!hasHealth ? (
                <EmptyState icon={Activity} title="No health samples in this range" detail="Internet checks record latency and packet loss every health interval. Enable internet checks in Settings → Monitoring or choose a wider range." />
              ) : (
                <div className="min-h-0 flex-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={health} margin={{ top: 6, right: 4, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="2 3" vertical={false} />
                      <XAxis dataKey="ts" tick={{ fill: 'var(--subtle-foreground)', fontSize: 10, fontFamily: 'var(--font-mono)' }} tickFormatter={(v: string) => formatClock(v, prefs)} axisLine={{ stroke: 'var(--chart-grid)' }} tickLine={false} minTickGap={26} />
                      <YAxis yAxisId="lat" width={42} tick={{ fill: 'var(--subtle-foreground)', fontSize: 10, fontFamily: 'var(--font-mono)' }} axisLine={false} tickLine={false} tickFormatter={(v: number) => `${Math.round(v)}ms`} />
                      <YAxis yAxisId="loss" orientation="right" width={38} tick={{ fill: 'var(--subtle-foreground)', fontSize: 10, fontFamily: 'var(--font-mono)' }} axisLine={false} tickLine={false} tickFormatter={(v: number) => `${Math.round(v)}%`} />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const d = payload[0]?.payload as HealthDatum | undefined;
                          if (!d) return null;
                          return (
                            <div className="rounded-[var(--radius)] border border-border bg-elevated px-2 py-1.5 text-[11px] shadow-md">
                              <div className="font-technical text-foreground">{formatDateTime(d.ts, prefs)}</div>
                              <div className="text-primary">Latency: {d.latencyMs !== null ? formatMs(d.latencyMs) : 'not measured'}</div>
                              <div className="text-warning">Packet loss: {d.lossPct !== null ? `${d.lossPct.toFixed(1)}%` : 'not measured'}</div>
                            </div>
                          );
                        }}
                      />
                      <Line yAxisId="lat" type="monotone" dataKey="latencyMs" stroke="var(--primary)" strokeWidth={1.5} dot={false} connectNulls={false} isAnimationActive={false} />
                      <Line yAxisId="loss" type="monotone" dataKey="lossPct" stroke="var(--chart-3)" strokeWidth={1.5} dot={false} connectNulls={false} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Panel>

            <Panel title="Speed test history" icon={Gauge} className="col-span-12 lg:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-auto p-0" actions={<Badge variant="warning">external endpoint</Badge>}>
              {data.speedTests.length === 0 ? (
                <EmptyState icon={Gauge} title="No speed tests saved" detail="Run a confirmed internet speed test from Diagnostics → Speed test. Results are stored here." />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>When</TableHead>
                      <TableHead className="text-right">Down</TableHead>
                      <TableHead className="text-right">Up</TableHead>
                      <TableHead className="text-right">Latency</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.speedTests.slice(0, 12).map((s) => (
                      <TableRow key={s.id}>
                        <TableCell className="whitespace-nowrap font-technical text-[10px]">{formatDateTime(s.ts, prefs)}</TableCell>
                        <TableCell className="text-right font-technical text-[11px] text-primary">{s.status === 'ok' ? formatBps(s.downloadBps) : '—'}</TableCell>
                        <TableCell className="text-right font-technical text-[11px] text-accent-2">{s.status === 'ok' ? formatBps(s.uploadBps) : '—'}</TableCell>
                        <TableCell className="text-right font-technical text-[11px]">{s.status === 'ok' ? formatMs(s.latencyMs) : '—'}</TableCell>
                        <TableCell><Badge variant={s.status === 'ok' ? 'success' : 'warning'}>{s.status}</Badge></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Panel>

            <Panel title="Report summary" icon={FileText} className="col-span-12 lg:col-span-3" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
              <InfoRow label="Range" value={`${label} · ${data.groupBy}`} />
              <InfoRow label="From" value={formatDateTime(data.from, prefs)} />
              <InfoRow label="To" value={formatDateTime(data.to, prefs)} />
              <InfoRow label="Peak throughput" value={summary.available ? `↓ ${formatBps(summary.peakRxBps)} · ↑ ${formatBps(summary.peakTxBps)}` : 'Unavailable'} />
              <InfoRow label="Open findings" value={String(data.findingCounts.open ?? 0)} />
              <InfoRow label="Resolved findings" value={String(data.findingCounts.resolved ?? 0)} />
              <InfoRow label="Alerts (active / resolved)" value={`${formatCount(data.alertCounts.active ?? 0)} / ${formatCount(data.alertCounts.resolved ?? 0)}`} />
              <InfoRow label="Interfaces measured" value={data.interfaces.length > 0 ? data.interfaces.map((i) => i.interface).join(', ') : 'None'} mono />
              <p className="mt-2 text-[10px] leading-snug text-subtle">Reports only describe measurements retained under Settings → Storage. Deleting historical data removes the raw samples these charts are built from. {data.perDeviceAvailable ? '' : 'Per-device and destination-level usage needs a router integration.'}</p>
            </Panel>
          </div>
        </>
      )}
    </Page>
  );
}
