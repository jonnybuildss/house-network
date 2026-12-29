'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  BellRing,
  CheckCircle2,
  Database,
  Download,
  HardDrive,
  Info,
  KeyRound,
  Laptop,
  Palette,
  Play,
  Plus,
  RefreshCw,
  Router,
  Save,
  Server,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState, ErrorState, InfoRow, InlineNote, LoadingBlock, Metric, Page, PageBar, Panel, StatusBadge } from '@/components/common';
import { apiDownload, apiFetch, apiUpload } from '@/lib/api';
import { formatBytes, formatCount, formatDateTime, formatMs, humanize, timeAgo } from '@/lib/format';
import { useApi, useTimePrefs } from '@/lib/hooks';
import { useSession } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { AlertRule, BackupFile, Capability, RetentionSettings, RouterAdapterInfo, RouterIntegration, RouterTestResult, Settings, StorageInfo, SystemInfo } from '@/lib/types';

const TABS = [
  ['general', 'General', Settings2],
  ['appearance', 'Appearance', Palette],
  ['monitoring', 'Monitoring', Activity],
  ['routers', 'Router integrations', Router],
  ['notifications', 'Notifications', BellRing],
  ['storage', 'Storage', Database],
  ['privacy', 'Privacy & security', ShieldCheck],
  ['system', 'System', Server],
] as const;

const STARTUP_PAGES = [
  ['/', 'Overview'],
  ['/map/', 'Network Map'],
  ['/networks/', 'Networks'],
  ['/devices/', 'Devices'],
  ['/traffic/', 'Traffic Monitor'],
  ['/connections/', 'Connections'],
  ['/security/', 'Security Center'],
  ['/alerts/', 'Alerts'],
];

const ALERT_TYPE_LABELS: Record<string, string> = {
  new_device: 'New device discovered',
  unknown_device: 'Unknown device connected',
  trusted_device_offline: 'Trusted device disconnected',
  trusted_device_online: 'Trusted device returned online',
  internet_lost: 'Internet connection lost',
  internet_restored: 'Internet connection restored',
  gateway_unreachable: 'Router / gateway unreachable',
  high_latency: 'High latency',
  packet_loss: 'Excessive packet loss',
  bandwidth_high: 'Bandwidth threshold exceeded',
  data_usage_high: 'Data usage threshold exceeded',
  weak_wifi_signal: 'Weak Wi-Fi signal',
  wifi_weak_security: 'Weak wireless security',
  router_unreachable: 'Router integration unreachable',
  bluetooth_device: 'Bluetooth device discovered',
  monitoring_error: 'Monitoring service failure',
};

const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'];

function capVariant(status: string): BadgeProps['variant'] {
  switch (status) {
    case 'available':
      return 'success';
    case 'partial':
      return 'info';
    case 'permission_required':
    case 'dependency_required':
    case 'router_required':
      return 'warning';
    default:
      return 'secondary';
  }
}

function NumField({ id, value, min, max, onCommit, step = 1, className, disabled }: { id: string; value: number; min: number; max: number; onCommit: (n: number) => void; step?: number; className?: string; disabled?: boolean }) {
  const [v, setV] = React.useState(String(value));
  const commit = () => {
    const n = Number(v);
    if (!Number.isFinite(n)) { setV(String(value)); return; }
    const clamped = Math.min(max, Math.max(min, Math.round(n / step) * step));
    setV(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };
  return (
    <Input
      id={id}
      type="number"
      min={min}
      max={max}
      step={step}
      value={v}
      disabled={disabled}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      className={cn('h-7 w-24 font-technical text-[11px]', className)}
    />
  );
}

function SwitchRow({ id, label, hint, checked, onChange, disabled }: { id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
      <div className="min-w-0">
        <Label htmlFor={id} className="text-[11px] font-medium text-foreground">{label}</Label>
        {hint ? <p className="mt-0.5 text-[10px] leading-snug text-subtle">{hint}</p> : null}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} className="mt-0.5 shrink-0" />
    </div>
  );
}

