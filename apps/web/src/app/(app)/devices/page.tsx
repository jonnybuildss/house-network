'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  FileJson,
  Loader2,
  RefreshCw,
  ScanLine,
  Search,
  Square,
  Star,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type PaginationState,
  type RowSelectionState,
  type SortingState,
  type VisibilityState,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { EmptyState, ErrorState, LoadingBlock, Page, PageBar } from '@/components/common';
import { CATEGORY_ICONS, CUSTOM_DEVICE_ICONS } from '@/components/shell/nav-icons';
import { apiDownload, apiFetch } from '@/lib/api';
import { classifySignal, formatBps, formatBytes, formatDbm, humanize, timeAgo } from '@/lib/format';
import { useApi, useTimePrefs } from '@/lib/hooks';
import { useSession } from '@/lib/store';
import type { Counts, Device, DevicePatch, NetworkProfile, ScanState } from '@/lib/types';

interface DevicesResponse {
  devices: Device[];
  counts: Counts;
  scan: ScanState;
}

function iconFor(d: Device) {
  const custom = d.customIcon ? CUSTOM_DEVICE_ICONS[d.customIcon] : undefined;
  return custom ?? CATEGORY_ICONS[d.category] ?? CATEGORY_ICONS.unknown ?? Star;
}

export default function DevicesPage() {
  const qc = useQueryClient();
  const unit = useSession((s) => s.boot?.settings.speedUnits ?? 'bits');
  const prefs = useTimePrefs();
  const boot = useSession((s) => s.boot);
  const refreshBootstrap = useSession((s) => s.refreshBootstrap);
  const pendingDeviceId = useSession((s) => s.pendingDeviceId);
  const setPendingDeviceId = useSession((s) => s.setPendingDeviceId);

  const [search, setSearch] = React.useState('');
  const [status, setStatus] = React.useState('all');
  const [trust, setTrust] = React.useState('all');
  const [category, setCategory] = React.useState('all');
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'online', desc: true }]);
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({ activeConnections: false, accessPoint: false });
  const [rowSelection, setRowSelection] = React.useState<RowSelectionState>({});
  const [pagination, setPagination] = React.useState<PaginationState>({ pageIndex: 0, pageSize: 25 });
  const [columnSizing, setColumnSizing] = React.useState<Record<string, number>>({});
  const [busy, setBusy] = React.useState(false);

  const { data, error, isLoading, refetch, isFetching } = useApi<DevicesResponse>(['devices'], '/api/v1/devices', {
    refetchInterval: (query) => ((query.state.data as DevicesResponse | undefined)?.scan.running ? 1500 : 15000),
  });
  const { data: netsRes } = useApi<{ networks: NetworkProfile[] }>(['networks', 'devices-page'], '/api/v1/networks', { staleTime: 30_000 });
  const networksById = React.useMemo(() => {
    const m = new Map<string, NetworkProfile>();
    for (const n of netsRes?.networks ?? []) m.set(n.id, n);
    return m;
  }, [netsRes]);

  const devices = React.useMemo(() => data?.devices ?? [], [data]);
  const scan = data?.scan;

  // opening a device from the command palette
  React.useEffect(() => {
    if (pendingDeviceId && devices.some((d) => d.id === pendingDeviceId)) {
      // keep it in the store; the drawer reads the same id. Nothing else to do here.
    }
  }, [pendingDeviceId, devices]);

  const categoriesPresent = React.useMemo(() => Array.from(new Set(devices.map((d) => d.category))).sort(), [devices]);

  const filtered = React.useMemo(() => {
    let list = devices;
    if (status !== 'all') list = list.filter((d) => (status === 'online' ? d.online : !d.online));
    if (trust !== 'all') list = list.filter((d) => (trust === 'trusted' ? d.trusted : !d.trusted));
    if (category !== 'all') list = list.filter((d) => d.category === category);
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((d) =>
        [d.name, d.displayName, d.hostname, d.ipv4, d.ipv6, d.mac, d.manufacturer, d.model, d.tags.join(' '), d.notes, d.category]
          .join(' ')
          .toLowerCase()
          .includes(q),
      );
    }
    return list;
  }, [devices, status, trust, category, search]);

  React.useEffect(() => {
    setPagination((p) => ({ ...p, pageIndex: 0 }));
  }, [search, status, trust, category]);

  const toggleFavorite = React.useCallback(
    async (d: Device) => {
      try {
        await apiFetch(`/api/v1/devices/${d.id}`, { method: 'PATCH', body: { favorite: !d.favorite } satisfies DevicePatch });
        await qc.invalidateQueries({ queryKey: ['devices'] });
        await qc.invalidateQueries({ queryKey: ['device', d.id] });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not update the device');
      }
    },
    [qc],
  );

  const openDevice = React.useCallback((id: string) => setPendingDeviceId(id), [setPendingDeviceId]);

  const columns = React.useMemo<ColumnDef<Device>[]>(() => {
    const num = (v: number | null, fmt: (n: number) => string) => (v === null || v === undefined ? <span className="text-subtle" title="Unavailable: no measured source">—</span> : <span className="font-technical">{fmt(v)}</span>);
    return [
      {
        id: 'select',
        size: 34,
        enableSorting: false,
        enableResizing: false,
        header: ({ table }) => (
          <Checkbox
            checked={table.getIsAllPageRowsSelected() || (table.getIsSomePageRowsSelected() && 'indeterminate')}
            onCheckedChange={(v) => table.toggleAllPageRowsSelected(!!v)}
            aria-label="Select all devices on this page"
          />
        ),
        cell: ({ row }) => <Checkbox checked={row.getIsSelected()} onCheckedChange={(v) => row.toggleSelected(!!v)} aria-label={`Select ${row.original.name}`} />,
      },
      {
        id: 'favorite',
        size: 32,
        enableSorting: false,
        enableResizing: false,
        header: () => <Star className="size-3 text-subtle" aria-label="Favorite" />,
        cell: ({ row }) => (
          <button
            type="button"
            aria-label={row.original.favorite ? `Remove ${row.original.name} from favorites` : `Add ${row.original.name} to favorites`}
            aria-pressed={row.original.favorite}
            onClick={() => void toggleFavorite(row.original)}
            className="flex size-5 items-center justify-center rounded-[2px] text-subtle hover:text-warning focus-visible:outline-1.5 focus-visible:outline-ring"
          >
            <Star className={row.original.favorite ? 'size-3.5 fill-warning text-warning' : 'size-3.5'} />
          </button>
        ),
      },
      {
        id: 'name',
        accessorFn: (d) => d.name.toLowerCase(),
        header: 'Device',
        size: 190,
        minSize: 120,
        cell: ({ row }) => {
          const d = row.original;
          const Icon = iconFor(d);
          return (
            <div className="flex min-w-0 items-center gap-2">
              <Icon className="size-3.5 shrink-0 text-primary" />
              <div className="min-w-0">
                <div className="truncate font-medium text-foreground">{d.name}</div>
                {d.hostname && d.hostname !== d.name ? <div className="truncate text-[10px] text-subtle">{d.hostname}</div> : null}
              </div>
              {d.isLocalHost ? <Badge variant="info" className="ml-1 shrink-0">this PC</Badge> : null}
            </div>
          );
        },
      },
      {
        id: 'category',
        accessorFn: (d) => d.category,
        header: 'Category',
        size: 100,
        cell: ({ row }) => <Badge variant="secondary">{humanize(row.original.category)}</Badge>,
      },
      {
        id: 'ipv4',
        accessorFn: (d) => d.ipv4,
        header: 'IPv4',
        size: 112,
        cell: ({ row }) => <span className="truncate font-technical text-[11px]">{row.original.ipv4 || <span className="text-subtle" title="No IPv4 address observed">—</span>}</span>,
      },
      {
        id: 'mac',
        accessorFn: (d) => d.mac,
        header: 'MAC',
        size: 136,
        cell: ({ row }) => (
          <span className="truncate font-technical text-[11px]" title={row.original.randomizedMac ? 'Randomized (private) MAC address' : row.original.mac}>
            {row.original.mac || <span className="text-subtle" title="MAC address not observed">—</span>}
            {row.original.randomizedMac ? <span className="ml-1 text-warning">*</span> : null}
          </span>
        ),
      },
      {
        id: 'connectionType',
        accessorFn: (d) => d.connectionType,
        header: 'Link',
        size: 92,
        cell: ({ row }) => (
          <Badge variant={row.original.connectionType === 'wifi' ? 'info' : 'secondary'}>{row.original.connectionType === 'wifi' ? 'Wi-Fi' : row.original.connectionType === 'ethernet' ? 'Ethernet' : row.original.connectionType || '—'}</Badge>
        ),
      },
      {
        id: 'networkId',
        accessorFn: (d) => networksById.get(d.networkId)?.name ?? '',
        header: 'Network',
        size: 120,
        cell: ({ row }) => <span className="truncate text-[11px]">{networksById.get(row.original.networkId)?.name ?? <span className="text-subtle">—</span>}</span>,
      },
      {
        id: 'accessPoint',
        accessorFn: (d) => d.accessPoint,
        header: 'Access point',
        size: 120,
        cell: ({ row }) => <span className="truncate text-[11px]">{row.original.accessPoint || <span className="text-subtle">—</span>}</span>,
      },
      {
        id: 'signal',
        accessorFn: (d) => d.signal ?? -999,
        header: 'Signal',
        size: 96,
        cell: ({ row }) => {
          const s = row.original.signal;
          if (s === null) return <span className="text-subtle" title="Signal unavailable for wired or uninstrumented devices">—</span>;
          const cls = classifySignal(s);
          return (
            <span className="flex items-center gap-1.5 font-technical text-[11px]" title={`${cls.label}`}>
              <span className={`size-1.5 rounded-full ${cls.tone === 'success' ? 'bg-success' : cls.tone === 'info' ? 'bg-info' : cls.tone === 'warning' ? 'bg-warning' : 'bg-destructive'}`} />
              {formatDbm(s)}
            </span>
          );
        },
      },
      {
        id: 'online',
        accessorFn: (d) => (d.online ? 1 : 0),
        header: 'Status',
        size: 82,
        cell: ({ row }) => <Badge variant={row.original.online ? 'success' : 'secondary'}>{row.original.online ? 'Online' : 'Offline'}</Badge>,
      },
      {
        id: 'trusted',
        accessorFn: (d) => (d.trusted ? 1 : 0),
        header: 'Trust',
        size: 92,
        cell: ({ row }) => <Badge variant={row.original.trusted ? 'success' : 'warning'}>{row.original.trusted ? 'Trusted' : 'Unverified'}</Badge>,
      },
      {
        id: 'downloadBps',
        accessorFn: (d) => d.downloadBps ?? -1,
        header: 'Download',
        size: 92,
        cell: ({ row }) => num(row.original.downloadBps, (v) => formatBps(v, unit)),
      },
      {
        id: 'uploadBps',
        accessorFn: (d) => d.uploadBps ?? -1,
        header: 'Upload',
        size: 92,
        cell: ({ row }) => num(row.original.uploadBps, (v) => formatBps(v, unit)),
      },
      {
        id: 'totalRxBytes',
        accessorFn: (d) => d.totalRxBytes + d.totalTxBytes,
        header: 'Total data',
        size: 92,
        cell: ({ row }) => {
          const d = row.original;
          const known = d.totalRxBytes + d.totalTxBytes > 0 || d.downloadBps !== null || d.isLocalHost;
          return known ? <span className="font-technical">{formatBytes(d.totalRxBytes + d.totalTxBytes)}</span> : <span className="text-subtle" title="Unavailable: no measured source">—</span>;
        },
      },
      {
        id: 'activeConnections',
        accessorFn: (d) => d.activeConnections ?? -1,
        header: 'Conns',
        size: 64,
        cell: ({ row }) => (row.original.activeConnections === null ? <span className="text-subtle" title="Unavailable">—</span> : <span className="font-technical">{row.original.activeConnections}</span>),
      },
      {
        id: 'lastSeen',
        accessorFn: (d) => d.lastSeen,
        header: 'Last seen',
        size: 96,
        cell: ({ row }) => <span title={prefs ? row.original.lastSeen : undefined}>{timeAgo(row.original.lastSeen)}</span>,
      },
      {
        id: 'firstSeen',
        accessorFn: (d) => d.firstSeen,
        header: 'First seen',
        size: 96,
        cell: ({ row }) => <span>{timeAgo(row.original.firstSeen)}</span>,
      },
      {
        id: 'source',
        accessorFn: (d) => d.source,
        header: 'Source',
        size: 92,
        cell: ({ row }) => <Badge variant="secondary">{humanize(row.original.source)}</Badge>,
      },
    ];
  }, [unit, networksById, toggleFavorite, prefs]);

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table is not compiled by the React Compiler
  const table = useReactTable({
    data: filtered,
    columns,
    state: { sorting, columnVisibility, rowSelection, pagination, columnSizing },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    onPaginationChange: setPagination,
    onColumnSizingChange: setColumnSizing,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getRowId: (row) => row.id,
    columnResizeMode: 'onChange',
    enableRowSelection: true,
    defaultColumn: { minSize: 40, maxSize: 420 },
  });

  const rows = table.getRowModel().rows;
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const bodyRef = React.useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = React.useState(0);
  React.useLayoutEffect(() => {
    if (bodyRef.current) setScrollMargin(bodyRef.current.offsetTop);
  }, [rows.length, columnVisibility, pagination.pageIndex, columnSizing]);
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 33,
    overscan: 10,
    scrollMargin,
  });
  const virtualRows = rowVirtualizer.getVirtualItems();

  const changePage = (index: number) => {
    table.setPageIndex(index);
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const startScan = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/v1/devices/scan', { method: 'POST' });
      toast.success('Discovery scan started on authorized subnets');
      await qc.invalidateQueries({ queryKey: ['devices'] });
      await refreshBootstrap();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not start the scan');
    } finally {
      setBusy(false);
    }
  };

  const cancelScan = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/v1/devices/scan/cancel', { method: 'POST' });
      toast.message('Scan cancelled');
      await qc.invalidateQueries({ queryKey: ['devices'] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not cancel the scan');
    } finally {
      setBusy(false);
    }
  };

  const exportData = async (format: 'csv' | 'json') => {
    try {
      await apiDownload(`/api/v1/devices/export?format=${format}`, `house-network-devices.${format}`);
      toast.success(`Exported devices as ${format.toUpperCase()}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    }
  };

  const exportSelected = () => {
    const selected = table.getSelectedRowModel().rows.map((r) => r.original);
    if (selected.length === 0) return;
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), devices: selected }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `house-network-selected-devices-${selected.length}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast.success(`Exported ${selected.length} selected device(s)`);
  };

  const selectedCount = Object.keys(rowSelection).length;

  const authorizedCount = boot?.settings.authorizedSubnets.length ?? 0;

  return (
    <Page>
      <PageBar title="Devices" description="Inventory of devices discovered on authorized networks. Values without a measured source are shown as unavailable (—).">
        {scan?.running ? (
          <>
            <Badge variant="info" className="h-7 gap-1.5 px-2">
              <Loader2 className="size-3 animate-spin" /> Scanning {scan.scanned}/{scan.total || '?'} · found {scan.found}
            </Badge>
            <Button variant="destructive" size="sm" onClick={() => void cancelScan()} disabled={busy}>
              <Square /> Cancel scan
            </Button>
          </>
        ) : (
          <Button variant="default" size="sm" onClick={() => void startScan()} disabled={busy} title={authorizedCount === 0 ? 'Add an authorized subnet in Networks or Settings to enable active scans' : 'Probe devices on authorized subnets'}>
            <ScanLine /> Scan network
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
          <RefreshCw className={isFetching ? 'animate-spin' : ''} /> Refresh
        </Button>
      </PageBar>

      {error && !data ? (
        <div className="min-h-0 flex-1"><ErrorState message={error.message} onRetry={() => void refetch()} /></div>
      ) : isLoading || !data ? (
        <div className="min-h-0 flex-1"><LoadingBlock rows={9} /></div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[var(--radius)] border border-border bg-card">
          {/* toolbar */}
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-2 py-1.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-subtle" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, hostname, IP, MAC, vendor, tag…" className="h-7 w-64 pl-7 text-[11px]" aria-label="Search devices" />
              {search ? (
                <button type="button" onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-1.5 top-1/2 -translate-y-1/2 text-subtle hover:text-foreground">
                  <X className="size-3" />
                </button>
              ) : null}
            </div>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="h-7 w-[108px] text-[11px]" aria-label="Filter by status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="online">Online</SelectItem>
                <SelectItem value="offline">Offline</SelectItem>
              </SelectContent>
            </Select>
            <Select value={trust} onValueChange={setTrust}>
              <SelectTrigger className="h-7 w-[118px] text-[11px]" aria-label="Filter by trust"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All trust</SelectItem>
                <SelectItem value="trusted">Trusted</SelectItem>
                <SelectItem value="unknown">Unverified</SelectItem>
              </SelectContent>
            </Select>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="h-7 w-[118px] text-[11px]" aria-label="Filter by category"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {categoriesPresent.map((c) => (
                  <SelectItem key={c} value={c}>{humanize(c)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="ml-auto flex items-center gap-1.5">
              {selectedCount > 0 ? (
                <Button variant="ghost" size="sm" onClick={exportSelected}>
                  <FileJson /> Export selected ({selectedCount})
                </Button>
              ) : null}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm"><Columns3 /> Columns</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-72 overflow-y-auto">
                  <DropdownMenuLabel>Visible columns</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {table.getAllLeafColumns().filter((c) => !['select', 'favorite', 'name'].includes(c.id)).map((col) => (
                    <DropdownMenuCheckboxItem key={col.id} checked={col.getIsVisible()} onCheckedChange={(v) => col.toggleVisibility(!!v)} onSelect={(e) => e.preventDefault()}>
                      {humanize(col.id.replace(/(Bps|Bytes|Id)$/, ''))}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button variant="outline" size="sm" onClick={() => void exportData('csv')}><Download /> CSV</Button>
              <Button variant="outline" size="sm" onClick={() => void exportData('json')}><FileJson /> JSON</Button>
            </div>
          </div>

          {authorizedCount === 0 && !scan?.running ? (
            <div className="shrink-0 border-b border-border bg-surface px-3 py-1 text-[11px] text-subtle">
              No authorized subnet is configured: passive discovery (ARP / IPv6 neighbor tables) and router integrations still work, active probing stays off. Add one in Networks or Settings → Monitoring.
            </div>
          ) : null}

          {filtered.length === 0 ? (
            <EmptyState
              icon={Search}
              title={devices.length === 0 ? 'No devices discovered yet' : 'No devices match the current filters'}
              detail={devices.length === 0 ? 'Run a network scan on an authorized subnet, or connect a router integration to import its client list.' : 'Clear the search or loosen the filters.'}
              action={devices.length === 0 ? <Button size="sm" variant="outline" onClick={() => void startScan()}><ScanLine /> Scan network</Button> : <Button size="sm" variant="ghost" onClick={() => { setSearch(''); setStatus('all'); setTrust('all'); setCategory('all'); }}>Clear filters</Button>}
            />
          ) : (
            <div ref={scrollRef} className="hn-scroll relative min-h-0 flex-1 overflow-auto" role="table" aria-label="Devices">
              <div style={{ minWidth: table.getTotalSize() }}>
                {/* header */}
                <div className="sticky top-0 z-10 bg-surface" role="rowgroup">
                  {table.getHeaderGroups().map((hg) => (
                    <div key={hg.id} className="flex h-8 items-center border-b border-border" role="row">
                      {hg.headers.map((header) => {
                        const canSort = header.column.getCanSort();
                        const sorted = header.column.getIsSorted();
                        return (
                          <div key={header.id} role="columnheader" aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined} className="relative flex h-full shrink-0 items-center px-2.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-subtle" style={{ width: header.getSize() }}>
                            {canSort ? (
                              <button
                                type="button"
                                onClick={header.column.getToggleSortingHandler()}
                                className="flex min-w-0 items-center gap-1 truncate uppercase tracking-[0.08em] hover:text-foreground focus-visible:outline-1.5 focus-visible:outline-ring"
                                title={`Sort by ${header.column.id}`}
                              >
                                <span className="truncate">{flexRender(header.column.columnDef.header, header.getContext())}</span>
                                {sorted === 'asc' ? <ArrowUp className="size-3 shrink-0 text-primary" /> : sorted === 'desc' ? <ArrowDown className="size-3 shrink-0 text-primary" /> : <ArrowUpDown className="size-3 shrink-0 opacity-40" />}
                              </button>
                            ) : (
                              <span className="flex items-center">{flexRender(header.column.columnDef.header, header.getContext())}</span>
                            )}
                            {header.column.getCanResize() ? (
                              <div
                                onMouseDown={header.getResizeHandler()}
                                onTouchStart={header.getResizeHandler()}
                                onDoubleClick={() => header.column.resetSize()}
                                className={`absolute right-0 top-1 h-6 w-1 cursor-col-resize touch-none select-none border-r ${header.column.getIsResizing() ? 'border-primary' : 'border-border hover:border-primary'}`}
                                aria-hidden
                              />
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
                {/* virtualized body */}
                <div ref={bodyRef} role="rowgroup" className="relative" style={{ height: rowVirtualizer.getTotalSize() }}>
                  {virtualRows.map((vRow) => {
                    const row = rows[vRow.index];
                    if (!row) return null;
                    const selected = row.getIsSelected();
                    return (
                      <div
                        key={row.id}
                        role="row"
                        aria-selected={selected}
                        onClick={(e) => {
                          const target = e.target as HTMLElement;
                          if (target.closest('button, input, [role="checkbox"], a')) return;
                          openDevice(row.original.id);
                        }}
                        className={`absolute left-0 top-0 flex w-full cursor-pointer items-center border-b border-border/50 transition-colors hover:bg-elevated/70 ${selected ? 'bg-primary/10' : ''}`}
                        style={{ height: vRow.size, transform: `translateY(${vRow.start - scrollMargin}px)` }}
                      >
                        {row.getVisibleCells().map((cell) => (
                          <div key={cell.id} role="cell" className="flex h-full shrink-0 items-center overflow-hidden px-2.5 text-xs" style={{ width: cell.column.getSize() }}>
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* footer */}
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border px-2.5 py-1.5 text-[11px] text-subtle">
            <span>
              {filtered.length} of {devices.length} devices{selectedCount > 0 ? ` · ${selectedCount} selected` : ''}
            </span>
            <div className="ml-auto flex items-center gap-1.5">
              <span>Rows</span>
              <Select value={String(pagination.pageSize)} onValueChange={(v) => { table.setPageSize(Number(v)); changePage(0); }}>
                <SelectTrigger className="h-6 w-[64px] text-[11px]" aria-label="Rows per page"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[25, 50, 100].map((n) => (
                    <SelectItem key={n} value={String(n)}>{n}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button variant="ghost" size="icon-sm" onClick={() => changePage(pagination.pageIndex - 1)} disabled={!table.getCanPreviousPage()} aria-label="Previous page"><ChevronLeft /></Button>
              <span className="font-technical">Page {pagination.pageIndex + 1} / {Math.max(1, table.getPageCount())}</span>
              <Button variant="ghost" size="icon-sm" onClick={() => changePage(pagination.pageIndex + 1)} disabled={!table.getCanNextPage()} aria-label="Next page"><ChevronRight /></Button>
            </div>
          </div>
        </div>
      )}
    </Page>
  );
}
