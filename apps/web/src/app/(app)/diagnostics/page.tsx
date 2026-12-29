'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Activity, CheckCircle2, Clock, Download, Gauge, Globe, History, ListChecks, Network, Play, Radar, Route, ShieldCheck, Timer, TriangleAlert, Upload, WifiOff, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CapabilityNotice, EmptyState, InfoRow, InlineNote, Metric, Page, PageBar, Panel, SourceBadge, StatusBadge } from '@/components/common';
import { apiFetch } from '@/lib/api';
import { formatBps, formatClock, formatDateTime, formatMs, statusTone } from '@/lib/format';
import { useApi, useTimePrefs } from '@/lib/hooks';
import { useSession } from '@/lib/store';
import type { ChecksResult, DiagnosticResult, DNSResult, IperfResult, PingStats, SpeedTestResult, TracerouteResult } from '@/lib/types';

const DNS_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'PTR'];
const TOOL_TABS = [
  ['ping', 'Ping', Radar],
  ['traceroute', 'Traceroute', Route],
  ['dns', 'DNS lookup', Globe],
  ['speed', 'Speed test', Gauge],
  ['checks', 'Checks', ListChecks],
  ['iperf', 'Local throughput', Network],
] as const;

export default function DiagnosticsPage() {
  const boot = useSession((s) => s.boot);
  const prefs = useTimePrefs();
  const defaultGw = boot?.interfaces.find((i) => i.isDefault)?.defaultGateway ?? '';
  const [tab, setTab] = React.useState('ping');

  const history = useApi<{ results: DiagnosticResult[] }>(['diag-history'], '/api/v1/diagnostics/history?limit=20', { refetchInterval: 20000 });

  return (
    <Page>
      <PageBar title="Diagnostics" description="Active tests run only when you start them. Results are real measurements from this computer (synthetic in demo mode) and are saved locally.">
        <span className="hidden font-technical text-[10px] text-subtle sm:inline">Validate destinations are local or public hosts you choose — no scanning of ranges.</span>
      </PageBar>
      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="max-w-full shrink-0 justify-start overflow-x-auto hn-scroll">
          {TOOL_TABS.map(([value, label, Icon]) => (
            <TabsTrigger key={value} value={value}>
              <Icon /> {label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="ping" className="mt-2.5 min-h-0">
          <PingTool defaultTarget={defaultGw || '1.1.1.1'} history={history.data?.results ?? []} prefs={prefs} onDone={() => void history.refetch()} />
        </TabsContent>
        <TabsContent value="traceroute" className="mt-2.5 min-h-0">
          <TracerouteTool defaultTarget={defaultGw || '1.1.1.1'} history={history.data?.results ?? []} prefs={prefs} onDone={() => void history.refetch()} />
        </TabsContent>
        <TabsContent value="dns" className="mt-2.5 min-h-0">
          <DnsTool onDone={() => void history.refetch()} />
        </TabsContent>
        <TabsContent value="speed" className="mt-2.5 min-h-0">
          <SpeedTool onDone={() => void history.refetch()} />
        </TabsContent>
        <TabsContent value="checks" className="mt-2.5 min-h-0">
          <ChecksTool history={history.data?.results ?? []} onDone={() => void history.refetch()} />
        </TabsContent>
        <TabsContent value="iperf" className="mt-2.5 min-h-0">
          <IperfTool history={history.data?.results ?? []} onDone={() => void history.refetch()} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}

// ---------- shared pieces ----------

function ToolLayout({ form, result }: { form: React.ReactNode; result: React.ReactNode }) {
  return (
    <div className="grid h-full min-h-0 grid-cols-12 gap-2.5">
      <div className="col-span-12 flex min-h-0 flex-col gap-2.5 md:col-span-4">{form}</div>
      <div className="col-span-12 flex min-h-0 flex-col md:col-span-8">{result}</div>
    </div>
  );
}

function RecentRuns({ kind, history, prefs, className }: { kind: string; history: DiagnosticResult[]; prefs: ReturnType<typeof useTimePrefs>; className?: string }) {
  const rows = history.filter((h) => h.kind === kind).slice(0, 8);
  return (
    <Panel title="Recent runs" icon={History} className={className ?? 'min-h-0 flex-1'} bodyClassName="hn-scroll min-h-0 overflow-y-auto p-0" actions={<span className="text-[10px] text-subtle">saved locally</span>}>
      {rows.length === 0 ? (
        <EmptyState icon={History} title="No saved runs yet" detail="Completed tests are stored with their results and pruned by your retention settings." />
      ) : (
        <div className="divide-y divide-border/50">
          {rows.map((r) => (
            <div key={r.id} className="flex items-start justify-between gap-2 px-2.5 py-1.5 text-[11px]">
              <div className="min-w-0">
                <div className="truncate font-technical text-foreground">{r.target}</div>
                <div className="truncate text-[10px] text-subtle" title={r.summary}>{r.summary}</div>
              </div>
              <div className="shrink-0 text-right">
                <StatusBadge status={r.status} />
                <div className="mt-0.5 font-technical text-[10px] text-subtle" title={formatDateTime(r.ts, prefs)}>{formatClock(r.ts, prefs)}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

// ---------- Ping ----------

function PingTool({ defaultTarget, history, prefs, onDone }: { defaultTarget: string; history: DiagnosticResult[]; prefs: ReturnType<typeof useTimePrefs>; onDone: () => void }) {
  const [target, setTarget] = React.useState(defaultTarget);
  const [count, setCount] = React.useState('4');
  const [running, setRunning] = React.useState(false);
  const [result, setResult] = React.useState<PingStats | null>(null);
  const [error, setError] = React.useState('');

  const run = async () => {
    if (!target.trim()) {
      toast.error('Enter a target hostname or IP address');
      return;
    }
    setRunning(true);
    setError('');
    try {
      const res = await apiFetch<PingStats>('/api/v1/diagnostics/ping', { method: 'POST', body: { target: target.trim(), count: Number(count) } });
      setResult(res);
      onDone();
      if (res.status !== 'ok') toast.warning(`Ping finished with status: ${res.status}`);
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Ping failed';
      setError(m);
      toast.error(m);
    } finally {
      setRunning(false);
    }
  };

  const maxMs = result ? Math.max(0.1, ...result.timesMs) : 1;

  return (
    <ToolLayout
      form={
        <>
          <Panel title="ICMP echo test" icon={Radar} bodyClassName="p-3">
            <div className="grid gap-2">
              <div className="grid gap-1">
                <Label htmlFor="ping-target">Target (IP address or hostname)</Label>
                <Input id="ping-target" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="1.1.1.1 or router.local" className="font-technical" list="ping-suggestions" />
                <datalist id="ping-suggestions">
                  <option value="1.1.1.1">Cloudflare DNS</option>
                  <option value="8.8.8.8">Google DNS</option>
                  <option value={defaultTarget}>Default gateway</option>
                </datalist>
              </div>
              <div className="grid gap-1">
                <Label htmlFor="ping-count">Packets</Label>
                <Select value={count} onValueChange={setCount}>
                  <SelectTrigger id="ping-count"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {['4', '8', '16'].map((c) => (<SelectItem key={c} value={c}>{c} echo requests</SelectItem>))}
                  </SelectContent>
                </Select>
              </div>
              <Button size="sm" onClick={() => void run()} disabled={running}><Play /> {running ? 'Pinging…' : 'Run ping test'}</Button>
              {error ? <p className="text-[11px] text-destructive" role="alert">{error}</p> : null}
              <p className="text-[10px] leading-snug text-subtle">Uses the operating system ping tool (ICMP) with a 15 second limit. Some networks block ICMP; a timeout is not proof that the host is down.</p>
            </div>
          </Panel>
          <RecentRuns kind="ping" history={history} prefs={prefs} />
        </>
      }
      result={
        <Panel title="Result" icon={Activity} className="min-h-0 flex-1" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3" actions={result ? <SourceBadge source={result.source} /> : null}>
          {!result ? (
            <EmptyState icon={Radar} title="No ping results yet" detail="Enter a destination and run the test. Round-trip times, jitter, and loss are shown here with an explanation." />
          ) : (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-3 gap-2 lg:grid-cols-6">
                <Metric label="Sent" value={String(result.sent)} sub="echo requests" />
                <Metric label="Received" value={String(result.received)} sub="replies" tone={result.received > 0 ? 'success' : 'destructive'} />
                <Metric label="Packet loss" value={`${result.lossPct.toFixed(1)}%`} sub={result.status} tone={result.lossPct > 0 ? 'warning' : 'success'} />
                <Metric label="Minimum" value={formatMs(result.minMs)} sub="best round trip" />
                <Metric label="Average" value={formatMs(result.avgMs)} sub="mean round trip" tone="info" />
                <Metric label="Maximum" value={formatMs(result.maxMs)} sub={`jitter ${formatMs(result.jitterMs)}`} />
              </div>
              <div className="flex items-start gap-2 rounded-[var(--radius)] border border-border bg-surface px-3 py-2 text-[12px] text-muted-foreground">
                {result.status === 'ok' ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />}
                <div>
                  <div className="font-medium text-foreground">What this means</div>
                  <p className="mt-0.5 leading-relaxed">{result.explanation}</p>
                </div>
              </div>
              <div>
                <div className="hn-label mb-1.5">Individual replies (ms) — target {result.target}</div>
                {result.timesMs.length === 0 ? (
                  <p className="text-[11px] text-subtle">No replies were received.</p>
                ) : (
                  <div className="flex h-32 items-end gap-1 rounded-[var(--radius)] border border-border bg-surface px-2.5 pb-4 pt-2" role="img" aria-label="Bar chart of individual ping reply times">
                    {result.timesMs.map((t, i) => (
                      <div key={i} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-0.5" title={`Reply ${i + 1}: ${formatMs(t)}`}>
                        <span className="font-technical text-[9px] text-subtle">{t.toFixed(t < 10 ? 1 : 0)}</span>
                        <div className="w-full max-w-8 rounded-t-[2px] bg-primary/80" style={{ height: `${Math.max(3, (t / maxMs) * 100)}%` }} />
                        <span className="font-technical text-[9px] text-subtle">{i + 1}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </Panel>
      }
    />
  );
}

// ---------- Traceroute ----------

function TracerouteTool({ defaultTarget, history, prefs, onDone }: { defaultTarget: string; history: DiagnosticResult[]; prefs: ReturnType<typeof useTimePrefs>; onDone: () => void }) {
  const [target, setTarget] = React.useState(defaultTarget);
  const [maxHops, setMaxHops] = React.useState('30');
  const [running, setRunning] = React.useState(false);
  const [result, setResult] = React.useState<TracerouteResult | null>(null);
  const [error, setError] = React.useState('');

  const run = async () => {
    if (!target.trim()) {
      toast.error('Enter a target hostname or IP address');
      return;
    }
    setRunning(true);
    setError('');
    try {
      const res = await apiFetch<TracerouteResult>('/api/v1/diagnostics/traceroute', { method: 'POST', body: { target: target.trim(), maxHops: Number(maxHops) } });
      setResult(res);
      onDone();
      if (res.status !== 'ok') toast.warning(`Traceroute finished with status: ${res.status}`);
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Traceroute failed';
      setError(m);
      toast.error(m);
    } finally {
      setRunning(false);
    }
  };

  return (
    <ToolLayout
      form={
        <>
          <Panel title="Hop discovery" icon={Route} bodyClassName="p-3">
            <div className="grid gap-2">
              <div className="grid gap-1">
                <Label htmlFor="trace-target">Target</Label>
                <Input id="trace-target" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="1.1.1.1" className="font-technical" />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="trace-hops">Maximum hops</Label>
                <Select value={maxHops} onValueChange={setMaxHops}>
                  <SelectTrigger id="trace-hops"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {['10', '20', '30'].map((h) => (<SelectItem key={h} value={h}>{h} hops</SelectItem>))}
                  </SelectContent>
                </Select>
              </div>
              <Button size="sm" onClick={() => void run()} disabled={running}><Play /> {running ? 'Tracing route…' : 'Run traceroute'}</Button>
              {error ? <p className="text-[11px] text-destructive" role="alert">{error}</p> : null}
              <p className="text-[10px] leading-snug text-subtle">Uses the operating system traceroute (tracert on Windows) with a 45 second limit. Routers may rate-limit or drop probe replies; timeouts at a hop do not necessarily mean a broken path.</p>
            </div>
          </Panel>
          <RecentRuns kind="traceroute" history={history} prefs={prefs} />
        </>
      }
      result={
        <Panel title="Route" icon={Route} className="min-h-0 flex-1" bodyClassName="flex min-h-0 flex-col gap-2 p-3" actions={<SourceBadge source="measured" />}>
          {!result ? (
            <EmptyState icon={Route} title="No traceroute yet" detail="Run a traceroute to see each hop between this computer and the destination, with reply times and timeouts." />
          ) : (
            <>
              <div className="flex items-start gap-2 rounded-[var(--radius)] border border-border bg-surface px-3 py-2 text-[12px] text-muted-foreground">
                {result.status === 'ok' ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />}
                <div>
                  <div className="font-medium text-foreground">Route to {result.target} · {result.hops.length} hops · {formatMs(result.durationMs)}</div>
                  <p className="mt-0.5 leading-relaxed">{result.explanation}</p>
                </div>
              </div>
              <div className="hn-scroll min-h-0 flex-1 overflow-auto rounded-[var(--radius)] border border-border">
                {result.hops.length === 0 ? (
                  <EmptyState icon={Route} title="No hops reported" detail={result.explanation || 'The traceroute tool returned no hop information.'} />
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-12">Hop</TableHead>
                        <TableHead>IP address</TableHead>
                        <TableHead>Hostname</TableHead>
                        <TableHead>Response times</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.hops.map((h) => (
                        <TableRow key={h.hop}>
                          <TableCell className="font-technical text-[11px] text-subtle">{h.hop}</TableCell>
                          <TableCell className="font-technical text-[11px]">{h.ip || <span className="text-subtle">—</span>}</TableCell>
                          <TableCell className="text-[11px]">{h.hostname || <span className="text-subtle">no PTR name</span>}</TableCell>
                          <TableCell className="font-technical text-[11px]">{h.timesMs.length > 0 ? h.timesMs.map((t) => `${t.toFixed(1)} ms`).join(' · ') : <span className="text-subtle">no reply</span>}</TableCell>
                          <TableCell>{h.timeout ? <Badge variant="warning">timeout</Badge> : <Badge variant="success">replied</Badge>}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </div>
            </>
          )}
        </Panel>
      }
    />
  );
}

// ---------- DNS ----------

function DnsTool({ onDone }: { onDone: () => void }) {
  const [name, setName] = React.useState('example.com');
  const [type, setType] = React.useState('A');
  const [running, setRunning] = React.useState(false);
  const [result, setResult] = React.useState<DNSResult | null>(null);
  const [error, setError] = React.useState('');

  const run = async () => {
    if (!name.trim()) {
      toast.error('Enter a domain name or IP address');
      return;
    }
    setRunning(true);
    setError('');
    try {
      const res = await apiFetch<DNSResult>('/api/v1/diagnostics/dns', { method: 'POST', body: { name: name.trim(), type } });
      setResult(res);
      onDone();
      if (res.status !== 'ok') toast.warning(`DNS lookup finished with status: ${res.status}`);
    } catch (err) {
      const m = err instanceof Error ? err.message : 'DNS lookup failed';
      setError(m);
      toast.error(m);
    } finally {
      setRunning(false);
    }
  };

  return (
    <ToolLayout
      form={
        <Panel title="DNS query" icon={Globe} bodyClassName="p-3">
          <div className="grid gap-2">
            <div className="grid gap-1">
              <Label htmlFor="dns-name">Name (domain or IP for PTR)</Label>
              <Input id="dns-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="example.com or 1.1.1.1" className="font-technical" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="dns-type">Record type</Label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger id="dns-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {DNS_TYPES.map((t) => (<SelectItem key={t} value={t}>{t}</SelectItem>))}
                </SelectContent>
              </Select>
            </div>
            <Button size="sm" onClick={() => void run()} disabled={running}><Play /> {running ? 'Querying…' : 'Run DNS lookup'}</Button>
            {error ? <p className="text-[11px] text-destructive" role="alert">{error}</p> : null}
            <p className="text-[10px] leading-snug text-subtle">Queries use the DNS resolver configured on this computer. PTR lookups take an IP address and return its hostname. No DNS-over-HTTPS interception or modification is done.</p>
          </div>
        </Panel>
      }
      result={
        <Panel title="DNS answer" icon={Globe} className="min-h-0 flex-1" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3" actions={<SourceBadge source="measured" />}>
          {!result ? (
            <EmptyState icon={Globe} title="No DNS lookup yet" detail="Pick a record type and run a query. Answers show record values, TTLs, resolver, and response time." />
          ) : (
            <div className="flex flex-col gap-3">
              <div className="grid gap-x-4 sm:grid-cols-2">
                <InfoRow label="Name" value={result.name} mono />
                <InfoRow label="Type" value={result.type} mono />
                <InfoRow label="Resolver" value={result.resolver || 'system resolver'} mono />
                <InfoRow label="Response time" value={formatMs(result.durationMs)} mono />
              </div>
              <div className="rounded-[var(--radius)] border border-border bg-surface px-3 py-2 text-[12px] text-muted-foreground">
                <div className="mb-0.5 flex items-center gap-1.5 font-medium text-foreground"><StatusBadge status={result.status} /> Explanation</div>
                <p className="leading-relaxed">{result.explanation}</p>
              </div>
              <div className="hn-scroll max-h-64 overflow-auto rounded-[var(--radius)] border border-border">
                {result.records.length === 0 ? (
                  <EmptyState icon={Globe} title="No records returned" detail="The resolver answered without records for this name and type." />
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Type</TableHead>
                        <TableHead>Value</TableHead>
                        <TableHead className="text-right">Priority</TableHead>
                        <TableHead className="text-right">TTL</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.records.map((r, i) => (
                        <TableRow key={`${r.type}-${i}`}>
                          <TableCell><Badge variant="secondary">{r.type}</Badge></TableCell>
                          <TableCell className="break-all font-technical text-[11px]">{r.value}</TableCell>
                          <TableCell className="text-right font-technical text-[11px]">{r.priority ? r.priority : '—'}</TableCell>
                          <TableCell className="text-right font-technical text-[11px]">{r.ttl ? `${r.ttl}s` : '—'}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </div>
            </div>
          )}
        </Panel>
      }
    />
  );
}

// ---------- Speed test ----------

function SpeedTool({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const prefs = useTimePrefs();
  const allowExternal = useSession((s) => s.boot?.settings.allowExternalRequests ?? false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [running, setRunning] = React.useState(false);
  const [result, setResult] = React.useState<SpeedTestResult | null>(null);
  const [error, setError] = React.useState('');

  const { data: historyRes, refetch: refetchHistory } = useApi<{ speedTests: SpeedTestResult[] }>(['speedtests'], '/api/v1/diagnostics/speedtests?limit=30', { refetchInterval: 30000 });
  const speedTests = historyRes?.speedTests ?? [];

  const run = async () => {
    setConfirmOpen(false);
    setRunning(true);
    setError('');
    try {
      const res = await apiFetch<SpeedTestResult>('/api/v1/diagnostics/speedtest', { method: 'POST', body: { confirm: true } });
      setResult(res);
      onDone();
      await qc.invalidateQueries({ queryKey: ['speedtests'] });
      if (res.status === 'ok') toast.success('Speed test completed');
      else toast.warning(res.error || 'The speed test did not complete');
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Speed test failed';
      setError(m);
      toast.error(m);
    } finally {
      setRunning(false);
    }
  };

  return (
    <ToolLayout
      form={
        <Panel title="Internet speed test" icon={Gauge} bodyClassName="p-3">
          <div className="grid gap-2.5">
            <InlineNote tone={allowExternal ? 'info' : 'warning'}>
              <span className="text-[11px] leading-relaxed">
                {allowExternal
                  ? <>This test sends and receives data to <strong className="text-foreground">speed.cloudflare.com</strong>, an external service. It uses a significant amount of bandwidth for a few seconds. It runs only when you confirm — monitoring never starts it automatically.</>
                  : <>External requests are turned off. Enable “Allow explicit external requests” in Settings → Privacy &amp; security to run the internet speed test against speed.cloudflare.com.</>}
              </span>
            </InlineNote>
            <Button size="sm" onClick={() => setConfirmOpen(true)} disabled={running || !allowExternal}>
              {running ? <Upload className="animate-pulse" /> : <Play />} {running ? 'Measuring download and upload…' : 'Run internet speed test'}
            </Button>
            {error ? <p className="text-[11px] text-destructive" role="alert">{error}</p> : null}
            <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
              <div className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2"><div className="hn-label mb-1">Measures</div>Download, upload, latency, jitter, and loss when the endpoint reports it.</div>
              <div className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2"><div className="hn-label mb-1">Does not measure</div>Other devices on your network, or link capacity of your router&apos;s Wi-Fi.</div>
            </div>
          </div>
          <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>Run an external speed test?</DialogTitle>
                <DialogDescription>
                  House Network will transfer test data to speed.cloudflare.com over the internet. This uses your internet connection heavily for a few seconds and reveals your public IP address to Cloudflare. No measurement data is uploaded — only the test traffic itself.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" size="sm" onClick={() => setConfirmOpen(false)}>Cancel</Button>
                <Button size="sm" onClick={() => void run()}>Start test</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </Panel>
      }
      result={
        <Panel title="Speed test result & history" icon={Gauge} className="min-h-0 flex-1" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3" actions={<Badge variant="warning">external service</Badge>}>
          {result ? (
            <div className="mb-3 flex flex-col gap-2.5">
              {result.status !== 'ok' ? (
                <InlineNote tone="warning"><span className="text-[11px]">{result.error || 'The speed test failed. Check your internet connection and try again.'}</span></InlineNote>
              ) : (
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                  <Metric label="Download" value={formatBps(result.downloadBps, 'bits', 1)} sub="from speed.cloudflare.com" icon={Download} tone="success" />
                  <Metric label="Upload" value={formatBps(result.uploadBps, 'bits', 1)} sub="to speed.cloudflare.com" icon={Upload} tone="info" />
                  <Metric label="Latency" value={formatMs(result.latencyMs)} sub="idle latency" icon={Timer} />
                  <Metric label="Jitter" value={formatMs(result.jitterMs)} sub="latency variation" icon={Activity} />
                </div>
              )}
              <div className="grid gap-x-4 text-[11px] sm:grid-cols-2">
                <InfoRow label="Server" value={result.server} mono />
                <InfoRow label="External data transfer" value={result.external ? 'Yes — speed.cloudflare.com' : 'No'} />
                <InfoRow label="Tested at" value={formatDateTime(result.ts, prefs)} />
                <InfoRow label="Packet loss" value={result.packetLossPct !== null ? `${result.packetLossPct}%` : 'Not reported by endpoint'} />
              </div>
            </div>
          ) : (
            <div className="mb-3 rounded-[var(--radius)] border border-border bg-surface px-3 py-3 text-[12px] text-muted-foreground">
              <div className="mb-1 font-medium text-foreground">No test run in this session</div>
              <p className="leading-relaxed">Speed tests measure the internet connection of this computer against Cloudflare&apos;s nearest test endpoint. They are not a measurement of your Wi-Fi capacity or of other devices&apos; traffic. Only run them when you explicitly confirm, and avoid running them during video calls or large downloads.</p>
            </div>
          )}
          <div className="hn-label mb-1.5">History</div>
          {speedTests.length === 0 ? (
            <EmptyState icon={Gauge} title="No saved speed tests" detail="Completed tests are stored locally and appear here and in Reports." />
          ) : (
            <div className="hn-scroll max-h-56 overflow-auto rounded-[var(--radius)] border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead className="text-right">Download</TableHead>
                    <TableHead className="text-right">Upload</TableHead>
                    <TableHead className="text-right">Latency</TableHead>
                    <TableHead className="text-right">Jitter</TableHead>
                    <TableHead>Server</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {speedTests.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="whitespace-nowrap font-technical text-[10px]">{formatDateTime(s.ts, prefs)}</TableCell>
                      <TableCell className="text-right font-technical text-[11px] text-primary">{formatBps(s.downloadBps)}</TableCell>
                      <TableCell className="text-right font-technical text-[11px] text-accent-2">{formatBps(s.uploadBps)}</TableCell>
                      <TableCell className="text-right font-technical text-[11px]">{formatMs(s.latencyMs)}</TableCell>
                      <TableCell className="text-right font-technical text-[11px]">{formatMs(s.jitterMs)}</TableCell>
                      <TableCell className="font-technical text-[10px] text-muted-foreground">{s.server}</TableCell>
                      <TableCell><StatusBadge status={s.status} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <div className="mt-2 flex justify-end"><Button variant="ghost" size="sm" onClick={() => void refetchHistory()}><Clock /> Refresh history</Button></div>
        </Panel>
      }
    />
  );
}

// ---------- Checks ----------

function ChecksTool({ history, onDone }: { history: DiagnosticResult[]; onDone: () => void }) {
  const prefs = useTimePrefs();
  const [running, setRunning] = React.useState(false);
  const [result, setResult] = React.useState<ChecksResult | null>(null);
  const [error, setError] = React.useState('');

  const run = async () => {
    setRunning(true);
    setError('');
    try {
      const res = await apiFetch<ChecksResult>('/api/v1/diagnostics/checks', { method: 'POST' });
      setResult(res);
      onDone();
      const fails = res.items.filter((i) => i.status === 'fail').length;
      if (fails > 0) toast.warning(`${fails} check(s) failed`);
      else toast.success('All checks ran');
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Checks failed';
      setError(m);
      toast.error(m);
    } finally {
      setRunning(false);
    }
  };

  return (
    <ToolLayout
      form={
        <>
          <Panel title="Connectivity checks" icon={ListChecks} bodyClassName="p-3">
            <div className="grid gap-2">
              <Button size="sm" onClick={() => void run()} disabled={running}><Play /> {running ? 'Running checks…' : 'Run all checks'}</Button>
              {error ? <p className="text-[11px] text-destructive" role="alert">{error}</p> : null}
              <p className="text-[10px] leading-snug text-subtle">Checks gateway reachability, internet reachability, DNS resolution, reverse DNS, IPv6 connectivity, interface status, recent packet loss, and the default route. A warn or fail explains what it observed and what it means.</p>
            </div>
          </Panel>
          <RecentRuns kind="checks" history={history} prefs={prefs} />
        </>
      }
      result={
        <Panel title="Check results" icon={ShieldCheck} className="min-h-0 flex-1" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
          {!result ? (
            <EmptyState icon={ListChecks} title="No checks run yet" detail="Run the checks to get a quick, explained snapshot of connectivity from this computer." />
          ) : (
            <div className="flex flex-col gap-2">
              {result.items.map((it) => {
                const tone = statusTone(it.status);
                return (
                  <div key={it.id} className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-xs font-medium text-foreground">
                        {tone === 'success' ? <CheckCircle2 className="size-3.5 text-success" /> : tone === 'destructive' ? <WifiOff className="size-3.5 text-destructive" /> : <TriangleAlert className="size-3.5 text-warning" />}
                        {it.name}
                      </span>
                      <span className="flex items-center gap-1.5">
                        {it.latencyMs > 0 ? <span className="font-technical text-[10px] text-subtle">{formatMs(it.latencyMs)}</span> : null}
                        <StatusBadge status={it.status} />
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">{it.detail}</p>
                    <p className="mt-0.5 text-[11px] text-subtle">{it.explanation}{it.target ? <span className="font-technical"> · target {it.target}</span> : null}</p>
                  </div>
                );
              })}
              <p className="font-technical text-[10px] text-subtle">Completed {formatDateTime(result.ts, prefs)} · SourceBadge measured</p>
            </div>
          )}
        </Panel>
      }
    />
  );
}

// ---------- iperf3 ----------

function IperfTool({ history, onDone }: { history: DiagnosticResult[]; onDone: () => void }) {
  const timePrefs = useTimePrefs();
  const [host, setHost] = React.useState('');
  const [port, setPort] = React.useState('5201');
  const [duration, setDuration] = React.useState('5');
  const [running, setRunning] = React.useState(false);
  const [result, setResult] = React.useState<IperfResult | null>(null);
  const [error, setError] = React.useState('');

  const { data: avail } = useApi<{ available: boolean; binary: string; message: string }>(['iperf-avail'], '/api/v1/diagnostics/iperf');

  const run = async () => {
    if (!host.trim()) {
      toast.error('Enter the IP address or hostname of the authorized device running iperf3 in server mode');
      return;
    }
    setRunning(true);
    setError('');
    try {
      const res = await apiFetch<IperfResult>('/api/v1/diagnostics/iperf', { method: 'POST', body: { host: host.trim(), port: Number(port), durationSec: Number(duration) } });
      setResult(res);
      onDone();
      if (res.status !== 'ok') toast.warning(res.message || 'Throughput test did not complete');
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Local throughput test failed';
      setError(m);
      toast.error(m);
    } finally {
      setRunning(false);
    }
  };

  return (
    <ToolLayout
      form={
        <>
          <Panel title="Local throughput test (iperf3)" icon={Network} bodyClassName="p-3">
            <div className="grid gap-2">
              {avail && !avail.available ? (
                <CapabilityNotice
                  className="mb-1"
                  capability={{ id: 'iperf3', name: 'iperf3', category: 'diagnostics', status: 'dependency_required', detail: avail.message, source: 'unavailable' }}
                />
              ) : (
                <p className="text-[11px] leading-snug text-muted-foreground">{avail?.message ?? 'Checks whether iperf3 is installed.'}</p>
              )}
              <div className="grid gap-1">
                <Label htmlFor="iperf-host">Authorized iperf3 server (IP or hostname)</Label>
                <Input id="iperf-host" value={host} onChange={(e) => setHost(e.target.value)} placeholder="192.168.1.10" className="font-technical" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="grid gap-1">
                  <Label htmlFor="iperf-port">Port</Label>
                  <Input id="iperf-port" type="number" min={1} max={65535} value={port} onChange={(e) => setPort(e.target.value)} className="font-technical" />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="iperf-duration">Duration (s)</Label>
                  <Select value={duration} onValueChange={setDuration}>
                    <SelectTrigger id="iperf-duration"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {['3', '5', '10'].map((d) => (<SelectItem key={d} value={d}>{d} seconds</SelectItem>))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Button size="sm" onClick={() => void run()} disabled={running || avail?.available === false}><Play /> {running ? 'Testing throughput…' : 'Run throughput test'}</Button>
              {error ? <p className="text-[11px] text-destructive" role="alert">{error}</p> : null}
              <p className="text-[10px] leading-snug text-subtle">Runs <code className="font-technical text-primary">iperf3 -c &lt;host&gt; -p &lt;port&gt; -t &lt;seconds&gt; -J</code> against a device you authorize and that is running an iperf3 server. Only private, loopback, or link-local targets are accepted. Install iperf3 first if it is missing.</p>
            </div>
          </Panel>
          <RecentRuns kind="iperf3" history={history} prefs={timePrefs} />
        </>
      }
      result={
        <Panel title="Throughput result" icon={Zap} className="min-h-0 flex-1" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
          {!result ? (
            <EmptyState icon={Zap} title="No local throughput test yet" detail="iperf3 measures TCP throughput between this computer and another authorized device on your network. Start `iperf3 -s` on that device first." />
          ) : (
            <div className="flex flex-col gap-3">
              {result.status === 'ok' ? (
                <div className="grid grid-cols-2 gap-2">
                  <Metric label="Download (server → this PC)" value={formatBps(result.downloadBps, 'bits', 1)} sub="measured with iperf3" tone="success" icon={Download} />
                  <Metric label="Upload (this PC → server)" value={formatBps(result.uploadBps, 'bits', 1)} sub="measured with iperf3" tone="info" icon={Upload} />
                </div>
              ) : (
                <InlineNote tone="warning"><span className="text-[11px]">{result.message || 'The throughput test did not complete.'}</span></InlineNote>
              )}
              <div className="grid gap-x-4 sm:grid-cols-2">
                <InfoRow label="Server" value={result.host} mono />
                <InfoRow label="Binary" value={result.binary || 'iperf3'} mono />
                <InfoRow label="Status" value={<StatusBadge status={result.status} />} />
                <InfoRow label="Message" value={result.message || '—'} />
              </div>
              <p className="text-[11px] text-muted-foreground">iperf3 measures TCP throughput on the local path. Wi-Fi rates can vary with distance, interference, and channel width; run the test a few times for a useful picture.</p>
            </div>
          )}
        </Panel>
      }
    />
  );
}
