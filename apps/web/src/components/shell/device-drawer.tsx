'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Power, Radar, Save, Star, Trash2, ShieldCheck, ShieldAlert, Wifi, WifiOff } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CapabilityNotice, EmptyState, ErrorState, InfoRow, LoadingBlock, SeverityBadge, StatusBadge } from '@/components/common';
import { MetricChart } from '@/components/charts';
import { CATEGORY_ICONS, CUSTOM_DEVICE_ICONS } from '@/components/shell/nav-icons';
import { apiFetch } from '@/lib/api';
import { classifySignal, formatBps, formatBytes, formatDateTime, formatDbm, formatMs, humanize, statusTone, timeAgo } from '@/lib/format';
import { useApi, useTimePrefs, useSpeedUnit } from '@/lib/hooks';
import { useSession } from '@/lib/store';
import type { Device, DeviceDetailPayload, DevicePatch, PingStats } from '@/lib/types';

const CATEGORIES = ['computer', 'laptop', 'phone', 'tablet', 'tv', 'console', 'iot', 'camera', 'printer', 'server', 'router', 'speaker', 'watch', 'network', 'unknown'];
const ICON_CHOICES = ['', ...Object.keys(CUSTOM_DEVICE_ICONS)];

function deviceIcon(device: { category: string; customIcon?: string }) {
  const custom = device.customIcon ? CUSTOM_DEVICE_ICONS[device.customIcon] : undefined;
  return custom ?? CATEGORY_ICONS[device.category] ?? CUSTOM_DEVICE_ICONS.laptop ?? Wifi;
}

export function DeviceDrawer({ deviceId, onClose }: { deviceId: string | null; onClose: () => void }) {
  const { data, isLoading, error, refetch } = useApi<DeviceDetailPayload>(['device', deviceId], deviceId ? `/api/v1/devices/${deviceId}` : null, {
    enabled: !!deviceId,
    refetchInterval: 12000,
  });
  const device = data?.device;
  return (
    <Sheet open={!!deviceId} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" className="w-[min(600px,100vw)]">
        {isLoading && !device ? (
          <>
            <SheetTitle className="sr-only">Device details</SheetTitle>
            <SheetDescription className="sr-only">Loading device</SheetDescription>
            <LoadingBlock rows={5} className="p-4" />
          </>
        ) : error && !device ? (
          <>
            <SheetTitle className="sr-only">Device details</SheetTitle>
            <SheetDescription className="sr-only">Device could not be loaded</SheetDescription>
            <div className="p-4"><ErrorState message={error.message} onRetry={() => void refetch()} /></div>
          </>
        ) : device && data ? (
          <DeviceDetailContent key={`${device.id}:${device.updatedAt}`} device={device} data={data} onClose={onClose} />
        ) : (
          <SheetTitle className="sr-only">Device details</SheetTitle>
        )}
      </SheetContent>
    </Sheet>
  );
}

