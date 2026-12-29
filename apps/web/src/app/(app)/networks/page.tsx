'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { Cable, Cpu, Download, Layers, Network, Pencil, Plus, Radar, RefreshCw, Server, Shield, Star, Trash2, Upload, UserRound, Wifi, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState, ErrorState, InfoRow, InlineNote, LoadingBlock, Metric, Page, PageBar, Panel, SourceBadge } from '@/components/common';
import { apiDownload, apiFetch } from '@/lib/api';
import { formatDateTime, humanize, timeAgo } from '@/lib/format';
import { useApi, useTimePrefs } from '@/lib/hooks';
import { useSession } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { NetworkProfile, RouterIntegration } from '@/lib/types';

const KINDS = ['primary', 'guest', 'ethernet', 'mesh', 'vlan', 'iot'];
const ICONS = ['wifi', 'cable', 'shield', 'mesh', 'vlan', 'guest', 'iot', 'server', 'star'];
const CONNECTION_TYPES = ['wifi', 'ethernet', 'unknown'];
const ICON_MAP: Record<string, typeof Wifi> = { wifi: Wifi, cable: Cable, shield: Shield, mesh: Network, vlan: Layers, guest: UserRound, iot: Cpu, server: Server, star: Star };

interface NetworksResponse {
  networks: NetworkProfile[];
}

interface RoutersResponse {
  integrations: RouterIntegration[];
}

interface FormState {
  name: string;
  kind: string;
  ssid: string;
  bssid: string;
  gateway: string;
  subnet: string;
  dns: string;
  interface: string;
  connectionType: string;
  security: string;
  icon: string;
  color: string;
  monitored: boolean;
  authorizedSubnets: string;
  routerId: string;
  isActive: boolean;
}

const BLANK: FormState = {
  name: '',
  kind: 'primary',
  ssid: '',
  bssid: '',
  gateway: '',
  subnet: '',
  dns: '',
  interface: '',
  connectionType: 'wifi',
  security: '',
  icon: 'wifi',
  color: '#00E6A0',
  monitored: true,
  authorizedSubnets: '',
  routerId: '',
  isActive: false,
};

function toForm(n: NetworkProfile): FormState {
  return {
    name: n.name,
    kind: n.kind || 'primary',
    ssid: n.ssid || '',
    bssid: n.bssid || '',
    gateway: n.gateway || '',
    subnet: n.subnet || '',
    dns: (n.dns ?? []).join(', '),
    interface: n.interface || '',
    connectionType: n.connectionType || 'unknown',
    security: n.security || '',
    icon: n.icon || 'wifi',
    color: n.color || '#00E6A0',
    monitored: n.monitored,
    authorizedSubnets: (n.authorizedSubnets ?? []).join('\n'),
    routerId: n.routerId || '',
    isActive: n.isActive,
  };
}

function splitList(s: string): string[] {
  return s.split(/[\n,]+/).map((v) => v.trim()).filter(Boolean);
}

function formPayload(f: FormState) {
  return {
    name: f.name.trim(),
    kind: f.kind,
    ssid: f.ssid.trim(),
    bssid: f.bssid.trim(),
    gateway: f.gateway.trim(),
    subnet: f.subnet.trim(),
    dns: splitList(f.dns),
    interface: f.interface === 'none' ? '' : f.interface,
    connectionType: f.connectionType,
    security: f.security.trim(),
    icon: f.icon,
    color: f.color.trim(),
    monitored: f.monitored,
    authorizedSubnets: splitList(f.authorizedSubnets),
    routerId: f.routerId === 'none' ? '' : f.routerId,
    isActive: f.isActive,
  };
}

