'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BellRing, Check, CheckCheck, Download, FileJson, RefreshCw, RotateCcw, Search, Settings2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, ErrorState, LoadingBlock, Metric, Page, PageBar, Panel, SeverityBadge, StatusBadge } from '@/components/common';
import { apiDownload, apiFetch } from '@/lib/api';
import { formatCount, formatDateTime, humanize, timeAgo } from '@/lib/format';
import { useApi, useTimePrefs } from '@/lib/hooks';
import { useSession } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { Alert } from '@/lib/types';

interface AlertsResponse {
  alerts: Alert[];
  counts: Record<string, number>;
}

const STATUS_TABS = ['active', 'acknowledged', 'resolved', 'dismissed', 'all'];
const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];
const ALERT_TYPES = [
  'new_device',
  'unknown_device',
  'trusted_device_offline',
  'trusted_device_online',
  'internet_lost',
  'internet_restored',
  'gateway_unreachable',
  'high_latency',
  'packet_loss',
  'bandwidth_high',
  'data_usage_high',
  'weak_wifi_signal',
  'wifi_weak_security',
  'router_unreachable',
  'bluetooth_device',
  'monitoring_error',
];

export default function AlertsPage() {
  const qc = useQueryClient();
  const router = useRouter();
  const prefs = useTimePrefs();
  const settings = useSession((s) => s.boot?.settings);
  const refreshBootstrap = useSession((s) => s.refreshBootstrap);
  const [status, setStatus] = React.useState('active');
  const [severity, setSeverity] = React.useState('all');
  const [type, setType] = React.useState('all');
  const [search, setSearch] = React.useState('');
  const [updating, setUpdating] = React.useState<string | null>(null);

  const params = React.useMemo(() => {
    const q = new URLSearchParams();
    if (status !== 'all') q.set('status', status);
    if (severity !== 'all') q.set('severity', severity);
    if (type !== 'all') q.set('type', type);
    if (search.trim()) q.set('search', search.trim());
    q.set('limit', '300');
    return q.toString();
  }, [status, severity, type, search]);

  const { data, error, isLoading, refetch, isFetching } = useApi<AlertsResponse>(['alerts', params], `/api/v1/alerts?${params}`, { refetchInterval: 15000 });

  const alerts = data?.alerts ?? [];
  const counts = data?.counts ?? {};

  const update = async (id: string, next: 'active' | 'acknowledged' | 'resolved' | 'dismissed') => {
    setUpdating(id);
    try {
      await apiFetch(`/api/v1/alerts/${id}`, { method: 'PATCH', body: { status: next } });
      await qc.invalidateQueries({ queryKey: ['alerts'] });
      await qc.invalidateQueries({ queryKey: ['notifications'] });
      await qc.invalidateQueries({ queryKey: ['overview'] });
      await refreshBootstrap();
      toast.success(`Alert marked ${next}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update the alert');
    } finally {
      setUpdating(null);
    }
  };

  const exportData = async (format: 'csv' | 'json') => {
    try {
      const q = new URLSearchParams(params);
      q.set('format', format);
      await apiDownload(`/api/v1/alerts/export?${q.toString()}`, `house-network-alerts.${format}`);
      toast.success(`Exported alerts as ${format.toUpperCase()}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    }
  };

  const quietNow = (() => {
    if (!settings?.quietHoursEnabled) return false;
    const now = new Date();
    const mins = now.getHours() * 60 + now.getMinutes();
    const [sh, sm] = settings.quietHoursStart.split(':').map(Number);
    const [eh, em] = settings.quietHoursEnd.split(':').map(Number);
    const start = (sh ?? 22) * 60 + (sm ?? 0);
    const end = (eh ?? 7) * 60 + (em ?? 0);
    return start <= end ? mins >= start && mins < end : mins >= start || mins < end;
  })();

  return (
    <Page>
      <PageBar title="Alerts" description="Notifications generated from real monitoring events — de-duplicated with per-type cooldowns and quiet hours.">
        <Button variant="outline" size="sm" onClick={() => router.push('/settings/')}><Settings2 /> Alert settings</Button>
        <Button variant="outline" size="sm" onClick={() => void exportData('csv')}><Download /> CSV</Button>
        <Button variant="outline" size="sm" onClick={() => void exportData('json')}><FileJson /> JSON</Button>
        <Button variant="outline" size="icon-sm" onClick={() => void refetch()} disabled={isFetching} aria-label="Refresh alerts"><RefreshCw className={isFetching ? 'animate-spin' : ''} /></Button>
      </PageBar>

      {error && !data ? (
        <div className="min-h-0 flex-1"><ErrorState message={error.message} onRetry={() => void refetch()} /></div>
      ) : isLoading || !data ? (
        <div className="min-h-0 flex-1"><LoadingBlock rows={8} /></div>
      ) : (
        <>
          <div className="grid shrink-0 grid-cols-2 gap-2 md:grid-cols-5">
            <Metric label="Active" value={formatCount(counts.active ?? 0)} sub="not yet acknowledged" icon={BellRing} tone={(counts.active ?? 0) > 0 ? 'warning' : 'success'} />
            <Metric label="Acknowledged" value={formatCount(counts.acknowledged ?? 0)} sub="seen, still open" icon={Check} tone="info" />
            <Metric label="Resolved" value={formatCount(counts.resolved ?? 0)} sub="condition recovered or closed" icon={CheckCheck} tone="success" />
            <Metric label="Dismissed" value={formatCount(counts.dismissed ?? 0)} sub="ignored by user" icon={X} tone="secondary" />
            <Metric label="Quiet hours" value={settings?.quietHoursEnabled ? (quietNow ? 'Active now' : 'Scheduled') : 'Off'} sub={settings?.quietHoursEnabled ? `${settings.quietHoursStart}–${settings.quietHoursEnd} local` : 'alerts may surface at any hour'} icon={Settings2} tone={quietNow ? 'info' : 'default'} />
          </div>

          <Panel
            title="Alert history"
            icon={BellRing}
            className="min-h-0 flex-1"
            bodyClassName="flex min-h-0 flex-col p-0"
            footer={<span className="flex w-full flex-wrap items-center justify-between gap-2"><span>{alerts.length} alert(s) shown.</span><span className="text-subtle">Configure alert types, thresholds, cooldowns, quiet hours, and desktop notifications in Settings → Notifications.</span></span>}
          >
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-2 py-1.5">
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
                    {t !== 'all' && counts[t] ? <span className="ml-1 font-technical text-[10px] text-subtle">{counts[t]}</span> : null}
                  </button>
                ))}
              </div>
              <div className="ml-auto flex flex-wrap items-center gap-1.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-subtle" />
                  <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search alerts…" className="h-7 w-44 pl-7 text-[11px]" aria-label="Search alerts" />
                </div>
                <Select value={severity} onValueChange={setSeverity}>
                  <SelectTrigger className="h-7 w-[112px] text-[11px]" aria-label="Severity filter"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All severities</SelectItem>
                    {SEVERITIES.map((s) => (
                      <SelectItem key={s} value={s}>{humanize(s)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={type} onValueChange={setType}>
                  <SelectTrigger className="h-7 w-[150px] text-[11px]" aria-label="Alert type filter"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All alert types</SelectItem>
                    {ALERT_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>{humanize(t)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {alerts.length === 0 ? (
              <EmptyState
                icon={BellRing}
                title={status === 'active' ? 'No active alerts' : 'No alerts match these filters'}
                detail={status === 'active' ? 'When a monitored condition crosses a configured threshold (internet loss, high latency, unknown device, weak Wi-Fi signal…), an alert appears here and in the top bar.' : 'Try another status tab, severity, type, or clear the search.'}
                action={status !== 'all' || severity !== 'all' || type !== 'all' || search ? <Button variant="outline" size="sm" onClick={() => { setStatus('all'); setSeverity('all'); setType('all'); setSearch(''); }}>Clear filters</Button> : undefined}
              />
            ) : (
              <div className="hn-scroll min-h-0 flex-1 overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Severity</TableHead>
                      <TableHead>Alert</TableHead>
                      <TableHead>Device</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead className="text-right">Count</TableHead>
                      <TableHead>Updated</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {alerts.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell><SeverityBadge severity={a.severity} /></TableCell>
                        <TableCell className="max-w-[320px]">
                          <div className="font-medium text-foreground">{a.title}</div>
                          <div className="text-[11px] leading-snug text-muted-foreground">{a.message}</div>
                        </TableCell>
                        <TableCell className="max-w-[130px] truncate text-[11px]">{a.deviceName || <span className="text-subtle">—</span>}</TableCell>
                        <TableCell><Badge variant="secondary">{humanize(a.type)}</Badge></TableCell>
                        <TableCell className="text-right font-technical text-[11px]">{a.count}</TableCell>
                        <TableCell className="whitespace-nowrap text-[11px]" title={formatDateTime(a.updatedAt, prefs)}>{timeAgo(a.updatedAt)}</TableCell>
                        <TableCell><StatusBadge status={a.status} /></TableCell>
                        <TableCell>
                          <div className="flex flex-wrap justify-end gap-1">
                            {a.status === 'active' ? (
                              <Button variant="outline" size="sm" className="h-6 px-1.5 text-[10px]" disabled={updating === a.id} onClick={() => void update(a.id, 'acknowledged')} title="Acknowledge"><Check /> Ack</Button>
                            ) : null}
                            {a.status === 'active' || a.status === 'acknowledged' ? (
                              <>
                                <Button variant="outline" size="sm" className="h-6 px-1.5 text-[10px]" disabled={updating === a.id} onClick={() => void update(a.id, 'resolved')} title="Resolve"><CheckCheck /> Resolve</Button>
                                <Button variant="ghost" size="sm" className="h-6 px-1.5 text-[10px]" disabled={updating === a.id} onClick={() => void update(a.id, 'dismissed')} title="Dismiss"><X /> Dismiss</Button>
                              </>
                            ) : (
                              <Button variant="ghost" size="sm" className="h-6 px-1.5 text-[10px]" disabled={updating === a.id} onClick={() => void update(a.id, 'active')} title="Reopen"><RotateCcw /> Reopen</Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Panel>
        </>
      )}
    </Page>
  );
}
