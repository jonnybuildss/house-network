'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Command } from 'cmdk';
import { useQueryClient } from '@tanstack/react-query';
import {
  FlaskConical,
  Globe,
  Info,
  MonitorSmartphone,
  Pause,
  Play,
  Radar,
  RefreshCw,
  Router,
  ScanLine,
  Search,
  Settings as SettingsIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Kbd } from '@/components/common';
import { NAV_ICONS } from '@/components/shell/nav-icons';
import { apiFetch } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { ALL_NAV_ITEMS } from '@/lib/nav';
import { useSession } from '@/lib/store';
import type { Connection, Device, PublicIPInfo } from '@/lib/types';

const itemClass =
  'flex cursor-pointer select-none items-center gap-2 rounded-[2px] px-2 py-1.5 text-xs text-foreground outline-none data-[selected=true]:bg-elevated data-[selected=true]:text-primary [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-subtle data-[selected=true]:[&_svg]:text-primary';
const groupClass =
  '[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.12em] [&_[cmdk-group-heading]]:text-subtle';

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const boot = useSession((s) => s.boot);
  const demo = useSession((s) => s.demo);
  const [busy, setBusy] = React.useState(false);
  const [search, setSearch] = React.useState('');

  const { data: devicesRes } = useApi<{ devices: Device[] }>(['devices', 'palette'], open ? '/api/v1/devices' : null, { staleTime: 10_000 });
  const { data: connsRes } = useApi<{ connections: Connection[] }>(['connections', 'palette'], open ? '/api/v1/connections?active=1&limit=200' : null, { staleTime: 15_000 });

  const go = (href: string) => {
    onOpenChange(false);
    router.push(href);
  };

  const selectDevice = (id: string) => {
    onOpenChange(false);
    useSession.getState().setPendingDeviceId(id);
    router.push('/devices/');
  };

  const runScan = async () => {
    onOpenChange(false);
    setBusy(true);
    try {
      await apiFetch('/api/v1/devices/scan', { method: 'POST' });
      toast.success('Network scan started on authorized subnets');
      await qc.invalidateQueries({ queryKey: ['devices'] });
      await useSession.getState().refreshBootstrap();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not start the scan');
    } finally {
      setBusy(false);
    }
  };

  const togglePause = async () => {
    onOpenChange(false);
    const paused = useSession.getState().boot?.monitoring.paused ?? false;
    try {
      await apiFetch(paused ? '/api/v1/monitoring/resume' : '/api/v1/monitoring/pause', { method: 'POST' });
      await useSession.getState().refreshBootstrap();
      toast.success(paused ? 'Monitoring resumed' : 'Monitoring paused');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change monitoring state');
    }
  };

  const refreshNetworks = async () => {
    onOpenChange(false);
    try {
      await apiFetch('/api/v1/networks/discover', { method: 'POST' });
      await useSession.getState().refreshBootstrap();
      await qc.invalidateQueries({ queryKey: ['networks'] });
      toast.success('Connected networks refreshed');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not refresh networks');
    }
  };

  const lookupPublicIP = async () => {
    onOpenChange(false);
    const id = toast.loading('Looking up public IP address…');
    try {
      const res = await apiFetch<PublicIPInfo>('/api/v1/tools/public-ip', { method: 'POST' });
      toast.success(`Public IP: ${res.ip}${res.isp ? ` · ${res.isp}` : ''}`, { id, description: 'Retrieved from speed.cloudflare.com' });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Public IP lookup failed', { id });
    }
  };

  const devices = devicesRes?.devices ?? [];
  const destinations = React.useMemo(() => {
    const seen = new Set<string>();
    const out: Connection[] = [];
    for (const c of connsRes?.connections ?? []) {
      const key = c.remoteIp;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(c);
      if (out.length >= 25) break;
    }
    return out;
  }, [connsRes]);

  const monitoringPaused = boot?.monitoring.paused ?? false;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) setSearch(''); onOpenChange(o); }}>
      <DialogContent showClose={false} className="max-w-xl gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">Search pages, devices, IP addresses, MAC addresses, networks, and run actions.</DialogDescription>
        <Command label="Command palette" loop className="flex min-h-0 flex-col">
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="size-4 shrink-0 text-subtle" />
            <Command.Input
              autoFocus
              value={search}
              onValueChange={setSearch}
              placeholder="Search pages, devices, IPs, MACs, networks, actions…"
              className="h-11 w-full bg-transparent font-sans text-xs text-foreground outline-none placeholder:text-subtle"
            />
            <Kbd>ESC</Kbd>
          </div>
          <Command.List className="hn-scroll max-h-[min(440px,62dvh)] min-h-0 overflow-y-auto p-1.5">
            <Command.Empty className="py-8 text-center text-xs text-subtle">No results for “{search}”. Try a device name, IP, or MAC address.</Command.Empty>

            <Command.Group heading="Navigate" className={groupClass}>
              {ALL_NAV_ITEMS.map((item) => {
                const Icon = NAV_ICONS[item.icon] ?? Radar;
                return (
                  <Command.Item key={item.href} value={`page ${item.label}`} keywords={[item.label, 'page', 'go to']} onSelect={() => go(item.href)} className={itemClass}>
                    <Icon />
                    <span>{item.label}</span>
                    <span className="ml-auto font-technical text-[10px] text-subtle">{item.href}</span>
                  </Command.Item>
                );
              })}
            </Command.Group>

            {devices.length > 0 ? (
              <Command.Group heading={`Devices (${devices.length})`} className={groupClass}>
                {devices.map((d) => (
                  <Command.Item
                    key={d.id}
                    value={`device ${d.name} ${d.hostname} ${d.ipv4} ${d.mac} ${d.manufacturer} ${d.category}`}
                    keywords={['device', d.ipv4, d.mac]}
                    onSelect={() => selectDevice(d.id)}
                    className={itemClass}
                  >
                    <MonitorSmartphone />
                    <span className="truncate">{d.name}</span>
                    <span className="ml-auto shrink-0 font-technical text-[10px] text-subtle">{d.ipv4 || d.mac || d.category}</span>
                    <span className={`size-1.5 shrink-0 rounded-full ${d.online ? 'bg-success' : 'bg-subtle'}`} aria-label={d.online ? 'online' : 'offline'} />
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            {destinations.length > 0 ? (
              <Command.Group heading="Destinations & addresses" className={groupClass}>
                {destinations.map((c) => (
                  <Command.Item
                    key={c.id}
                    value={`address ${c.remoteIp} ${c.hostname} ${c.deviceName} ${c.processName} ${c.service} ${c.localIp}`}
                    onSelect={() => go('/connections/')}
                    className={itemClass}
                  >
                    <Globe />
                    <span className="truncate font-technical">{c.hostname || c.remoteIp}</span>
                    <span className="ml-auto shrink-0 font-technical text-[10px] text-subtle">{c.hostname ? c.remoteIp : `:${c.remotePort}`}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            {(boot?.networks.length ?? 0) > 0 ? (
              <Command.Group heading="Networks" className={groupClass}>
                {boot!.networks.map((n) => (
                  <Command.Item key={n.id} value={`network ${n.name} ${n.ssid} ${n.subnet}`} onSelect={() => go('/networks/')} className={itemClass}>
                    <Router />
                    <span className="truncate">{n.name}</span>
                    <span className="ml-auto shrink-0 font-technical text-[10px] text-subtle">{n.subnet || n.connectionType}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            <Command.Group heading="Actions" className={groupClass}>
              <Command.Item value="action start network scan discovery" onSelect={() => void runScan()} className={itemClass} disabled={busy}>
                <ScanLine />
                <span>Start network scan</span>
                <span className="ml-auto text-[10px] text-subtle">authorized subnets only</span>
              </Command.Item>
              <Command.Item value={`action ${monitoringPaused ? 'resume' : 'pause'} monitoring`} onSelect={() => void togglePause()} className={itemClass}>
                {monitoringPaused ? <Play /> : <Pause />}
                <span>{monitoringPaused ? 'Resume monitoring' : 'Pause monitoring'}</span>
              </Command.Item>
              <Command.Item value="action refresh connected networks" onSelect={() => void refreshNetworks()} className={itemClass}>
                <RefreshCw />
                <span>Refresh connected networks</span>
              </Command.Item>
              <Command.Item value="action open diagnostics ping traceroute dns" onSelect={() => go('/diagnostics/')} className={itemClass}>
                <Radar />
                <span>Open diagnostics tools</span>
              </Command.Item>
              <Command.Item value="action public ip lookup" onSelect={() => void lookupPublicIP()} className={itemClass}>
                <Globe />
                <span>Look up public IP address</span>
                <span className="ml-auto text-[10px] text-subtle">external request</span>
              </Command.Item>
              <Command.Item value="action settings preferences" onSelect={() => go('/settings/')} className={itemClass}>
                <SettingsIcon />
                <span>Open settings</span>
              </Command.Item>
              <Command.Item value="action about version documentation" onSelect={() => go('/about/')} className={itemClass}>
                <Info />
                <span>Open about page</span>
              </Command.Item>
              {demo ? (
                <Command.Item value="action exit demo mode real data" onSelect={() => { onOpenChange(false); void useSession.getState().exitDemo(); }} className={itemClass}>
                  <FlaskConical />
                  <span>Exit demo mode</span>
                </Command.Item>
              ) : (
                <Command.Item value="action enter demo mode synthetic explore" onSelect={() => { onOpenChange(false); void useSession.getState().enterDemo(); toast.message('Demo mode enabled — all data is synthetic'); }} className={itemClass}>
                  <FlaskConical />
                  <span>Explore demo mode (synthetic data)</span>
                </Command.Item>
              )}
            </Command.Group>
          </Command.List>
          <div className="flex shrink-0 items-center justify-between border-t border-border px-3 py-1.5 text-[10px] text-subtle">
            <span className="flex items-center gap-2">
              <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> navigate</span>
              <span><Kbd>↵</Kbd> select</span>
            </span>
            <span>{demo ? 'Demo mode · synthetic data' : 'Local only · nothing leaves this computer'}</span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