export default function NetworksPage() {
  const qc = useQueryClient();
  const prefs = useTimePrefs();
  const boot = useSession((s) => s.boot);
  const refreshBootstrap = useSession((s) => s.refreshBootstrap);
  const setActiveInterface = useSession((s) => s.setActiveInterface);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [formOpen, setFormOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<NetworkProfile | null>(null);
  const [form, setForm] = React.useState<FormState>(BLANK);
  const [saving, setSaving] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<NetworkProfile | null>(null);
  const [importOpen, setImportOpen] = React.useState(false);
  const [importText, setImportText] = React.useState('');
  const [importing, setImporting] = React.useState(false);
  const [discovering, setDiscovering] = React.useState(false);

  const { data, error, isLoading, refetch, isFetching } = useApi<NetworksResponse>(['networks'], '/api/v1/networks', { refetchInterval: 10000 });
  const { data: routersRes } = useApi<RoutersResponse>(['routers'], '/api/v1/routers', { staleTime: 30000 });

  const networks = data?.networks ?? [];
  const routers = routersRes?.integrations ?? [];
  const selected = networks.find((n) => n.id === selectedId) ?? networks[0] ?? null;
  const interfaces = boot?.interfaces ?? [];

  const afterChange = async () => {
    await qc.invalidateQueries({ queryKey: ['networks'] });
    await qc.invalidateQueries({ queryKey: ['overview'] });
    await refreshBootstrap();
  };

  const discover = async () => {
    setDiscovering(true);
    try {
      const res = await apiFetch<NetworksResponse>('/api/v1/networks/discover', { method: 'POST' });
      await afterChange();
      toast.success(`Connected networks refreshed (${res.networks.length} profile(s) saved)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not refresh connected networks');
    } finally {
      setDiscovering(false);
    }
  };

  const openCreate = () => {
    setEditing(null);
    setForm(BLANK);
    setFormOpen(true);
  };

  const openEdit = (n: NetworkProfile) => {
    setEditing(n);
    setForm(toForm(n));
    setFormOpen(true);
  };

  const saveForm = async () => {
    if (!form.name.trim()) {
      toast.error('Enter a network name');
      return;
    }
    setSaving(true);
    try {
      const body = formPayload(form);
      if (editing) {
        await apiFetch(`/api/v1/networks/${editing.id}`, { method: 'PATCH', body });
        toast.success('Network profile updated');
      } else {
        await apiFetch('/api/v1/networks', { method: 'POST', body });
        toast.success('Network profile created');
      }
      await afterChange();
      setFormOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save the network profile');
    } finally {
      setSaving(false);
    }
  };

  const activate = async (n: NetworkProfile) => {
    setBusy(`activate-${n.id}`);
    try {
      await apiFetch(`/api/v1/networks/${n.id}/activate`, { method: 'POST' });
      await afterChange();
      if (n.interface) setActiveInterface(n.interface);
      toast.success(`“${n.name}” is now the active network`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not activate the profile');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!deleteTarget) return;
    setBusy(`delete-${deleteTarget.id}`);
    try {
      await apiFetch(`/api/v1/networks/${deleteTarget.id}`, { method: 'DELETE' });
      await afterChange();
      setDeleteTarget(null);
      setSelectedId(null);
      toast.success('Network profile deleted');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete the profile');
    } finally {
      setBusy(null);
    }
  };

  const exportProfiles = async () => {
    try {
      await apiDownload('/api/v1/networks/export', 'house-network-profiles.json');
      toast.success('Network profiles exported');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    }
  };

  const readImportFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 1_000_000) {
      toast.error('That file is larger than 1 MB — it is not a network profile export');
      return;
    }
    setImportText(await file.text());
  };

  const runImport = async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(importText);
    } catch {
      toast.error('The pasted text is not valid JSON');
      return;
    }
    const list = (parsed as { networks?: unknown }).networks;
    if (!Array.isArray(list) || list.length === 0) {
      toast.error('Expected a JSON object with a non-empty “networks” array (the format written by Export)');
      return;
    }
    setImporting(true);
    try {
      const res = await apiFetch<{ networks: NetworkProfile[]; imported: number }>('/api/v1/networks/import', { method: 'POST', body: { networks: list } });
      await afterChange();
      setImportOpen(false);
      setImportText('');
      toast.success(`Imported ${res.imported} network profile(s)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  const connectedCount = networks.filter((n) => n.connected).length;
  const monitoredCount = networks.filter((n) => n.monitored).length;
  const selectedIcon = selected ? ICON_MAP[selected.icon] ?? Wifi : Wifi;
  const SelectedIcon = selectedIcon;

  return (
    <Page>
      <PageBar title="Networks" description="Saved network profiles you own or are authorized to monitor. Discovering a nearby Wi-Fi network never grants access to its traffic.">
        <Button variant="default" size="sm" onClick={() => void discover()} disabled={discovering}><Radar className={discovering ? 'animate-pulse' : ''} /> {discovering ? 'Refreshing…' : 'Discover connected'}</Button>
        <Button variant="outline" size="sm" onClick={openCreate}><Plus /> New profile</Button>
        <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}><Upload /> Import</Button>
        <Button variant="outline" size="sm" onClick={() => void exportProfiles()}><Download /> Export</Button>
        <Button variant="outline" size="icon-sm" onClick={() => void refetch()} disabled={isFetching} aria-label="Refresh networks"><RefreshCw className={isFetching ? 'animate-spin' : ''} /></Button>
      </PageBar>

      {error && !data ? (
        <div className="min-h-0 flex-1"><ErrorState message={error.message} onRetry={() => void refetch()} /></div>
      ) : isLoading || !data ? (
        <div className="min-h-0 flex-1"><LoadingBlock rows={8} /></div>
      ) : (
        <>
          <div className="grid shrink-0 grid-cols-2 gap-2 md:grid-cols-4">
            <Metric label="Saved profiles" value={String(networks.length)} sub={`${networks.filter((n) => n.detected).length} detected, ${networks.filter((n) => !n.detected).length} manual`} icon={Layers} />
            <Metric label="Connected now" value={String(connectedCount)} sub="matching an up interface and subnet" icon={Zap} tone={connectedCount > 0 ? 'success' : 'secondary'} />
            <Metric label="Monitoring" value={`${monitoredCount}/${networks.length}`} sub="profiles with monitoring enabled" icon={Shield} tone={monitoredCount > 0 ? 'success' : 'secondary'} />
            <Metric label="Active profile" value={boot?.settings.activeNetworkId ? networks.find((n) => n.id === boot.settings.activeNetworkId)?.name ?? '—' : 'None selected'} sub={`${boot?.settings.monitoredInterfaces.length ?? 0} monitored interface(s)`} icon={Star} tone="info" />
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-12 gap-2.5">
            <Panel
              title="Network profiles"
              icon={Network}
              className="col-span-12 md:col-span-7"
              bodyClassName="hn-scroll min-h-0 overflow-y-auto p-0"
              footer={<span>Only monitor networks you own or administer and that are reachable through a configured interface or router integration. Profiles marked detected come from interfaces on this computer.</span>}
              actions={<span className="text-[10px] text-subtle">refreshes every 10 s</span>}
            >
              {networks.length === 0 ? (
                <EmptyState
                  icon={Network}
                  title="No network profiles yet"
                  detail="Press Discover connected to detect the network this computer is on, or create a profile manually for an authorized network (guest, Ethernet, mesh node, or VLAN)."
                  action={<div className="flex gap-1.5"><Button size="sm" variant="outline" onClick={() => void discover()}><Radar /> Discover connected</Button><Button size="sm" onClick={openCreate}><Plus /> New profile</Button></div>}
                />
              ) : (
                <div className="divide-y divide-border/60">
                  {networks.map((n) => {
                    const Icon = ICON_MAP[n.icon] ?? Wifi;
                    return (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => setSelectedId(n.id)}
                        className={cn('flex w-full items-start gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-elevated/60 focus-visible:outline-1.5 focus-visible:outline-inset focus-visible:outline-ring', selected?.id === n.id && 'bg-primary/5')}
                      >
                        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-[var(--radius)] border border-border bg-surface" style={{ color: n.color || 'var(--primary)' }}>
                          <Icon className="size-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-medium text-foreground">{n.name}</span>
                            {n.isActive ? <Badge variant="default">active</Badge> : null}
                            {n.connected ? <Badge variant="success">connected</Badge> : null}
                            <Badge variant="secondary">{humanize(n.kind)}</Badge>
                            {!n.monitored ? <Badge variant="outline">not monitored</Badge> : null}
                            {n.detected ? <Badge variant="info">detected</Badge> : null}
                          </span>
                          <span className="mt-1 block truncate font-technical text-[11px] text-muted-foreground">
                            {[n.ssid || 'no SSID', n.cidr || n.subnet || 'no subnet', n.interface || 'no interface'].join(' · ')}
                          </span>
                          <span className="mt-0.5 block text-[10px] text-subtle">
                            {n.deviceCount} device(s) · {n.connectionType || 'unknown'} · {n.monitored ? `last monitored ${n.lastMonitoredAt ? timeAgo(n.lastMonitoredAt) : 'not yet'}` : 'monitoring disabled'}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </Panel>

            <Panel title="Profile details" icon={SelectedIcon} className="col-span-12 md:col-span-5" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
              {!selected ? (
                <EmptyState icon={Layers} title="Select a profile" detail="Select a saved network to see its gateway, subnet, interface, and monitoring state, or create a new profile." />
              ) : (
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="text-sm font-semibold text-foreground">{selected.name}</h3>
                        <span className="inline-block size-2.5 rounded-[2px]" style={{ backgroundColor: selected.color || '#00E6A0' }} aria-label="Profile color" />
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {selected.isActive ? <Badge variant="default">active</Badge> : null}
                        {selected.connected ? <Badge variant="success">connected</Badge> : <Badge variant="secondary">not connected</Badge>}
                        <Badge variant="secondary">{humanize(selected.kind)}</Badge>
                        <Badge variant={selected.monitored ? 'info' : 'outline'}>{selected.monitored ? 'monitored' : 'not monitored'}</Badge>
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button variant="outline" size="icon-sm" onClick={() => openEdit(selected)} aria-label="Edit profile" title="Edit profile"><Pencil /></Button>
                      <Button variant="outline" size="icon-sm" onClick={() => setDeleteTarget(selected)} aria-label="Delete profile" title="Delete profile" className="hover:text-destructive"><Trash2 /></Button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {!selected.isActive ? (
                      <Button size="sm" onClick={() => void activate(selected)} disabled={busy === `activate-${selected.id}`}><Zap /> {busy === `activate-${selected.id}` ? 'Activating…' : 'Make active'}</Button>
                    ) : null}
                    {selected.interface ? (
                      <Button size="sm" variant="outline" onClick={() => void discover()}><Radar /> Re-verify</Button>
                    ) : null}
                  </div>

                  <div className="grid gap-x-4 sm:grid-cols-2">
                    <div>
                      <InfoRow label="SSID" value={selected.ssid || '—'} />
                      <InfoRow label="BSSID" value={selected.bssid || '—'} mono />
                      <InfoRow label="Gateway" value={selected.gateway || '—'} mono />
                      <InfoRow label="Subnet" value={selected.subnet || '—'} mono />
                      <InfoRow label="Subnet mask" value={selected.subnetMask || '—'} mono />
                      <InfoRow label="CIDR" value={selected.cidr || '—'} mono />
                      <InfoRow label="DNS servers" value={(selected.dns ?? []).length > 0 ? (selected.dns ?? []).join(', ') : '—'} mono />
                    </div>
                    <div>
                      <InfoRow label="Interface" value={selected.interface || '—'} mono />
                      <InfoRow label="Connection type" value={humanize(selected.connectionType || 'unknown')} />
                      <InfoRow label="Security" value={selected.security || 'Not reported'} />
                      <InfoRow label="Signal" value={selected.signal !== null && selected.signal !== undefined ? `${Math.round(selected.signal)} dBm` : '—'} mono />
                      <InfoRow label="Connected devices" value={String(selected.deviceCount)} />
                      <InfoRow label="Router integration" value={routers.find((r) => r.id === selected.routerId)?.name || 'None linked'} />
                      <InfoRow label="Last monitored" value={selected.lastMonitoredAt ? formatDateTime(selected.lastMonitoredAt, prefs) : 'Never'} />
                    </div>
                  </div>

                  <div>
                    <div className="hn-label mb-1">Authorized subnets for discovery</div>
                    {(selected.authorizedSubnets ?? []).length === 0 ? (
                      <p className="text-[11px] text-subtle">Only the profile subnet is treated as authorized. Add extra CIDRs when editing the profile.</p>
                    ) : (
                      <div className="flex flex-wrap gap-1">{(selected.authorizedSubnets ?? []).map((s) => <Badge key={s} variant="secondary" className="font-technical">{s}</Badge>)}</div>
                    )}
                  </div>

                  <div className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
                    <div className="mb-1 flex items-center justify-between"><span className="font-medium text-foreground">Per-device traffic source</span><SourceBadge source={selected.routerId ? 'router' : 'unavailable'} /></div>
                    {selected.routerId
                      ? 'This profile is linked to a router integration. Per-client traffic appears when the router API reports it; otherwise values stay unavailable rather than zero.'
                      : 'No router integration is linked, so per-device traffic and device blocking stay unavailable. Traffic counters on this computer still measure this PC’s interface traffic.'}{' '}
                    <Link href="/settings/" className="text-primary underline-offset-2 hover:underline">Configure router integrations</Link>
                  </div>
                </div>
              )}
            </Panel>
          </div>
        </>
      )}

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit “${editing.name}”` : 'New network profile'}</DialogTitle>
            <DialogDescription>
              Save a network you own or are authorized to monitor. Subnet must be a private CIDR such as 192.168.1.0/24. Only interfaces present on this computer can be selected.
            </DialogDescription>
          </DialogHeader>
          <div className="hn-scroll grid max-h-[60vh] gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2">
            <div className="grid gap-1">
              <Label htmlFor="net-name">Name *</Label>
              <Input id="net-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Home Wi-Fi" maxLength={80} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="net-kind">Kind</Label>
              <Select value={form.kind} onValueChange={(v) => setForm({ ...form, kind: v })}>
                <SelectTrigger id="net-kind"><SelectValue /></SelectTrigger>
                <SelectContent>{KINDS.map((k) => (<SelectItem key={k} value={k}>{humanize(k)}</SelectItem>))}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="net-ssid">SSID (wireless)</Label>
              <Input id="net-ssid" value={form.ssid} onChange={(e) => setForm({ ...form, ssid: e.target.value })} placeholder="MyWiFi" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="net-bssid">BSSID (access point MAC)</Label>
              <Input id="net-bssid" value={form.bssid} onChange={(e) => setForm({ ...form, bssid: e.target.value })} placeholder="A4:83:E7:00:11:22" className="font-technical" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="net-gw">Gateway</Label>
              <Input id="net-gw" value={form.gateway} onChange={(e) => setForm({ ...form, gateway: e.target.value })} placeholder="192.168.1.1" className="font-technical" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="net-subnet">Subnet (CIDR)</Label>
              <Input id="net-subnet" value={form.subnet} onChange={(e) => setForm({ ...form, subnet: e.target.value })} placeholder="192.168.1.0/24" className="font-technical" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="net-dns">DNS servers (comma separated)</Label>
              <Input id="net-dns" value={form.dns} onChange={(e) => setForm({ ...form, dns: e.target.value })} placeholder="1.1.1.1, 9.9.9.9" className="font-technical" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="net-iface">Monitored interface</Label>
              <Select value={form.interface || 'none'} onValueChange={(v) => setForm({ ...form, interface: v })}>
                <SelectTrigger id="net-iface"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No interface (router-only)</SelectItem>
                  {interfaces.map((i) => (<SelectItem key={i.name} value={i.name}>{i.name}{i.subnet ? ` · ${i.subnet}` : ''}</SelectItem>))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="net-conn">Connection type</Label>
              <Select value={form.connectionType} onValueChange={(v) => setForm({ ...form, connectionType: v })}>
                <SelectTrigger id="net-conn"><SelectValue /></SelectTrigger>
                <SelectContent>{CONNECTION_TYPES.map((c) => (<SelectItem key={c} value={c}>{humanize(c)}</SelectItem>))}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="net-sec">Security type</Label>
              <Input id="net-sec" value={form.security} onChange={(e) => setForm({ ...form, security: e.target.value })} placeholder="WPA2-PSK / WPA3" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="net-icon">Icon</Label>
              <Select value={form.icon} onValueChange={(v) => setForm({ ...form, icon: v })}>
                <SelectTrigger id="net-icon"><SelectValue /></SelectTrigger>
                <SelectContent>{ICONS.map((i) => (<SelectItem key={i} value={i}>{humanize(i)}</SelectItem>))}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="net-color">Color (hex)</Label>
              <div className="flex gap-1.5">
                <Input id="net-color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} placeholder="#00E6A0" className="font-technical" />
                <input type="color" aria-label="Pick profile color" value={/^#[0-9A-Fa-f]{6}$/.test(form.color) ? form.color : '#00E6A0'} onChange={(e) => setForm({ ...form, color: e.target.value.toUpperCase() })} className="h-8 w-9 shrink-0 cursor-pointer rounded-[var(--radius)] border border-border bg-surface p-0.5" />
              </div>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="net-router">Router integration (optional)</Label>
              <Select value={form.routerId || 'none'} onValueChange={(v) => setForm({ ...form, routerId: v })}>
                <SelectTrigger id="net-router"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No router integration</SelectItem>
                  {routers.map((r) => (<SelectItem key={r.id} value={r.id}>{r.name} ({r.type})</SelectItem>))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor="net-auth">Additional authorized subnets (one per line or comma separated)</Label>
              <Textarea id="net-auth" value={form.authorizedSubnets} onChange={(e) => setForm({ ...form, authorizedSubnets: e.target.value })} placeholder={'192.168.20.0/24\n192.168.30.0/24'} className="min-h-16 font-technical text-[11px]" rows={2} />
            </div>
            <div className="flex flex-wrap gap-4 sm:col-span-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <Switch checked={form.monitored} onCheckedChange={(v) => setForm({ ...form, monitored: v })} /> Monitor this network
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <Switch checked={form.isActive} onCheckedChange={(v) => setForm({ ...form, isActive: v })} /> Make active profile
              </label>
            </div>
            <InlineNote tone="info" className="sm:col-span-2">
              <span className="text-[11px] leading-relaxed">Profiles only authorize monitoring of networks you own or administer. Scanning a subnet you do not control can be unlawful. All discovery stays within the subnets listed here and the selected interface.</span>
            </InlineNote>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setFormOpen(false)}>Cancel</Button>
            <Button size="sm" onClick={() => void saveForm()} disabled={saving}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Create profile'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleteTarget} onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Delete “{deleteTarget?.name}”?</DialogTitle>
            <DialogDescription>
              The saved profile is removed. Devices already discovered stay in the inventory until you delete them, and historical traffic stays subject to retention. This does not change your router.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button variant="destructive" size="sm" onClick={() => void remove()} disabled={busy === `delete-${deleteTarget?.id}`}><Trash2 /> Delete profile</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Import network profiles</DialogTitle>
            <DialogDescription>
              Load a JSON file produced by Export (or paste its contents). Profiles are validated and added as new entries; existing profiles are not overwritten. Router credentials are never part of an export.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <div className="grid gap-1">
              <Label htmlFor="import-file">JSON file</Label>
              <Input id="import-file" type="file" accept="application/json,.json" onChange={(e) => void readImportFile(e.target.files?.[0])} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="import-text">Or paste JSON</Label>
              <Textarea id="import-text" value={importText} onChange={(e) => setImportText(e.target.value)} placeholder='{"networks":[{ "name": "Home Wi-Fi", "subnet": "192.168.1.0/24", ... }]}' className="min-h-28 font-technical text-[10px]" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setImportOpen(false)}>Cancel</Button>
            <Button size="sm" onClick={() => void runImport()} disabled={importing || !importText.trim()}><Upload /> {importing ? 'Importing…' : 'Import profiles'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}
