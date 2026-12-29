'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Download, FileJson, Pause, Play, RefreshCw, ScrollText, Search, Trash2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { RangePicker } from '@/components/time-range';
import { EmptyState, ErrorState, LoadingBlock, Metric, Page, PageBar, Panel } from '@/components/common';
import { apiDownload, apiFetch } from '@/lib/api';
import { formatCount, formatDateTime } from '@/lib/format';
import { useApi, useRange, useTimePrefs } from '@/lib/hooks';
import { useSession } from '@/lib/store';
import type { ActivityLog } from '@/lib/types';

interface LogsResponse {
  logs: ActivityLog[];
  limit: number;
  offset: number;
}

const CATEGORIES = ['system', 'monitoring', 'device', 'network', 'traffic', 'wifi', 'bluetooth', 'router', 'security', 'alert', 'diagnostics', 'configuration', 'database', 'tools', 'permissions', 'access'];
const SEVERITIES = ['info', 'warning', 'error', 'critical'];

function severityVariant(s: string): BadgeProps['variant'] {
  switch (s) {
    case 'critical':
    case 'error':
      return 'destructive';
    case 'warning':
      return 'warning';
    default:
      return 'secondary';
  }
}

export default function LogsPage() {
  const qc = useQueryClient();
  const prefs = useTimePrefs();
  const settings = useSession((s) => s.boot?.settings);
  const [search, setSearch] = React.useState('');
  const [category, setCategory] = React.useState('all');
  const [severity, setSeverity] = React.useState('all');
  const [live, setLive] = React.useState(true);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [clearing, setClearing] = React.useState(false);
  const { range, params, setRange, setCustom } = useRange('24h');

  const queryParams = React.useMemo(() => {
    const q = new URLSearchParams();
    if (category !== 'all') q.set('category', category);
    if (severity !== 'all') q.set('severity', severity);
    if (search.trim()) q.set('search', search.trim());
    if (range === 'custom') {
      const p = new URLSearchParams(params);
      if (p.get('from')) q.set('from', p.get('from') as string);
      if (p.get('to')) q.set('to', p.get('to') as string);
    }
    q.set('limit', '500');
    return q.toString();
  }, [category, severity, search, range, params]);

  const { data, error, isLoading, refetch, isFetching, dataUpdatedAt } = useApi<LogsResponse>(['logs', queryParams], `/api/v1/logs?${queryParams}`, {
    refetchInterval: live ? 4000 : false,
  });

  const logs = data?.logs ?? [];
  const errorCount = logs.filter((l) => l.severity === 'error' || l.severity === 'critical').length;
  const warningCount = logs.filter((l) => l.severity === 'warning').length;
  const categoriesShown = new Set(logs.map((l) => l.category)).size;

  const clearLogs = async () => {
    setClearing(true);
    try {
      await apiFetch('/api/v1/logs', { method: 'DELETE', body: { confirm: true } });
      await qc.invalidateQueries({ queryKey: ['logs'] });
      setConfirmOpen(false);
      toast.success('Activity logs cleared');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not clear logs');
    } finally {
      setClearing(false);
    }
  };

  const exportLogs = async (format: 'csv' | 'json') => {
    try {
      await apiDownload(`/api/v1/logs/export?${queryParams}&format=${format}`, `house-network-logs.${format}`);
      toast.success(`Logs exported as ${format.toUpperCase()}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    }
  };

  return (
    <Page>
      <PageBar title="Activity & Logs" description="System, monitoring, and network events stored locally. Passwords, API tokens, and router credentials are never written to logs.">
        <RangePicker range={range} onChange={setRange} onCustom={setCustom} />
        <Button variant={live ? 'default' : 'outline'} size="sm" onClick={() => setLive((v) => !v)}>{live ? <Pause /> : <Play />} {live ? 'Pause live' : 'Resume live'}</Button>
        <Button variant="outline" size="sm" onClick={() => void exportLogs('csv')}><Download /> CSV</Button>
        <Button variant="outline" size="sm" onClick={() => void exportLogs('json')}><FileJson /> JSON</Button>
        <Button variant="outline" size="icon-sm" onClick={() => setConfirmOpen(true)} aria-label="Clear logs" title="Clear logs…" className="text-muted-foreground hover:text-destructive"><Trash2 /></Button>
      </PageBar>

      {error && !data ? (
        <div className="min-h-0 flex-1"><ErrorState message={error.message} onRetry={() => void refetch()} /></div>
      ) : isLoading || !data ? (
        <div className="min-h-0 flex-1"><LoadingBlock rows={8} /></div>
      ) : (
        <>
          <div className="grid shrink-0 grid-cols-2 gap-2 md:grid-cols-4">
            <Metric label="Entries shown" value={formatCount(logs.length)} sub="up to 500 most recent matching entries" icon={ScrollText} />
            <Metric label="Errors / critical" value={formatCount(errorCount)} sub={`${formatCount(warningCount)} warning(s) in view`} icon={TriangleAlert} tone={errorCount > 0 ? 'destructive' : 'success'} />
            <Metric label="Categories in view" value={String(categoriesShown)} sub={category === 'all' ? 'all categories' : `filtered: ${category}`} icon={ScrollText} tone="info" />
            <Metric label="Live tail" value={live ? 'Running' : 'Paused'} sub={live ? 'refreshes every 4 seconds' : `last update ${dataUpdatedAt ? new Date(dataUpdatedAt).toLocaleTimeString() : '—'}`} icon={live ? Play : Pause} tone={live ? 'success' : 'secondary'} />
          </div>

          <Panel
            title="Log entries"
            icon={ScrollText}
            className="min-h-0 flex-1"
            bodyClassName="flex min-h-0 flex-col p-0"
            footer={
              <span className="flex w-full flex-wrap items-center justify-between gap-2">
                <span>{logs.length} entr{logs.length === 1 ? 'y' : 'ies'} · retention {settings?.logRetentionDays ?? 30} days (Settings → Storage)</span>
                <span className="text-subtle">Logs are pruned by retention. Clearing removes all stored entries after confirmation and records one “logs cleared” entry.</span>
              </span>
            }
          >
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-2 py-1.5">
              <div className="relative min-w-[160px] flex-1 sm:max-w-[300px]">
                <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-subtle" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search messages, sources, details…" className="h-7 pl-7 text-[11px]" aria-label="Search logs" />
              </div>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="h-7 w-[128px] text-[11px]" aria-label="Category filter"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  {CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={severity} onValueChange={setSeverity}>
                <SelectTrigger className="h-7 w-[118px] text-[11px]" aria-label="Severity filter"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All severities</SelectItem>
                  {SEVERITIES.map((s) => (
                    <SelectItem key={s} value={s}>{s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {(search || category !== 'all' || severity !== 'all') ? (
                <Button variant="ghost" size="sm" onClick={() => { setSearch(''); setCategory('all'); setSeverity('all'); }}>Clear filters</Button>
              ) : null}
              <span className="ml-auto flex items-center gap-1.5 text-[10px] text-subtle">
                <RefreshCw className={isFetching && live ? 'size-3 animate-spin' : 'size-3'} />
                {live ? 'live' : 'paused'}
              </span>
            </div>

            {logs.length === 0 ? (
              <EmptyState
                icon={ScrollText}
                title="No log entries match"
                detail="Nothing has been recorded with these filters yet. Clear the filters or widen the time range. Application startup, monitoring, device discovery, network changes, diagnostics, and configuration changes are logged as they happen."
                action={search || category !== 'all' || severity !== 'all' ? <Button variant="outline" size="sm" onClick={() => { setSearch(''); setCategory('all'); setSeverity('all'); }}>Clear filters</Button> : undefined}
              />
            ) : (
              <div className="hn-scroll min-h-0 flex-1 overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[150px]">Time</TableHead>
                      <TableHead className="w-[86px]">Severity</TableHead>
                      <TableHead className="w-[104px]">Category</TableHead>
                      <TableHead className="w-[100px]">Source</TableHead>
                      <TableHead>Message</TableHead>
                      <TableHead className="w-[170px]">Related</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {logs.map((l) => (
                      <TableRow key={l.id}>
                        <TableCell className="whitespace-nowrap font-technical text-[10px] text-muted-foreground">{formatDateTime(l.ts, prefs)}</TableCell>
                        <TableCell><Badge variant={severityVariant(l.severity)}>{l.severity}</Badge></TableCell>
                        <TableCell><Badge variant="outline">{l.category}</Badge></TableCell>
                        <TableCell className="font-technical text-[10px] text-muted-foreground">{l.source || '—'}</TableCell>
                        <TableCell className="max-w-[560px]">
                          <div className="text-[11px] text-foreground">{l.message}</div>
                          {l.details ? <div className="mt-0.5 break-all font-technical text-[10px] leading-snug text-subtle">{l.details}</div> : null}
                        </TableCell>
                        <TableCell className="font-technical text-[10px] text-subtle">
                          {l.deviceId ? <div className="truncate" title={l.deviceId}>device {l.deviceId}</div> : null}
                          {l.networkId ? <div className="truncate" title={l.networkId}>net {l.networkId}</div> : null}
                          {!l.deviceId && !l.networkId ? '—' : null}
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

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Clear all activity logs?</DialogTitle>
            <DialogDescription>
              This permanently deletes every stored log entry ({formatCount(logs.length)} currently match your filters, and more may exist outside them). Devices, networks, alerts, findings, and historical traffic are not affected. A single “activity logs cleared” entry is written afterwards.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirmOpen(false)}>Cancel</Button>
            <Button variant="destructive" size="sm" onClick={() => void clearLogs()} disabled={clearing}><Trash2 /> {clearing ? 'Clearing…' : 'Clear logs'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}
