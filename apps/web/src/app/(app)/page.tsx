'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  BellRing,
  CircleAlert,
  Clock,
  Cpu,
  Gauge,
  Globe,
  MonitorSmartphone,
  Network,
  RefreshCw,
  Router,
  ShieldAlert,
  Timer,
  TrendingDown,
  TrendingUp,
  WifiOff,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TrafficChart } from '@/components/charts';
import { EmptyState, ErrorState, InfoRow, LoadingBlock, Metric, Page, PageBar, Panel, SourceBadge, StatusDot } from '@/components/common';
import { RangePicker } from '@/components/time-range';
import { apiFetch } from '@/lib/api';
import { formatBps, formatCount, formatDuration, formatMs, formatPct, severityTone, timeAgo } from '@/lib/format';
import { useApi, useRange, useSpeedUnit } from '@/lib/hooks';
import { useSession } from '@/lib/store';
import type { Overview, PublicIPInfo } from '@/lib/types';

export default function OverviewPage() {
  const range = useRange('15m');
  const qc = useQueryClient();
  const unit = useSpeedUnit();
  const boot = useSession((s) => s.boot);
  const lastTick = useSession((s) => s.lastTick);
  const activeInterface = useSession((s) => s.activeInterface);
  const refreshBootstrap = useSession((s) => s.refreshBootstrap);
  const [lookingUp, setLookingUp] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);

  const { data, error, isLoading, refetch } = useApi<Overview>(['overview', range.params, activeInterface], `/api/v1/overview?${range.params}`, {
    refetchInterval: 15000,
  });

  const refresh = async () => {
    setRefreshing(true);
    try {
      await refetch();
      await refreshBootstrap();
    } finally {
      setRefreshing(false);
    }
  };

  const lookupPublicIp = async () => {
    setLookingUp(true);
    try {
      const res = await apiFetch<PublicIPInfo>('/api/v1/tools/public-ip', { method: 'POST' });
      toast.success(`Public IP: ${res.ip}${res.isp ? ` · ${res.isp}` : ''}`, { description: 'Requested from speed.cloudflare.com on your explicit action.' });
      await qc.invalidateQueries({ queryKey: ['overview'] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Public IP lookup failed');
    } finally {
      setLookingUp(false);
    }
  };

  const series = React.useMemo(() => {
    const base = data?.series.points ?? [];
    if (!lastTick || !data?.monitoring.paused) {
      if (lastTick && base.length > 0) {
        const last = base[base.length - 1];
        const next = { ts: lastTick.ts, rxBps: activeInterface ? lastTick.interfaces.find((i) => i.name === activeInterface)?.rxBps ?? lastTick.totals.rxBps : lastTick.totals.rxBps, txBps: activeInterface ? lastTick.interfaces.find((i) => i.name === activeInterface)?.txBps ?? lastTick.totals.txBps : lastTick.totals.txBps };
        if (last && last.ts.slice(0, 16) === next.ts.slice(0, 16)) {
          return [...base.slice(0, -1), { ...last, ...next }];
        }
        return [...base, next];
      }
    }
    return base;
  }, [data?.series.points, data?.monitoring.paused, lastTick, activeInterface]);

  return (
    <Page>
      <PageBar title="Overview" description="Live view of this computer and authorized network sources.">
        <RangePicker range={range.range} onChange={range.setRange} onCustom={range.setCustom} />
        <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={refreshing}>
          <RefreshCw className={refreshing ? 'animate-spin' : ''} /> Refresh
        </Button>
      </PageBar>

      {error && !data ? (
        <div className="min-h-0 flex-1"><ErrorState message={error.message} onRetry={() => void refetch()} /></div>
      ) : isLoading || !data ? (
        <div className="min-h-0 flex-1"><LoadingBlock rows={8} /></div>
      ) : (
        <OverviewBody
          data={data}
          series={series}
          lastTick={lastTick}
          unit={unit}
          lookingUp={lookingUp}
          onLookupIp={() => void lookupPublicIp()}
          range={range.range}
          hostname={boot?.hostname ?? ''}
        />
      )}
    </Page>
  );
}

function OverviewBody({
  data,
  series,
  lastTick,
  unit,
  lookingUp,
  onLookupIp,
  range,
  hostname,
}: {
  data: Overview;
  series: { ts: string; rxBps: number; txBps: number }[];
  lastTick: ReturnType<typeof useSession.getState>['lastTick'];
  unit: 'bits' | 'bytes';
  lookingUp: boolean;
  onLookupIp: () => void;
  range: string;
  hostname: string;
}) {
  const counts = lastTick?.counts ?? data.counts;
  const health = lastTick?.health ?? data.health;
  const monitoring = lastTick?.monitoring ?? data.monitoring;
  const totals = lastTick && !monitoring.paused ? lastTick.totals : data.totals;
  const summary = data.summary;
  const perDeviceAvailable = data.perDeviceAvailable;

  return (
    <>
      {/* Metric tiles: 14 metrics in two compact rows */}
      <div className="grid shrink-0 grid-cols-4 gap-2 md:grid-cols-7">
        <Metric label="Total devices" value={formatCount(counts.devicesTotal)} sub={`${counts.devicesOnline} online · ${counts.devicesOffline} offline`} icon={MonitorSmartphone} />
        <Metric label="Online" value={formatCount(counts.devicesOnline)} sub="seen recently" icon={Activity} tone="success" />
        <Metric label="Offline" value={formatCount(counts.devicesOffline)} sub="known but absent" icon={WifiOff} tone="secondary" />
        <Metric label="Unknown" value={formatCount(counts.devicesUnknown)} sub="not yet trusted" icon={CircleAlert} tone={counts.devicesUnknown > 0 ? 'warning' : 'default'} />
        <Metric label="Active networks" value={formatCount(counts.activeNetworks)} sub={`${data.summary.name || 'no active network'}`} icon={Network} />
        <Metric label="Active connections" value={formatCount(counts.activeConnections)} sub="TCP/UDP metadata" icon={Globe} />
        <Metric label="Security alerts" value={formatCount(counts.activeAlerts)} sub={`${counts.openFindings} open findings`} icon={ShieldAlert} tone={counts.activeAlerts > 0 || counts.openFindings > 0 ? 'warning' : 'success'} />
      </div>
      <div className="grid shrink-0 grid-cols-4 gap-2 md:grid-cols-7">
        <Metric label="Traffic in now" value={formatBps(totals.rxBps, unit)} sub={monitoring.paused ? 'monitoring paused' : 'live · not a speed test'} icon={ArrowDownToLine} tone="success" hint="Live traffic arriving at this computer's monitored interfaces right now. This is not an internet speed test — use Diagnostics → Speed test for that." />
        <Metric label="Traffic out now" value={formatBps(totals.txBps, unit)} sub={monitoring.paused ? 'monitoring paused' : 'live · not a speed test'} icon={ArrowUpFromLine} tone="info" hint="Live traffic leaving this computer's monitored interfaces right now. This is not an internet speed test — use Diagnostics → Speed test for that." />
        <Metric label="Latency" value={health.latencyMs !== null ? formatMs(health.latencyMs) : 'Unavailable'} sub={health.checked ? 'to 1.1.1.1 via ICMP' : 'waiting for check'} icon={Timer} tone={health.latencyMs !== null && health.latencyMs > 150 ? 'warning' : 'default'} />
        <Metric label="Packet loss" value={health.packetLossPct !== null ? formatPct(health.packetLossPct) : 'Unavailable'} sub={health.checked ? 'recent health checks' : 'waiting for check'} icon={TrendingDown} tone={health.packetLossPct !== null && health.packetLossPct > 5 ? 'destructive' : 'default'} />
        <Metric label="Network uptime" value={formatDuration(monitoring.uptimeSec)} sub={`${health.outages} outages observed`} icon={Clock} />
        <Metric label="Downloaded" value={formatBps(data.traffic.totalRxBytes, 'bytes')} sub="total in range" icon={Gauge} hint="Total bytes received on monitored interfaces during the selected range." />
        <Metric label="Uploaded" value={formatBps(data.traffic.totalTxBytes, 'bytes')} sub="total in range" icon={Gauge} />
      </div>

      {/* Main dashboard grid */}
      <div className="grid min-h-0 flex-1 grid-cols-12 grid-rows-2 gap-2.5">
        <Panel
          title="Live network throughput"
          icon={Activity}
          className="col-span-12 md:col-span-8"
          bodyClassName="flex min-h-0 flex-col gap-1.5 p-3"
          actions={<SourceBadge source={data.series.source} />}
          footer={
            <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span>Avg ↓ {formatBps(data.traffic.avgRxBps, unit)} · Avg ↑ {formatBps(data.traffic.avgTxBps, unit)}</span>
              <span>Peak ↓ {formatBps(data.traffic.peakRxBps, unit)} · Peak ↑ {formatBps(data.traffic.peakTxBps, unit)}</span>
              <span className="text-subtle">Throughput (measured), not link capacity or speed test.</span>
            </span>
          }
        >
          <div className="flex shrink-0 items-baseline gap-5">
            <div>
              <div className="hn-label">Download now</div>
              <div className="font-technical text-lg font-semibold leading-tight text-primary">{formatBps(totals.rxBps, unit, 2)}</div>
            </div>
            <div>
              <div className="hn-label">Upload now</div>
              <div className="font-technical text-lg font-semibold leading-tight text-accent-2">{formatBps(totals.txBps, unit, 2)}</div>
            </div>
            <div className="ml-auto hidden text-right sm:block">
              <div className="hn-label">Range</div>
              <div className="font-technical text-[11px] text-muted-foreground">{series.length} pts · {data.traffic.samples} samples</div>
            </div>
          </div>
          <TrafficChart points={series} range={range} height="100%" className="min-h-0 flex-1" />
        </Panel>

        <Panel
          title="Top bandwidth consumers"
          icon={TrendingUp}
          className="col-span-12 md:col-span-4"
          bodyClassName="flex min-h-0 flex-col p-0"
          actions={<Badge variant={perDeviceAvailable ? 'success' : 'secondary'}>{perDeviceAvailable ? 'per-device' : 'this computer only'}</Badge>}
          footer={<span className="truncate">{perDeviceAvailable ? 'Per-device values reported by the router integration (a router is connected).' : 'Only this computer is measured directly. Per-device counters need a router integration that exposes them.'}</span>}
        >
          {data.topConsumers.length === 0 ? (
            <EmptyState icon={MonitorSmartphone} title="No measured consumers yet" detail="Traffic counters are sampled every few seconds. Consumers appear after the first samples, and other devices appear only when a router provides per-device counters." />
          ) : (
            <div className="hn-scroll min-h-0 flex-1 overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Device</TableHead>
                    <TableHead className="text-right">Down</TableHead>
                    <TableHead className="text-right">Up</TableHead>
                    <TableHead className="text-right">Share</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.topConsumers.map((c) => (
                    <TableRow key={c.deviceId}>
                      <TableCell className="max-w-[140px]">
                        <div className="truncate font-medium text-foreground">{c.name}</div>
                        <div className="truncate font-technical text-[10px] text-subtle">{c.ipv4 || 'no IP'} · {c.source === 'local_host' ? 'this PC' : c.source}</div>
                      </TableCell>
                      <TableCell className="text-right font-technical text-[11px] text-primary">{formatBps(c.downloadBps, unit)}</TableCell>
                      <TableCell className="text-right font-technical text-[11px] text-accent-2">{formatBps(c.uploadBps, unit)}</TableCell>
                      <TableCell className="text-right font-technical text-[11px]">{c.sharePct.toFixed(1)}%</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </Panel>

        <Panel title="Network health" icon={Cpu} className="col-span-12 md:col-span-3" bodyClassName="flex min-h-0 flex-col gap-1.5 overflow-hidden p-2.5" actions={<SourceBadge source={health.source} />}>
          {health.checksDisabled ? (
            <p className="text-[11px] text-warning">Passive internet checks are disabled in Settings → Privacy &amp; security. No probe traffic is sent.</p>
          ) : !health.checked ? (
            <p className="text-[11px] text-muted-foreground">Waiting for the first health check. Internet, gateway, and DNS probes run every 15 seconds.</p>
          ) : (
            <div className="hn-scroll min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5">
              {health.items.map((item) => (
                <div key={item.label} className="flex items-start gap-2 border-b border-border/40 py-1 last:border-0" title={item.detail}>
                  <StatusDot tone={item.status === 'ok' ? 'success' : item.status === 'warn' || item.status === 'warning' ? 'warning' : item.status === 'fail' ? 'destructive' : 'secondary'} className="mt-1" />
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-medium text-foreground">{item.label}</div>
                    <div className="line-clamp-2 text-[10px] leading-snug text-subtle">{item.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
          <p className="shrink-0 text-[10px] text-subtle">Explainable checks only — no arbitrary health score. Missing measurements are shown as unavailable.</p>
        </Panel>

        <Panel
          title="Network summary"
          icon={Router}
          className="col-span-12 md:col-span-5"
          bodyClassName="flex min-h-0 flex-col gap-1 overflow-hidden p-2.5"
          actions={<Badge variant={summary.connectionType === 'wifi' ? 'info' : 'secondary'}>{summary.connectionType === 'wifi' ? 'Wi-Fi' : summary.connectionType || 'unknown'}</Badge>}
        >
          <div className="hn-scroll grid min-h-0 flex-1 grid-cols-1 gap-x-4 overflow-y-auto pr-1 sm:grid-cols-2">
            <div>
              <InfoRow label="Network" value={summary.name || '—'} />
              <InfoRow label="SSID" value={summary.ssid || '—'} mono />
              <InfoRow label="Gateway" value={summary.gateway || '—'} mono copy={summary.gateway || undefined} />
              <InfoRow label="Local IP" value={summary.localIp || '—'} mono copy={summary.localIp || undefined} />
              <InfoRow label="Subnet" value={summary.subnet || '—'} mono />
              <InfoRow label="Interface" value={summary.interface || '—'} mono />
            </div>
            <div>
              <InfoRow label="Connection type" value={summary.connectionType || 'unknown'} />
              <InfoRow label="DNS" value={summary.dns.length ? summary.dns.join(', ') : '—'} mono />
              <InfoRow
                label="Public IP"
                value={
                  summary.publicIp ? (
                    <span className="flex items-center gap-1.5">
                      <span className="font-technical">{summary.publicIp}</span>
                      <span className="text-[10px] text-subtle">{timeAgo(summary.publicIpCheckedAt)}</span>
                    </span>
                  ) : (
                    <button type="button" onClick={onLookupIp} disabled={lookingUp} className="text-[11px] font-medium text-primary hover:underline disabled:opacity-60">
                      {lookingUp ? 'Looking up…' : 'Look up (external request)'}
                    </button>
                  )
                }
              />
              <InfoRow label="ISP" value={summary.isp || 'Not retrieved'} />
              <InfoRow label="This computer" value={hostname || '—'} mono />
              <InfoRow label="Monitored interfaces" value={summary.monitoredInterfaces.length ? summary.monitoredInterfaces.join(', ') : 'All active'} mono />
            </div>
          </div>
          <div className="shrink-0 border-t border-border/60 pt-1.5 text-[10px] leading-snug text-subtle" title={summary.coverage}>
            <span className="font-medium text-muted-foreground">Monitoring coverage: </span>
            <span className="line-clamp-2">{summary.coverage}</span>
          </div>
        </Panel>

        <Panel title="Recent activity" icon={BellRing} className="col-span-12 md:col-span-4" bodyClassName="min-h-0 p-0">
          {data.recentActivity.length === 0 ? (
            <EmptyState icon={BellRing} title="No activity recorded yet" detail="Device connections, discovery results, alerts, and monitoring events appear here as they happen." />
          ) : (
            <div className="hn-scroll h-full overflow-y-auto">
              <ul>
                {data.recentActivity.map((a) => (
                  <li key={a.id} className="flex items-start gap-2 border-b border-border/40 px-3 py-1.5 last:border-0">
                    <StatusDot tone={severityTone(a.severity)} className="mt-1" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[11px] text-foreground" title={a.message}>{a.message}</div>
                      <div className="truncate font-technical text-[10px] text-subtle">{a.category} · {a.source} · {timeAgo(a.ts)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
