'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BookOpen, Boxes, Bug, ExternalLink, FlaskConical, Github, Heart, Info, Layers, MonitorSmartphone, Play, ShieldCheck, Sparkles } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { InfoRow, InlineNote, Page, PageBar, Panel } from '@/components/common';
import { formatDateTime } from '@/lib/format';
import { useTimePrefs } from '@/lib/hooks';
import { GITHUB_URL, ISSUES_URL } from '@/lib/nav';
import { useSession } from '@/lib/store';

const STACK = [
  { group: 'Frontend', items: ['Next.js (App Router, static export)', 'React 19', 'TypeScript (strict)', 'Tailwind CSS', 'shadcn/ui + Radix primitives', 'Lucide icons', 'Recharts', 'React Flow (@xyflow/react)', 'TanStack Table + Virtual + Query', 'Zustand', 'Zod'] },
  { group: 'Native monitoring service', items: ['Go (REST + Server-Sent Events)', 'SQLite via modernc.org/sqlite (pure Go)', 'Embedded SQL migrations', 'gopsutil v4 (counters, sockets, memory)', 'go-keyring (OS credential storage)', 'Embedded IEEE OUI registry (~40,800 prefixes)'] },
  { group: 'Desktop shell', items: ['Tauri 2 (Rust)', 'Go monitor bundled as a sidecar', 'System tray, notifications, window state', 'Single-instance + graceful shutdown'] },
  { group: 'Data sources used on this computer', items: ['OS interface counters and routing/neighbor tables', 'ICMP ping, traceroute, DNS resolver, TCP connect', 'macOS: Airport/system_profiler/arp/ndp; Linux: ip/iw/nmcli/bluetoothctl; Windows: ipconfig/arp/powershell', 'Authorized OpenWrt ubus JSON-RPC (read-only)', 'Explicit only: speed.cloudflare.com for speed test and public IP'] },
];

const DOCS = [
  ['README', 'https://github.com/jonnybuildss/house-network#readme', 'Overview, install, development, troubleshooting'],
  ['docs/ARCHITECTURE.md', `${GITHUB_URL}/blob/main/docs/ARCHITECTURE.md`, 'How the frontend, service, and adapters fit together'],
  ['docs/API.md', `${GITHUB_URL}/blob/main/docs/API.md`, 'Every REST and SSE endpoint with payload notes'],
  ['docs/DATABASE.md', `${GITHUB_URL}/blob/main/docs/DATABASE.md`, 'SQLite schema, indexes, migrations, retention'],
  ['docs/ROUTER_INTEGRATIONS.md', `${GITHUB_URL}/blob/main/docs/ROUTER_INTEGRATIONS.md`, 'Compatibility matrix and how to write an adapter'],
  ['docs/CAPABILITIES.md', `${GITHUB_URL}/blob/main/docs/CAPABILITIES.md`, 'What is measured, what needs setup, what is unavailable'],
  ['docs/PLATFORM_COMPATIBILITY.md', `${GITHUB_URL}/blob/main/docs/PLATFORM_COMPATIBILITY.md`, 'Windows, macOS, Linux support notes'],
  ['docs/SECURITY.md', `${GITHUB_URL}/blob/main/docs/SECURITY.md`, 'Local API protection, privacy, credential handling'],
  ['docs/DEVELOPMENT.md', `${GITHUB_URL}/blob/main/docs/DEVELOPMENT.md`, 'Contributing, scripts, tests, release process'],
  ['docs/RETENTION.md', `${GITHUB_URL}/blob/main/docs/RETENTION.md`, 'What is stored, for how long, and how to delete it'],
  ['docs/PERFORMANCE.md', `${GITHUB_URL}/blob/main/docs/PERFORMANCE.md`, 'Sampling, downsampling, batching, resource use'],
];

const OS_SUPPORT = [
  ['Windows 10 / 11 (x64, ARM64)', 'Web UI + Go service + Tauri installers. Wi-Fi scan via netsh; Bluetooth from the OS device list; route/ARP via Windows tools.'],
  ['macOS 12+ (Apple Silicon, Intel)', 'Web UI + Go service + .dmg app. Wi-Fi names/RSSI can be redacted without Location permission; Bluetooth RSSI is usually unavailable.'],
  ['Linux (x64, ARM64)', 'Web UI + Go service + AppImage/.deb/.rpm. Wi-Fi needs NetworkManager (nmcli) or iw; Bluetooth uses BlueZ bluetoothctl; packet capture is not implemented anywhere yet.'],
];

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

