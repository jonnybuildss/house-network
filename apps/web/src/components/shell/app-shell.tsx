'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell,
  BellRing,
  Command,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  Radar,
  RefreshCw,
  Search,
  Server,
  Settings as SettingsIcon,
  TriangleAlert,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Hint } from '@/components/ui/tooltip';
import { Kbd, StatusDot } from '@/components/common';
import { CommandPalette } from '@/components/shell/command-palette';
import { NAV_ICONS } from '@/components/shell/nav-icons';
import { Onboarding } from '@/components/shell/onboarding';
import { DeviceDrawer } from '@/components/shell/device-drawer';
import { apiFetch } from '@/lib/api';
import { formatClock, timeAgo } from '@/lib/format';
import { useTimePrefs } from '@/lib/hooks';
import { ALL_NAV_ITEMS, NAV_GROUPS, PAGE_DESCRIPTIONS, titleForPath, type NavItem } from '@/lib/nav';
import { useSession } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { Alert, Bootstrap } from '@/lib/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';

// ---------- sidebar ----------

function SidebarNav({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const boot = useSession((s) => s.boot);
  const patchSettings = useSession((s) => s.patchSettings);
  const clean = (pathname ?? '/').replace(/\/+$/, '') || '/';
  const counts = boot?.counts;

  const toggleCollapsed = () => {
    if (!boot) return;
    const next = !boot.settings.sidebarCollapsed;
    useSession.getState().setSettingsLocal({ sidebarCollapsed: next });
    void patchSettings({ sidebarCollapsed: next }).catch(() => undefined);
  };

  const renderItem = (item: NavItem) => {
    const Icon = NAV_ICONS[item.icon] ?? Radar;
    const target = item.href.replace(/\/+$/, '') || '/';
    const active = clean === target;
    const badgeCount = item.badge === 'alerts' ? counts?.activeAlerts ?? 0 : item.badge === 'findings' ? counts?.openFindings ?? 0 : 0;
    const link = (
      <Link
        key={item.href}
        href={item.href}
        onClick={onNavigate}
        aria-current={active ? 'page' : undefined}
        aria-label={item.label}
        className={cn(
          'group relative flex items-center gap-2.5 rounded-[var(--radius)] py-1.5 text-xs transition-colors focus-visible:outline-1.5 focus-visible:outline-ring',
          collapsed ? 'justify-center px-0' : 'px-2.5',
          active ? 'bg-sidebar-accent font-medium text-primary' : 'text-sidebar-foreground hover:bg-sidebar-accent/70 hover:text-foreground',
        )}
      >
        {active ? <span className="absolute left-0 top-1/2 h-3.5 w-0.5 -translate-y-1/2 rounded-full bg-primary" aria-hidden /> : null}
        <Icon className={cn('size-3.5 shrink-0', active ? 'text-primary' : 'text-subtle group-hover:text-foreground')} />
        {!collapsed ? (
          <>
            <span className="truncate">{item.label}</span>
            {badgeCount > 0 ? (
              <span
                className={cn(
                  'ml-auto rounded-[2px] px-1 py-px font-technical text-[10px] leading-none',
                  item.badge === 'alerts' ? 'bg-destructive/15 text-destructive' : 'bg-warning/15 text-warning',
                )}
                aria-label={`${badgeCount} open`}
              >
                {badgeCount > 99 ? '99+' : badgeCount}
              </span>
            ) : null}
          </>
        ) : badgeCount > 0 ? (
          <span className={cn('absolute right-1 top-1 size-1.5 rounded-full', item.badge === 'alerts' ? 'bg-destructive' : 'bg-warning')} aria-hidden />
        ) : null}
      </Link>
    );
    return collapsed ? (
      <Hint key={item.href} label={item.label} side="right">
        {link}
      </Hint>
    ) : (
      link
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={cn('flex h-12 shrink-0 items-center gap-2 border-b border-sidebar-border px-3', collapsed && 'justify-center px-0')}>
        <div className="flex size-7 shrink-0 items-center justify-center rounded-[var(--radius)] border border-primary/40 bg-primary/10">
          <Radar className="size-4 text-primary" />
        </div>
        {!collapsed ? (
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-[12px] font-semibold tracking-[0.08em] text-foreground">{(boot?.settings.appName || 'House Network').toUpperCase()}</div>
            <div className="truncate font-technical text-[9px] uppercase tracking-[0.16em] text-primary">residential noc</div>
          </div>
        ) : null}
        {!onNavigate ? (
          <Hint label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} side="right">
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className={cn('flex size-6 shrink-0 items-center justify-center rounded-[2px] text-subtle transition-colors hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-1.5 focus-visible:outline-ring', collapsed && 'hidden')}
            >
              <PanelLeftClose className="size-3.5" />
            </button>
          </Hint>
        ) : null}
      </div>

      <nav aria-label="Primary" className="hn-scroll min-h-0 flex-1 overflow-y-auto px-2 py-1.5">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="mb-1.5">
            {collapsed ? (
              <div className="mx-auto my-1.5 h-px w-6 bg-sidebar-border" aria-hidden />
            ) : (
              <div className="hn-label px-2.5 pb-1 pt-2 text-[9px] text-subtle">{group.label}</div>
            )}
            <div className="flex flex-col gap-0.5">{group.items.map(renderItem)}</div>
          </div>
        ))}
      </nav>

      <div className={cn('flex shrink-0 items-center gap-2 border-t border-sidebar-border px-3 py-2 text-[10px] text-subtle', collapsed && 'justify-center px-0')}>
        {collapsed && !onNavigate ? (
          <Hint label="Expand sidebar" side="right">
            <button type="button" onClick={toggleCollapsed} aria-label="Expand sidebar" className="flex size-6 items-center justify-center rounded-[2px] hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-1.5 focus-visible:outline-ring">
              <PanelLeftOpen className="size-3.5" />
            </button>
          </Hint>
        ) : (
          <>
            <span className="font-technical">v{boot?.version ?? '0.1.0'}</span>
            <span className="ml-auto flex items-center gap-1">
              <StatusDot tone={boot ? 'success' : 'destructive'} />
              <span>{boot ? 'local service' : 'offline'}</span>
            </span>
          </>
        )}
      </div>
    </div>
  );
}

