'use client';

import * as React from 'react';
import Link from 'next/link';
import { Ban, FileLock2, Flame, Info, ListChecks, RefreshCw, Router, ShieldOff, SlidersHorizontal } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, ErrorState, InfoRow, LoadingBlock, Metric, Page, PageBar, Panel, StatusBadge } from '@/components/common';
import { formatDateTime } from '@/lib/format';
import { useApi, useTimePrefs } from '@/lib/hooks';
import type { FirewallState, RouterIntegration } from '@/lib/types';

const PLANNED_SECTIONS = [
  { title: 'Firewall status', detail: 'Whether the router firewall is enabled, its default policy, and when it was last polled.' },
  { title: 'Firewall rules', detail: 'Read-only rule table from the router (name, action, protocol, source, destination, port, enabled).' },
  { title: 'Blocked and allowed devices', detail: 'Devices blocked through the router access-control list, with a way to block and unblock after explicit confirmation.' },
  { title: 'Port forwarding & access controls', detail: 'Forwarded ports, device access schedules, bandwidth limits or QoS, with preview, validation, and rollback before applying.' },
  { title: 'Firewall event history', detail: 'Recent firewall log events exposed by the router API.' },
];

export default function FirewallPage() {
  const { data, error, isLoading, refetch, isFetching } = useApi<FirewallState>(['firewall'], '/api/v1/firewall', { refetchInterval: 30000 });
  const { data: routersRes } = useApi<{ integrations: RouterIntegration[] }>(['routers', 'firewall-page'], '/api/v1/routers', { staleTime: 30000 });

  const routers = routersRes?.integrations ?? [];

  return (
    <Page>
      <PageBar title="Firewall" description="Firewall visibility and management through supported router integrations only. Unsupported capabilities are disabled, never simulated.">
        <Button variant="outline" size="icon-sm" onClick={() => void refetch()} disabled={isFetching} aria-label="Refresh firewall state"><RefreshCw className={isFetching ? 'animate-spin' : ''} /></Button>
      </PageBar>

      {error && !data ? (
        <div className="min-h-0 flex-1"><ErrorState message={error.message} onRetry={() => void refetch()} /></div>
      ) : isLoading || !data ? (
        <div className="min-h-0 flex-1"><LoadingBlock rows={8} /></div>
      ) : data.supported ? (
        <SupportedFirewallView data={data} />
      ) : (
        <>
          <div className="grid shrink-0 grid-cols-2 gap-2 md:grid-cols-4">
            <Metric label="Firewall control" value="Unavailable" sub="no adapter supports it yet" icon={ShieldOff} tone="secondary" />
            <Metric label="Access mode" value="Read-only by default" sub="management is opt-in per adapter" icon={FileLock2} />
            <Metric label="Connected routers" value={String(routers.filter((r) => r.state === 'connected').length)} sub={`${routers.length} integration(s) saved`} icon={Router} tone={routers.length > 0 ? 'default' : 'secondary'} />
            <Metric label="Blocking method" value="Router APIs only" sub="never ARP spoofing" icon={Ban} tone="info" />
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-12 gap-2.5">
            <Panel title="Firewall management is not available" icon={ShieldOff} className="col-span-12 md:col-span-7" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
              <div className="rounded-[var(--radius)] border border-warning/35 bg-warning/5 px-3 py-2 text-[12px] text-muted-foreground">
                <div className="mb-1 flex items-center gap-2 font-medium text-warning"><ShieldOff className="size-4" /> No installed router adapter exposes firewall capabilities</div>
                {data.reason}
              </div>
              <div className="mt-3">
                <div className="hn-label mb-1.5">What this page will show once an adapter supports it</div>
                <div className="space-y-1.5">
                  {PLANNED_SECTIONS.map((s) => (
                    <div key={s.title} className="flex items-start gap-2.5 rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                      <div className="mt-0.5 size-1.5 shrink-0 rounded-full bg-subtle" aria-hidden />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-foreground">{s.title}</span>
                          <Badge variant="secondary">unavailable</Badge>
                        </div>
                        <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{s.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-subtle">
                <Info className="mt-0.5 size-3.5 shrink-0" />
                House Network never shows fake firewall rules, fake blocked devices, or buttons that pretend to succeed. The OpenWrt adapter implemented in this release is read-only for clients and interface statistics and returns “unsupported” for firewall calls.
              </p>
            </Panel>

            <div className="col-span-12 flex min-h-0 flex-col gap-2.5 md:col-span-5">
              <Panel title="Current router integrations" icon={Router} className="min-h-0 flex-1" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-2.5" actions={<Button variant="outline" size="sm" asChild><Link href="/settings/">Configure</Link></Button>}>
                {routers.length === 0 ? (
                  <EmptyState icon={Router} title="No router integration saved" detail="Add an OpenWrt router (ubus, read-only) in Settings → Router integrations to import clients and interface statistics." action={<Button variant="outline" size="sm" asChild><Link href="/networks/">Open Networks</Link></Button>} />
                ) : (
                  <div className="space-y-1.5">
                    {routers.map((r) => (
                      <div key={r.id} className="flex items-center justify-between gap-2 rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-foreground">{r.name}</div>
                          <div className="truncate font-technical text-[10px] text-subtle">{r.type} · {r.address}</div>
                        </div>
                        <StatusBadge status={r.state} />
                      </div>
                    ))}
                  </div>
                )}
              </Panel>

              <Panel title="Safety requirements for firewall management" icon={SlidersHorizontal} className="min-h-0" bodyClassName="p-2.5">
                <ol className="space-y-1.5 text-[11px] leading-snug text-muted-foreground">
                  <li className="flex gap-2"><span className="font-technical text-primary">01</span> A router adapter must expose documented, authorized firewall APIs. No credential bypassing, no spoofing.</li>
                  <li className="flex gap-2"><span className="font-technical text-primary">02</span> Monitoring is read-only by default. Every change requires explicit confirmation.</li>
                  <li className="flex gap-2"><span className="font-technical text-primary">03</span> Changes are validated, previewed, and reversible with a rollback before they are applied.</li>
                  <li className="flex gap-2"><span className="font-technical text-primary">04</span> Device blocking only uses legitimate router management features — never disruptive ARP spoofing.</li>
                </ol>
              </Panel>
            </div>
          </div>
        </>
      )}
    </Page>
  );
}

function SupportedFirewallView({ data }: { data: FirewallState }) {
  const prefs = useTimePrefs();
  return (
    <>
      <div className="grid shrink-0 grid-cols-2 gap-2 md:grid-cols-4">
        <Metric label="Integration" value={data.integrationName || '—'} sub={data.vendor || data.integrationId} icon={Flame} tone="success" />
        <Metric label="Status" value={data.status || 'unknown'} sub={data.readOnly ? 'read-only monitoring' : 'management enabled'} icon={ShieldOff} />
        <Metric label="Rules" value={String(data.rules.length)} sub="reported by the router" icon={ListChecks} />
        <Metric label="Verified" value="Router API" sub="values reported by the integration" icon={Router} />
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-12 gap-2.5">
        <Panel title="Firewall rules" icon={ListChecks} className="col-span-12 md:col-span-8" bodyClassName="hn-scroll min-h-0 overflow-auto p-0">
          {data.rules.length === 0 ? (
            <EmptyState icon={ListChecks} title="No firewall rules reported" detail="The integration did not return any rules." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Protocol</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead>Destination</TableHead>
                  <TableHead>Port</TableHead>
                  <TableHead>Enabled</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rules.map((r, i) => (
                  <TableRow key={`${r.name}-${i}`}>
                    <TableCell className="text-[11px] font-medium">{r.name}</TableCell>
                    <TableCell><Badge variant={r.action.toLowerCase() === 'accept' || r.action.toLowerCase() === 'allow' ? 'success' : 'destructive'}>{r.action}</Badge></TableCell>
                    <TableCell className="font-technical text-[11px]">{r.protocol}</TableCell>
                    <TableCell className="font-technical text-[11px]">{r.source}</TableCell>
                    <TableCell className="font-technical text-[11px]">{r.dest}</TableCell>
                    <TableCell className="font-technical text-[11px]">{r.port}</TableCell>
                    <TableCell><Badge variant={r.enabled ? 'success' : 'secondary'}>{r.enabled ? 'enabled' : 'disabled'}</Badge></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Panel>
        <Panel title="Details" icon={Info} className="col-span-12 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
          <InfoRow label="Integration" value={data.integrationName || '—'} />
          <InfoRow label="Vendor" value={data.vendor || '—'} />
          <InfoRow label="Status" value={<StatusBadge status={data.status || 'unknown'} />} />
          <InfoRow label="Access" value={data.readOnly ? 'Read-only' : 'Management enabled'} />
          <InfoRow label="Blocked devices" value={String(data.blockedDevices.length)} />
          <InfoRow label="Port forwards" value={String(data.portForwards.length)} />
          <InfoRow label="Events" value={String(data.events.length)} />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {data.capabilities.map((c) => (
              <Badge key={c} variant="secondary">{c}</Badge>
            ))}
          </div>
          {data.readOnly ? (
            <p className="mt-2 text-[11px] text-muted-foreground">This integration is read-only. Change firewall rules in the router admin interface; House Network will show the updated state after the next poll{data.integrationId ? '' : ''}.</p>
          ) : null}
          <p className="mt-2 text-[10px] text-subtle">Checked against the router API. Local time formatting: {formatDateTime(new Date().toISOString(), prefs)}.</p>
        </Panel>
      </div>
    </>
  );
}
