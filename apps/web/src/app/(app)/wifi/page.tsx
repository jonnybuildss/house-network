'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Antenna, Info, Lightbulb, Radar, RefreshCw, Search, Signal, Wifi, WifiOff } from 'lucide-react';
import { toast } from 'sonner';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { MetricChart } from '@/components/charts';
import { CapabilityNotice, EmptyState, ErrorState, LoadingBlock, Metric, Page, PageBar, Panel, SourceBadge } from '@/components/common';
import { apiFetch } from '@/lib/api';
import { classifySignal, formatDbm, severityTone, timeAgo } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/store';
import type { Capability, MonitoringState, WifiAnalysisPayload, WifiNetwork, WifiScanResult } from '@/lib/types';

interface WifiPayload {
  scan: WifiScanResult;
  interfaces: { name: string; ssid: string; up: boolean; subnet: string }[];
  monitoring: MonitoringState;
  capability: Capability;
}

function qualityVariant(q: string): BadgeProps['variant'] {
  switch (q) {
    case 'excellent':
    case 'good':
      return 'success';
    case 'fair':
      return 'info';
    case 'weak':
      return 'warning';
    case 'very weak':
      return 'destructive';
    default:
      return 'secondary';
  }
}

function securityVariant(s: string): BadgeProps['variant'] {
  const v = s.toLowerCase();
  if (v.includes('wpa3') || v.includes('wpa2/wpa3') || v.includes('wpa2')) return v.includes('wpa3') ? 'success' : 'info';
  if (v.includes('wep')) return 'destructive';
  if (v === 'open' || v.includes('none') || v === '') return 'warning';
  return 'secondary';
}

interface ChannelDatum {
  channel: number;
  utilization: number;
  networks: number;
  strongestDbm: number | null;
  connected: boolean;
}

