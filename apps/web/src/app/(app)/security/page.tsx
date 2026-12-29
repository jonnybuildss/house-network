'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CircleAlert, FileSearch, Info, RefreshCw, Search, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { EmptyState, ErrorState, InfoRow, LoadingBlock, Metric, Page, PageBar, Panel, SeverityBadge, StatusBadge } from '@/components/common';
import { apiFetch } from '@/lib/api';
import { formatDateTime, humanize, safeJsonPreview, timeAgo } from '@/lib/format';
import { useApi, useTimePrefs } from '@/lib/hooks';
import { useSession } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { SecurityFinding } from '@/lib/types';

interface FindingsResponse {
  findings: SecurityFinding[];
  total: number;
  byStatus: Record<string, number>;
  bySeverity: Record<string, number>;
  openBySeverity: Record<string, number>;
  openTotal: number;
  confirmedOpen: number;
}

const STATUS_TABS = ['open', 'resolved', 'dismissed', 'all'];
const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];

export default function SecurityPage() {
  const qc = useQueryClient();
  const prefs = useTimePrefs();
  const refreshBootstrap = useSession((s) => s.refreshBootstrap);
  const [status, setStatus] = React.useState('open');
  const [severity, setSeverity] = React.useState('all');
  const [search, setSearch] = React.useState('');
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [updating, setUpdating] = React.useState(false);

  const params = React.useMemo(() => {
    const q = new URLSearchParams();
    if (status !== 'all') q.set('status', status);
    if (severity !== 'all') q.set('severity', severity);
    if (search.trim()) q.set('search', search.trim());
    return q.toString();
  }, [status, severity, search]);

  const { data, error, isLoading, refetch, isFetching } = useApi<FindingsResponse>(['findings', params], `/api/v1/security/findings?${params}`, {
    refetchInterval: 20000,
  });

  const findings = data?.findings ?? [];
  const selected = findings.find((f) => f.id === selectedId) ?? findings[0] ?? null;

  const setFindingStatus = async (id: string, next: 'open' | 'resolved' | 'dismissed') => {
    setUpdating(true);
    try {
      await apiFetch(`/api/v1/security/findings/${id}`, { method: 'PATCH', body: { status: next } });
      await qc.invalidateQueries({ queryKey: ['findings'] });
      await qc.invalidateQueries({ queryKey: ['overview'] });
      await refreshBootstrap();
      toast.success(`Finding marked ${next}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update the finding');
    } finally {
      setUpdating(false);
    }
  };

  const severityCounts = data?.openBySeverity ?? {};

  return (
    <Page>
      <PageBar title="Security Center" description="Explainable findings built only from measured events. Ordinary network activity is never labeled malicious without evidence.">
        <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}><RefreshCw className={isFetching ? 'animate-spin' : ''} /> Refresh</Button>
      </PageBar>

      {error && !data ? (
        <div className="min-h-0 flex-1"><ErrorState message={error.message} onRetry={() => void refetch()} /></div>
      ) : isLoading || !data ? (
        <div className="min-h-0 flex-1"><LoadingBlock rows={8} /></div>
      ) : (
        <>
          <div className="grid shrink-0 grid-cols-2 gap-2 md:grid-cols-6">
            <Metric label="Open findings" value={String(data.openTotal)} sub="need review or dismissal" icon={ShieldAlert} tone={data.openTotal > 0 ? 'warning' : 'success'} />
            <Metric label="Confirmed" value={String(data.confirmedOpen)} sub="backed by direct measurement" icon={ShieldCheck} />
            <Metric label="Potential concerns" value={String(Math.max(0, data.openTotal - data.confirmedOpen))} sub="anomalies, not confirmed" icon={CircleAlert} tone="info" />
            <Metric label="High / critical" value={String((severityCounts.critical ?? 0) + (severityCounts.high ?? 0))} sub="open, highest severity" icon={ShieldAlert} tone={(severityCounts.critical ?? 0) + (severityCounts.high ?? 0) > 0 ? 'destructive' : 'default'} />
            <Metric label="Resolved" value={String(data.byStatus.resolved ?? 0)} sub="fixed or trusted" icon={CheckCircle2} tone="success" />
            <Metric label="Dismissed" value={String(data.byStatus.dismissed ?? 0)} sub="reviewed and ignored" icon={XCircle} tone="secondary" />
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-12 gap-2.5">
            <Panel
              title="Findings"
              icon={FileSearch}
              className="col-span-12 md:col-span-5"
              bodyClassName="flex min-h-0 flex-col p-0"
              footer={<span>Rules are explainable and deterministic. Detections are based on observed evidence: ARP/neighbor tables, authorized probes, router data, and OS scan results.</span>}
            >
              <div className="flex shrink-0 flex-col gap-1.5 border-b border-border px-2 py-1.5">
                <div className="flex flex-wrap items-center gap-1">
                  {STATUS_TABS.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setStatus(t)}
                      aria-pressed={status === t}
                      className={cn(
                        'rounded-[2px] border px-2 py-1 text-[11px] capitalize transition-colors focus-visible:outline-1.5 focus-visible:outline-ring',
                        status === t ? 'border-primary/50 bg-primary/10 text-primary' : 'border-border bg-surface text-muted-foreground hover:border-primary/40',
                      )}
                    >
                      {t === 'all' ? 'All' : humanize(t)}
                      {t !== 'all' && data.byStatus[t] ? <span className="ml-1 font-technical text-[10px] text-subtle">{data.byStatus[t]}</span> : null}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-subtle" />
                    <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search title, description, affected device…" className="h-7 pl-7 text-[11px]" aria-label="Search findings" />
                  </div>
                  <Select value={severity} onValueChange={setSeverity}>
                    <SelectTrigger className="h-7 w-[118px] text-[11px]" aria-label="Severity filter"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All severities</SelectItem>
                      {SEVERITIES.map((s) => (
                        <SelectItem key={s} value={s}>{humanize(s)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {findings.length === 0 ? (
                <EmptyState
                  icon={ShieldCheck}
                  title={status === 'open' && severity === 'all' && !search ? 'No open security findings' : 'No findings match these filters'}
                  detail={status === 'open' && severity === 'all' && !search ? 'No detection rule matched measured evidence. This means there is no evidence of a problem — not a guarantee that devices are secure.' : 'Try another status, severity, or search term.'}
                />
              ) : (
                <div className="hn-scroll min-h-0 flex-1 overflow-y-auto">
                  {findings.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setSelectedId(f.id)}
                      className={cn(
                        'flex w-full flex-col gap-1 border-b border-border/50 px-3 py-2 text-left transition-colors hover:bg-elevated/60 focus-visible:outline-1.5 focus-visible:outline-inset focus-visible:outline-ring',
                        selected?.id === f.id && 'bg-primary/5',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-medium text-foreground">{f.title}</span>
                        <span className="shrink-0 font-technical text-[10px] text-subtle">{timeAgo(f.detectedAt)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <SeverityBadge severity={f.severity} />
                        <StatusBadge status={f.status} />
                        <Badge variant={f.confirmed ? 'success' : 'info'}>{f.confirmed ? 'confirmed' : 'potential concern'}</Badge>
                      </div>
                      <div className="truncate font-technical text-[10px] text-subtle">{f.affected || f.deviceName || 'network'}</div>
                    </button>
                  ))}
                </div>
              )}
            </Panel>

            <Panel title="Finding details" icon={Info} className="col-span-12 md:col-span-7" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
              {!selected ? (
                <EmptyState icon={FileSearch} title="Select a finding" detail="Every finding explains what was observed, how it was detected, the evidence, the confidence, and a recommended action. Findings are never invented vulnerability results." />
              ) : (
                <div className="flex flex-col gap-2.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-foreground">{selected.title}</h3>
                      <SeverityBadge severity={selected.severity} />
                      <StatusBadge status={selected.status} />
                      <Badge variant={selected.confirmed ? 'success' : 'info'}>{selected.confirmed ? 'confirmed by measurement' : 'potential concern'}</Badge>
                    </div>
                    <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{selected.description}</p>
                  </div>

                  <div className="grid gap-x-4 sm:grid-cols-2">
                    <div>
                      <InfoRow label="Affected" value={selected.affected || 'Network-wide'} />
                      <InfoRow label="Device" value={selected.deviceName || '—'} />
                      <InfoRow label="Category" value={humanize(selected.category)} />
                      <InfoRow label="Confidence" value={humanize(selected.confidence)} />
                    </div>
                    <div>
                      <InfoRow label="Rule" value={selected.ruleId} mono />
                      <InfoRow label="Detection method" value={selected.detectionMethod} />
                      <InfoRow label="Detected" value={formatDateTime(selected.detectedAt, prefs)} />
                      <InfoRow label="Updated" value={formatDateTime(selected.updatedAt, prefs)} />
                    </div>
                  </div>

                  <div>
                    <div className="hn-label mb-1">Evidence</div>
                    <pre className="hn-scroll max-h-32 overflow-auto rounded-[var(--radius)] border border-border bg-surface p-2 font-technical text-[10px] leading-relaxed text-muted-foreground">{safeJsonPreview(selected.evidence)}</pre>
                  </div>

                  <div className="rounded-[var(--radius)] border border-primary/25 bg-primary/5 px-2.5 py-2">
                    <div className="mb-0.5 text-[11px] font-semibold text-primary">Recommended action</div>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">{selected.recommendation}</p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {selected.status !== 'resolved' ? (
                      <Button variant="default" size="sm" onClick={() => void setFindingStatus(selected.id, 'resolved')} disabled={updating}><CheckCircle2 /> Mark resolved</Button>
                    ) : null}
                    {selected.status !== 'dismissed' ? (
                      <Button variant="outline" size="sm" onClick={() => void setFindingStatus(selected.id, 'dismissed')} disabled={updating}><XCircle /> Dismiss</Button>
                    ) : null}
                    {selected.status !== 'open' ? (
                      <Button variant="ghost" size="sm" onClick={() => void setFindingStatus(selected.id, 'open')} disabled={updating}>Reopen</Button>
                    ) : null}
                  </div>
                  <p className="text-[10px] leading-snug text-subtle">
                    Resolved and dismissed findings stay in history. Automatic rules re-open or create a new finding only when the evidence is observed again. House Network does not run vulnerability scanners or attempt any exploitation.
                  </p>
                </div>
              )}
            </Panel>
          </div>
        </>
      )}
    </Page>
  );
}