// ---------- topbar ----------

function NotificationsPopover({ boot }: { boot: Bootstrap }) {
  const [open, setOpen] = React.useState(false);
  const qc = useQueryClient();
  const router = useRouter();
  const { data } = useQuery<{ alerts: Alert[] }>({
    queryKey: ['notifications', 'active'],
    queryFn: () => apiFetch<{ alerts: Alert[] }>('/api/v1/alerts?status=active&limit=8'),
    enabled: open,
    refetchInterval: open ? 10000 : false,
  });
  const count = boot.counts.activeAlerts;
  const permission = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';

  const acknowledge = async (id: string) => {
    try {
      await apiFetch(`/api/v1/alerts/${id}`, { method: 'PATCH', body: { status: 'acknowledged' } });
      await qc.invalidateQueries({ queryKey: ['notifications'] });
      await qc.invalidateQueries({ queryKey: ['alerts'] });
      useSession.getState().refreshBootstrap().catch(() => undefined);
      toast.success('Alert acknowledged');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not acknowledge alert');
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="relative" aria-label={`Notifications: ${count} active`}>
          {count > 0 ? <BellRing className="size-4 text-warning" /> : <Bell className="size-4" />}
          {count > 0 ? (
            <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-destructive px-1 font-technical text-[9px] font-semibold leading-none text-white">
              {count > 9 ? '9+' : count}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[330px] p-0">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <span className="text-xs font-semibold text-foreground">Notifications</span>
          <Badge variant={count > 0 ? 'warning' : 'secondary'}>{count} active</Badge>
        </div>
        <div className="hn-scroll max-h-64 overflow-y-auto">
          {!data ? (
            <div className="p-3 text-[11px] text-subtle">Loading alerts…</div>
          ) : data.alerts.length === 0 ? (
            <div className="p-4 text-center text-[11px] text-subtle">No active alerts. Everything monitored is quiet.</div>
          ) : (
            data.alerts.map((a) => (
              <div key={a.id} className="border-b border-border/50 px-3 py-2 last:border-0">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[11px] font-medium text-foreground">{a.title}</span>
                  <span className="shrink-0 font-technical text-[10px] text-subtle">{timeAgo(a.updatedAt)}</span>
                </div>
                <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{a.message}</p>
                <button type="button" onClick={() => void acknowledge(a.id)} className="mt-1 text-[10px] font-medium text-primary hover:underline">
                  Acknowledge
                </button>
              </div>
            ))
          )}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2">
          <button
            type="button"
            className="text-[11px] text-primary hover:underline disabled:cursor-not-allowed disabled:text-subtle disabled:no-underline"
            disabled={permission === 'granted' || permission === 'unsupported'}
            onClick={async () => {
              try {
                const p = await Notification.requestPermission();
                toast[p === 'granted' ? 'success' : 'warning'](p === 'granted' ? 'Desktop notifications enabled' : 'Desktop notifications were not granted');
              } catch {
                toast.error('Desktop notifications are not available in this environment');
              }
            }}
          >
            {permission === 'granted' ? 'Desktop notifications on' : permission === 'denied' ? 'Desktop notifications blocked in browser' : permission === 'unsupported' ? 'Desktop notifications unavailable' : 'Enable desktop notifications'}
          </button>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-1.5 text-[11px]"
            onClick={() => {
              setOpen(false);
              router.push('/alerts/');
            }}
          >
            View all
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Topbar({ onOpenMobile }: { onOpenMobile: () => void }) {
  const boot = useSession((s) => s.boot) as Bootstrap;
  const demo = useSession((s) => s.demo);
  const sse = useSession((s) => s.sse);
  const lastTick = useSession((s) => s.lastTick);
  const lastTickLocalAt = useSession((s) => s.lastTickLocalAt);
  const activeInterface = useSession((s) => s.activeInterface);
  const setActiveInterface = useSession((s) => s.setActiveInterface);
  const refreshBootstrap = useSession((s) => s.refreshBootstrap);
  const setCommandOpen = useSession((s) => s.setCommandOpen);
  const pathname = usePathname();
  const router = useRouter();
  const qc = useQueryClient();
  const prefs = useTimePrefs();
  const [switching, setSwitching] = React.useState(false);

  // re-render every second so relative/stale indicators stay current
  const [now, setNow] = React.useState(0);
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Jump to the configured startup page when landing on the root route.
  const startupApplied = React.useRef(false);
  React.useEffect(() => {
    if (startupApplied.current) return;
    startupApplied.current = true;
    const sp = boot.settings.startupPage;
    const cleanNow = (pathname ?? '/').replace(/\/+$/, '') || '/';
    if (cleanNow === '/' && sp && sp !== '/') router.replace(sp);
  }, [boot.settings.startupPage, pathname, router]);

  // global shortcut
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        useSession.getState().setCommandOpen(!useSession.getState().commandOpen);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const activeNet = boot.networks.find((n) => n.isActive) ?? boot.networks[0];
  const interfaces = boot.interfaces.filter((i) => !i.loopback);
  const paused = boot.monitoring.paused;
  const liveTone = sse === 'online' ? (paused ? 'secondary' : 'success') : sse === 'connecting' ? 'warning' : 'destructive';
  const stale = sse === 'offline' || (now > 0 && lastTickLocalAt > 0 && now - lastTickLocalAt > 10000);
  const lastUpdate = lastTick?.ts ?? boot.monitoring.lastSampleAt;

  const switchNetwork = async (id: string) => {
    setSwitching(true);
    try {
      await apiFetch(`/api/v1/networks/${id}/activate`, { method: 'POST' });
      await refreshBootstrap();
      await qc.invalidateQueries();
      toast.success('Active network switched');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not switch the active network');
    } finally {
      setSwitching(false);
    }
  };

  const togglePause = async () => {
    try {
      await apiFetch(paused ? '/api/v1/monitoring/resume' : '/api/v1/monitoring/pause', { method: 'POST' });
      await refreshBootstrap();
      toast.success(paused ? 'Monitoring resumed' : 'Monitoring paused');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change the monitoring state');
    }
  };

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-surface px-3">
      <Button variant="ghost" size="icon-sm" className="md:hidden" onClick={onOpenMobile} aria-label="Open navigation">
        <Menu className="size-4" />
      </Button>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="truncate text-[13px] font-semibold tracking-tight text-foreground">{titleForPath(pathname ?? '/')}</span>
          {demo ? <Badge variant="warning" className="hidden sm:inline-flex">DEMO</Badge> : null}
        </div>
        <div className="hidden truncate text-[10px] text-subtle lg:block">{PAGE_DESCRIPTIONS[(pathname ?? '/').replace(/\/+$/, '') + '/'] ?? PAGE_DESCRIPTIONS['/']}</div>
      </div>

      <div className="ml-auto flex items-center gap-1.5">
        {/* Network selector */}
        <div className="hidden xl:block">
          <Select value={activeNet?.id ?? ''} onValueChange={(v) => void switchNetwork(v)} disabled={switching || boot.networks.length === 0}>
            <SelectTrigger className="h-7 w-[168px] text-[11px]" aria-label="Active network">
              <span className="flex min-w-0 items-center gap-1.5">
                <Wifi className="size-3.5 shrink-0 text-subtle" />
                <SelectValue placeholder="No network" />
              </span>
            </SelectTrigger>
            <SelectContent>
              {boot.networks.map((n) => (
                <SelectItem key={n.id} value={n.id}>
                  {n.name}
                  {n.connected ? '' : ' (not connected)'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Interface selector */}
        <div className="hidden 2xl:block">
          <Select value={activeInterface || 'all'} onValueChange={(v) => setActiveInterface(v === 'all' ? '' : v)}>
            <SelectTrigger className="h-7 w-[150px] text-[11px]" aria-label="Network interface">
              <span className="flex min-w-0 items-center gap-1.5">
                <Server className="size-3.5 shrink-0 text-subtle" />
                <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All interfaces</SelectItem>
              {interfaces.map((i) => (
                <SelectItem key={i.name} value={i.name}>
                  {i.name} · {i.ipv4[0] ?? 'no IPv4'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Global search */}
        <button
          type="button"
          onClick={() => setCommandOpen(true)}
          className="hidden h-7 w-40 items-center gap-1.5 rounded-[var(--radius)] border border-border bg-card px-2 text-[11px] text-subtle transition-colors hover:border-primary/40 hover:text-muted-foreground focus-visible:outline-1.5 focus-visible:outline-ring sm:flex lg:w-48"
          aria-label="Open global search and command palette"
        >
          <Search className="size-3.5 shrink-0" />
          <span className="truncate">Search or run…</span>
          <Kbd className="ml-auto hidden lg:inline">⌘K</Kbd>
        </button>

        {/* Live monitoring status */}
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className={cn(
                'flex h-7 items-center gap-1.5 rounded-[var(--radius)] border px-2 text-[11px] transition-colors focus-visible:outline-1.5 focus-visible:outline-ring',
                stale ? 'border-warning/40 bg-warning/5 text-warning' : paused ? 'border-border bg-card text-muted-foreground' : 'border-border bg-card text-foreground hover:border-primary/40',
              )}
              aria-label="Live monitoring status"
            >
              {sse === 'offline' ? <WifiOff className="size-3.5" /> : null}
              <StatusDot tone={liveTone} pulse={sse === 'online' && !paused} />
              <span className="hidden sm:inline">{paused ? 'Paused' : sse === 'online' ? 'Live' : sse === 'connecting' ? 'Connecting' : 'Offline'}</span>
              <span className="hidden font-technical text-[10px] text-subtle lg:inline">{lastUpdate ? formatClock(lastUpdate, prefs) : '--:--'}</span>
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">Monitoring service</span>
              <Badge variant={stale ? 'warning' : paused ? 'secondary' : 'success'}>{paused ? 'Paused' : sse === 'online' ? 'Streaming' : sse === 'connecting' ? 'Connecting' : 'Disconnected'}</Badge>
            </div>
            <dl className="space-y-1 text-[11px]">
              <div className="flex justify-between gap-2">
                <dt className="text-subtle">Last sample</dt>
                <dd className="font-technical">{lastUpdate ? `${formatClock(lastUpdate, prefs)} (${timeAgo(lastUpdate)})` : '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-subtle">Last stream tick</dt>
                <dd className="font-technical">{lastTickLocalAt ? timeAgo(new Date(lastTickLocalAt).toISOString()) : '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-subtle">Service uptime</dt>
                <dd className="font-technical">{Math.floor(boot.monitoring.uptimeSec / 60)} min</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-subtle">Scan</dt>
                <dd>{boot.monitoring.scan.running ? `Running (${boot.monitoring.scan.scanned}/${boot.monitoring.scan.total || '?'})` : boot.monitoring.scan.finishedAt ? boot.monitoring.scan.message || 'Idle' : 'Idle'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-subtle">Intensity</dt>
                <dd className="capitalize">{boot.monitoring.intensity}</dd>
              </div>
            </dl>
            {stale && !paused ? (
              <div className="mt-2 flex items-start gap-1.5 rounded-[var(--radius)] border border-warning/35 bg-warning/5 px-2 py-1.5 text-[10px] text-warning">
                <TriangleAlert className="mt-0.5 size-3 shrink-0" />
                <span>
                  Live updates are unavailable. {lastUpdate ? `Last successful update ${timeAgo(lastUpdate)}.` : 'Waiting for the first update.'}
                </span>
              </div>
            ) : null}
            <div className="mt-2 flex gap-1.5">
              <Button variant={paused ? 'default' : 'outline'} size="sm" className="flex-1" onClick={() => void togglePause()}>
                {paused ? <Play /> : <Pause />}
                {paused ? 'Resume monitoring' : 'Pause monitoring'}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Refresh status"
                onClick={() => {
                  void refreshBootstrap();
                  setNow(Date.now());
                }}
              >
                <RefreshCw />
              </Button>
            </div>
          </PopoverContent>
        </Popover>

        {/* Backend status */}
        <Hint label={`Backend connected · House Network ${boot.version}${demo ? ' (demo data)' : ''}`}>
          <span className="hidden size-7 items-center justify-center rounded-[var(--radius)] border border-border bg-card sm:flex" aria-label="Backend connected">
            <Server className="size-3.5 text-success" />
          </span>
        </Hint>

        <NotificationsPopover boot={boot} />

        <Hint label="Settings">
          <Button variant="ghost" size="icon-sm" asChild>
            <Link href="/settings/" aria-label="Settings">
              <SettingsIcon className="size-4" />
            </Link>
          </Button>
        </Hint>

        <Hint label="Command palette (Ctrl/Cmd + K)">
          <Button variant="ghost" size="icon-sm" className="hidden sm:inline-flex" onClick={() => setCommandOpen(true)} aria-label="Open command palette">
            <Command className="size-4" />
          </Button>
        </Hint>
        <Button variant="ghost" size="icon-sm" className="sm:hidden" onClick={() => setCommandOpen(true)} aria-label="Open command palette">
          <Search className="size-4" />
        </Button>
      </div>
    </header>
  );
}

function DemoBanner() {
  const demo = useSession((s) => s.demo);
  const exitDemo = useSession((s) => s.exitDemo);
  if (!demo) return null;
  return (
    <div className="flex h-7 shrink-0 items-center gap-2 border-b border-warning/30 bg-warning/10 px-3 text-[11px] text-warning" role="status">
      <TriangleAlert className="size-3.5 shrink-0" />
      <span className="truncate">
        <strong className="font-semibold">DEMO MODE</strong> — every number, device and event on this screen is synthetic. Nothing is measured and no network access is used.
      </span>
      <button type="button" onClick={() => void exitDemo()} className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-[2px] border border-warning/40 px-1.5 py-0.5 text-[10px] font-medium hover:bg-warning/15 focus-visible:outline-1.5 focus-visible:outline-ring">
        <LogOut className="size-3" /> Exit demo
      </button>
    </div>
  );
}

// ---------- frame & state screens ----------

function BootScreen() {
  return (
    <div className="flex h-dvh w-full items-center justify-center bg-background hn-grid-bg p-4">
      <div className="flex w-full max-w-sm flex-col items-center gap-3 rounded-[var(--radius)] border border-border bg-card p-6 text-center">
        <div className="flex size-10 items-center justify-center rounded-[var(--radius)] border border-primary/40 bg-primary/10">
          <Radar className="size-5 animate-pulse text-primary" />
        </div>
        <div>
          <div className="text-sm font-semibold tracking-[0.12em] text-foreground">HOUSE NETWORK</div>
          <div className="mt-0.5 font-technical text-[10px] uppercase tracking-[0.18em] text-primary">starting local monitor</div>
        </div>
        <p className="text-[11px] text-muted-foreground">Connecting to the local monitoring service on this computer…</p>
        <div className="h-1 w-full overflow-hidden rounded-full bg-elevated">
          <div className="h-full w-1/2 animate-pulse rounded-full bg-primary" />
        </div>
      </div>
    </div>
  );
}

function DisconnectedScreen({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  const enterDemo = useSession((s) => s.enterDemo);
  const loading = useSession((s) => s.loading);
  return (
    <div className="flex h-dvh w-full items-center justify-center bg-background hn-grid-bg p-4">
      <div className="flex w-full max-w-md flex-col gap-3 rounded-[var(--radius)] border border-border bg-card p-5">
        <div className="flex items-center gap-2">
          <div className="flex size-8 items-center justify-center rounded-[var(--radius)] border border-primary/40 bg-primary/10">
            <Radar className="size-4 text-primary" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-[0.1em] text-foreground">HOUSE NETWORK</div>
            <div className="font-technical text-[10px] uppercase tracking-[0.16em] text-destructive">local service unreachable</div>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          The web interface cannot reach the House Network monitor service on this computer. {message ? <span className="font-technical text-[11px] text-subtle">({message})</span> : null}
        </p>
        <div className="rounded-[var(--radius)] border border-border bg-surface p-2.5 text-[11px] text-muted-foreground">
          <div className="mb-1 font-medium text-foreground">How to start it</div>
          <ul className="list-inside list-disc space-y-1">
            <li>In the desktop app, quit and reopen House Network — it starts the service automatically.</li>
            <li>From source, run <code className="font-technical text-primary">npm run dev</code> (starts the Go service on 127.0.0.1:8787 and this UI on port 3000).</li>
            <li>Check that port 8787 is not blocked and no other copy of House Network is already running.</li>
          </ul>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={onRetry} disabled={loading}>
            <RefreshCw /> Retry connection
          </Button>
          <Button variant="outline" size="sm" onClick={() => void enterDemo()}>
            Explore demo mode (synthetic data)
          </Button>
        </div>
        <p className="text-[10px] text-subtle">Demo mode runs entirely in this browser tab with clearly labeled synthetic data. It never mixes with real measurements.</p>
      </div>
    </div>
  );
}

function SidebarDesktop() {
  const collapsed = useSession((s) => s.boot?.settings.sidebarCollapsed ?? false);
  return (
    <aside className={cn('hidden shrink-0 border-r border-sidebar-border bg-sidebar transition-[width] duration-150 md:block', collapsed ? 'w-14' : 'w-52')}>
      <SidebarNav collapsed={collapsed} />
    </aside>
  );
}

function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const commandOpen = useSession((s) => s.commandOpen);
  const deviceDrawerId = useSession((s) => s.pendingDeviceId);
  const setCommandOpen = useSession((s) => s.setCommandOpen);

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background">
      <SidebarDesktop />
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-60 bg-sidebar p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SidebarNav collapsed={false} onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <Topbar onOpenMobile={() => setMobileOpen(true)} />
        <DemoBanner />
        <main className="hn-grid-bg hn-scroll min-h-0 min-w-0 flex-1 overflow-hidden bg-background p-3 max-md:overflow-y-auto">{children}</main>
      </div>
      <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />
      <DeviceDrawer deviceId={deviceDrawerId} onClose={() => useSession.getState().setPendingDeviceId(null)} />
    </div>
  );
}

export function AppFrame({ children }: { children: React.ReactNode }) {
  const boot = useSession((s) => s.boot);
  const loading = useSession((s) => s.loading);
  const bootError = useSession((s) => s.bootError);
  const load = useSession((s) => s.load);

  if (!boot && loading) return <BootScreen />;
  if (!boot) return <DisconnectedScreen message={bootError} onRetry={() => void load()} />;
  if (!boot.onboardingDone) return <Onboarding />;
  return <AppShell>{children}</AppShell>;
}

export { ALL_NAV_ITEMS };