function DeviceDetailContent({ device, data, onClose }: { device: Device; data: DeviceDetailPayload; onClose: () => void }) {
  const qc = useQueryClient();
  const prefs = useTimePrefs();
  const unit = useSpeedUnit();
  const boot = useSession((s) => s.boot);
  const refreshBootstrap = useSession((s) => s.refreshBootstrap);
  const [tab, setTab] = React.useState('overview');
  const [pings, setPings] = React.useState<PingStats | null>(null);
  const [pinging, setPinging] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [displayName, setDisplayName] = React.useState(device.displayName);
  const [category, setCategory] = React.useState(device.category || 'unknown');
  const [customIcon, setCustomIcon] = React.useState(device.customIcon ?? '');
  const [trusted, setTrusted] = React.useState(device.trusted);
  const [favorite, setFavorite] = React.useState(device.favorite);
  const [tags, setTags] = React.useState(device.tags.join(', '));
  const [notes, setNotes] = React.useState(device.notes);

  const invalidate = async (id: string) => {
    await qc.invalidateQueries({ queryKey: ['devices'] });
    await qc.invalidateQueries({ queryKey: ['device', id] });
    await qc.invalidateQueries({ queryKey: ['overview'] });
    await refreshBootstrap();
  };

  const patch = async (body: DevicePatch, message: string) => {
    try {
      await apiFetch(`/api/v1/devices/${device.id}`, { method: 'PATCH', body });
      await invalidate(device.id);
      toast.success(message);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update the device');
    }
  };

  const saveSettings = async () => {
    setSaving(true);
    try {
      await apiFetch(`/api/v1/devices/${device.id}`, {
        method: 'PATCH',
        body: {
          displayName: displayName.trim(),
          category,
          customIcon,
          trusted,
          favorite,
          tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
          notes,
        } satisfies DevicePatch,
      });
      await invalidate(device.id);
      toast.success('Device settings saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save the device');
    } finally {
      setSaving(false);
    }
  };

  const wake = async () => {
    try {
      const res = await apiFetch<{ message: string }>(`/api/v1/devices/${device.id}/wake`, { method: 'POST' });
      toast.success(res.message);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Wake-on-LAN failed');
    }
  };

  const ping = async () => {
    if (!device.ipv4) return;
    setPinging(true);
    try {
      const res = await apiFetch<PingStats>('/api/v1/diagnostics/ping', { method: 'POST', body: { target: device.ipv4, count: 3 } });
      setPings(res);
      toast[res.status === 'ok' ? 'success' : 'warning'](`Ping ${device.ipv4}: ${res.explanation}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Ping failed');
    } finally {
      setPinging(false);
    }
  };

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/devices/${device.id}`, { method: 'DELETE' });
      toast.success('Device removed from inventory');
      await qc.invalidateQueries({ queryKey: ['devices'] });
      await qc.invalidateQueries({ queryKey: ['overview'] });
      await refreshBootstrap();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not remove the device');
      setConfirmDelete(false);
    }
  };

  const network = boot?.networks.find((n) => n.id === device?.networkId);
  const sig = classifySignal(device?.signal);
  const historyChart = React.useMemo(() => {
    const rows = data.history;
    return rows.map((h) => ({ ts: h.ts, download: h.downloadBps, upload: h.uploadBps, signal: h.signal }));
  }, [data.history]);
  const hasTrafficHistory = historyChart.some((h) => h.download !== null && h.download !== undefined);
  const hasSignalHistory = historyChart.some((h) => h.signal !== null && h.signal !== undefined);
  const perDeviceCap = boot?.capabilities.find((c) => c.id === 'per_device_traffic');

  return (
    <>
            <div className="flex shrink-0 items-start gap-3 border-b border-border px-4 py-3 pr-10">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-[var(--radius)] border border-primary/30 bg-primary/10">
                {React.createElement(deviceIcon(device), { className: 'size-4 text-primary' })}
              </div>
              <div className="min-w-0 flex-1">
                <SheetTitle className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="truncate">{device.name}</span>
                  {device.isLocalHost ? <Badge variant="info">this computer</Badge> : null}
                </SheetTitle>
                <SheetDescription className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-technical text-[11px]">
                  <span>{device.ipv4 || 'no IPv4'}</span>
                  {device.mac ? <span className="text-subtle">{device.mac}</span> : null}
                  <Badge variant={device.online ? 'success' : 'secondary'}>{device.online ? 'online' : 'offline'}</Badge>
                  <Badge variant={device.trusted ? 'success' : 'warning'}>{device.trusted ? 'trusted' : 'unverified'}</Badge>
                </SheetDescription>
              </div>
            </div>

            <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
              <TabsList className="mx-4 mt-2 grid h-auto shrink-0 grid-cols-4 gap-0.5">
                {([
                  ['overview', 'Overview'],
                  ['network', 'Network'],
                  ['traffic', 'Traffic'],
                  ['connections', 'Connections'],
                  ['history', 'History'],
                  ['security', 'Security'],
                  ['settings', 'Settings'],
                ] as const).map(([value, label]) => (
                  <TabsTrigger key={value} value={value} className="w-full">
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>

              <TabsContent value="overview" className="hn-scroll mt-2 min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                <div className="mb-3 flex flex-wrap gap-1.5">
                  <Button variant="outline" size="sm" onClick={() => void ping()} disabled={!device.ipv4 || pinging}>
                    <Radar /> {pinging ? 'Pinging…' : 'Ping device'}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void wake()} disabled={!device.mac}>
                    <Power /> Wake on LAN
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void patch({ favorite: !device.favorite }, device.favorite ? 'Removed from favorites' : 'Added to favorites')}>
                    <Star className={device.favorite ? 'fill-warning text-warning' : ''} /> {device.favorite ? 'Favorited' : 'Favorite'}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void patch({ trusted: !device.trusted }, device.trusted ? 'Device marked as unverified' : 'Device marked as trusted')}>
                    {device.trusted ? <ShieldAlert /> : <ShieldCheck />} {device.trusted ? 'Mark unverified' : 'Mark trusted'}
                  </Button>
                </div>
                {pings ? (
                  <div className="mb-3 rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-foreground">Last ping</span>
                      <StatusBadge status={pings.status} />
                    </div>
                    <p className="mt-1 text-muted-foreground">{pings.explanation}</p>
                    <div className="mt-1 font-technical text-[10px] text-subtle">min {formatMs(pings.minMs)} · avg {formatMs(pings.avgMs)} · max {formatMs(pings.maxMs)} · loss {pings.lossPct}%</div>
                  </div>
                ) : null}
                <div className="grid gap-x-4 md:grid-cols-2">
                  <div>
                    <InfoRow label="Hostname" value={device.hostname || '—'} />
                    <InfoRow label="Category" value={humanize(device.category)} />
                    <InfoRow label="Manufacturer" value={device.manufacturer || '—'} />
                    <InfoRow label="Model" value={device.model || '—'} />
                    <InfoRow label="Operating system" value={device.os || '—'} />
                    <InfoRow label="Connection" value={device.connectionType === 'wifi' ? `Wi-Fi · ${device.accessPoint || 'SSID unavailable'}` : humanize(device.connectionType)} />
                    <InfoRow label="Network" value={network?.name ?? (device.networkId || '—')} />
                    <InfoRow label="Signal" value={device.signal !== null ? `${formatDbm(device.signal)} · ${sig.label}` : 'unavailable'} />
                  </div>
                  <div>
                    <InfoRow label="First seen" value={formatDateTime(device.firstSeen, prefs)} />
                    <InfoRow label="Last seen" value={`${timeAgo(device.lastSeen)} (${formatDateTime(device.lastSeen, prefs)})`} />
                    <InfoRow label="Connected since" value={device.connectedSince ? formatDateTime(device.connectedSince, prefs) : '—'} />
                    <InfoRow label="Last IP change" value={device.lastIpChange ? formatDateTime(device.lastIpChange, prefs) : '—'} />
                    <InfoRow label="Identification" value={<StatusBadge status={device.source === 'local_host' ? 'verified' : device.source === 'router' ? 'verified' : 'observed'} label={`${humanize(device.source)} · ${device.confidence}`} />} />
                    <InfoRow label="Randomized MAC" value={device.randomizedMac ? 'Yes (private Wi-Fi address)' : 'No'} />
                    <InfoRow label="Tags" value={device.tags.length ? device.tags.join(', ') : '—'} />
                    <InfoRow label="Notes" value={device.notes || '—'} />
                  </div>
                </div>
                <p className="mt-2 text-[10px] text-subtle">
                  Values came from: {humanize(device.source)}. Hostname and vendor are inferred when a device does not announce itself; treat them as best-effort, not verified facts.
                </p>
              </TabsContent>

              <TabsContent value="network" className="hn-scroll mt-2 min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                <div className="grid gap-x-4 md:grid-cols-2">
                  <div>
                    <InfoRow label="IPv4" value={device.ipv4 || '—'} mono copy={device.ipv4 || undefined} />
                    <InfoRow label="IPv6" value={device.ipv6 || '—'} mono copy={device.ipv6 || undefined} />
                    <InfoRow label="MAC address" value={device.mac || '—'} mono copy={device.mac || undefined} />
                    <InfoRow label="Subnet" value={device.subnet || '—'} mono />
                    <InfoRow label="VLAN" value={device.vlan || '—'} mono />
                  </div>
                  <div>
                    <InfoRow label="Network profile" value={network?.name ?? '—'} />
                    <InfoRow label="Interface" value={network?.interface || '—'} mono />
                    <InfoRow label="Gateway" value={network?.gateway || '—'} mono copy={network?.gateway || undefined} />
                    <InfoRow label="Access point" value={device.accessPoint || '—'} />
                    <InfoRow label="Router integration" value={device.routerId || '—'} mono />
                  </div>
                </div>
                <div className="mt-3">
                  <div className="hn-label mb-1.5">Observed network services</div>
                  {device.openServices.length === 0 ? (
                    <p className="text-[11px] text-subtle">No open services were observed on common ports. This is not a full port scan.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {device.openServices.map((s) => (
                        <span key={`${s.protocol}-${s.port}`} className="inline-flex items-center gap-1 rounded-[2px] border border-border bg-surface px-1.5 py-0.5 font-technical text-[11px] text-foreground">
                          {s.protocol}/{s.port} <span className="text-subtle">{s.service}</span>
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="mt-1.5 text-[10px] text-subtle">Services are detected only during authorized scans of your authorized subnets (common TCP ports). Closed or filtered ports cannot be told apart from here.</p>
                </div>
              </TabsContent>

              <TabsContent value="traffic" className="hn-scroll mt-2 min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                  <div className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                    <div className="hn-label">Download now</div>
                    <div className="mt-1 font-technical text-sm font-semibold text-primary">{device.downloadBps !== null ? formatBps(device.downloadBps, unit) : 'Unavailable'}</div>
                  </div>
                  <div className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                    <div className="hn-label">Upload now</div>
                    <div className="mt-1 font-technical text-sm font-semibold text-accent-2">{device.uploadBps !== null ? formatBps(device.uploadBps, unit) : 'Unavailable'}</div>
                  </div>
                  <div className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                    <div className="hn-label">Total received</div>
                    <div className="mt-1 font-technical text-sm font-semibold">{device.totalRxBytes > 0 || device.downloadBps !== null ? formatBytes(device.totalRxBytes) : 'Unavailable'}</div>
                  </div>
                  <div className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                    <div className="hn-label">Total sent</div>
                    <div className="mt-1 font-technical text-sm font-semibold">{device.totalTxBytes > 0 || device.uploadBps !== null ? formatBytes(device.totalTxBytes) : 'Unavailable'}</div>
                  </div>
                </div>
                <div className="mt-3 rounded-[var(--radius)] border border-border bg-card p-2.5">
                  <div className="mb-1 text-[11px] font-semibold text-foreground">Download throughput history</div>
                  <div className="h-36">
                    {hasTrafficHistory ? (
                      <MetricChart data={historyChart.map((h) => ({ ts: h.ts, download: h.download }))} dataKey="download" label="Download" formatValue={(v) => formatBps(v, unit, 0)} />
                    ) : (
                      <EmptyState icon={Radar} title="No per-device traffic history" detail="This device has no measured bandwidth source. Per-device counters need a router integration that exposes client byte counters. Values stay unavailable instead of showing zero." />
                    )}
                  </div>
                </div>
                {!device.isLocalHost && !hasTrafficHistory ? <CapabilityNotice capability={perDeviceCap} className="mt-3" /> : null}
                <p className="mt-2 text-[10px] text-subtle">
                  {device.isLocalHost
                    ? 'Measured by the operating system interface counters for this computer. This is the only source of traffic that includes all protocols without extra permissions.'
                    : 'Provided by the router integration (client counters). House Network never estimates per-device traffic from other sources.'}
                </p>
              </TabsContent>

              <TabsContent value="connections" className="mt-2 flex min-h-0 flex-1 flex-col px-4 pb-4">
                <div className="hn-scroll min-h-0 flex-1 overflow-auto rounded-[var(--radius)] border border-border">
                  {data.connections.length === 0 ? (
                    <EmptyState title="No connections observed for this device" detail="Connection metadata is collected for sockets owned by the user running House Network. Other devices' sockets are not visible from this computer." />
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Remote</TableHead>
                          <TableHead>Service</TableHead>
                          <TableHead>State</TableHead>
                          <TableHead>Process</TableHead>
                          <TableHead>Active</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.connections.map((c) => (
                          <TableRow key={c.id}>
                            <TableCell className="font-technical text-[11px]">{c.hostname || c.remoteIp}:{c.remotePort}</TableCell>
                            <TableCell>{c.service || c.protocol}</TableCell>
                            <TableCell className="font-technical text-[10px]">{c.state}</TableCell>
                            <TableCell className="text-[11px] text-muted-foreground">{c.processName || '—'}</TableCell>
                            <TableCell>{c.active ? <Badge variant="success">active</Badge> : <Badge variant="secondary">closed</Badge>}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </div>
              </TabsContent>

              <TabsContent value="history" className="hn-scroll mt-2 min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                <div className="rounded-[var(--radius)] border border-border bg-card p-2.5">
                  <div className="mb-1 text-[11px] font-semibold text-foreground">Signal history (dBm)</div>
                  <div className="h-36">
                    {hasSignalHistory ? (
                      <MetricChart data={historyChart.map((h) => ({ ts: h.ts, signal: h.signal }))} dataKey="signal" label="Signal" formatValue={(v) => `${Math.round(v)} dBm`} color="var(--chart-3)" />
                    ) : (
                      <EmptyState icon={WifiOff} title="No signal history" detail="Signal strength is recorded only while Wi-Fi scans observe this device's access point." />
                    )}
                  </div>
                </div>
                <div className="hn-scroll mt-3 max-h-56 overflow-auto rounded-[var(--radius)] border border-border">
                  {data.history.length === 0 ? (
                    <EmptyState title="No history samples yet" detail="History accumulates while monitoring runs. Samples are pruned by your retention settings." />
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Time</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Download</TableHead>
                          <TableHead>Upload</TableHead>
                          <TableHead>Signal</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {[...data.history].reverse().map((h, i) => (
                          <TableRow key={`${h.ts}-${i}`}>
                            <TableCell className="font-technical text-[10px]">{formatDateTime(h.ts, prefs)}</TableCell>
                            <TableCell>{h.online ? <Badge variant="success">online</Badge> : <Badge variant="secondary">offline</Badge>}</TableCell>
                            <TableCell className="font-technical text-[11px]">{h.downloadBps !== null ? formatBps(h.downloadBps, unit) : '—'}</TableCell>
                            <TableCell className="font-technical text-[11px]">{h.uploadBps !== null ? formatBps(h.uploadBps, unit) : '—'}</TableCell>
                            <TableCell className="font-technical text-[11px]">{h.signal !== null ? formatDbm(h.signal) : '—'}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </div>
              </TabsContent>

              <TabsContent value="security" className="hn-scroll mt-2 min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                <div className="hn-label mb-1.5">Findings for this device</div>
                {data.findings.length === 0 ? (
                  <p className="text-[11px] text-subtle">No security findings reference this device. That does not prove it is secure; only that no rule matched measured evidence.</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {data.findings.map((f) => (
                      <div key={f.id} className="rounded-[var(--radius)] border border-border bg-surface p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-foreground">{f.title}</span>
                          <span className="flex items-center gap-1.5"><SeverityBadge severity={f.severity} /><StatusBadge status={f.status} /></span>
                        </div>
                        <p className="mt-1 text-[11px] text-muted-foreground">{f.description}</p>
                        <p className="mt-1 text-[11px] text-subtle">Recommendation: {f.recommendation}</p>
                        <p className="mt-1 font-technical text-[10px] text-subtle">Detected {formatDateTime(f.detectedAt, prefs)} · {f.confirmed ? 'confirmed by measurement' : 'potential concern'}</p>
                      </div>
                    ))}
                  </div>
                )}
                <div className="hn-label mb-1.5 mt-3">Alerts for this device</div>
                {data.alerts.length === 0 ? (
                  <p className="text-[11px] text-subtle">No alerts have been raised for this device.</p>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {data.alerts.map((a) => (
                      <div key={a.id} className="flex items-start justify-between gap-2 rounded-[var(--radius)] border border-border bg-surface px-2.5 py-1.5 text-[11px]">
                        <div>
                          <div className="font-medium text-foreground">{a.title}</div>
                          <div className="text-muted-foreground">{a.message}</div>
                        </div>
                        <Badge variant={statusTone(a.status) === 'success' ? 'success' : statusTone(a.status) === 'warning' ? 'warning' : 'secondary'}>{a.status}</Badge>
                      </div>
                    ))}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="settings" className="hn-scroll mt-2 min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                <div className="grid gap-3">
                  <div className="grid gap-1">
                    <Label htmlFor="dev-name">Display name</Label>
                    <Input id="dev-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder={device.hostname || device.name} maxLength={80} />
                    <p className="text-[10px] text-subtle">Leave blank to use the detected hostname ({device.hostname || 'none'}).</p>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="grid gap-1">
                      <Label htmlFor="dev-cat">Category</Label>
                      <Select value={category} onValueChange={setCategory}>
                        <SelectTrigger id="dev-cat"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {CATEGORIES.map((c) => (
                            <SelectItem key={c} value={c}>{humanize(c)}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="grid gap-1">
                      <Label htmlFor="dev-icon">Custom icon</Label>
                      <Select value={customIcon || 'default'} onValueChange={(v) => setCustomIcon(v === 'default' ? '' : v)}>
                        <SelectTrigger id="dev-icon"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {ICON_CHOICES.map((c) => (
                            <SelectItem key={c || 'default'} value={c || 'default'}>{c ? humanize(c) : 'Default for category'}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="flex items-center justify-between rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                    <div>
                      <Label htmlFor="dev-trusted" className="text-xs text-foreground">Trusted device</Label>
                      <p className="text-[10px] text-subtle">Trusted devices are excluded from “unknown device” findings and alerts.</p>
                    </div>
                    <Switch id="dev-trusted" checked={trusted} onCheckedChange={setTrusted} />
                  </div>
                  <div className="flex items-center justify-between rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                    <div>
                      <Label htmlFor="dev-fav" className="text-xs text-foreground">Favorite</Label>
                      <p className="text-[10px] text-subtle">Pinned first in lists for quick access.</p>
                    </div>
                    <Switch id="dev-fav" checked={favorite} onCheckedChange={setFavorite} />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="dev-tags">Tags</Label>
                    <Input id="dev-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="work, trusted, living-room" />
                    <p className="text-[10px] text-subtle">Comma separated, up to 12 tags.</p>
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="dev-notes">Notes</Label>
                    <Textarea id="dev-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything you want to remember about this device." maxLength={2000} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" onClick={() => void saveSettings()} disabled={saving}>
                      <Save /> {saving ? 'Saving…' : 'Save changes'}
                    </Button>
                    {confirmDelete ? (
                      <div className="flex items-center gap-1.5 rounded-[var(--radius)] border border-destructive/40 bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
                        Remove this device from the inventory?
                        <Button variant="destructive" size="sm" onClick={() => void remove()}>Confirm remove</Button>
                        <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>Cancel</Button>
                      </div>
                    ) : (
                      <Button variant="destructive" size="sm" onClick={() => setConfirmDelete(true)} disabled={device.isLocalHost} title={device.isLocalHost ? 'The local computer cannot be removed' : undefined}>
                        <Trash2 /> Remove device
                      </Button>
                    )}
                  </div>
                  <p className="text-[10px] text-subtle">Removing a device deletes it from the inventory. It will be discovered again on the next scan or router poll if it is still on the network.</p>
                </div>
              </TabsContent>
            </Tabs>
    </>
  );
}