export default function WifiPage() {
  const qc = useQueryClient();
  const boot = useSession((s) => s.boot);
  const refreshBootstrap = useSession((s) => s.refreshBootstrap);
  const [search, setSearch] = React.useState('');
  const [bandOverride, setBandOverride] = React.useState('');
  const [scanning, setScanning] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);

  const { data, error, isLoading, refetch, isFetching } = useApi<WifiPayload>(['wifi'], '/api/v1/wifi', { refetchInterval: 20000 });

  const connectedNet = data?.scan.networks.find((n) => n.connected);
  const band = bandOverride || (connectedNet && connectedNet.band && connectedNet.band !== 'unknown' ? connectedNet.band : '5 GHz');

  const { data: analysisData } = useApi<WifiAnalysisPayload>(['wifi-analysis', band, data?.scan.scannedAt], `/api/v1/wifi/analysis?band=${encodeURIComponent(band)}`, {
    refetchInterval: 30000,
  });

  const scanNow = async () => {
    setScanning(true);
    try {
      await apiFetch('/api/v1/wifi/scan', { method: 'POST' });
      await qc.invalidateQueries({ queryKey: ['wifi'] });
      await qc.invalidateQueries({ queryKey: ['wifi-analysis'] });
      await refreshBootstrap();
      toast.success('Wi-Fi scan complete');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Wi-Fi scan failed');
    } finally {
      setScanning(false);
    }
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      await refetch();
      await qc.invalidateQueries({ queryKey: ['wifi-analysis'] });
    } finally {
      setRefreshing(false);
    }
  };

  const scan = data?.scan;
  const networks = React.useMemo(() => scan?.networks ?? [], [scan]);
  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = networks.filter((n) => !q || `${n.ssid} ${n.bssid} ${n.manufacturer ?? ''} ${n.security} ${n.standard}`.toLowerCase().includes(q));
    return [...list].sort((a, b) => (b.signalDbm ?? -999) - (a.signalDbm ?? -999));
  }, [networks, search]);

  const analysis = analysisData?.analysis;
  const channels: ChannelDatum[] = React.useMemo(
    () =>
      (analysis?.channels ?? []).map((c) => ({
        channel: c.channel,
        utilization: c.estimatedUtilizationPct,
        networks: c.networks,
        strongestDbm: c.strongestDbm,
        connected: c.connected,
      })),
    [analysis],
  );
  const historyChart = React.useMemo(() => (analysisData?.history ?? []).map((h) => ({ ts: h.ts, signal: h.signalDbm })), [analysisData?.history]);
  const hasHistory = historyChart.length > 0;

  const bandCounts = React.useMemo(() => {
    const counts: Record<string, number> = { '2.4 GHz': 0, '5 GHz': 0, '6 GHz': 0 };
    for (const n of networks) counts[n.band] = (counts[n.band] ?? 0) + 1;
    return counts;
  }, [networks]);

  const sig = classifySignal(connectedNet?.signalDbm ?? null);
  const scanOk = scan?.status === 'ok';
  const capability = data?.capability ?? boot?.capabilities.find((c) => c.id === 'wifi_scan');

  return (
    <Page>
      <PageBar title="Wi-Fi Analyzer" description="Nearby access points and channel estimates exposed by this computer's wireless adapter. Estimated congestion is not measured airtime.">
        <Select value={band} onValueChange={setBandOverride}>
          <SelectTrigger className="h-7 w-[110px] text-[11px]" aria-label="Band"><SelectValue /></SelectTrigger>
          <SelectContent>
            {['2.4 GHz', '5 GHz', '6 GHz'].map((b) => (
              <SelectItem key={b} value={b}>{b}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button variant="default" size="sm" onClick={() => void scanNow()} disabled={scanning || (data?.monitoring.wifiAt !== undefined && scanning)}>
          {scanning ? <RefreshCw className="animate-spin" /> : <Radar />} {scanning ? 'Scanning…' : 'Scan now'}
        </Button>
        <Button variant="outline" size="icon-sm" onClick={() => void refresh()} disabled={isFetching || refreshing} aria-label="Refresh Wi-Fi data"><RefreshCw className={isFetching || refreshing ? 'animate-spin' : ''} /></Button>
      </PageBar>

      {error && !data ? (
        <div className="min-h-0 flex-1"><ErrorState message={error.message} onRetry={() => void refetch()} /></div>
      ) : isLoading || !data || !scan ? (
        <div className="min-h-0 flex-1"><LoadingBlock rows={8} /></div>
      ) : (
        <>
          {!scanOk && capability ? <CapabilityNotice capability={capability} className="shrink-0" /> : null}
          {scan.message && scanOk ? (
            <div className="flex shrink-0 items-center gap-1.5 text-[10px] text-subtle"><Info className="size-3 shrink-0" /> {scan.message} Scanned {timeAgo(scan.scannedAt)}{scan.adapter ? ` via ${scan.adapter}` : ''}.</div>
          ) : null}

          <div className="grid shrink-0 grid-cols-2 gap-2 md:grid-cols-5">
            <Metric label="Connected network" value={scan.connectedSsid || connectedNet?.ssid || 'Not connected'} sub={scan.connectedSsid || connectedNet ? 'current association' : 'wired or no Wi-Fi adapter'} icon={Wifi} tone={scan.connectedSsid || connectedNet ? 'default' : 'secondary'} />
            <Metric label="Signal" value={connectedNet?.signalDbm !== null && connectedNet?.signalDbm !== undefined ? formatDbm(connectedNet.signalDbm) : 'Unavailable'} sub={connectedNet?.signalDbm !== null && connectedNet?.signalDbm !== undefined ? sig.label : 'not exposed by adapter'} icon={Signal} tone={sig.tone === 'secondary' ? 'default' : sig.tone} />
            <Metric label="Channel" value={connectedNet?.channel ? `${connectedNet.channel} · ${connectedNet.widthMhz || '?'} MHz` : '—'} sub={connectedNet?.band || 'unknown band'} icon={Antenna} />
            <Metric label="Networks nearby" value={String(networks.length)} sub={`2.4 GHz ${bandCounts['2.4 GHz'] ?? 0} · 5 GHz ${bandCounts['5 GHz'] ?? 0} · 6 GHz ${bandCounts['6 GHz'] ?? 0}`} icon={Radar} />
            <Metric label="Last scan" value={timeAgo(scan.scannedAt)} sub={`${scan.source === 'os' ? 'OS scan' : scan.source || 'no source'} · auto every ${boot?.settings.wifiIntervalSec ?? 30}s`} icon={RefreshCw} />
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-12 grid-rows-2 gap-2.5">
            <Panel
              title={`Channel estimate · ${band}`}
              icon={Antenna}
              className="col-span-12 md:col-span-7"
              bodyClassName="flex min-h-0 flex-col p-2.5"
              actions={<Badge variant="info">estimated, not measured</Badge>}
              footer={<span className="truncate">{analysisData?.analysis.method ?? 'Estimated from nearby network count and signal strength.'}</span>}
            >
              {channels.length === 0 ? (
                <EmptyState icon={Antenna} title={`No ${band} access points observed`} detail="Switch the band selector or run a scan. Channel estimates need at least one nearby network on this band." />
              ) : (
                <div className="min-h-0 flex-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={channels} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="2 3" vertical={false} />
                      <XAxis dataKey="channel" tick={{ fill: 'var(--subtle-foreground)', fontSize: 10, fontFamily: 'var(--font-mono)' }} axisLine={{ stroke: 'var(--chart-grid)' }} tickLine={false} tickFormatter={(v: number) => `ch ${v}`} />
                      <YAxis width={40} domain={[0, 100]} tick={{ fill: 'var(--subtle-foreground)', fontSize: 10, fontFamily: 'var(--font-mono)' }} axisLine={false} tickLine={false} tickFormatter={(v: number) => `${v}%`} />
                      <Tooltip
                        cursor={{ fill: 'var(--elevated)', opacity: 0.4 }}
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const d = payload[0]?.payload as ChannelDatum | undefined;
                          if (!d) return null;
                          return (
                            <div className="rounded-[var(--radius)] border border-border bg-elevated px-2 py-1.5 text-[11px] shadow-md">
                              <div className="font-technical text-foreground">Channel {d.channel}{d.connected ? ' · connected' : ''}</div>
                              <div className="text-muted-foreground">Estimated congestion: {d.utilization.toFixed(1)}%</div>
                              <div className="text-muted-foreground">Networks: {d.networks} · strongest {d.strongestDbm !== null ? formatDbm(d.strongestDbm) : '—'}</div>
                            </div>
                          );
                        }}
                      />
                      <Bar dataKey="utilization" radius={[2, 2, 0, 0]} isAnimationActive={false}>
                        {channels.map((c) => (
                          <Cell key={c.channel} fill={c.connected ? 'var(--primary)' : 'var(--chart-upload)'} fillOpacity={c.connected ? 0.95 : 0.55} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Panel>

            <Panel title="Connected signal over time" icon={Signal} className="col-span-12 md:col-span-5" bodyClassName="min-h-0 p-2.5" actions={<span className="flex items-center gap-1.5 text-[10px] text-subtle"><SourceBadge source="os" /><span>last 24 h</span></span>}>
              <div className="h-full">
                {hasHistory ? (
                  <MetricChart data={historyChart} dataKey="signal" label="Signal" formatValue={(v) => `${Math.round(v)} dBm`} />
                ) : (
                  <EmptyState icon={WifiOff} title="No signal history yet" detail="Signal readings are stored whenever a scan finds this computer associated with an access point. macOS may redact SSIDs without Location permission." />
                )}
              </div>
            </Panel>

            <Panel
              title="Nearby networks"
              icon={Wifi}
              className="col-span-12 md:col-span-8"
              bodyClassName="flex min-h-0 flex-col p-0"
              actions={
                <div className="relative">
                  <Search className="pointer-events-none absolute left-1.5 top-1/2 size-3 -translate-y-1/2 text-subtle" />
                  <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter SSID, BSSID, security…" className="h-6 w-44 pl-6 text-[11px]" aria-label="Filter nearby networks" />
                </div>
              }
            >
              {networks.length === 0 ? (
                <EmptyState icon={WifiOff} title="No wireless networks observed" detail={scan.message || 'The adapter scan returned no networks. On Linux this needs NetworkManager or scan permission; on macOS Wi-Fi names need Location access.'} action={<Button size="sm" variant="outline" onClick={() => void scanNow()}><Radar /> Try a scan</Button>} />
              ) : filtered.length === 0 ? (
                <EmptyState icon={Search} title="No networks match the filter" detail="Clear the search text to see all observed access points." />
              ) : (
                <div className="hn-scroll min-h-0 flex-1 overflow-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>SSID</TableHead>
                        <TableHead>BSSID</TableHead>
                        <TableHead className="text-right">Signal</TableHead>
                        <TableHead>Quality</TableHead>
                        <TableHead>Channel</TableHead>
                        <TableHead>Band</TableHead>
                        <TableHead>Security</TableHead>
                        <TableHead>Standard</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filtered.map((n: WifiNetwork) => {
                        const q = classifySignal(n.signalDbm);
                        return (
                          <TableRow key={`${n.bssid}-${n.channel}-${n.ssid}`} className={n.connected ? 'bg-primary/5' : undefined}>
                            <TableCell className="max-w-[170px]">
                              <div className="flex items-center gap-1.5">
                                {n.connected ? <Wifi className="size-3 shrink-0 text-primary" /> : null}
                                <span className="truncate font-medium text-foreground">{n.hidden || !n.ssid ? <em className="text-subtle">Hidden network</em> : n.ssid}</span>
                                {n.connected ? <Badge variant="default">connected</Badge> : null}
                              </div>
                              {n.manufacturer ? <div className="truncate text-[10px] text-subtle">{n.manufacturer}</div> : null}
                            </TableCell>
                            <TableCell className="font-technical text-[10px] text-muted-foreground">{n.bssid || '—'}</TableCell>
                            <TableCell className="text-right font-technical text-[11px]">{n.signalDbm !== null ? formatDbm(n.signalDbm) : '—'}</TableCell>
                            <TableCell><Badge variant={qualityVariant(n.quality)}>{n.quality || (n.signalDbm !== null ? q.label.toLowerCase() : 'unknown')}</Badge></TableCell>
                            <TableCell className="font-technical text-[11px]">{n.channel || '—'}{n.widthMhz ? <span className="text-subtle"> · {n.widthMhz} MHz</span> : null}</TableCell>
                            <TableCell className="font-technical text-[11px]">{n.band || '—'}</TableCell>
                            <TableCell><Badge variant={securityVariant(n.security)}>{n.security || 'Unknown'}</Badge></TableCell>
                            <TableCell className="text-[11px] text-muted-foreground">{n.standard || '—'}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </Panel>

            <Panel title="Recommendations" icon={Lightbulb} className="col-span-12 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-2.5" actions={<span className="text-[10px] text-subtle">from scan data</span>}>
              {(analysis?.recommendations ?? []).length === 0 ? (
                <EmptyState icon={Lightbulb} title="No recommendations yet" detail="Recommendations are generated from the scan: overlapping networks, weaker security, and channel congestion." />
              ) : (
                <div className="flex flex-col gap-2">
                  {(analysis?.recommendations ?? []).map((r, i) => (
                    <div key={`${r.title}-${i}`} className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                      <div className="mb-1 flex items-center gap-1.5">
                        <Badge variant={severityTone(r.severity) === 'destructive' ? 'warning' : (severityTone(r.severity) as BadgeProps['variant'])}>{r.severity}</Badge>
                        <span className="text-[11px] font-medium text-foreground">{r.title}</span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-muted-foreground">{r.detail}</p>
                    </div>
                  ))}
                </div>
              )}
              <p className="mt-2 text-[10px] leading-snug text-subtle">
                House Network never connects to nearby networks or changes radio settings. Apply channel changes on your own access point.
              </p>
            </Panel>
          </div>
        </>
      )}
    </Page>
  );
}
