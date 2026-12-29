'use client';

import * as React from 'react';
import { Cable, Download, FileJson, RefreshCw, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, ErrorState, InlineNote, LoadingBlock, Page, PageBar, Panel } from '@/components/common';
import { apiDownload } from '@/lib/api';
import { formatBytes, formatDateTime, humanize, timeAgo } from '@/lib/format';
import { useApi, useTimePrefs } from '@/lib/hooks';
import type { Connection, Device } from '@/lib/types';

interface ConnectionsResponse {
  connections: Connection[];
  activeConnections: number;
}

const STATES = ['ESTABLISHED', 'TIME_WAIT', 'CLOSE_WAIT', 'LISTEN', 'SYN_SENT', 'SYN_RECEIVED', 'FIN_WAIT_1', 'FIN_WAIT_2', 'LAST_ACK', 'CLOSING', 'CLOSED', 'NONE'];

export default function ConnectionsPage() {
  const prefs = useTimePrefs();
  const [active, setActive] = React.useState<string>('1');
  const [protocol, setProtocol] = React.useState('all');
  const [state, setState] = React.useState('all');
  const [deviceId, setDeviceId] = React.useState('all');
  const [since, setSince] = React.useState('all');
  const [sinceIso, setSinceIso] = React.useState('');
  const [search, setSearch] = React.useState('');

  const { data: devRes } = useApi<{ devices: Device[] }>(['devices', 'connections-page'], '/api/v1/devices', { staleTime: 30_000 });

  const params = React.useMemo(() => {
    const q = new URLSearchParams();
    q.set('active', active);
    if (protocol !== 'all') q.set('protocol', protocol);
    if (state !== 'all') q.set('state', state);
    if (deviceId !== 'all') q.set('deviceId', deviceId);
    if (search.trim()) q.set('search', search.trim());
    if (sinceIso) q.set('since', sinceIso);
    q.set('limit', '500');
    return q.toString();
  }, [active, protocol, state, deviceId, sinceIso, search]);

  const changeSince = (v: string) => {
    setSince(v);
    setSinceIso(v === 'all' ? '' : new Date(Date.now() - Number(v) * 1000).toISOString());
  };

  const { data, error, isLoading, refetch, isFetching } = useApi<ConnectionsResponse>(['connections', params], `/api/v1/connections?${params}`, {
    refetchInterval: active === '1' ? 5000 : 20000,
  });

  const connections = data?.connections ?? [];
  const closedOnly = active === '0';
  const filtersActive = active !== '1' || protocol !== 'all' || state !== 'all' || deviceId !== 'all' || since !== 'all' || search.trim() !== '';

  const clearFilters = () => {
    setActive('1');
    setProtocol('all');
    setState('all');
    setDeviceId('all');
    setSince('all');
    setSinceIso('');
    setSearch('');
  };

  const exportData = async (format: 'csv' | 'json') => {
    try {
      const q = new URLSearchParams(params);
      q.set('format', format);
      await apiDownload(`/api/v1/connections/export?${q.toString()}`, `house-network-connections.${format}`);
      toast.success(`Exported connections as ${format.toUpperCase()}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    }
  };

  const tcpCount = connections.filter((c) => c.protocol === 'tcp').length;
  const udpCount = connections.filter((c) => c.protocol === 'udp').length;

  return (
    <Page>
      <PageBar title="Connections" description="Active and recently observed TCP/UDP connection metadata. Payloads are never captured and encrypted traffic is never decrypted.">
        <Button variant="outline" size="sm" onClick={() => void exportData('csv')}><Download /> CSV</Button>
        <Button variant="outline" size="sm" onClick={() => void exportData('json')}><FileJson /> JSON</Button>
        <Button variant="outline" size="icon-sm" onClick={() => void refetch()} disabled={isFetching} aria-label="Refresh connections"><RefreshCw className={isFetching ? 'animate-spin' : ''} /></Button>
      </PageBar>

      {error && !data ? (
        <div className="min-h-0 flex-1"><ErrorState message={error.message} onRetry={() => void refetch()} /></div>
      ) : (
        <Panel
          title="Observed connections"
          icon={Cable}
          className="min-h-0 flex-1"
          bodyClassName="flex min-h-0 flex-col p-0"
          actions={
            <div className="flex items-center gap-1.5 text-[10px] text-subtle">
              <Badge variant="success">{data?.activeConnections ?? 0} active sockets</Badge>
              <span className="hidden sm:inline">TCP {tcpCount} · UDP {udpCount} shown</span>
            </div>
          }
          footer={
            <span className="flex w-full flex-wrap items-center justify-between gap-2">
              <span>{connections.length} connection(s) shown. {active === '1' ? 'Live list refreshes every 5s.' : 'Historical rows refresh every 20s.'}</span>
              <span className="text-subtle">Only sockets visible to this user account are listed. Other devices&apos; sockets are not visible without a router or privileged capture.</span>
            </span>
          }
        >
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-2 py-1.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-subtle" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search IP, host, port, process, service…" className="h-7 w-56 pl-7 text-[11px]" aria-label="Search connections" />
              {search ? (
                <button type="button" onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-1.5 top-1/2 -translate-y-1/2 text-subtle hover:text-foreground"><X className="size-3" /></button>
              ) : null}
            </div>
            <Select value={active} onValueChange={setActive}>
              <SelectTrigger className="h-7 w-[118px] text-[11px]" aria-label="Connection state group"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="1">Active now</SelectItem>
                <SelectItem value="0">Recently closed</SelectItem>
                <SelectItem value="all">Active + closed</SelectItem>
              </SelectContent>
            </Select>
            <Select value={protocol} onValueChange={setProtocol}>
              <SelectTrigger className="h-7 w-[96px] text-[11px]" aria-label="Protocol filter"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All protocols</SelectItem>
                <SelectItem value="tcp">TCP</SelectItem>
                <SelectItem value="udp">UDP</SelectItem>
              </SelectContent>
            </Select>
            <Select value={state} onValueChange={setState}>
              <SelectTrigger className="h-7 w-[130px] text-[11px]" aria-label="State filter"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All states</SelectItem>
                {STATES.map((s) => (
                  <SelectItem key={s} value={s}>{s}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={deviceId} onValueChange={setDeviceId}>
              <SelectTrigger className="h-7 w-[130px] text-[11px]" aria-label="Device filter"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All devices</SelectItem>
                {(devRes?.devices ?? []).map((d) => (
                  <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={since} onValueChange={changeSince}>
              <SelectTrigger className="h-7 w-[120px] text-[11px]" aria-label="Time range filter"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any time</SelectItem>
                <SelectItem value="900">Last 15 min</SelectItem>
                <SelectItem value="3600">Last hour</SelectItem>
                <SelectItem value="86400">Last 24 hours</SelectItem>
              </SelectContent>
            </Select>
            {filtersActive ? (
              <Button variant="ghost" size="sm" onClick={clearFilters}><X /> Clear</Button>
            ) : null}
          </div>

          {isLoading && !data ? (
            <LoadingBlock rows={8} />
          ) : connections.length === 0 ? (
            <EmptyState
              icon={Cable}
              title={filtersActive ? 'No connections match these filters' : closedOnly ? 'No closed connections recorded yet' : 'No active connections observed'}
              detail={filtersActive ? 'Clear or loosen the filters. The service keeps a rolling history of observed connection metadata.' : 'Open apps on this computer make outbound connections; they appear here within a few seconds while monitoring runs.'}
              action={filtersActive ? <Button variant="outline" size="sm" onClick={clearFilters}>Clear filters</Button> : undefined}
            />
          ) : (
            <div className="hn-scroll min-h-0 flex-1 overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Status</TableHead>
                    <TableHead>Remote endpoint</TableHead>
                    <TableHead>Service</TableHead>
                    <TableHead>Proto</TableHead>
                    <TableHead>State</TableHead>
                    <TableHead>Local</TableHead>
                    <TableHead>Device</TableHead>
                    <TableHead>Process</TableHead>
                    <TableHead className="text-right">Sent</TableHead>
                    <TableHead className="text-right">Received</TableHead>
                    <TableHead>Last seen</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {connections.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>{c.active ? <Badge variant="success">active</Badge> : <Badge variant="secondary">closed</Badge>}</TableCell>
                      <TableCell>
                        <div className="font-technical text-[11px] text-foreground">{c.remoteIp}:{c.remotePort}</div>
                        <div className="truncate text-[10px] text-subtle" title={c.hostname || 'No reverse DNS name'}>
                          {c.hostname || (c.remoteIp ? 'no PTR record' : '—')}
                        </div>
                      </TableCell>
                      <TableCell><Badge variant="info">{c.service || humanize(c.protocol)}</Badge></TableCell>
                      <TableCell className="font-technical text-[11px] uppercase">{c.protocol}</TableCell>
                      <TableCell className="font-technical text-[10px] text-muted-foreground">{c.state || '—'}</TableCell>
                      <TableCell className="font-technical text-[11px]">{c.localIp}:{c.localPort}</TableCell>
                      <TableCell className="max-w-[120px] truncate text-[11px]">{c.deviceName || '—'}</TableCell>
                      <TableCell className="max-w-[130px]">
                        <div className="truncate text-[11px]">{c.processName || <span className="text-subtle">unavailable</span>}</div>
                        {c.pid > 0 ? <div className="font-technical text-[10px] text-subtle">pid {c.pid}</div> : null}
                      </TableCell>
                      <TableCell className="text-right font-technical text-[11px]">{c.bytesSent !== null ? formatBytes(c.bytesSent) : <span className="text-subtle" title="Unavailable: OS does not expose byte counters per socket">—</span>}</TableCell>
                      <TableCell className="text-right font-technical text-[11px]">{c.bytesRecv !== null ? formatBytes(c.bytesRecv) : <span className="text-subtle" title="Unavailable: OS does not expose byte counters per socket">—</span>}</TableCell>
                      <TableCell className="whitespace-nowrap" title={formatDateTime(c.lastSeen, prefs)}>{c.active ? timeAgo(c.lastSeen) : formatDateTime(c.lastSeen, prefs).slice(5, 16)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <div className="shrink-0 border-t border-border px-2.5 py-1.5">
            <InlineNote tone="info">
              <span className="text-[10px]">Hostnames come from reverse DNS only and many addresses have no PTR record. TLS/QUIC payloads are opaque: House Network lists addresses, ports, states, and (when permitted) process names — never contents or credentials.</span>
            </InlineNote>
          </div>
        </Panel>
      )}
    </Page>
  );
}