function FieldRow({ label, hint, children, htmlFor }: { label: string; hint?: string; children: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border/50 py-1.5 last:border-b-0">
      <div className="min-w-0">
        <Label htmlFor={htmlFor} className="text-[11px] text-foreground">{label}</Label>
        {hint ? <p className="mt-0.5 text-[10px] leading-snug text-subtle">{hint}</p> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

interface RouterForm {
  name: string;
  type: string;
  address: string;
  username: string;
  password: string;
  pollIntervalSec: number;
  verifyTls: boolean;
  enabled: boolean;
}

const BLANK_ROUTER: RouterForm = { name: '', type: 'openwrt', address: '', username: 'root', password: '', pollIntervalSec: 30, verifyTls: true, enabled: true };

export default function SettingsPage() {
  const boot = useSession((s) => s.boot);
  const patchSettings = useSession((s) => s.patchSettings);
  const refreshBootstrap = useSession((s) => s.refreshBootstrap);
  const applyBootstrap = useSession((s) => s.applyBootstrap);
  const prefs = useTimePrefs();
  const [tab, setTab] = React.useState('general');
  const settings = boot?.settings;

  const patch = React.useCallback(
    async (p: Partial<Settings>, msg?: string) => {
      try {
        await patchSettings(p);
        if (msg) toast.success(msg);
        return true;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not save the setting');
        return false;
      }
    },
    [patchSettings],
  );

  if (!boot || !settings) {
    return (
      <Page>
        <PageBar title="Settings" description="Configure House Network. Every change is saved locally by the monitor service." />
        <div className="min-h-0 flex-1"><LoadingBlock rows={8} /></div>
      </Page>
    );
  }

  return (
    <Page>
      <PageBar title="Settings" description="Every change is saved locally. Secret values such as router passwords go to the operating system credential store, never to the database.">
        <Badge variant="secondary" className="font-technical">v{boot.version}</Badge>
        <Badge variant={boot.isDesktop ? 'info' : 'outline'}>{boot.isDesktop ? 'desktop app' : 'web / local service'}</Badge>
      </PageBar>
      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="hn-scroll max-w-full shrink-0 justify-start overflow-x-auto">
          {TABS.map(([value, label, Icon]) => (
            <TabsTrigger key={value} value={value}><Icon /> {label}</TabsTrigger>
          ))}
        </TabsList>

        {/* ---------------- General ---------------- */}
        <TabsContent value="general" className="mt-2.5 min-h-0">
          <div className="hn-scroll grid h-full min-h-0 grid-cols-12 content-start gap-2.5 overflow-y-auto pr-0.5">
            <GeneralTab key={settings.appName} settings={settings} patch={patch} />
          </div>
        </TabsContent>

        {/* ---------------- Appearance ---------------- */}
        <TabsContent value="appearance" className="mt-2.5 min-h-0">
          <div className="hn-scroll grid h-full min-h-0 grid-cols-12 content-start gap-2.5 overflow-y-auto pr-0.5">
            <AppearanceTab settings={settings} patch={patch} />
          </div>
        </TabsContent>

        {/* ---------------- Monitoring ---------------- */}
        <TabsContent value="monitoring" className="mt-2.5 min-h-0">
          <div className="hn-scroll grid h-full min-h-0 grid-cols-12 content-start gap-2.5 overflow-y-auto pr-0.5">
            <MonitoringTab settings={settings} patch={patch} />
          </div>
        </TabsContent>

        {/* ---------------- Routers ---------------- */}
        <TabsContent value="routers" className="mt-2.5 min-h-0">
          <RoutersTab keyringStatus={boot.keyringStatus} />
        </TabsContent>

        {/* ---------------- Notifications ---------------- */}
        <TabsContent value="notifications" className="mt-2.5 min-h-0">
          <div className="hn-scroll grid h-full min-h-0 grid-cols-12 content-start gap-2.5 overflow-y-auto pr-0.5">
            <NotificationsTab settings={settings} patch={patch} />
          </div>
        </TabsContent>

        {/* ---------------- Storage ---------------- */}
        <TabsContent value="storage" className="mt-2.5 min-h-0">
          <StorageTab key={boot.version} settings={settings} patch={patch} applyBootstrap={applyBootstrap} refreshBootstrap={refreshBootstrap} prefs={prefs} />
        </TabsContent>

        {/* ---------------- Privacy ---------------- */}
        <TabsContent value="privacy" className="mt-2.5 min-h-0">
          <div className="hn-scroll grid h-full min-h-0 grid-cols-12 content-start gap-2.5 overflow-y-auto pr-0.5">
            <PrivacyTab settings={settings} patch={patch} boot={boot} />
          </div>
        </TabsContent>

        {/* ---------------- System ---------------- */}
        <TabsContent value="system" className="mt-2.5 min-h-0">
          <SystemTab />
        </TabsContent>
      </Tabs>
    </Page>
  );
}

// ---------------- General ----------------

function GeneralTab({ settings, patch }: { settings: Settings; patch: (p: Partial<Settings>, msg?: string) => Promise<boolean> }) {
  const [name, setName] = React.useState(settings.appName);
  return (
    <>
      <Panel title="Application" icon={Settings2} className="col-span-12 md:col-span-6" bodyClassName="p-3">
        <div className="grid gap-2">
          <div className="grid gap-1">
            <Label htmlFor="set-appname">Application name</Label>
            <div className="flex gap-1.5">
              <Input id="set-appname" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
              <Button size="sm" onClick={() => void patch({ appName: name.trim() || 'House Network' }, 'Application name saved')} disabled={name.trim() === settings.appName}><Save /> Save</Button>
            </div>
            <p className="text-[10px] text-subtle">Shown in the sidebar and window title. Does not rename the installed application.</p>
          </div>
          <FieldRow label="Language" hint="Interface text is English-only in this release. The setting is stored for future translations." htmlFor="set-lang">
            <Select value="en" disabled>
              <SelectTrigger id="set-lang" className="h-7 w-[150px] text-[11px]"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="en">English (en)</SelectItem></SelectContent>
            </Select>
          </FieldRow>
          <FieldRow label="Time format" htmlFor="set-time">
            <Select value={settings.timeFormat} onValueChange={(v) => void patch({ timeFormat: v as Settings['timeFormat'] })}>
              <SelectTrigger id="set-time" className="h-7 w-[130px] text-[11px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="24h">24-hour (14:05)</SelectItem>
                <SelectItem value="12h">12-hour (2:05 PM)</SelectItem>
              </SelectContent>
            </Select>
          </FieldRow>
          <FieldRow label="Date format" htmlFor="set-date">
            <Select value={settings.dateFormat} onValueChange={(v) => void patch({ dateFormat: v as Settings['dateFormat'] })}>
              <SelectTrigger id="set-date" className="h-7 w-[130px] text-[11px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="iso">ISO (2026-01-31)</SelectItem>
                <SelectItem value="locale">System locale</SelectItem>
                <SelectItem value="us">US (01/31/2026)</SelectItem>
              </SelectContent>
            </Select>
          </FieldRow>
          <FieldRow label="Timezone" hint="“local” uses this computer’s timezone. Or enter an IANA name such as Europe/Berlin." htmlFor="set-tz">
            <Input id="set-tz" defaultValue={settings.timezone} onBlur={(e) => { const v = e.target.value.trim() || 'local'; if (v !== settings.timezone) void patch({ timezone: v }, 'Timezone saved'); }} className="h-7 w-[150px] font-technical text-[11px]" />
          </FieldRow>
          <FieldRow label="Speed units" hint="Traffic rates are shown in bits/s or bytes/s. Byte totals are unaffected." htmlFor="set-units">
            <Select value={settings.speedUnits} onValueChange={(v) => void patch({ speedUnits: v as Settings['speedUnits'] })}>
              <SelectTrigger id="set-units" className="h-7 w-[130px] text-[11px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="bits">Bits per second</SelectItem>
                <SelectItem value="bytes">Bytes per second</SelectItem>
              </SelectContent>
            </Select>
          </FieldRow>
        </div>
      </Panel>

      <Panel title="Startup" icon={Play} className="col-span-12 md:col-span-6" bodyClassName="p-3">
        <div className="grid gap-2">
          <FieldRow label="Default startup page" hint="Opened when the app starts at the root page. Applies in this browser or desktop window." htmlFor="set-startup">
            <Select value={settings.startupPage} onValueChange={(v) => void patch({ startupPage: v }, 'Startup page saved')}>
              <SelectTrigger id="set-startup" className="h-7 w-[170px] text-[11px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                {STARTUP_PAGES.map(([path, label]) => (
                  <SelectItem key={path} value={path as string}>{label as string}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
          <InlineNote tone="info">
            <span className="text-[11px] leading-relaxed">
              House Network has no online account and sends no telemetry. The local monitoring service starts automatically with the desktop app, or with <code className="font-technical text-primary">npm run dev</code> during development. The desktop app can also minimize to the system tray and start with your computer — those options are in Monitoring → Desktop.
            </span>
          </InlineNote>
          <p className="text-[10px] leading-snug text-subtle">First-time onboarding can be re-run from the onboarding button on the Overview page or by resetting the application in Storage. Resetting deletes local data.</p>
        </div>
      </Panel>
    </>
  );
}

// ---------------- Appearance ----------------

function AppearanceTab({ settings, patch }: { settings: Settings; patch: (p: Partial<Settings>, msg?: string) => Promise<boolean> }) {
  return (
    <>
      <Panel title="Theme" icon={Palette} className="col-span-12 md:col-span-6" bodyClassName="p-3">
        <div className="grid gap-2">
          <FieldRow label="Theme" hint="Dark is the default and recommended theme." htmlFor="set-theme">
            <Select value={settings.theme} onValueChange={(v) => void patch({ theme: v as Settings['theme'] }, 'Theme applied')}>
              <SelectTrigger id="set-theme" className="h-7 w-[130px] text-[11px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="dark">Dark</SelectItem>
                <SelectItem value="light">Light</SelectItem>
              </SelectContent>
            </Select>
          </FieldRow>
          <FieldRow label="Accent color" hint="Primary highlight across charts, buttons, and focus rings." htmlFor="set-accent">
            <Select value={settings.accent} onValueChange={(v) => void patch({ accent: v }, 'Accent applied')}>
              <SelectTrigger id="set-accent" className="h-7 w-[130px] text-[11px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="green">Mint green (#00E6A0)</SelectItem>
                <SelectItem value="cyan">Cyan (#22B9ED)</SelectItem>
                <SelectItem value="amber">Amber (#EAB34D)</SelectItem>
                <SelectItem value="magenta">Magenta (#FF4D8D)</SelectItem>
                <SelectItem value="violet">Violet (#A78BFA)</SelectItem>
              </SelectContent>
            </Select>
          </FieldRow>
          <FieldRow label="Interface density" htmlFor="set-density">
            <Select value={settings.density} onValueChange={(v) => void patch({ density: v })}>
              <SelectTrigger id="set-density" className="h-7 w-[130px] text-[11px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="compact">Compact</SelectItem>
                <SelectItem value="default">Default</SelectItem>
                <SelectItem value="comfortable">Comfortable</SelectItem>
              </SelectContent>
            </Select>
          </FieldRow>
          <FieldRow label="Font size" htmlFor="set-font">
            <Select value={settings.fontSize} onValueChange={(v) => void patch({ fontSize: v })}>
              <SelectTrigger id="set-font" className="h-7 w-[130px] text-[11px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="sm">Small (12 px)</SelectItem>
                <SelectItem value="md">Medium (13 px)</SelectItem>
                <SelectItem value="lg">Large (14 px)</SelectItem>
              </SelectContent>
            </Select>
          </FieldRow>
          <SwitchRow id="set-rm" label="Reduced motion" hint="Stops live dot pulses, animated traffic edges, and transitions. The OS reduced-motion preference is always respected too." checked={settings.reducedMotion} onChange={(v) => void patch({ reducedMotion: v })} />
        </div>
      </Panel>

      <Panel title="Layout & charts" icon={SlidersHorizontal} className="col-span-12 md:col-span-6" bodyClassName="p-3">
        <div className="grid gap-2">
          <SwitchRow id="set-sidebar" label="Collapse sidebar" hint="The sidebar can also be toggled from its own collapse button. This preference persists." checked={settings.sidebarCollapsed} onChange={(v) => void patch({ sidebarCollapsed: v })} />
          <FieldRow label="Chart appearance" hint="Area fills the traffic chart with a gradient; line draws only the stroke." htmlFor="set-chart">
            <Select value={settings.chartStyle} onValueChange={(v) => void patch({ chartStyle: v }, 'Chart style applied')}>
              <SelectTrigger id="set-chart" className="h-7 w-[130px] text-[11px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="area">Area</SelectItem>
                <SelectItem value="line">Line</SelectItem>
              </SelectContent>
            </Select>
          </FieldRow>
          <div className="rounded-[var(--radius)] border border-border bg-surface p-2.5">
            <div className="hn-label mb-1.5">Palette preview</div>
            <div className="flex flex-wrap gap-1.5">
              {[
                ['#00E6A0', 'primary'],
                ['#22B9ED', 'accent 2'],
                ['#10B981', 'success'],
                ['#EAB34D', 'warning'],
                ['#EF4444', 'error'],
                ['#11171E', 'card'],
                ['#26313B', 'border'],
              ].map(([hex, label]) => (
                <div key={label} className="flex items-center gap-1.5 rounded-[2px] border border-border bg-card px-1.5 py-1 text-[10px] text-muted-foreground">
                  <span className="inline-block size-3 rounded-[2px] border border-border" style={{ backgroundColor: hex }} />
                  <span>{label}</span>
                  <span className="font-technical text-subtle">{hex}</span>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[10px] leading-snug text-subtle">All colors come from CSS variables in <span className="font-technical">globals.css</span> so the whole interface can be re-themed from one place.</p>
          </div>
        </div>
      </Panel>
    </>
  );
}

// ---------------- Monitoring ----------------

function MonitoringTab({ settings, patch }: { settings: Settings; patch: (p: Partial<Settings>, msg?: string) => Promise<boolean> }) {
  const boot = useSession((s) => s.boot);
  const refreshBootstrap = useSession((s) => s.refreshBootstrap);
  const [subnetDraft, setSubnetDraft] = React.useState<string | null>(null);
  const subnets = subnetDraft ?? settings.authorizedSubnets.join('\n');
  const [pausing, setPausing] = React.useState(false);

  const interfaces = boot?.interfaces ?? [];
  const monitored = settings.monitoredInterfaces;
  const paused = boot?.monitoring.paused ?? false;

  const toggleInterface = (name: string, on: boolean) => {
    const next = on ? Array.from(new Set([...monitored, name])) : monitored.filter((m) => m !== name);
    void patch({ monitoredInterfaces: next }, 'Monitored interfaces updated');
  };

  const saveSubnets = async () => {
    const list = subnets.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
    if (await patch({ authorizedSubnets: list }, 'Authorized subnets saved')) setSubnetDraft(null);
  };

  const setPaused = async (next: boolean) => {
    setPausing(true);
    try {
      await apiFetch(next ? '/api/v1/monitoring/pause' : '/api/v1/monitoring/resume', { method: 'POST' });
      await refreshBootstrap();
      toast.success(next ? 'Monitoring paused' : 'Monitoring resumed');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change the monitoring state');
    } finally {
      setPausing(false);
    }
  };

  return (
    <>
      <Panel title="Interfaces & scope" icon={Wifi} className="col-span-12 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
        <div className="grid gap-2">
          <div>
            <div className="hn-label mb-1.5">Monitored network interfaces</div>
            {interfaces.length === 0 ? (
              <p className="text-[11px] text-subtle">No interfaces were reported.</p>
            ) : (
              <div className="space-y-1">
                {interfaces.map((i) => {
                  const checked = monitored.includes(i.name);
                  return (
                    <label key={i.name} className="flex cursor-pointer items-center justify-between gap-2 rounded-[var(--radius)] border border-border bg-surface px-2 py-1.5">
                      <span className="flex min-w-0 items-center gap-2">
                        <Checkbox checked={checked} onCheckedChange={(v) => toggleInterface(i.name, v === true)} aria-label={`Monitor interface ${i.name}`} />
                        <span className="min-w-0">
                          <span className="block truncate font-technical text-[11px] text-foreground">{i.name}</span>
                          <span className="block truncate font-technical text-[10px] text-subtle">{i.subnet || 'no IPv4 subnet'}{i.isDefault ? ' · default route' : ''}{i.loopback ? ' · loopback' : ''}</span>
                        </span>
                      </span>
                      <Badge variant={i.up ? (checked ? 'success' : 'secondary') : 'outline'}>{i.up ? (checked ? 'monitored' : 'up') : 'down'}</Badge>
                    </label>
                  );
                })}
              </div>
            )}
            <p className="mt-1.5 text-[10px] leading-snug text-subtle">Traffic counters are read from the OS for these interfaces. Per-device traffic needs a router integration. Interface selection also drives the top-bar interface filter.</p>
          </div>
          <div>
            <Label htmlFor="set-subnets" className="mb-1 block">Authorized network ranges</Label>
            <Textarea id="set-subnets" value={subnets} onChange={(e) => setSubnetDraft(e.target.value)} placeholder={'192.168.1.0/24'} className="min-h-16 font-technical text-[11px]" rows={3} />
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className="text-[10px] text-subtle">Discovery stays inside these ranges and monitored interface subnets.</span>
              <Button size="sm" variant="outline" onClick={() => void saveSubnets()} disabled={subnets === settings.authorizedSubnets.join('\n')}><Save /> Save scope</Button>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
            <div>
              <div className="text-[11px] font-medium text-foreground">Monitoring is {paused ? 'paused' : 'running'}</div>
              <div className="text-[10px] text-subtle">{paused ? 'Counters and discovery are paused. Resume to collect again.' : `Last sample ${boot?.monitoring.lastSampleAt ? timeAgo(boot.monitoring.lastSampleAt) : 'pending'}`}</div>
            </div>
            <Button size="sm" variant={paused ? 'default' : 'outline'} onClick={() => void setPaused(!paused)} disabled={pausing}>{paused ? <Play /> : <X />} {paused ? 'Resume' : 'Pause'}</Button>
          </div>
        </div>
      </Panel>

      <Panel title="Intervals & collection" icon={Activity} className="col-span-12 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
        <div className="grid gap-1.5">
          <FieldRow label="Device discovery interval" hint="Passive checks + ARP/NDP reads (15–3600 s)" htmlFor="set-disc">
            <span className="flex items-center gap-1"><NumField id="set-disc" value={settings.discoveryIntervalSec} min={15} max={3600} onCommit={(n) => void patch({ discoveryIntervalSec: n })} /><span className="text-[10px] text-subtle">s</span></span>
          </FieldRow>
          <FieldRow label="Traffic sampling interval" hint="Lower is more detailed; 1–10 s" htmlFor="set-traffic">
            <span className="flex items-center gap-1"><NumField id="set-traffic" value={settings.trafficSampleIntervalSec} min={1} max={10} onCommit={(n) => void patch({ trafficSampleIntervalSec: n })} /><span className="text-[10px] text-subtle">s</span></span>
          </FieldRow>
          <FieldRow label="Wi-Fi scan interval" hint="10–900 s. Each scan runs the OS wireless tool." htmlFor="set-wifi">
            <span className="flex items-center gap-1"><NumField id="set-wifi" value={settings.wifiIntervalSec} min={10} max={900} onCommit={(n) => void patch({ wifiIntervalSec: n })} /><span className="text-[10px] text-subtle">s</span></span>
          </FieldRow>
          <FieldRow label="Active discovery scan" hint="Authorized ICMP + port sweep of your subnets" htmlFor="set-active">
            <Switch id="set-active" checked={settings.activeScanEnabled} onCheckedChange={(v) => void patch({ activeScanEnabled: v })} />
          </FieldRow>
          <FieldRow label="Active scan interval" hint="60–86400 s. Applies when active scanning is on." htmlFor="set-active-int">
            <span className="flex items-center gap-1"><NumField id="set-active-int" value={settings.activeScanIntervalSec} min={60} max={86400} onCommit={(n) => void patch({ activeScanIntervalSec: n })} disabled={!settings.activeScanEnabled} /><span className="text-[10px] text-subtle">s</span></span>
          </FieldRow>
          <FieldRow label="Bluetooth automatic scan" htmlFor="set-bt-auto">
            <Switch id="set-bt-auto" checked={settings.bluetoothAutoScan} onCheckedChange={(v) => void patch({ bluetoothAutoScan: v })} />
          </FieldRow>
          <FieldRow label="Bluetooth interval / duration" hint="15–3600 s between scans; 5–60 s scan window" htmlFor="set-bt-int">
            <span className="flex items-center gap-1">
              <NumField id="set-bt-int" value={settings.bluetoothIntervalSec} min={15} max={3600} onCommit={(n) => void patch({ bluetoothIntervalSec: n })} />
              <NumField id="set-bt-dur" value={settings.bluetoothScanDurationSec} min={5} max={60} onCommit={(n) => void patch({ bluetoothScanDurationSec: n })} />
            </span>
          </FieldRow>
          <FieldRow label="Monitoring intensity" hint="Low stretches intervals; high polls faster. Explicit values still apply." htmlFor="set-intensity">
            <Select value={settings.monitoringIntensity} onValueChange={(v) => void patch({ monitoringIntensity: v }, 'Monitoring intensity saved')}>
              <SelectTrigger id="set-intensity" className="h-7 w-[120px] text-[11px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="low">Low</SelectItem>
                <SelectItem value="normal">Normal</SelectItem>
                <SelectItem value="high">High</SelectItem>
              </SelectContent>
            </Select>
          </FieldRow>
        </div>
      </Panel>

      <Panel title="Checks, metadata & desktop" icon={Laptop} className="col-span-12 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
        <div className="grid gap-1.5">
          <SwitchRow id="set-inet" label="Internet, gateway & DNS checks" hint="Periodic latency, jitter and packet loss probes to the gateway and public resolvers. Turning this off also stops health history." checked={settings.internetChecksEnabled} onChange={(v) => void patch({ internetChecksEnabled: v })} />
          <SwitchRow id="set-conn" label="Connection metadata collection" hint="Stores local socket metadata (addresses, ports, protocol, state, process name). Never payload contents." checked={settings.metadataCollection} onChange={(v) => void patch({ metadataCollection: v })} />
          <SwitchRow id="set-dns" label="Resolve destination hostnames" hint="Reverse/forward DNS for remote IPs in the Connections page. Sends only the IPs to your configured resolver." checked={settings.connectionResolveDns} onChange={(v) => void patch({ connectionResolveDns: v })} />
          <SwitchRow id="set-bg" label="Background monitoring" hint="Desktop app: keep the monitor service and tray running after closing the window." checked={settings.backgroundMonitoring} onChange={(v) => void patch({ backgroundMonitoring: v })} />
          <SwitchRow id="set-tray" label="Minimize to system tray" hint="Desktop app: closing the window hides it to the tray instead of quitting." checked={settings.minimizeToTray} onChange={(v) => void patch({ minimizeToTray: v })} />
          <SwitchRow id="set-startup-os" label="Launch at system startup" hint="Desktop app: start House Network automatically when you sign in." checked={settings.launchAtStartup} onChange={(v) => void patch({ launchAtStartup: v })} />
          <p className="text-[10px] leading-snug text-subtle">The last three options are applied by the Tauri desktop shell. In a browser tab only background monitoring has no meaning; the monitor service keeps running while its process is alive.</p>
        </div>
      </Panel>
    </>
  );
}

// ---------------- Routers ----------------

function RoutersTab({ keyringStatus }: { keyringStatus: string }) {
  const qc = useQueryClient();
  const prefs = useTimePrefs();
  const { data, error, isLoading, refetch } = useApi<{ integrations: RouterIntegration[]; adapters: RouterAdapterInfo[] }>(['routers'], '/api/v1/routers', { refetchInterval: 15000 });
  const [form, setForm] = React.useState<RouterForm>(BLANK_ROUTER);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [testing, setTesting] = React.useState(false);
  const [testResult, setTestResult] = React.useState<RouterTestResult | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<RouterIntegration | null>(null);

  const integrations = data?.integrations ?? [];
  const adapters = data?.adapters ?? [];
  const implemented = adapters.filter((a) => a.implemented);
  const planned = adapters.filter((a) => !a.implemented);
  const selectedAdapter = adapters.find((a) => a.type === (editingId ? integrations.find((i) => i.id === editingId)?.type ?? form.type : form.type));

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['routers'] });
    await qc.invalidateQueries({ queryKey: ['firewall'] });
  };

  const buildRequest = () => ({
    name: form.name.trim(),
    type: form.type,
    address: form.address.trim(),
    username: form.username.trim(),
    password: form.password,
    pollIntervalSec: form.pollIntervalSec,
    verifyTls: form.verifyTls,
    enabled: form.enabled,
  });

  const testConfig = async () => {
    if (!form.address.trim()) {
      toast.error('Enter the router address (for example https://192.168.1.1)');
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiFetch<RouterTestResult>('/api/v1/routers/test', { method: 'POST', body: buildRequest() });
      setTestResult(res);
      if (res.ok) toast.success('Connection test succeeded');
      else toast.warning(res.message || 'Connection test failed');
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Connection test failed';
      setTestResult({ ok: false, message: m, latencyMs: 0, capabilities: [], info: {} });
      toast.error(m);
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    if (!form.address.trim()) {
      toast.error('Enter the router address');
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await apiFetch(`/api/v1/routers/${editingId}`, { method: 'PATCH', body: buildRequest() });
        toast.success('Router integration updated');
      } else {
        await apiFetch('/api/v1/routers', { method: 'POST', body: buildRequest() });
        toast.success('Router integration saved');
      }
      await refresh();
      setEditingId(null);
      setForm(BLANK_ROUTER);
      setTestResult(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save the router integration');
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (r: RouterIntegration) => {
    setEditingId(r.id);
    setTestResult(null);
    setForm({ name: r.name, type: r.type, address: r.address, username: r.username, password: '', pollIntervalSec: r.pollIntervalSec, verifyTls: r.verifyTls, enabled: r.enabled });
  };

  const testSaved = async (r: RouterIntegration) => {
    setBusyId(`test-${r.id}`);
    try {
      const res = await apiFetch<{ integration: RouterIntegration; result: RouterTestResult }>(`/api/v1/routers/${r.id}/test`, { method: 'POST' });
      await refresh();
      if (res.result.ok) toast.success(`${r.name}: ${res.result.message}`);
      else toast.warning(`${r.name}: ${res.result.message}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Test failed');
    } finally {
      setBusyId(null);
    }
  };

  const pollNow = async (r: RouterIntegration) => {
    setBusyId(`poll-${r.id}`);
    try {
      await apiFetch(`/api/v1/routers/${r.id}/poll`, { method: 'POST' });
      await refresh();
      await qc.invalidateQueries({ queryKey: ['devices'] });
      await qc.invalidateQueries({ queryKey: ['map-devices'] });
      toast.success(`${r.name}: poll finished — devices and clients refreshed`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Poll failed');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async () => {
    if (!deleteTarget) return;
    setBusyId(`del-${deleteTarget.id}`);
    try {
      await apiFetch(`/api/v1/routers/${deleteTarget.id}`, { method: 'DELETE' });
      await refresh();
      if (editingId === deleteTarget.id) { setEditingId(null); setForm(BLANK_ROUTER); }
      setDeleteTarget(null);
      toast.success('Router integration removed, including its stored credentials');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not remove the integration');
    } finally {
      setBusyId(null);
    }
  };

  if (error && !data) {
    return <div className="min-h-0 flex-1"><ErrorState message={error.message} onRetry={() => void refetch()} /></div>;
  }
  if (isLoading || !data) {
    return <div className="min-h-0 flex-1"><LoadingBlock rows={8} /></div>;
  }

  return (
    <div className="grid h-full min-h-0 grid-cols-12 gap-2.5">
      <Panel title="Saved router integrations" icon={Router} className="col-span-12 min-h-0 md:col-span-7" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
        <InlineNote tone={keyringStatus === 'available' || keyringStatus === 'ok' ? 'info' : 'warning'} className="mb-2.5">
          <span className="text-[11px] leading-relaxed">
            Credentials are stored in the operating system keychain through go-keyring (macOS Keychain, Windows Credential Manager, Secret Service on Linux). Keyring status: <strong className="font-technical text-foreground">{keyringStatus || 'unknown'}</strong>. If the keychain is unavailable, saving fails with an error — passwords are never written to the database or logs.
          </span>
        </InlineNote>

        {integrations.length === 0 ? (
          <EmptyState icon={Router} title="No router integrations yet" detail="Add an OpenWrt router with ubus (rpcd luci-rpc) enabled and read-only credentials. Client lists, per-device traffic (when reported), and interface statistics come from the router API. Nothing is guessed." />
        ) : (
          <div className="flex flex-col gap-2">
            {integrations.map((r) => (
              <div key={r.id} className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium text-foreground">{r.name}</span>
                      <StatusBadge status={r.state} />
                      <Badge variant="info">read-only</Badge>
                      {!r.enabled ? <Badge variant="outline">disabled</Badge> : null}
                    </div>
                    <div className="mt-0.5 font-technical text-[10px] text-subtle">{r.type} · {r.address} · every {r.pollIntervalSec}s · user {r.username || '—'}</div>
                    {r.lastError ? <div className="mt-1 text-[11px] text-destructive">{r.lastError}</div> : null}
                    <div className="mt-1 flex flex-wrap gap-1">
                      {r.capabilities.map((c) => (<Badge key={c} variant="secondary" className="font-technical text-[9px]">{c}</Badge>))}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-1">
                    <Button variant="outline" size="sm" className="h-6 px-1.5 text-[10px]" onClick={() => void testSaved(r)} disabled={busyId === `test-${r.id}`}>{busyId === `test-${r.id}` ? 'Testing…' : 'Test'}</Button>
                    <Button variant="outline" size="sm" className="h-6 px-1.5 text-[10px]" onClick={() => void pollNow(r)} disabled={busyId === `poll-${r.id}` || !r.enabled}>{busyId === `poll-${r.id}` ? 'Polling…' : 'Poll now'}</Button>
                    <Button variant="outline" size="sm" className="h-6 px-1.5 text-[10px]" onClick={() => startEdit(r)}>Edit</Button>
                    <Button variant="ghost" size="icon-sm" className="!size-6 text-muted-foreground hover:text-destructive" onClick={() => setDeleteTarget(r)} aria-label={`Remove ${r.name}`} title="Remove integration"><Trash2 className="size-3" /></Button>
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 font-technical text-[10px] text-subtle">
                  <span>last success: {r.lastOkAt ? formatDateTime(r.lastOkAt, prefs) : 'never'}</span>
                  <span>updated: {timeAgo(r.updatedAt)}</span>
                  {Object.keys(r.info ?? {}).length > 0 ? <span className="truncate">{Object.entries(r.info).slice(0, 3).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · ')}</span> : null}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-3">
          <div className="hn-label mb-1.5">Planned adapters (not selectable yet)</div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {planned.map((a) => (
              <div key={a.type} className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-medium text-foreground">{a.name}</span><Badge variant="secondary">planned</Badge></div>
                <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">{a.notes}</p>
                <p className="mt-0.5 text-[10px] text-subtle">Models: {a.models}</p>
              </div>
            ))}
          </div>
          <p className="mt-1.5 text-[10px] leading-snug text-subtle">Router support is added through the adapter interface in <span className="font-technical">services/monitor/internal/routers</span>. Each adapter documents the models and firmware it targets. No adapter attempts to bypass authentication, and monitoring is read-only.</p>
        </div>
      </Panel>

      <Panel title={editingId ? 'Edit integration' : 'Add integration'} icon={editingId ? Save : Plus} className="col-span-12 min-h-0 md:col-span-5" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3" actions={editingId ? <Button variant="ghost" size="sm" onClick={() => { setEditingId(null); setForm(BLANK_ROUTER); setTestResult(null); }}>Cancel edit</Button> : null}>
        <div className="grid gap-2">
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1">
              <Label htmlFor="rtr-type">Integration type</Label>
              <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v })} disabled={!!editingId}>
                <SelectTrigger id="rtr-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {implemented.map((a) => (<SelectItem key={a.type} value={a.type}>{a.name}</SelectItem>))}
                  {planned.map((a) => (<SelectItem key={a.type} value={a.type} disabled>{a.name} (planned)</SelectItem>))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="rtr-name">Display name</Label>
              <Input id="rtr-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Living room router" maxLength={80} />
            </div>
          </div>
          {selectedAdapter ? (
            <p className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2 text-[10px] leading-snug text-muted-foreground">
              <span className="font-medium text-foreground">{selectedAdapter.name}</span> — {selectedAdapter.description} <span className="text-subtle">Models: {selectedAdapter.models}.</span> {selectedAdapter.notes}
            </p>
          ) : null}
          <div className="grid gap-1">
            <Label htmlFor="rtr-address">Router address</Label>
            <Input id="rtr-address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="https://192.168.1.1" className="font-technical" />
            <p className="text-[10px] text-subtle">The local management address. OpenWrt uses JSON-RPC over HTTP(S) at <span className="font-technical">/ubus</span>; rpcd with luci-rpc must be installed on the router.</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1">
              <Label htmlFor="rtr-user">Username</Label>
              <Input id="rtr-user" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoComplete="off" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="rtr-pass">Password {editingId ? <span className="text-subtle">(blank = keep stored)</span> : null}</Label>
              <Input id="rtr-pass" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" placeholder={editingId ? '••••••••' : ''} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1">
              <Label htmlFor="rtr-poll">Poll interval (10–3600 s)</Label>
              <NumField id="rtr-poll" value={form.pollIntervalSec} min={10} max={3600} onCommit={(n) => setForm({ ...form, pollIntervalSec: n })} className="w-full" />
            </div>
            <div className="grid gap-1">
              <Label>Options</Label>
              <div className="flex items-center gap-4 pt-1.5">
                <label className="flex items-center gap-1.5 text-[11px]"><Switch checked={form.verifyTls} onCheckedChange={(v) => setForm({ ...form, verifyTls: v })} /> Verify TLS</label>
                <label className="flex items-center gap-1.5 text-[11px]"><Switch checked={form.enabled} onCheckedChange={(v) => setForm({ ...form, enabled: v })} /> Enabled</label>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" onClick={() => void testConfig()} disabled={testing}><Activity /> {testing ? 'Testing…' : 'Test connection'}</Button>
            <Button size="sm" onClick={() => void save()} disabled={saving}><Save /> {saving ? 'Saving…' : editingId ? 'Save changes' : 'Save integration'}</Button>
          </div>
          {testResult ? (
            <div className={cn('rounded-[var(--radius)] border px-2.5 py-2 text-[11px]', testResult.ok ? 'border-success/35 bg-success/5' : 'border-destructive/35 bg-destructive/5')}>
              <div className="mb-0.5 flex items-center gap-1.5 font-medium text-foreground">
                {testResult.ok ? <CheckCircle2 className="size-3.5 text-success" /> : <TriangleAlert className="size-3.5 text-destructive" />}
                {testResult.ok ? 'Connection test succeeded' : 'Connection test failed'} {testResult.latencyMs > 0 ? <span className="font-technical text-[10px] text-subtle">{formatMs(testResult.latencyMs)}</span> : null}
              </div>
              <div className="text-muted-foreground">{testResult.message}</div>
              {testResult.capabilities.length > 0 ? <div className="mt-1 flex flex-wrap gap-1">{testResult.capabilities.map((c) => (<Badge key={c} variant="secondary" className="font-technical text-[9px]">{c}</Badge>))}</div> : null}
            </div>
          ) : null}
          <p className="flex items-start gap-1.5 text-[10px] leading-snug text-subtle"><Info className="mt-0.5 size-3 shrink-0" /> Testing uses the values in this form only and saves nothing. Saving stores the password in the OS keychain under this integration’s ID. The integration is read-only; House Network never writes router configuration.</p>
        </div>
      </Panel>

      <Dialog open={!!deleteTarget} onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Remove “{deleteTarget?.name}”?</DialogTitle>
            <DialogDescription>The saved integration and its stored credentials are deleted. Devices learned from this router stay in the inventory until you remove them, and monitoring stops polling it. Nothing on the router itself is changed.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button variant="destructive" size="sm" onClick={() => void remove()} disabled={busyId === `del-${deleteTarget?.id}`}><Trash2 /> Remove integration</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------------- Notifications ----------------

function NotificationsTab({ settings, patch }: { settings: Settings; patch: (p: Partial<Settings>, msg?: string) => Promise<boolean> }) {
  const rules = settings.alertRules ?? {};
  const keys = Object.keys(ALERT_TYPE_LABELS).filter((k) => rules[k]);

  const updateRule = (key: string, next: Partial<AlertRule>) => {
    const cur = rules[key];
    if (!cur) return;
    void patch({ alertRules: { ...rules, [key]: { ...cur, ...next } } }, 'Alert rule saved');
  };

  return (
    <>
      <Panel title="Channels & quiet hours" icon={BellRing} className="col-span-12 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
        <div className="grid gap-1.5">
          <SwitchRow id="set-desktop" label="Desktop notifications" hint="Native OS notifications from the desktop app, including when the window is hidden to the tray." checked={settings.desktopNotifications} onChange={(v) => void patch({ desktopNotifications: v })} />
          <SwitchRow id="set-inapp" label="In-app notifications" hint="Live alert toasts and the notification bell while the app is open." checked={settings.inAppNotifications} onChange={(v) => void patch({ inAppNotifications: v })} />
          <SwitchRow id="set-quiet" label="Quiet hours" hint={`Suppress notification popups between ${settings.quietHoursStart} and ${settings.quietHoursEnd} local time. Alerts are still recorded.`} checked={settings.quietHoursEnabled} onChange={(v) => void patch({ quietHoursEnabled: v })} />
          {settings.quietHoursEnabled ? (
            <div className="grid grid-cols-2 gap-2 rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
              <div className="grid gap-1">
                <Label htmlFor="quiet-start" className="text-[11px]">Quiet from</Label>
                <Input id="quiet-start" type="time" value={settings.quietHoursStart} onChange={(e) => void patch({ quietHoursStart: e.target.value || '22:00' })} className="h-7 font-technical text-[11px]" />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="quiet-end" className="text-[11px]">Quiet until</Label>
                <Input id="quiet-end" type="time" value={settings.quietHoursEnd} onChange={(e) => void patch({ quietHoursEnd: e.target.value || '07:00' })} className="h-7 font-technical text-[11px]" />
              </div>
            </div>
          ) : null}
          <InlineNote tone="info">
            <span className="text-[11px] leading-relaxed">Alerts are created only from real measured events — devices connecting, internet loss, latency/loss thresholds, weak Wi-Fi signal, router errors, and security rules. Each type has a cooldown so repeated conditions update the existing alert count instead of spamming.</span>
          </InlineNote>
          <p className="text-[10px] leading-snug text-subtle">Per-device and per-network alert muting is available from the device drawer (devices you mark untrusted still generate unknown-device alerts when they join). Desktop notifications require notification permission from the OS; in a browser tab, only in-app toasts apply.</p>
        </div>
      </Panel>

      <Panel title="Alert types, thresholds & cooldowns" icon={SlidersHorizontal} className="col-span-12 md:col-span-8" bodyClassName="hn-scroll min-h-0 overflow-auto p-0" footer={<span>Thresholds use the unit shown (ms latency, % loss, Mbps bandwidth, GB per day, dBm Wi-Fi signal). Cooldown is the minimum time before the same alert fires again. Severity controls badge color and sorting.</span>}>
        <div className="min-w-[560px]">
          <div className="sticky top-0 z-10 grid grid-cols-[1fr_52px_104px_96px_84px] items-center gap-2 border-b border-border bg-card px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">
            <span>Alert type</span>
            <span className="text-center">On</span>
            <span>Severity</span>
            <span>Threshold</span>
            <span>Cooldown</span>
          </div>
          {keys.map((key) => {
            const r = rules[key]!;
            return (
              <div key={key} className="grid grid-cols-[1fr_52px_104px_96px_84px] items-center gap-2 border-b border-border/50 px-2.5 py-1.5">
                <span className="min-w-0 truncate text-[11px] text-foreground">{ALERT_TYPE_LABELS[key] ?? humanize(key)}</span>
                <span className="flex justify-center"><Switch checked={r.enabled} onCheckedChange={(v) => updateRule(key, { enabled: v })} aria-label={`Enable ${ALERT_TYPE_LABELS[key] ?? key}`} /></span>
                <Select value={r.severity} onValueChange={(v) => updateRule(key, { severity: v as AlertRule['severity'] })}>
                  <SelectTrigger className="h-6 w-[100px] text-[10px]" aria-label={`Severity for ${key}`}><SelectValue /></SelectTrigger>
                  <SelectContent>{SEVERITIES.map((s) => (<SelectItem key={s} value={s}>{humanize(s)}</SelectItem>))}</SelectContent>
                </Select>
                {r.unit ? (
                  <span className="flex items-center gap-1">
                    <NumField id={`rule-th-${key}`} value={r.threshold} min={r.unit === 'dBm' ? -100 : 0} max={r.unit === 'GB' ? 100000 : r.unit === 'Mbps' ? 100000 : r.unit === 'ms' ? 10000 : 100} step={r.unit === 'dBm' || r.unit === '%' ? 1 : r.unit === 'GB' || r.unit === 'Mbps' ? 1 : 1} onCommit={(n) => updateRule(key, { threshold: n })} disabled={!r.enabled} className="h-6 w-[62px] text-[10px]" />
                    <span className="text-[10px] text-subtle">{r.unit}</span>
                  </span>
                ) : (
                  <span className="font-technical text-[10px] text-subtle">event</span>
                )}
                <span className="flex items-center gap-1">
                  <NumField id={`rule-cd-${key}`} value={r.cooldownSec} min={0} max={86400} onCommit={(n) => updateRule(key, { cooldownSec: n })} disabled={!r.enabled} className="h-6 w-[58px] text-[10px]" />
                  <span className="text-[10px] text-subtle">s</span>
                </span>
              </div>
            );
          })}
        </div>
      </Panel>
    </>
  );
}

// ---------------- Storage ----------------

function StorageTab({ settings, patch, applyBootstrap, refreshBootstrap, prefs }: { settings: Settings; patch: (p: Partial<Settings>, msg?: string) => Promise<boolean>; applyBootstrap: (b: NonNullable<ReturnType<typeof useSession.getState>['boot']>) => void; refreshBootstrap: () => Promise<void>; prefs: ReturnType<typeof useTimePrefs> }) {
  const qc = useQueryClient();
  const storageQ = useApi<StorageInfo>(['storage'], '/api/v1/storage', { refetchInterval: 20000 });
  const [retDraft, setRetDraft] = React.useState<RetentionSettings | null>(null);
  const retention = retDraft ?? settings.retention;
  const [savingRet, setSavingRet] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [confirmAction, setConfirmAction] = React.useState<'clear' | 'reset' | null>(null);
  const [restoring, setRestoring] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const storage = storageQ.data;
  const dirty = retDraft !== null && JSON.stringify(retDraft) !== JSON.stringify(settings.retention);

  const refreshAll = async () => {
    await qc.invalidateQueries({ queryKey: ['storage'] });
    await qc.invalidateQueries({ queryKey: ['system'] });
    await refreshBootstrap();
  };

  const setRet = (key: keyof RetentionSettings, value: number) => setRetDraft((r) => ({ ...(r ?? settings.retention), [key]: value }));

  const saveRetention = async () => {
    setSavingRet(true);
    try {
      const ok = await patch({ retention, logRetentionDays: retention.logDays }, 'Retention settings saved');
      if (ok) {
        setRetDraft(null);
        await qc.invalidateQueries({ queryKey: ['storage'] });
      }
    } finally {
      setSavingRet(false);
    }
  };

  const backupNow = async () => {
    setBusy('backup');
    try {
      const res = await apiFetch<{ ok: boolean; name: string; sizeBytes: number }>('/api/v1/storage/backup', { method: 'POST' });
      await qc.invalidateQueries({ queryKey: ['storage'] });
      toast.success(`Backup created: ${res.name} (${formatBytes(res.sizeBytes)})`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Backup failed');
    } finally {
      setBusy(null);
    }
  };

  const exportAll = async () => {
    try {
      await apiDownload('/api/v1/storage/export', 'house-network-export.json');
      toast.success('All data exported as JSON');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    }
  };

  const pruneNow = async () => {
    setBusy('prune');
    try {
      await apiFetch('/api/v1/storage/prune', { method: 'POST' });
      await qc.invalidateQueries({ queryKey: ['storage'] });
      toast.success('Expired data pruned according to retention settings');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Prune failed');
    } finally {
      setBusy(null);
    }
  };

  const restoreFile = async (file: File | undefined) => {
    if (!file) return;
    if (!file.name.endsWith('.db') && !file.name.endsWith('.sqlite') && !file.name.endsWith('.sqlite3')) {
      toast.error('Choose a House Network database backup (.db)');
      return;
    }
    setRestoring(true);
    try {
      const res = await apiUpload<{ ok: boolean; message: string }>('/api/v1/storage/restore', file, 'application/octet-stream');
      toast.success(res.message || 'Database restored');
      await refreshAll();
      await qc.invalidateQueries();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Restore failed');
    } finally {
      setRestoring(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const runConfirmed = async () => {
    if (!confirmAction) return;
    setBusy(confirmAction);
    try {
      if (confirmAction === 'clear') {
        await apiFetch('/api/v1/storage/clear-history', { method: 'POST', body: { confirm: true } });
        await refreshAll();
        await qc.invalidateQueries({ queryKey: ['overview'] });
        await qc.invalidateQueries({ queryKey: ['traffic'] });
        toast.success('Historical traffic, health, Wi-Fi, Bluetooth, and diagnostic data deleted');
      } else {
        const res = await apiFetch<{ ok: boolean; bootstrap: NonNullable<ReturnType<typeof useSession.getState>['boot']> }>('/api/v1/storage/reset', { method: 'POST', body: { confirm: true } });
        applyBootstrap(res.bootstrap);
        await qc.invalidateQueries();
        toast.success('Application reset. Onboarding will start again.');
      }
      setConfirmAction(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(null);
    }
  };

  if (storageQ.error && !storage) {
    return <div className="min-h-0 flex-1"><ErrorState message={storageQ.error.message} onRetry={() => void storageQ.refetch()} /></div>;
  }
  if (!storage) {
    return <div className="min-h-0 flex-1"><LoadingBlock rows={8} /></div>;
  }

  const counts = Object.entries(storage.tableCounts).sort((a, b) => b[1] - a[1]);

  return (
    <div className="hn-scroll grid h-full min-h-0 grid-cols-12 content-start gap-2.5 overflow-y-auto pr-0.5">
      <Panel title="Database" icon={Database} className="col-span-12 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
        <div className="grid gap-2">
          <div className="grid grid-cols-2 gap-2">
            <Metric label="Database size" value={formatBytes(storage.dbSizeBytes)} sub={`schema v${storage.schemaVersion}`} icon={HardDrive} />
            <Metric label="Integrity" value={storage.integrityOk ? 'OK' : 'Check failed'} sub={storage.integrity} icon={ShieldCheck} tone={storage.integrityOk ? 'success' : 'destructive'} />
          </div>
          <div className="grid gap-x-4">
            <InfoRow label="Data folder" value={storage.dataDir} mono />
            <InfoRow label="Database file" value={storage.dbPath} mono />
            <InfoRow label="Backup folder" value={storage.backupDir} mono />
            <InfoRow label="Keyring" value={storage.keyringStatus} />
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" onClick={() => void backupNow()} disabled={busy === 'backup'}><Database /> {busy === 'backup' ? 'Backing up…' : 'Backup now'}</Button>
            <Button size="sm" variant="outline" onClick={() => void exportAll()}><Download /> Export all data</Button>
            <Button size="sm" variant="outline" onClick={() => void pruneNow()} disabled={busy === 'prune'}><RefreshCw /> {busy === 'prune' ? 'Pruning…' : 'Prune expired'}</Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" className="border-warning/40 text-warning hover:text-warning" onClick={() => setConfirmAction('clear')}><Trash2 /> Delete historical data…</Button>
            <Button size="sm" variant="destructive" onClick={() => setConfirmAction('reset')}><TriangleAlert /> Reset application…</Button>
          </div>
          <div>
            <div className="hn-label mb-1">Stored records</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
              {counts.map(([table, n]) => (
                <div key={table} className="flex items-center justify-between gap-2 border-b border-border/40 py-0.5 text-[10px]">
                  <span className="truncate font-technical text-muted-foreground">{table}</span>
                  <span className="font-technical text-foreground">{formatCount(n)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Panel>

      <Panel title="Data retention" icon={HardDrive} className="col-span-12 md:col-span-4" bodyClassName="p-3" footer={<span>Background pruning runs on the monitoring schedule. Saving retention applies immediately to the next prune; use “Prune expired” to apply now.</span>}>
        <div className="grid gap-1">
          <FieldRow label="Raw samples" hint={`High-resolution traffic & health — 1–168 hours`} htmlFor="ret-raw">
            <span className="flex items-center gap-1"><NumField id="ret-raw" value={retention.rawHours} min={1} max={168} onCommit={(n) => setRet('rawHours', n)} /><span className="text-[10px] text-subtle">h</span></span>
          </FieldRow>
          <FieldRow label="Minute rollups" hint="1–90 days" htmlFor="ret-min">
            <span className="flex items-center gap-1"><NumField id="ret-min" value={retention.minuteDays} min={1} max={90} onCommit={(n) => setRet('minuteDays', n)} /><span className="text-[10px] text-subtle">d</span></span>
          </FieldRow>
          <FieldRow label="Hourly rollups" hint="Reports & charts — 1–730 days" htmlFor="ret-hour">
            <span className="flex items-center gap-1"><NumField id="ret-hour" value={retention.hourDays} min={1} max={730} onCommit={(n) => setRet('hourDays', n)} /><span className="text-[10px] text-subtle">d</span></span>
          </FieldRow>
          <FieldRow label="Daily summaries" hint="Long-term reports — 1–3650 days" htmlFor="ret-day">
            <span className="flex items-center gap-1"><NumField id="ret-day" value={retention.dayDays} min={1} max={3650} onCommit={(n) => setRet('dayDays', n)} /><span className="text-[10px] text-subtle">d</span></span>
          </FieldRow>
          <FieldRow label="Activity logs" hint="Also used by the log viewer — 1–3650 days" htmlFor="ret-log">
            <span className="flex items-center gap-1"><NumField id="ret-log" value={retention.logDays} min={1} max={3650} onCommit={(n) => setRet('logDays', n)} /><span className="text-[10px] text-subtle">d</span></span>
          </FieldRow>
          <FieldRow label="Wi-Fi observations" hint="Signal history & nearby scans — 1–720 hours" htmlFor="ret-wifi">
            <span className="flex items-center gap-1"><NumField id="ret-wifi" value={retention.wifiHours} min={1} max={720} onCommit={(n) => setRet('wifiHours', n)} /><span className="text-[10px] text-subtle">h</span></span>
          </FieldRow>
          <FieldRow label="Bluetooth history" hint="RSSI observations — 1–365 days" htmlFor="ret-bt">
            <span className="flex items-center gap-1"><NumField id="ret-bt" value={retention.bluetoothDays} min={1} max={365} onCommit={(n) => setRet('bluetoothDays', n)} /><span className="text-[10px] text-subtle">d</span></span>
          </FieldRow>
          <FieldRow label="Diagnostic results" hint="Ping, traceroute, DNS & speed tests — 1–3650 days" htmlFor="ret-diag">
            <span className="flex items-center gap-1"><NumField id="ret-diag" value={retention.diagDays} min={1} max={3650} onCommit={(n) => setRet('diagDays', n)} /><span className="text-[10px] text-subtle">d</span></span>
          </FieldRow>
          <div className="mt-1.5 flex justify-end">
            <Button size="sm" onClick={() => void saveRetention()} disabled={!dirty || savingRet}><Save /> {savingRet ? 'Saving…' : 'Save retention'}</Button>
          </div>
        </div>
      </Panel>

      <Panel title="Backups & restore" icon={Upload} className="col-span-12 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
        <div className="grid gap-2">
          <div className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
            <Label htmlFor="restore-file" className="text-[11px]">Restore from a backup file</Label>
            <Input ref={fileRef} id="restore-file" type="file" accept=".db,.sqlite,.sqlite3,application/octet-stream" className="mt-1.5" disabled={restoring} onChange={(e) => void restoreFile(e.target.files?.[0])} />
            <p className="mt-1 text-[10px] leading-snug text-subtle">{restoring ? 'Restoring database and restarting monitoring…' : 'Restoring replaces the current database with the backup and restarts monitoring using the restored settings. Download a backup first from the list below.'}</p>
          </div>
          <div>
            <div className="hn-label mb-1.5">Backup files</div>
            {storage.backupFiles.length === 0 ? (
              <EmptyState icon={Database} title="No backups yet" detail="Press “Backup now” to create a consistent SQLite snapshot in the backup folder." />
            ) : (
              <div className="space-y-1">
                {storage.backupFiles.map((b: BackupFile) => (
                  <div key={b.name} className="flex items-center justify-between gap-2 rounded-[var(--radius)] border border-border bg-surface px-2.5 py-1.5">
                    <div className="min-w-0">
                      <div className="truncate font-technical text-[11px] text-foreground">{b.name}</div>
                      <div className="font-technical text-[10px] text-subtle">{formatBytes(b.sizeBytes)} · {formatDateTime(b.modTime, prefs)}</div>
                    </div>
                    <Button size="icon-sm" variant="outline" aria-label={`Download ${b.name}`} title="Download backup" onClick={() => void apiDownload(`/api/v1/storage/backups/${encodeURIComponent(b.name)}`, b.name).catch((e: unknown) => toast.error(e instanceof Error ? e.message : 'Download failed'))}><Download /></Button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <p className="text-[10px] leading-snug text-subtle">Backups stay on this computer in the backup folder shown on the left. Invoice: they include your settings, device inventory, and history — keep them private.</p>
        </div>
      </Panel>

      <Dialog open={!!confirmAction} onOpenChange={(o) => { if (!o) setConfirmAction(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{confirmAction === 'reset' ? 'Reset the application?' : 'Delete historical data?'}</DialogTitle>
            <DialogDescription>
              {confirmAction === 'reset'
                ? 'This deletes the local database: devices, network profiles, router integrations, alerts, security findings, activity logs, settings, and all history. Backups on disk are kept. You will go through onboarding again. This cannot be undone.'
                : 'This deletes historical traffic samples and rollups, health history, Wi-Fi and Bluetooth observations, and saved diagnostic/speed-test results. Devices, network profiles, router integrations, alerts, findings, and activity logs are kept. This cannot be undone.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirmAction(null)}>Cancel</Button>
            <Button variant="destructive" size="sm" onClick={() => void runConfirmed()} disabled={busy === confirmAction || busy === 'clear' || busy === 'reset'}>
              <TriangleAlert /> {confirmAction === 'reset' ? 'Reset everything' : 'Delete historical data'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------------- Privacy ----------------

function PrivacyTab({ settings, patch, boot }: { settings: Settings; patch: (p: Partial<Settings>, msg?: string) => Promise<boolean>; boot: NonNullable<ReturnType<typeof useSession.getState>['boot']> }) {
  const captureCap: Capability | undefined = boot.capabilities.find((c) => c.id.includes('capture') || c.category === 'capture');
  return (
    <>
      <Panel title="External requests & metadata" icon={ShieldCheck} className="col-span-12 md:col-span-6" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
        <div className="grid gap-1.5">
          <SwitchRow id="set-external" label="Allow explicit external requests" hint="Required for the public IP lookup (speed.cloudflare.com/meta) and the internet speed test (speed.cloudflare.com). Off by default. Nothing is sent automatically." checked={settings.allowExternalRequests} onChange={(v) => void patch({ allowExternalRequests: v })} />
          <SwitchRow id="set-meta" label="Collect connection metadata" hint="Local socket metadata: local/remote address, ports, protocol, state, process name. No packet payloads are read or stored." checked={settings.metadataCollection} onChange={(v) => void patch({ metadataCollection: v })} />
          <SwitchRow id="set-inet2" label="Internet, gateway & DNS health checks" hint="Periodic ICMP/TCP/DNS probes so latency, jitter, packet loss, and uptime can be reported." checked={settings.internetChecksEnabled} onChange={(v) => void patch({ internetChecksEnabled: v })} />
          <SwitchRow id="set-dns2" label="Resolve remote hostnames for connections" hint="Sends remote IPs to your configured DNS resolver for PTR lookups. Disable if you do not want DNS queries generated by connection metadata." checked={settings.connectionResolveDns} onChange={(v) => void patch({ connectionResolveDns: v })} />
          <div className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-foreground"><KeyRound className="size-3.5 text-subtle" /> Packet capture</span>
              {captureCap ? <Badge variant={capVariant(captureCap.status)}>{humanize(captureCap.status)}</Badge> : <Badge variant="secondary">not available</Badge>}
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">{captureCap?.detail || 'Packet capture is not implemented in this release. House Network does not install Npcap/libpcap or request capture privileges. Traffic figures come from OS interface counters and connection metadata.'}</p>
            {captureCap?.setup ? <p className="mt-1 text-[10px] text-subtle">{captureCap.setup}</p> : null}
          </div>
        </div>
      </Panel>

      <Panel title="Local service security" icon={KeyRound} className="col-span-12 md:col-span-6" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
        <div className="grid gap-2">
          <div className="grid gap-x-4">
            <InfoRow label="API binding" value="127.0.0.1:8787 (loopback only)" mono />
            <InfoRow label="Authentication" value="X-HN-Token header, constant-time check; every route except /api/v1/health" />
            <InfoRow label="Token storage" value="App-data folder api-token file (0600) or HN_TOKEN environment variable" />
            <InfoRow label="Host header check" value="Loopback hosts only — blocks DNS-rebinding requests" />
            <InfoRow label="Origin allowlist" value="Loopback origins + Tauri app origins only (CORS)" />
            <InfoRow label="Remote access" value="Off. Requires explicitly setting HN_ALLOW_REMOTE=1 and is not recommended." />
            <InfoRow label="Credential storage" value={`OS keychain via go-keyring — status: ${boot.keyringStatus}`} />
            <InfoRow label="Privileges" value="The monitor runs as your normal user. No admin/root is requested." />
          </div>
          <InlineNote tone="info">
            <span className="text-[11px] leading-relaxed">No accounts, no telemetry, no analytics, no advertising, and no cloud database. House Network never attempts to bypass encryption, never inspects payload contents, and never monitors networks you have not added as authorized profiles.</span>
          </InlineNote>
          <p className="text-[10px] leading-snug text-subtle">Scope authorized in Settings → Monitoring: {(boot.settings.authorizedSubnets ?? []).length > 0 ? boot.settings.authorizedSubnets.join(', ') : 'monitored interface subnets only'}. Active scans (ICMP + port checks) never leave private, loopback, link-local, or your authorized ranges. Device blocking is not available; House Network never uses ARP spoofing.</p>
        </div>
      </Panel>
    </>
  );
}

// ---------------- System ----------------

function SystemTab() {
  const sysQ = useApi<SystemInfo>(['system'], '/api/v1/system', { refetchInterval: 5000 });
  const sys = sysQ.data;

  if (sysQ.error && !sys) {
    return <div className="h-full min-h-0"><ErrorState message={sysQ.error.message} onRetry={() => void sysQ.refetch()} /></div>;
  }
  if (!sys) {
    return <div className="h-full min-h-0"><LoadingBlock rows={8} /></div>;
  }

  const memPct = sys.memTotalBytes > 0 ? (sys.memUsedBytes / sys.memTotalBytes) * 100 : 0;
  const uptimeH = Math.floor(sys.uptimeSec / 3600);
  const uptimeM = Math.floor((sys.uptimeSec % 3600) / 60);

  return (
    <div className="grid h-full min-h-0 grid-cols-12 gap-2.5">
      <Panel title="Runtime" icon={Server} className="col-span-12 min-h-0 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
        <div className="grid gap-2">
          <div className="grid grid-cols-2 gap-2">
            <Metric label="CPU usage" value={`${sys.cpuUsagePct.toFixed(1)}%`} sub={`${sys.cpuCores} logical core(s)`} tone={sys.cpuUsagePct > 80 ? 'warning' : 'default'} />
            <Metric label="System memory" value={`${memPct.toFixed(0)}%`} sub={`${formatBytes(sys.memUsedBytes)} of ${formatBytes(sys.memTotalBytes)}`} tone={memPct > 90 ? 'warning' : 'default'} />
            <Metric label="App process memory" value={formatBytes(sys.processMemBytes)} sub="monitor service RSS" tone="info" />
            <Metric label="Monitoring uptime" value={uptimeH > 0 ? `${uptimeH}h ${uptimeM}m` : `${uptimeM}m`} sub="since the monitor service started" />
          </div>
          <div className="grid gap-x-4">
            <InfoRow label="Operating system" value={`${sys.os} / ${sys.arch}`} />
            <InfoRow label="Hostname" value={sys.hostname} mono />
            <InfoRow label="App version" value={sys.version} mono />
            <InfoRow label="Backend version" value={sys.backendVersion} mono />
            <InfoRow label="Elevated privileges" value={sys.elevated ? 'Yes' : 'No — running as a normal user'} />
            <InfoRow label="Database" value={`${sys.dbStatus} · schema v${sys.schemaVersion} · ${formatBytes(sys.dbSizeBytes)}`} />
            <InfoRow label="Data folder" value={sys.dataDir} mono />
            <InfoRow label="Credential store" value={sys.keyringStatus} />
          </div>
          <div>
            <div className="hn-label mb-1">Optional dependencies</div>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(sys.dependencies).length === 0 ? <span className="text-[11px] text-subtle">No optional tools detected.</span> : null}
              {Object.entries(sys.dependencies).map(([name, ok]) => (
                <Badge key={name} variant={ok ? 'success' : 'outline'} className="font-technical">
                  {name}: {ok ? 'found' : 'missing'}
                </Badge>
              ))}
            </div>
            <p className="mt-1 text-[10px] leading-snug text-subtle">Missing optional tools only disable the features that need them (for example iperf3 for local throughput tests, traceroute for hop discovery). Core monitoring keeps working.</p>
          </div>
        </div>
      </Panel>

      <Panel title="Permissions & platform notes" icon={ShieldCheck} className="col-span-12 min-h-0 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3" footer={<span>House Network never asks for full administrator rights. Features that need extra permissions explain exactly which permission and why.</span>}>
        {sys.permissions.length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No platform permission notes" detail="The monitor did not report any special permission requirements for this operating system." />
        ) : (
          <div className="space-y-1.5">
            {sys.permissions.map((p) => (
              <div key={p.name} className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-[11px] font-medium text-foreground">{p.name}</span>
                  <Badge variant={capVariant(p.status)}>{humanize(p.status)}</Badge>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{p.detail}</p>
                {p.setup ? <p className="mt-1 rounded-[2px] bg-elevated px-1.5 py-1 font-technical text-[10px] leading-snug text-subtle">{p.setup}</p> : null}
              </div>
            ))}
          </div>
        )}
        <div className="mt-2.5">
          <div className="hn-label mb-1">Interfaces reported</div>
          <div className="flex flex-wrap gap-1.5">
            {sys.interfaces.map((i) => (
              <Badge key={i.name} variant={i.up ? (i.isDefault ? 'default' : 'secondary') : 'outline'} className="font-technical">
                {i.name} {i.isDefault ? '· default' : ''} {i.up ? '' : '· down'}
              </Badge>
            ))}
          </div>
        </div>
      </Panel>

      <Panel title="Capability matrix" icon={Activity} className="col-span-12 min-h-0 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-auto p-0" actions={<span className="text-[10px] text-subtle">refreshes every 5 s</span>}>
        <div className="divide-y divide-border/60">
          {sys.capabilities.map((c) => (
            <div key={c.id} className="px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-foreground">{c.name}</span>
                <Badge variant={capVariant(c.status)}>{humanize(c.status)}</Badge>
              </div>
              <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">{c.detail}</p>
              <div className="mt-0.5 flex flex-wrap gap-x-2 font-technical text-[9px] text-subtle">
                <span>{c.category}</span>
                <span>source: {c.source}</span>
                {c.setup ? <span>setup: {c.setup}</span> : null}
              </div>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}