export default function AboutPage() {
  const qc = useQueryClient();
  const router = useRouter();
  const prefs = useTimePrefs();
  const boot = useSession((s) => s.boot);
  const demo = useSession((s) => s.demo);
  const enterDemo = useSession((s) => s.enterDemo);
  const exitDemo = useSession((s) => s.exitDemo);
  const [demoDialog, setDemoDialog] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const appName = boot?.settings.appName || 'House Network';
  const capabilities = boot?.capabilities ?? [];
  const available = capabilities.filter((c) => c.status === 'available').length;
  const partial = capabilities.filter((c) => c.status === 'partial').length;

  const startDemo = async () => {
    setBusy(true);
    try {
      await enterDemo();
      qc.clear();
      setDemoDialog(false);
      router.push('/');
      toast.success('Demo mode active — all data is synthetic');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not start demo mode');
    } finally {
      setBusy(false);
    }
  };

  const stopDemo = async () => {
    setBusy(true);
    try {
      await exitDemo();
      qc.clear();
      router.push('/');
      toast.success('Demo mode off — reconnected to the local service');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not exit demo mode');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page>
      <PageBar title="About" description="House Network is a local-first residential network operations center. It runs on your computer, stores data locally, and has no cloud dependency.">
        <Badge variant="secondary" className="font-technical">v{boot?.version ?? '—'}</Badge>
        <Badge variant={demo ? 'warning' : 'success'}>{demo ? 'demo mode' : 'live mode'}</Badge>
      </PageBar>

      <div className="grid min-h-0 flex-1 grid-cols-12 gap-2.5">
        <Panel title="Application" icon={Sparkles} className="col-span-12 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3.5">
          <div className="flex flex-col gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="flex size-9 items-center justify-center rounded-[var(--radius)] border border-primary/40 bg-primary/10 text-primary"><Layers className="size-4.5" /></span>
                <div>
                  <h2 className="text-base font-semibold tracking-tight text-foreground">{appName}</h2>
                  <p className="font-technical text-[10px] text-subtle">local network operations center · v{boot?.version ?? '—'}</p>
                </div>
              </div>
              <p className="mt-2.5 text-[12px] leading-relaxed text-muted-foreground">
                A command center for your home network: live traffic, devices, connections, Wi-Fi, Bluetooth, router integrations, explainable security findings, alerts, diagnostics, and reports. Everything runs locally through a native Go monitoring service with SQLite storage. The interface is a Next.js static export packaged with Tauri 2 for desktop use.
              </p>
            </div>

            <div className="grid gap-x-4">
              <InfoRow label="Mode" value={demo ? 'Demo — synthetic data only' : 'Live — measured data from this computer'} />
              <InfoRow label="Platform" value={`${boot?.os ?? '—'} / ${boot?.arch ?? '—'}`} />
              <InfoRow label="Hostname" value={boot?.hostname ?? '—'} mono />
              <InfoRow label="Shell" value={boot?.isDesktop ? 'Tauri desktop app' : 'Web browser + local service'} />
              <InfoRow label="Credential store" value={boot?.keyringStatus ?? 'unknown'} />
              <InfoRow label="Build time reference" value={formatDateTime(new Date().toISOString(), prefs)} />
            </div>

            <div className="flex flex-wrap gap-1.5">
              <Button variant="default" size="sm" asChild><a href={GITHUB_URL} target="_blank" rel="noreferrer noopener"><Github /> GitHub repository <ExternalLink className="size-3" /></a></Button>
              <Button variant="outline" size="sm" asChild><a href={ISSUES_URL} target="_blank" rel="noreferrer noopener"><Bug /> Report an issue <ExternalLink className="size-3" /></a></Button>
            </div>

            <div className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2.5">
              <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-foreground"><FlaskConical className="size-3.5 text-warning" /> Demo mode</div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Demo mode swaps the live service for an in-memory synthetic network so you can explore every page without any permissions. It is clearly labeled everywhere and never mixes with real measurements. Turning it off reconnects to the local monitor service.
              </p>
              <div className="mt-2">
                {demo ? (
                  <Button variant="outline" size="sm" onClick={() => void stopDemo()} disabled={busy}><Play /> {busy ? 'Reconnecting…' : 'Exit demo mode'}</Button>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => setDemoDialog(true)}><FlaskConical /> Explore demo mode</Button>
                )}
              </div>
            </div>

            <InlineNote tone="info">
              <span className="text-[11px] leading-relaxed">
                No license file is included in this repository. No open-source license is granted by default — all rights remain with the contributors. Review the repository before redistributing or reusing code. Third-party dependencies keep their own licenses.
              </span>
            </InlineNote>
          </div>
        </Panel>

        <Panel title="Capabilities on this computer" icon={ShieldCheck} className="col-span-12 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-0" actions={<span className="font-technical text-[10px] text-subtle">{available} available · {partial} partial · {capabilities.length} total</span>} footer={<span>Capabilities are detected at startup and refreshed with the bootstrap payload. A missing permission or tool disables only the affected feature and explains how to enable it.</span>}>
          <div className="divide-y divide-border/60">
            {capabilities.length === 0 ? (
              <p className="p-3 text-[11px] text-subtle">No capability information was reported.</p>
            ) : (
              capabilities.map((c) => (
                <div key={c.id} className="px-2.5 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-foreground">{c.name}</span>
                    <Badge variant={capVariant(c.status)}>{c.status.replace(/_/g, ' ')}</Badge>
                  </div>
                  <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">{c.detail}</p>
                  <div className="mt-0.5 font-technical text-[9px] text-subtle">{c.category} · source {c.source}{c.setup ? ` · setup: ${c.setup}` : ''}</div>
                </div>
              ))
            )}
          </div>
        </Panel>

        <div className="col-span-12 flex min-h-0 flex-col gap-2.5 md:col-span-4">
          <Panel title="Supported operating systems" icon={MonitorSmartphone} className="min-h-0 flex-1" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-2.5">
            <div className="space-y-1.5">
              {OS_SUPPORT.map(([title, detail]) => (
                <div key={title} className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                  <div className="text-[11px] font-medium text-foreground">{title}</div>
                  <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">{detail}</p>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[10px] leading-snug text-subtle">A computer on Wi-Fi cannot see every packet from every other device. House Network combines local host counters, authorized discovery, OS wireless tools, and router integrations to show as much as your hardware permits. It never claims full visibility when a source is missing.</p>
          </Panel>

          <Panel title="Third-party acknowledgments" icon={Heart} className="min-h-0 flex-1" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-2.5">
            <div className="space-y-2">
              {STACK.map((s) => (
                <div key={s.group}>
                  <div className="hn-label mb-1">{s.group}</div>
                  <div className="flex flex-wrap gap-1">
                    {s.items.map((item) => (
                      <Badge key={item} variant="secondary" className="font-normal">{item}</Badge>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-2 flex items-start gap-1.5 text-[10px] leading-snug text-subtle">
              <Info className="mt-0.5 size-3 shrink-0" />
              IEEE OUI data is used for manufacturer lookup. Go, Rust, Node.js, and their ecosystems are projects of their respective authors. House Network would not exist without them.
            </p>
          </Panel>

          <Panel title="Documentation" icon={BookOpen} className="min-h-0 flex-1" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-0">
            <div className="divide-y divide-border/60">
              {DOCS.map(([label, href, desc]) => (
                <a key={label} href={href} target="_blank" rel="noreferrer noopener" className="flex items-start gap-2 px-2.5 py-1.5 transition-colors hover:bg-elevated/60 focus-visible:outline-1.5 focus-visible:outline-inset focus-visible:outline-ring">
                  <Boxes className="mt-0.5 size-3 shrink-0 text-subtle" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-technical text-[10px] text-primary">{label}</span>
                    <span className="block truncate text-[10px] text-subtle">{desc}</span>
                  </span>
                  <ExternalLink className="mt-0.5 size-3 shrink-0 text-subtle" />
                </a>
              ))}
            </div>
          </Panel>
        </div>
      </div>

      <Dialog open={demoDialog} onOpenChange={setDemoDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Explore demo mode?</DialogTitle>
            <DialogDescription>
              Demo mode replaces the live service with an in-memory sample network: synthetic devices, traffic, Wi-Fi, Bluetooth, findings, and diagnostics. Real measurements are hidden while demo mode is on, and nothing from the demo is written to your database. A “DEMO” badge and banner stay visible the whole time.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDemoDialog(false)}>Cancel</Button>
            <Button variant="default" size="sm" onClick={() => void startDemo()} disabled={busy}><FlaskConical /> {busy ? 'Starting…' : 'Enter demo mode'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}
