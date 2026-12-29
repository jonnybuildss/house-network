'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Bluetooth, BluetoothConnected, BluetoothSearching, BatteryMedium, Info, Radar, ShieldCheck, Signal } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { MetricChart } from '@/components/charts';
import { EmptyState, ErrorState, InfoRow, LoadingBlock, Metric, Page, PageBar, Panel, SourceBadge } from '@/components/common';
import { apiFetch } from '@/lib/api';
import { formatCount, formatDateTime, humanize, timeAgo } from '@/lib/format';
import { useApi, useTimePrefs } from '@/lib/hooks';
import type { BluetoothDevice, BluetoothHistoryPoint, BluetoothScanResult } from '@/lib/types';

const TYPE_ICONS: Record<string, typeof Bluetooth> = { headphones: Bluetooth, keyboard: Bluetooth, mouse: Bluetooth, tv: Bluetooth, tracker: Bluetooth, phone: Bluetooth, computer: Bluetooth, speaker: Bluetooth };

export default function BluetoothPage() {
  const qc = useQueryClient();
  const prefs = useTimePrefs();
  const [search, setSearch] = React.useState('');
  const [filter, setFilter] = React.useState('all');
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [scanning, setScanning] = React.useState(false);

  const { data, error, isLoading, refetch, isFetching } = useApi<BluetoothScanResult>(['bluetooth'], '/api/v1/bluetooth', { refetchInterval: 4000 });

  const startScan = async () => {
    setScanning(true);
    try {
      await apiFetch('/api/v1/bluetooth/scan', { method: 'POST' });
      await qc.invalidateQueries({ queryKey: ['bluetooth'] });
      toast.success('Bluetooth scan started');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Bluetooth scan failed');
    } finally {
      setScanning(false);
    }
  };

  const devices = React.useMemo(() => data?.devices ?? [], [data]);
  const filtered = React.useMemo(() => {
    let list = devices;
    if (filter !== 'all') list = list.filter((d) => (filter === 'connected' ? d.connected : filter === 'paired' ? d.paired : d.trusted));
    const q = search.trim().toLowerCase();
    if (q) list = list.filter((d) => `${d.name} ${d.address} ${d.type} ${d.manufacturer} ${d.protocol}`.toLowerCase().includes(q));
    return list;
  }, [devices, filter, search]);

  const selected = devices.find((d) => d.id === selectedId) ?? null;
  const connected = devices.filter((d) => d.connected).length;
  const paired = devices.filter((d) => d.paired).length;
  const adapters = data?.adapters ?? [];

  return (
    <Page>
      <PageBar title="Bluetooth" description="Bluetooth Classic and Low Energy devices exposed by this computer. Not every device exposes its address, RSSI, battery, or services.">
        <Button variant="default" size="sm" onClick={() => void startScan()} disabled={scanning}>
          {data?.scanning || scanning ? <BluetoothSearching className="animate-pulse" /> : <Radar />} {data?.scanning || scanning ? 'Scanning…' : 'Start scan'}
        </Button>
        <Button variant="outline" size="icon-sm" onClick={() => void refetch()} disabled={isFetching} aria-label="Refresh Bluetooth data"><Signal className={isFetching ? 'animate-spin' : ''} /></Button>
      </PageBar>

      {error && !data ? (
        <div className="min-h-0 flex-1"><ErrorState message={error.message} onRetry={() => void refetch()} /></div>
      ) : isLoading || !data ? (
        <div className="min-h-0 flex-1"><LoadingBlock rows={8} /></div>
      ) : (
        <>
          <div className="grid shrink-0 grid-cols-2 gap-2 md:grid-cols-4">
            <Metric label="Adapters" value={adapters.length === 0 ? 'None detected' : `${adapters.filter((a) => a.powered).length}/${adapters.length} powered`} sub={adapters[0] ? `${adapters[0].name}${adapters[0].address ? ` · ${adapters[0].address}` : ''}` : 'no Bluetooth controller exposed'} icon={Bluetooth} tone={adapters.length === 0 ? 'secondary' : 'default'} />
            <Metric label="Devices found" value={formatCount(devices.length)} sub={`last scan ${timeAgo(data.scannedAt)}`} icon={BluetoothSearching} />
            <Metric label="Connected" value={formatCount(connected)} sub="currently linked to this computer" icon={BluetoothConnected} tone={connected > 0 ? 'success' : 'default'} />
            <Metric label="Paired" value={formatCount(paired)} sub={`${devices.filter((d) => d.trusted).length} marked trusted`} icon={ShieldCheck} />
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-[var(--radius)] border border-border bg-surface px-2.5 py-1.5 text-[11px]">
            <Badge variant={data.status === 'ok' ? 'success' : data.status === 'partial' ? 'warning' : data.status === 'idle' ? 'secondary' : 'destructive'}>{humanize(data.status)}</Badge>
            <span className="min-w-0 flex-1 truncate text-muted-foreground" title={data.message}>{data.message || 'Press Start scan to enumerate Bluetooth devices through the operating system.'}</span>
            <SourceBadge source={data.source || 'os'} />
          </div>

          <Panel
            title="Discovered devices"
            icon={Bluetooth}
            className="min-h-0 flex-1"
            bodyClassName="flex min-h-0 flex-col p-0"
            actions={
              <div className="flex items-center gap-1.5">
                <div className="relative hidden sm:block">
                  <BluetoothSearching className="pointer-events-none absolute left-1.5 top-1/2 size-3 -translate-y-1/2 text-subtle" />
                  <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, address, type…" className="h-6 w-44 pl-6 text-[11px]" aria-label="Search Bluetooth devices" />
                </div>
                <Select value={filter} onValueChange={setFilter}>
                  <SelectTrigger className="h-6 w-[118px] text-[11px]" aria-label="Filter Bluetooth devices"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All devices</SelectItem>
                    <SelectItem value="connected">Connected</SelectItem>
                    <SelectItem value="paired">Paired</SelectItem>
                    <SelectItem value="trusted">Trusted</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            }
            footer={<span>{filtered.length} of {devices.length} device(s). Bluetooth scan intervals and automatic scanning are configured in Settings → Monitoring.</span>}
          >
            {devices.length === 0 ? (
              <EmptyState
                icon={Bluetooth}
                title={adapters.length === 0 ? 'No Bluetooth adapter detected' : 'No Bluetooth devices listed yet'}
                detail={data.message || 'Press Start scan. On Linux this uses bluetoothctl (BlueZ); on macOS and Windows the OS device list is used. Devices that are not discoverable or paired will not appear.'}
                action={<Button size="sm" variant="outline" onClick={() => void startScan()}><Radar /> Start scan</Button>}
              />
            ) : filtered.length === 0 ? (
              <EmptyState icon={BluetoothSearching} title="No devices match the filter" detail="Clear the search or choose another filter." />
            ) : (
              <div className="hn-scroll min-h-0 flex-1 overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Device</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Protocol</TableHead>
                      <TableHead>Address</TableHead>
                      <TableHead className="text-right">RSSI</TableHead>
                      <TableHead>Battery</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Trusted</TableHead>
                      <TableHead>Last detected</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((d) => {
                      const Icon = TYPE_ICONS[d.type] ?? Bluetooth;
                      return (
                        <TableRow key={d.id} className="cursor-pointer" onClick={(e) => { if ((e.target as HTMLElement).closest('button, [role="switch"]')) return; setSelectedId(d.id); }}>
                          <TableCell className="max-w-[190px]">
                            <div className="flex items-center gap-2">
                              <Icon className="size-3.5 shrink-0 text-primary" />
                              <div className="min-w-0">
                                <div className="truncate font-medium text-foreground">{d.name || 'Unnamed device'}</div>
                                <div className="truncate text-[10px] text-subtle">{d.manufacturer || 'manufacturer not advertised'}</div>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell><Badge variant="secondary">{humanize(d.type)}</Badge></TableCell>
                          <TableCell className="text-[11px] text-muted-foreground">{d.protocol || '—'}</TableCell>
                          <TableCell className="font-technical text-[11px]">{d.address || <span className="text-subtle" title="Address not exposed by the OS">hidden</span>}</TableCell>
                          <TableCell className="text-right font-technical text-[11px]">{d.rssi !== null ? `${Math.round(d.rssi)} dBm` : <span className="text-subtle" title="RSSI is not exposed for this device">—</span>}</TableCell>
                          <TableCell className="font-technical text-[11px]">{d.battery !== null ? `${d.battery}%` : <span className="text-subtle" title="Battery level is not exposed">—</span>}</TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-1">
                              {d.connected ? <Badge variant="success">connected</Badge> : null}
                              {d.paired ? <Badge variant="info">paired</Badge> : null}
                              {d.discoverable ? <Badge variant="warning">discoverable</Badge> : null}
                              {!d.connected && !d.paired && !d.discoverable ? <Badge variant="secondary">seen</Badge> : null}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant={d.trusted ? 'success' : 'secondary'}>{d.trusted ? 'trusted' : 'unverified'}</Badge>
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-[11px]" title={formatDateTime(d.lastDetected, prefs)}>{timeAgo(d.lastDetected)}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </Panel>
        </>
      )}

      <BluetoothDetail device={selected} onClose={() => setSelectedId(null)} />
    </Page>
  );
}

function BluetoothDetail({ device, onClose }: { device: BluetoothDevice | null; onClose: () => void }) {
  const qc = useQueryClient();
  const prefs = useTimePrefs();
  const [saving, setSaving] = React.useState(false);
  const { data: hist } = useApi<{ points: BluetoothHistoryPoint[] }>(['bt-history', device?.id], device ? `/api/v1/bluetooth/${device.id}/history` : null, { enabled: !!device });

  const setTrusted = async (trusted: boolean) => {
    if (!device) return;
    setSaving(true);
    try {
      await apiFetch(`/api/v1/bluetooth/${device.id}`, { method: 'PATCH', body: { trusted } });
      await qc.invalidateQueries({ queryKey: ['bluetooth'] });
      toast.success(trusted ? 'Marked as trusted' : 'Marked as unverified');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update the Bluetooth device');
    } finally {
      setSaving(false);
    }
  };

  const points = hist?.points ?? [];
  const chartData = points.map((p) => ({ ts: p.ts, rssi: p.rssi }));

  return (
    <Sheet open={!!device} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" className="w-[min(480px,100vw)]">
        {device ? (
          <>
            <div className="shrink-0 border-b border-border px-4 py-3 pr-10">
              <SheetTitle className="flex flex-wrap items-center gap-2 text-sm">
                <Bluetooth className="size-4 text-primary" />
                {device.name || 'Unnamed Bluetooth device'}
                {device.connected ? <Badge variant="success">connected</Badge> : null}
              </SheetTitle>
              <SheetDescription className="mt-0.5 font-technical text-[11px]">{device.address || 'address not exposed'} · {device.protocol || 'protocol unknown'}</SheetDescription>
            </div>
            <div className="hn-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3">
              <div className="grid gap-x-4 md:grid-cols-2">
                <div>
                  <InfoRow label="Identifier" value={device.id} mono />
                  <InfoRow label="Type" value={humanize(device.type)} />
                  <InfoRow label="Manufacturer" value={device.manufacturer || 'Not advertised'} />
                  <InfoRow label="RSSI" value={device.rssi !== null ? `${Math.round(device.rssi)} dBm` : 'Not exposed'} mono />
                  <InfoRow label="Battery" value={device.battery !== null ? `${device.battery}%` : 'Not exposed'} />
                </div>
                <div>
                  <InfoRow label="Connected" value={device.connected ? 'Yes' : 'No'} />
                  <InfoRow label="Paired" value={device.paired ? 'Yes' : 'No'} />
                  <InfoRow label="Discoverable" value={device.discoverable ? 'Yes' : 'No'} />
                  <InfoRow label="First detected" value={formatDateTime(device.firstDetected, prefs)} />
                  <InfoRow label="Last detected" value={formatDateTime(device.lastDetected, prefs)} />
                </div>
              </div>

              <div className="mt-3">
                <div className="hn-label mb-1">Advertised services</div>
                {device.services.length === 0 ? (
                  <p className="text-[11px] text-subtle">No services were advertised or exposed by the operating system. This is common for BLE devices that only advertise when active.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {device.services.map((s) => (
                      <Badge key={s} variant="secondary">{s}</Badge>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-3 rounded-[var(--radius)] border border-border bg-card p-2.5">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-foreground">Signal strength history</span>
                  <span className="flex items-center gap-1 text-[10px] text-subtle"><BatteryMedium className="size-3" /> RSSI, last 24 h</span>
                </div>
                <div className="h-32">
                  {chartData.length > 0 ? (
                    <MetricChart data={chartData} dataKey="rssi" label="RSSI" formatValue={(v) => `${Math.round(v)} dBm`} color="var(--chart-3)" />
                  ) : (
                    <EmptyState icon={Signal} title="No RSSI history" detail="RSSI is stored when a scan reports it. Devices without an exposed RSSI have no history." />
                  )}
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                <div>
                  <Label htmlFor="bt-trusted" className="text-xs text-foreground">Trusted device</Label>
                  <p className="text-[10px] text-subtle">Trusted Bluetooth devices are grouped separately and flagged in device discovery history.</p>
                </div>
                <Switch id="bt-trusted" checked={device.trusted} disabled={saving} onCheckedChange={(v) => void setTrusted(v)} />
              </div>

              <p className="mt-2 flex items-start gap-1.5 text-[10px] leading-snug text-subtle">
                <Info className="mt-0.5 size-3 shrink-0" />
                House Network never pairs with devices, reads private data, or bypasses Bluetooth authentication. Everything shown here is what the operating system exposes to normal applications.
              </p>
            </div>
          </>
        ) : (
          <>
            <SheetTitle className="sr-only">Bluetooth device details</SheetTitle>
            <SheetDescription className="sr-only">No device selected</SheetDescription>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
