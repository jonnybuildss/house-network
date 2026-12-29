'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  FlaskConical,
  Globe,
  Lock,
  Radar,
  Router,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFetch } from '@/lib/api';
import { capabilityLabel, formatBps, statusTone } from '@/lib/format';
import { useSession } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { Bootstrap, RetentionSettings } from '@/lib/types';

const STEPS = ['Welcome', 'Interfaces & scope', 'Monitoring & data', 'Review'];

function isPrivateCidr(input: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(input.trim());
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  const prefix = Number(m[5]);
  if ([a, b, c, d].some((o) => o > 255) || prefix > 32) return false;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

/** Normalize "192.168.1.42/24" style input to the network CIDR using the host bits. */
async function normalizeCidr(input: string): Promise<string> {
  const parts = input.trim().split('/');
  const ip = parts[0] ?? '';
  const prefix = Number(parts[1] ?? '24');
  const octets = ip.split('.').map(Number);
  if (octets.length !== 4) return input.trim();
  const num = ((octets[0]! << 24) | (octets[1]! << 16) | (octets[2]! << 8) | octets[3]!) >>> 0;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const net = (num & mask) >>> 0;
  return `${(net >>> 24) & 255}.${(net >>> 16) & 255}.${(net >>> 8) & 255}.${net & 255}/${prefix}`;
}

export function Onboarding() {
  const boot = useSession((s) => s.boot) as Bootstrap;
  const demo = useSession((s) => s.demo);
  const applyBootstrap = useSession((s) => s.applyBootstrap);
  const qc = useQueryClient();
  const [step, setStep] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);

  const upIfaces = React.useMemo(() => boot.interfaces.filter((i) => i.up && !i.loopback && !i.isVPN), [boot.interfaces]);
  const [monitored, setMonitored] = React.useState<string[]>(() => upIfaces.map((i) => i.name));
  const [subnets, setSubnets] = React.useState<string[]>(() => {
    const s = new Set<string>();
    for (const i of upIfaces) if (i.subnet) s.add(i.subnet);
    return [...s];
  });
  const [customSubnet, setCustomSubnet] = React.useState('');
  const [customError, setCustomError] = React.useState('');
  const [retention, setRetention] = React.useState<RetentionSettings>({ ...boot.settings.retention });

  const defaultIface = boot.interfaces.find((i) => i.isDefault) ?? upIfaces[0];
  const suggestions = React.useMemo(() => {
    const s = new Set<string>();
    for (const i of upIfaces) if (i.subnet && monitored.includes(i.name)) s.add(i.subnet);
    return [...s];
  }, [upIfaces, monitored]);

  const toggleIf = (name: string) => setMonitored((m) => (m.includes(name) ? m.filter((x) => x !== name) : [...m, name]));
  const toggleSubnet = (cidr: string) => setSubnets((s) => (s.includes(cidr) ? s.filter((x) => x !== cidr) : [...s, cidr]));

  const addCustomSubnet = async () => {
    const raw = customSubnet.trim();
    if (!raw) return;
    if (!/\/\d{1,2}$/.test(raw)) {
      setCustomError('Use CIDR notation including the prefix, for example 192.168.1.0/24.');
      return;
    }
    if (!isPrivateCidr(raw)) {
      setCustomError('Only private, loopback, or link-local ranges are allowed. Public IP ranges cannot be authorized.');
      return;
    }
    const norm = await normalizeCidr(raw);
    setSubnets((s) => (s.includes(norm) ? s : [...s, norm]));
    setCustomSubnet('');
    setCustomError('');
  };

  const finish = async () => {
    setSubmitting(true);
    try {
      const res = await apiFetch<Bootstrap>('/api/v1/onboarding/complete', {
        method: 'POST',
        body: { monitoredInterfaces: monitored, authorizedSubnets: subnets, retention },
      });
      applyBootstrap(res);
      await qc.invalidateQueries();
      toast.success(subnets.length > 0 ? 'Setup complete — initial device discovery started' : 'Setup complete — passive monitoring started');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not complete setup');
    } finally {
      setSubmitting(false);
    }
  };

  const statusCounts = React.useMemo(() => {
    let available = 0;
    let partial = 0;
    let blocked = 0;
    for (const c of boot.capabilities) {
      const tone = statusTone(c.status);
      if (tone === 'success') available++;
      else if (tone === 'warning' || tone === 'info') partial++;
      else blocked++;
    }
    return { available, partial, blocked };
  }, [boot.capabilities]);

  return (
    <div className="flex h-dvh w-full items-center justify-center overflow-hidden bg-background p-3 hn-grid-bg">
      <div className="grid h-[min(660px,calc(100dvh-1.5rem))] w-full max-w-5xl grid-cols-1 overflow-hidden rounded-[var(--radius)] border border-border bg-card md:grid-cols-[210px_1fr]">
        {/* rail */}
        <aside className="hidden min-h-0 flex-col border-r border-border bg-sidebar p-4 md:flex">
          <div className="flex items-center gap-2">
            <div className="flex size-8 items-center justify-center rounded-[var(--radius)] border border-primary/40 bg-primary/10">
              <Radar className="size-4 text-primary" />
            </div>
            <div className="leading-tight">
              <div className="text-[12px] font-semibold tracking-[0.08em] text-foreground">HOUSE NETWORK</div>
              <div className="font-technical text-[9px] uppercase tracking-[0.16em] text-primary">first-time setup</div>
            </div>
          </div>

          <ol className="mt-6 flex flex-col gap-1">
            {STEPS.map((label, i) => (
              <li key={label} className="flex items-center gap-2.5">
                <span
                  className={cn(
                    'flex size-6 shrink-0 items-center justify-center rounded-full border font-technical text-[10px]',
                    i < step ? 'border-primary/50 bg-primary/15 text-primary' : i === step ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-elevated text-subtle',
                  )}
                >
                  {i < step ? <Check className="size-3" /> : i + 1}
                </span>
                <span className={cn('text-xs', i === step ? 'font-medium text-foreground' : 'text-muted-foreground')}>{label}</span>
                {i < STEPS.length - 1 ? <span className="sr-only">then</span> : null}
              </li>
            ))}
          </ol>

          <div className="mt-auto space-y-2 rounded-[var(--radius)] border border-border bg-card p-2.5 text-[10px] text-muted-foreground">
            <div className="flex items-center gap-1.5 text-foreground"><Lock className="size-3 text-primary" /> Local-first by design</div>
            <p>No account. No cloud. No telemetry. Everything is stored in a local SQLite database on this computer and the service listens on 127.0.0.1 only.</p>
          </div>
        </aside>

        {/* content */}
        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
            <div>
              <div className="text-sm font-semibold text-foreground">{STEPS[step]}</div>
              <div className="text-[11px] text-subtle">
                {step === 0 && 'Detect what this computer can actually see before monitoring starts.'}
                {step === 1 && 'Choose the interfaces and authorized networks to monitor.'}
                {step === 2 && 'Set how monitoring runs and how long history is kept.'}
                {step === 3 && 'Review your setup and start monitoring.'}
              </div>
            </div>
            <div className="flex items-center gap-1.5 md:hidden">
              {STEPS.map((_, i) => (
                <span key={i} className={cn('size-1.5 rounded-full', i === step ? 'bg-primary' : 'bg-border')} />
              ))}
            </div>
            {demo ? <Badge variant="warning">DEMO · synthetic preview</Badge> : <Badge variant="secondary">local service connected</Badge>}
          </div>

          <div className="hn-scroll min-h-0 flex-1 overflow-y-auto p-4">
            {step === 0 ? (
              <div className="flex flex-col gap-3">
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                  <EnvTile label="Operating system" value={`${boot.os} · ${boot.arch}`} icon={Globe} />
                  <EnvTile label="Computer" value={boot.hostname || '—'} icon={Radar} />
                  <EnvTile label="Active interfaces" value={String(upIfaces.length)} icon={Wifi} />
                  <EnvTile label="Default gateway" value={defaultIface?.defaultGateway || 'Not found'} icon={Router} mono />
                </div>
                <div className="rounded-[var(--radius)] border border-border bg-surface p-3">
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">Detected connections</div>
                  {upIfaces.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground">No active non-loopback interface was detected. You can continue, connect to a network later, and refresh from Settings.</p>
                  ) : (
                    <div className="grid gap-1.5 md:grid-cols-2">
                      {upIfaces.map((i) => (
                        <div key={i.name} className="flex items-start justify-between gap-2 rounded-[var(--radius)] border border-border/70 bg-card px-2.5 py-2 text-[11px]">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 font-medium text-foreground">
                              {i.isWireless ? <Wifi className="size-3.5 text-primary" /> : <Router className="size-3.5 text-primary" />}
                              {i.name}
                              {i.isDefault ? <Badge variant="default">default</Badge> : null}
                            </div>
                            <div className="mt-0.5 truncate font-technical text-[10px] text-muted-foreground">
                              {i.ipv4[0] ?? 'no IPv4'} · {i.subnet || 'no subnet'} · gw {i.defaultGateway || '—'}
                            </div>
                          </div>
                          <span className="shrink-0 font-technical text-[10px] text-subtle">↓ {formatBps(i.rxBps)} ↑ {formatBps(i.txBps)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="grid gap-2 md:grid-cols-2">
                  <div className="rounded-[var(--radius)] border border-border bg-surface p-3 text-[11px]">
                    <div className="mb-1 font-semibold text-foreground">What this computer can measure</div>
                    <ul className="list-inside list-disc space-y-1 text-muted-foreground">
                      <li>Traffic that passes through this computer (incoming and outgoing).</li>
                      <li>Devices on authorized subnets using ARP, IPv6 neighbor discovery, authorized probes, and reverse DNS.</li>
                      <li>Connections metadata (addresses, ports, state) — never packet payloads.</li>
                      <li>Nearby Wi-Fi and Bluetooth devices, as far as your OS and permissions expose them.</li>
                    </ul>
                  </div>
                  <div className="rounded-[var(--radius)] border border-border bg-surface p-3 text-[11px]">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-semibold text-foreground">Capability check</span>
                      <span className="flex gap-1">
                        <Badge variant="success">{statusCounts.available} available</Badge>
                        <Badge variant="warning">{statusCounts.partial} partial</Badge>
                        <Badge variant="secondary">{statusCounts.blocked} unavailable</Badge>
                      </span>
                    </div>
                    <div className="hn-scroll max-h-32 space-y-1 overflow-y-auto pr-1">
                      {boot.capabilities.map((c) => (
                        <div key={c.id} className="flex items-center justify-between gap-2">
                          <span className="truncate text-muted-foreground">{c.name}</span>
                          <span className={cn('shrink-0 text-[10px]', statusTone(c.status) === 'success' ? 'text-success' : statusTone(c.status) === 'destructive' ? 'text-warning' : 'text-info')}>{capabilityLabel(c.status)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
                {boot.health.checksDisabled ? (
                  <p className="text-[11px] text-warning">Passive internet checks are disabled in Settings. Health checks will show as unavailable until you enable them.</p>
                ) : null}
              </div>
            ) : null}

            {step === 1 ? (
              <div className="flex flex-col gap-4">
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">Interfaces to monitor</div>
                  {upIfaces.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground">No active interfaces are available yet. You can continue and refresh interfaces later.</p>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {upIfaces.map((i) => (
                        <label key={i.name} className="flex cursor-pointer items-start gap-2.5 rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2 hover:border-primary/40">
                          <Checkbox checked={monitored.includes(i.name)} onCheckedChange={() => toggleIf(i.name)} aria-label={`Monitor ${i.name}`} className="mt-0.5" />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-foreground">
                              <span className="font-medium">{i.name}</span>
                              {i.isWireless ? <Badge variant="info">Wi-Fi{i.ssid ? ` · ${i.ssid}` : ''}</Badge> : <Badge variant="secondary">Ethernet</Badge>}
                              {i.isDefault ? <Badge variant="default">default route</Badge> : null}
                            </div>
                            <div className="mt-0.5 font-technical text-[10px] text-muted-foreground">
                              {i.ipv4[0] ?? 'no IPv4'} · subnet {i.subnet || 'unknown'} · gateway {i.defaultGateway || 'none'}
                            </div>
                          </div>
                        </label>
                      ))}
                    </div>
                  )}
                  <p className="mt-1.5 text-[10px] text-subtle">Traffic counters are read from the OS for these interfaces. Monitoring does not install filters, redirect traffic, or need admin rights.</p>
                </div>

                <div>
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">Authorized networks</div>
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {suggestions.length === 0 ? <span className="text-[11px] text-subtle">No subnet suggestions (interfaces have no IPv4 subnet or are not selected).</span> : null}
                    {suggestions.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => toggleSubnet(s)}
                        aria-pressed={subnets.includes(s)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-[var(--radius)] border px-2 py-1 font-technical text-[11px] transition-colors focus-visible:outline-1.5 focus-visible:outline-ring',
                          subnets.includes(s) ? 'border-primary/50 bg-primary/10 text-primary' : 'border-border bg-surface text-muted-foreground hover:border-primary/40',
                        )}
                      >
                        {subnets.includes(s) ? <Check className="size-3" /> : null}
                        {s}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-1.5">
                    <Input
                      value={customSubnet}
                      onChange={(e) => setCustomSubnet(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void addCustomSubnet();
                        }
                      }}
                      placeholder="Add an authorized subnet, e.g. 192.168.1.0/24 or 10.0.20.0/24"
                      className="font-technical"
                      aria-label="Authorized subnet in CIDR notation"
                      aria-invalid={customError ? true : undefined}
                    />
                    <Button variant="outline" size="sm" onClick={() => void addCustomSubnet()}>
                      Add
                    </Button>
                  </div>
                  {customError ? <p className="mt-1 text-[11px] text-destructive" role="alert">{customError}</p> : null}
                  {subnets.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {subnets.map((s) => (
                        <span key={s} className="inline-flex items-center gap-1 rounded-[2px] border border-success/40 bg-success/10 px-1.5 py-0.5 font-technical text-[11px] text-success">
                          {s}
                          <button type="button" aria-label={`Remove ${s}`} className="ml-0.5 text-success/70 hover:text-success" onClick={() => toggleSubnet(s)}>
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-[11px] text-muted-foreground">Without an authorized subnet, only passive discovery (ARP / IPv6 neighbor tables) and local monitoring run. Active probing stays off.</p>
                  )}
                  <p className="mt-2 flex items-start gap-1.5 text-[10px] text-subtle">
                    <ShieldCheck className="mt-0.5 size-3 shrink-0 text-primary" />
                    Only add networks you own or are authorized to administer. House Network only probes private ranges you explicitly authorize, sends no public scans, and never tries to bypass authentication or encryption.
                  </p>
                </div>
              </div>
            ) : null}

            {step === 2 ? (
              <div className="flex flex-col gap-4">
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">Data retention</div>
                  <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
                    <RetentionField id="rawHours" label="Raw samples (hours)" hint="High-resolution counters; 1–168 h" value={retention.rawHours} min={1} max={168} onChange={(v) => setRetention((r) => ({ ...r, rawHours: v }))} />
                    <RetentionField id="minuteDays" label="Minute rollups (days)" hint="1–90 days" value={retention.minuteDays} min={1} max={90} onChange={(v) => setRetention((r) => ({ ...r, minuteDays: v }))} />
                    <RetentionField id="hourDays" label="Hourly rollups (days)" hint="1–730 days" value={retention.hourDays} min={1} max={730} onChange={(v) => setRetention((r) => ({ ...r, hourDays: v }))} />
                    <RetentionField id="dayDays" label="Daily summaries (days)" hint="1–3650 days" value={retention.dayDays} min={1} max={3650} onChange={(v) => setRetention((r) => ({ ...r, dayDays: v }))} />
                    <RetentionField id="logDays" label="Activity logs (days)" hint="1–3650 days" value={retention.logDays} min={1} max={3650} onChange={(v) => setRetention((r) => ({ ...r, logDays: v }))} />
                    <RetentionField id="wifiHours" label="Wi-Fi observations (hours)" hint="1–720 h" value={retention.wifiHours} min={1} max={720} onChange={(v) => setRetention((r) => ({ ...r, wifiHours: v }))} />
                  </div>
                  <p className="mt-1.5 text-[10px] text-subtle">Old measurements are aggregated and then pruned automatically. You can change retention, clear history, or export data at any time in Settings → Storage.</p>
                </div>
                <div className="rounded-[var(--radius)] border border-border bg-surface p-3 text-[11px]">
                  <div className="mb-1 flex items-center gap-1.5 font-semibold text-foreground"><Router className="size-3.5 text-primary" /> Router integration (optional)</div>
                  <p className="text-muted-foreground">
                    A supported router gives network-wide client lists and, when the router exposes them, per-device counters. OpenWrt (ubus, read-only) is implemented in this release. You can add it after setup in <span className="font-medium text-foreground">Networks → Router integrations</span>. Credentials are stored in your operating system&apos;s keychain, never in the database.
                  </p>
                </div>
                <div className="rounded-[var(--radius)] border border-border bg-surface p-3 text-[11px]">
                  <div className="mb-1 flex items-center gap-1.5 font-semibold text-foreground"><CircleAlert className="size-3.5 text-warning" /> Honest limits</div>
                  <p className="text-muted-foreground">This computer cannot see traffic that other devices send directly to each other or to the internet. It shows its own measured traffic, discovers devices on authorized subnets, and shows per-device traffic only when a router integration provides real counters. Missing values are shown as unavailable, never as zero.</p>
                </div>
              </div>
            ) : null}

            {step === 3 ? (
              <div className="flex flex-col gap-3">
                <div className="grid gap-2 md:grid-cols-2">
                  <ReviewCard title="Monitored interfaces" items={monitored.length > 0 ? monitored : ['None — local traffic sampling disabled']} icon={Wifi} />
                  <ReviewCard title="Authorized subnets" items={subnets.length > 0 ? subnets : ['None — passive discovery only']} icon={ShieldCheck} mono />
                  <ReviewCard title="Retention" items={[`Raw samples: ${retention.rawHours} h`, `Minute rollups: ${retention.minuteDays} d`, `Hourly rollups: ${retention.hourDays} d`, `Daily summaries: ${retention.dayDays} d`, `Logs: ${retention.logDays} d`]} icon={CircleDashed} />
                  <ReviewCard
                    title="Not available in this release"
                    items={boot.capabilities.filter((c) => statusTone(c.status) === 'destructive' || statusTone(c.status) === 'info').map((c) => `${c.name}: ${capabilityLabel(c.status)}`)}
                    icon={CircleAlert}
                    empty="All listed capabilities are available on this computer."
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  When you finish, monitoring starts immediately: local traffic counters are sampled every {boot.settings.trafficSampleIntervalSec}s, passive discovery runs every {boot.settings.discoveryIntervalSec}s, health checks every 15s, and one initial discovery scan runs on the authorized subnets. You can pause everything from the top bar.
                </p>
              </div>
            ) : null}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border px-4 py-3">
            {step === 0 ? (
              <Button variant="outline" size="sm" onClick={() => void useSession.getState().enterDemo()} disabled={demo}>
                <FlaskConical /> Explore demo mode
              </Button>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={submitting}>
                <ArrowLeft /> Back
              </Button>
            )}
            <div className="ml-auto flex items-center gap-2">
              {step < STEPS.length - 1 ? (
                <Button size="sm" onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}>
                  {step === 0 ? 'Start setup' : 'Continue'} <ArrowRight />
                </Button>
              ) : (
                <Button size="sm" onClick={() => void finish()} disabled={submitting}>
                  {submitting ? 'Starting monitoring…' : demo ? 'Finish demo setup' : 'Complete setup & start monitoring'} <CheckCircle2 />
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function EnvTile({ label, value, icon: Icon, mono }: { label: string; value: string; icon: React.ComponentType<{ className?: string }>; mono?: boolean }) {
  return (
    <div className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
      <div className="flex items-center justify-between gap-1">
        <span className="hn-label">{label}</span>
        <Icon className="size-3.5 text-subtle" />
      </div>
      <div className={cn('mt-1 truncate text-xs text-foreground', mono && 'font-technical')} title={value}>{value}</div>
    </div>
  );
}

function RetentionField({ id, label, hint, value, min, max, onChange }: { id: string; label: string; hint: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="rounded-[var(--radius)] border border-border bg-surface p-2.5">
      <Label htmlFor={`ret-${id}`} className="text-[11px] text-foreground">{label}</Label>
      <Input
        id={`ret-${id}`}
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(Math.max(min, Math.min(max, Math.round(n))));
        }}
        className="mt-1 h-7 font-technical"
      />
      <div className="mt-1 text-[10px] text-subtle">{hint}</div>
    </div>
  );
}

function ReviewCard({ title, items, icon: Icon, empty, mono }: { title: string; items: string[]; icon: React.ComponentType<{ className?: string }>; empty?: string; mono?: boolean }) {
  return (
    <div className="rounded-[var(--radius)] border border-border bg-surface p-3">
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        <Icon className="size-3.5 text-primary" /> {title}
      </div>
      {items.length === 0 ? (
        <p className="text-[11px] text-subtle">{empty ?? 'None'}</p>
      ) : (
        <ul className={cn('space-y-1 text-[11px] text-foreground', mono && 'font-technical')}>
          {items.slice(0, 8).map((it) => (
            <li key={it} className="flex items-start gap-1.5"><span className="mt-1.5 size-1 shrink-0 rounded-full bg-primary" />{it}</li>
          ))}
          {items.length > 8 ? <li className="text-subtle">+{items.length - 8} more</li> : null}
        </ul>
      )}
    </div>
  );
}
