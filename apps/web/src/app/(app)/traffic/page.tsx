'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Activity, ArrowDownToLine, ArrowUpFromLine, Cable, Download, FileJson, Gauge, Network, Pause, Play, RefreshCw, Search, TrendingUp } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TrafficChart } from '@/components/charts';
import { EmptyState, ErrorState, InlineNote, LoadingBlock, Metric, Page, PageBar, Panel, SourceBadge } from '@/components/common';
import { RangePicker } from '@/components/time-range';
import { apiDownload, apiFetch } from '@/lib/api';
import { formatBps, formatBytes, formatCount, formatNumber } from '@/lib/format';
import { useApi, useRange, useSpeedUnit } from '@/lib/hooks';
import { useSession } from '@/lib/store';
import type { TrafficDashboard } from '@/lib/types';

export default function TrafficPage() {
  const range = useRange('15m');
  const qc = useQueryClient();
  const unit = useSpeedUnit();
  const boot = useSession((s) => s.boot);
  const lastTick = useSession((s) => s.lastTick);
  const storeIface = useSession((s) => s.activeInterface);
  const refreshBootstrap = useSession((s) => s.refreshBootstrap);
  const setActiveInterface = useSession((s) => s.setActiveInterface);
  const iface = storeIface;
  const [deviceFilter, setDeviceFilter] = React.useState('all');
  const [deviceSearch, setDeviceSearch] = React.useState('');
  const [protocolFilter, setProtocolFilter] = React.useState('all');
  const [busy, setBusy] = React.useState(false);

  const ifaceParam = iface ? `&interface=${encodeURIComponent(iface)}` : '';
  const { data, error, isLoading, refetch, isFetching } = useApi<TrafficDashboard>(['traffic', range.params, iface], `/api/v1/traffic?${range.params}${ifaceParam}`, {
    refetchInterval: 10000,
  });

  const paused = lastTick?.monitoring.paused ?? data?.paused ?? false;

  const series = React.useMemo(() => {
    const base = data?.series.points ?? [];
    if (!lastTick || paused || base.length === 0) return base;
    const live = iface ? lastTick.interfaces.find((i) => i.name === iface) : undefined;
    const rx = live ? live.rxBps : lastTick.totals.rxBps;
    const tx = live ? live.txBps : lastTick.totals.txBps;
    const last = base[base.length - 1];
    const next = { ts: lastTick.ts, rxBps: rx, txBps: tx };
    if (last && last.ts.slice(0, 16) === next.ts.slice(0, 16)) {
      return [...base.slice(0, -1), { ...last, ...next }];
    }
    return [...base, next];
  }, [data?.series.points, lastTick, paused, iface]);

  const togglePause = async () => {
    setBusy(true);
    try {
      await apiFetch(paused ? '/api/v1/monitoring/resume' : '/api/v1/monitoring/pause', { method: 'POST' });
      await refreshBootstrap();
      await qc.invalidateQueries({ queryKey: ['traffic'] });
      await qc.invalidateQueries({ queryKey: ['overview'] });
      toast.success(paused ? 'Monitoring resumed' : 'Monitoring paused — charts keep the last values');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change the monitoring state');
    } finally {
      setBusy(false);
    }
  };

  const exportData = async (format: 'csv' | 'json') => {
    try {
      await apiDownload(`/api/v1/traffic/export?${range.params}${ifaceParam}&format=${format}`, `house-network-traffic.${format}`);
      toast.success(`Exported traffic data as ${format.toUpperCase()}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    }
  };

  const interfaces = boot?.interfaces.filter((i) => !i.loopback) ?? [];
  const liveNow = lastTick && !paused ? lastTick.totals : null;
  const summary = data?.summary;

  const consumers = React.useMemo(() => {
    let list = data?.topConsumers ?? [];
    if (deviceFilter !== 'all') list = list.filter((c) => c.deviceId === deviceFilter);
    const q = deviceSearch.trim().toLowerCase();
    if (q) list = list.filter((c) => `${c.name} ${c.ipv4}`.toLowerCase().includes(q));
    return list;
  }, [data?.topConsumers, deviceFilter, deviceSearch]);

  const protocols = React.useMemo(() => {
    const list = data?.protocols ?? [];
    return protocolFilter === 'all' ? list : list.filter((p) => p.protocol === protocolFilter);
  }, [data?.protocols, protocolFilter]);

  return (
    <Page>
      <PageBar title="Traffic Monitor" description="Measured throughput and byte counters on this computer. Per-device values appear only when a router reports them.">
        <Select value={iface || 'all'} onValueChange={(v) => setActiveInterface(v === 'all' ? '' : v)}>
          <SelectTrigger className="h-7 w-[150px] text-[11px]" aria-label="Interface filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All interfaces</SelectItem>
            {interfaces.map((i) => (
              <SelectItem key={i.name} value={i.name}>{i.name} · {i.isWireless ? 'Wi-Fi' : 'Ethernet'}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <RangePicker range={range.range} onChange={range.setRange} onCustom={range.setCustom} />
        <Button variant={paused ? 'default' : 'outline'} size="sm" onClick={() => void togglePause()} disabled={busy}>
          {paused ? <Play /> : <Pause />} {paused ? 'Resume' : 'Pause'}
        </Button>
        <Button variant="outline" size="sm" onClick={() => void exportData('csv')}><Download /> CSV</Button>
        <Button variant="outline" size="sm" onClick={() => void exportData('json')}><FileJson /> JSON</Button>
        <Button variant="outline" size="icon-sm" onClick={() => void refetch()} disabled={isFetching} aria-label="Refresh traffic data"><RefreshCw className={isFetching ? 'animate-spin' : ''} /></Button>
      </PageBar>

      {error && !data ? (
        <div className="min-h-0 flex-1"><ErrorState message={error.message} onRetry={() => void refetch()} /></div>
      ) : isLoading || !data || !summary ? (
        <div className="min-h-0 flex-1"><LoadingBlock rows={8} /></div>
      ) : (
        <>
          <div className="grid shrink-0 grid-cols-4 gap-2 md:grid-cols-8">
            <Metric label="Download now" value={formatBps(liveNow ? liveNow.rxBps : summary.currentRxBps, unit)} sub={paused ? 'paused' : 'incoming'} icon={ArrowDownToLine} tone="success" />
            <Metric label="Upload now" value={formatBps(liveNow ? liveNow.txBps : summary.currentTxBps, unit)} sub={paused ? 'paused' : 'outgoing'} icon={ArrowUpFromLine} tone="info" />
            <Metric label="Average down" value={formatBps(summary.avgRxBps, unit)} sub="in selected range" icon={Activity} />
            <Metric label="Average up" value={formatBps(summary.avgTxBps, unit)} sub="in selected range" icon={Activity} />
            <Metric label="Peak down" value={formatBps(summary.peakRxBps, unit)} sub="highest sample" icon={TrendingUp} />
            <Metric label="Peak up" value={formatBps(summary.peakTxBps, unit)} sub="highest sample" icon={TrendingUp} />
            <Metric label="Total transferred" value={formatBytes(summary.totalRxBytes + summary.totalTxBytes)} sub={`↓ ${formatBytes(summary.totalRxBytes)} · ↑ ${formatBytes(summary.totalTxBytes)}`} icon={Gauge} />
            <Metric label="Packets / sec" value={`${formatNumber(summary.packetsPerSec, 1)} pps`} sub={`${formatCount(summary.rxPackets + summary.txPackets)} packets`} icon={Cable} hint="Interface packet counters divided by the sample interval. For rolled-up ranges, packets are divided by the range span." />
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-12 grid-rows-2 gap-2.5">
            <Panel
              title="Throughput over time"
              icon={Activity}
              className="col-span-12 md:col-span-8"
              bodyClassName="min-h-0 p-2.5"
              actions={<span className="flex items-center gap-1.5"><Badge variant={data.paused ? 'secondary' : 'success'}>{data.paused ? 'paused' : 'live'}</Badge><SourceBadge source={data.series.source} /></span>}
              footer={<span className="flex flex-wrap gap-x-3"><span>Avg ↓ {formatBps(summary.avgRxBps, unit)} · Avg ↑ {formatBps(summary.avgTxBps, unit)}</span><span>Peak ↓ {formatBps(summary.peakRxBps, unit)} · Peak ↑ {formatBps(summary.peakTxBps, unit)}</span><span className="text-subtle">{summary.samples} samples · {summary.resolution} resolution · bits vs bytes: 1 byte = 8 bits</span></span>}
            >
              <TrafficChart points={series} range={range.range} height="100%" />
            </Panel>

            <Panel
              title="Protocol distribution"
              icon={Cable}
              className="col-span-12 md:col-span-4"
              bodyClassName="flex min-h-0 flex-col gap-2 p-2.5"
              actions={
                <Select value={protocolFilter} onValueChange={setProtocolFilter}>
                  <SelectTrigger className="h-6 w-[120px] text-[11px]" aria-label="Protocol filter"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All protocols</SelectItem>
                    {(data.protocols ?? []).map((p) => (
                      <SelectItem key={p.protocol} value={p.protocol}>{p.protocol}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              }
              footer={<span>Basis: active connection metadata (not packet capture). Encrypted payloads are never inspected or decrypted.</span>}
            >
              {(data.protocols ?? []).length === 0 ? (
                <EmptyState icon={Cable} title="No active connections to classify" detail="Protocol shares come from active TCP/UDP connection metadata observed on this computer." />
              ) : protocols.length === 0 ? (
                <EmptyState icon={Cable} title="No connections for this protocol" detail="Choose another protocol or clear the filter." />
              ) : (
                <div className="hn-scroll min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
                  {protocols.map((p) => (
                    <div key={p.protocol}>
                      <div className="mb-0.5 flex items-center justify-between gap-2 text-[11px]">
                        <span className="truncate font-medium text-foreground">{p.protocol}</span>
                        <span className="shrink-0 font-technical text-[10px] text-subtle">{p.count} · {p.sharePct.toFixed(1)}%</span>
                      </div>
                      <Progress value={p.sharePct} aria-label={`${p.protocol} share ${p.sharePct}%`} />
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel title="Traffic by interface" icon={Network} className="col-span-12 md:col-span-4" bodyClassName="min-h-0 p-0" actions={<span className="text-[10px] text-subtle">bytes in range</span>}>
              <div className="hn-scroll h-full overflow-auto">
                {(data.interfaces ?? []).length === 0 ? (
                  <EmptyState icon={Network} title="No interface samples in range" detail="Interface counters accumulate while monitoring is running." />
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Interface</TableHead>
                        <TableHead className="text-right">Received</TableHead>
                        <TableHead className="text-right">Sent</TableHead>
                        <TableHead className="text-right">Avg ↓ / Peak ↓</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.interfaces.map((i) => (
                        <TableRow key={i.interface}>
                          <TableCell className="font-technical text-[11px] font-medium">{i.interface}</TableCell>
                          <TableCell className="text-right font-technical text-[11px] text-primary">{formatBytes(i.rxBytes)}</TableCell>
                          <TableCell className="text-right font-technical text-[11px] text-accent-2">{formatBytes(i.txBytes)}</TableCell>
                          <TableCell className="text-right font-technical text-[10px] text-muted-foreground">{formatBps(i.avgRxBps, unit)} / {formatBps(i.peakRxBps, unit)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </div>
            </Panel>

            <Panel
              title="Bandwidth leaderboard"
              icon={TrendingUp}
              className="col-span-12 md:col-span-5"
              bodyClassName="flex min-h-0 flex-col p-0"
              actions={
                <Select value={deviceFilter} onValueChange={setDeviceFilter}>
                  <SelectTrigger className="h-6 w-[110px] text-[11px]" aria-label="Device filter"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All devices</SelectItem>
                    {(data.topConsumers ?? []).map((c) => (
                      <SelectItem key={c.deviceId} value={c.deviceId}>{c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              }
              footer={
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="truncate">{data.perDeviceAvailable ? 'Includes per-device values from the router integration.' : 'Only this computer is measured directly; other devices need router counters.'}</span>
                  <div className="relative hidden sm:block">
                    <Search className="pointer-events-none absolute left-1.5 top-1/2 size-3 -translate-y-1/2 text-subtle" />
                    <Input value={deviceSearch} onChange={(e) => setDeviceSearch(e.target.value)} placeholder="Filter devices…" className="h-6 w-32 pl-6 text-[10px]" aria-label="Filter leaderboard by device" />
                  </div>
                </span>
              }
            >
              {consumers.length === 0 ? (
                <EmptyState icon={TrendingUp} title="No matching measured devices" detail="Values appear after the first samples. Per-device consumption for other devices requires a router integration that exposes client counters." />
              ) : (
                <div className="hn-scroll min-h-0 flex-1 overflow-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Device</TableHead>
                        <TableHead className="text-right">Download</TableHead>
                        <TableHead className="text-right">Upload</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                        <TableHead className="text-right">Share</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {consumers.map((c) => (
                        <TableRow key={c.deviceId}>
                          <TableCell className="max-w-[150px]">
                            <div className="truncate font-medium text-foreground">{c.name}</div>
                            <div className="truncate font-technical text-[10px] text-subtle">{c.ipv4 || 'no IP'} · {c.source === 'local_host' ? 'this computer' : c.source}</div>
                          </TableCell>
                          <TableCell className="text-right font-technical text-[11px] text-primary">{formatBps(c.downloadBps, unit)}</TableCell>
                          <TableCell className="text-right font-technical text-[11px] text-accent-2">{formatBps(c.uploadBps, unit)}</TableCell>
                          <TableCell className="text-right font-technical text-[11px]">{formatBytes(c.totalBytes)}</TableCell>
                          <TableCell className="text-right font-technical text-[11px]">{c.sharePct.toFixed(1)}%</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </Panel>

            <Panel title="Traffic by network" icon={Network} className="col-span-12 md:col-span-3" bodyClassName="flex min-h-0 flex-col gap-2 overflow-hidden p-2.5">
              <div className="hn-scroll min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
                {(data.byNetwork ?? []).map((n) => (
                  <div key={n.networkId} className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[11px] font-medium text-foreground">{n.name}</span>
                      <Badge variant={n.available ? 'success' : 'secondary'}>{n.available ? `${n.sharePct.toFixed(0)}%` : 'unavailable'}</Badge>
                    </div>
                    <div className="mt-1 flex items-center justify-between font-technical text-[10px] text-subtle">
                      <span>{n.connectionType} · {n.deviceCount} devices</span>
                      {n.available ? <span>↓ {formatBytes(n.rxBytes)} · ↑ {formatBytes(n.txBytes)}</span> : <span>no measured source</span>}
                    </div>
                  </div>
                ))}
              </div>
              <InlineNote tone="info">
                <span className="text-[10px] leading-snug">Per-network totals are shown only for the active network, which this computer measures directly. Other networks need their own router counter source. Local traffic only: {formatBps(summary.currentRxBps + summary.currentTxBps, unit)} right now{lastTick && !paused ? ' (live)' : ''}.</span>
              </InlineNote>
            </Panel>
          </div>
        </>
      )}
    </Page>
  );
}
