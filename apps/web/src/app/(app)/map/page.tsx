'use client';

import '@xyflow/react/dist/style.css';
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react';
import { Cable, FolderOpen, Globe, Layers, LayoutGrid, Maximize2, Minimize2, Network, RefreshCw, Router, Save, Search, Trash2, Wifi } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ErrorState, LoadingBlock, Page, PageBar, Panel } from '@/components/common';
import { CATEGORY_ICONS, CUSTOM_DEVICE_ICONS } from '@/components/shell/nav-icons';
import { apiFetch } from '@/lib/api';
import { formatBps, humanize } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { Device, MapLayout, NetworkProfile, RouterIntegration } from '@/lib/types';

type TopoKind = 'internet' | 'router' | 'network' | 'device';

type TopoData = {
  label: string;
  sublabel: string;
  kind: TopoKind;
  category?: string;
  customIcon?: string;
  online?: boolean;
  ip?: string;
  bandwidth?: string;
  traffic?: boolean;
  meta?: string;
  deviceId?: string;
  visual?: 'gateway' | 'router' | 'network';
};

type TopoNode = Node<TopoData, 'topo'>;

const NODE_W = 196;
const NET_W = 180;
const GAP_X = 20;
const GAP_Y = 42;

function iconFor(data: TopoData) {
  if (data.customIcon) {
    const custom = CUSTOM_DEVICE_ICONS[data.customIcon];
    if (custom) return custom;
  }
  if (data.kind === 'internet') return Globe;
  if (data.kind === 'router') return Router;
  if (data.kind === 'network') return data.sublabel.toLowerCase().includes('wi') ? Wifi : Layers;
  if (data.category) {
    const cat = CATEGORY_ICONS[data.category];
    if (cat) return cat;
  }
  return Cable;
}

function TopoNodeView({ data, selected }: NodeProps<TopoNode>) {
  return (
    <div
      className={cn(
        'hn-panel w-full px-2.5 py-2 text-left',
        selected && 'border-primary/70 bg-primary/5',
        data.kind === 'device' && 'cursor-pointer',
      )}
    >
      {data.kind !== 'internet' ? <Handle type="target" position={Position.Top} className="!size-1.5 !border-0 !bg-border" /> : null}
      <div className="flex items-start gap-2">
        <span
          className={cn(
            'flex size-6 shrink-0 items-center justify-center rounded-[2px] border',
            data.kind === 'internet' && 'border-primary/40 bg-primary/10 text-primary',
            data.kind === 'router' && 'border-accent-2/40 bg-accent-2/10 text-accent-2',
            data.kind === 'network' && 'border-info/40 bg-info/10 text-info',
            data.kind === 'device' && (data.online ? 'border-border bg-surface text-foreground' : 'border-border bg-surface text-subtle'),
          )}
        >
          {React.createElement(iconFor(data), { className: 'size-3.5' })}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[11px] font-medium text-foreground">{data.label}</span>
            {data.kind !== 'internet' ? (
              <span
                className={cn('size-1.5 shrink-0 rounded-full', data.online ? 'bg-success' : 'bg-subtle')}
                title={data.online ? 'online' : 'offline or unverified'}
                aria-label={data.online ? 'online' : 'offline or unverified'}
              />
            ) : null}
          </div>
          <div className="truncate font-technical text-[9px] text-subtle">{data.sublabel}</div>
          {data.kind === 'device' ? (
            <div className="mt-1 flex items-center justify-between gap-1 font-technical text-[9px]">
              <span className="truncate text-muted-foreground">{data.ip || 'no IP'}</span>
              <span
                className={cn('truncate', data.traffic ? 'text-primary' : 'text-subtle')}
                title={data.traffic ? 'Measured traffic' : 'Per-device traffic is not available from the current sources'}
              >
                {data.bandwidth ?? '—'}
              </span>
            </div>
          ) : null}
          {data.meta ? <div className="mt-0.5 truncate text-[9px] text-muted-foreground">{data.meta}</div> : null}
        </div>
      </div>
      {data.kind !== 'device' ? <Handle type="source" position={Position.Bottom} className="!size-1.5 !border-0 !bg-border" /> : null}
    </div>
  );
}

const nodeTypes = { topo: TopoNodeView };

const EDGE_VERIFIED = '#22b9ed';
const EDGE_INFERRED = '#687784';
const EDGE_TRAFFIC = '#00e6a0';

function makeEdge(id: string, source: string, target: string, kind: 'verified' | 'inferred' | 'traffic'): Edge {
  const color = kind === 'traffic' ? EDGE_TRAFFIC : kind === 'verified' ? EDGE_VERIFIED : EDGE_INFERRED;
  const edge: Edge = {
    id,
    source,
    target,
    type: 'smoothstep',
    animated: kind === 'traffic',
    className: kind === 'traffic' ? 'hn-flow-edge' : undefined,
    style: {
      stroke: color,
      strokeWidth: kind === 'inferred' ? 1.1 : 1.6,
      strokeDasharray: kind === 'inferred' ? '3 3' : undefined,
    },
    markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color },
  };
  return edge;
}

interface Graph {
  nodes: TopoNode[];
  edges: Edge[];
  totalDevices: number;
  shownDevices: number;
}

function MapCanvas({ fullscreen, setFullscreen }: { fullscreen: boolean; setFullscreen: (v: boolean) => void }) {
  const qc = useQueryClient();
  const boot = useSession((s) => s.boot);
  const setPendingDeviceId = useSession((s) => s.setPendingDeviceId);
  const rf = useReactFlow();

  const [search, setSearch] = React.useState('');
  const [networkFilter, setNetworkFilter] = React.useState('all');
  const [connFilter, setConnFilter] = React.useState('all');
  const [dragPositions, setDragPositions] = React.useState<Record<string, { x: number; y: number }>>({});
  const [overrides, setOverrides] = React.useState<Record<string, { x: number; y: number }>>({});
  const [saveOpen, setSaveOpen] = React.useState(false);
  const [layoutName, setLayoutName] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [deleting, setDeleting] = React.useState<string | null>(null);

  const devicesQ = useApi<{ devices: Device[] }>(['map-devices'], '/api/v1/devices', { refetchInterval: 8000 });
  const networksQ = useApi<{ networks: NetworkProfile[] }>(['networks'], '/api/v1/networks', { refetchInterval: 15000 });
  const routersQ = useApi<{ integrations: RouterIntegration[] }>(['routers'], '/api/v1/routers', { staleTime: 20000 });
  const layoutsQ = useApi<{ layouts: MapLayout[] }>(['map-layouts'], '/api/v1/map/layouts', { staleTime: 10000 });

  const devices = React.useMemo(() => devicesQ.data?.devices ?? [], [devicesQ.data]);
  const networks = React.useMemo(() => networksQ.data?.networks ?? [], [networksQ.data]);
  const routers = React.useMemo(() => routersQ.data?.integrations ?? [], [routersQ.data]);
  const layouts = layoutsQ.data?.layouts ?? [];

  const defaultIface = boot?.interfaces.find((i) => i.isDefault);
  const gateway = defaultIface?.defaultGateway ?? '';

  const graph = React.useMemo<Graph>(() => {
    const gNodes: TopoNode[] = [];
    const gEdges: Edge[] = [];
    const q = search.trim().toLowerCase();
    const filteredNetworks = networks.filter((n) => networkFilter === 'all' || n.id === networkFilter);
    const filteredDevices = devices.filter((d) => {
      if (networkFilter !== 'all' && d.networkId !== networkFilter) return false;
      if (connFilter !== 'all' && (d.connectionType || 'unknown') !== connFilter) return false;
      if (q && !`${d.name} ${d.displayName} ${d.hostname} ${d.ipv4} ${d.mac} ${d.manufacturer} ${d.model} ${d.os}`.toLowerCase().includes(q)) return false;
      return true;
    });

    // Level 1 nodes: routers from integrations, otherwise the default gateway.
    const routerIds = routers.map((r) => `router:${r.id}`);
    const hasRouters = routers.length > 0;
    const gatewayId = !hasRouters && gateway ? 'gateway' : null;

    gNodes.push({
      id: 'internet',
      type: 'topo',
      position: { x: 0, y: 0 },
      style: { width: 150 },
      data: { label: 'Internet', sublabel: gateway ? `via gateway ${gateway}` : 'uplink', kind: 'internet', meta: 'assumed uplink' },
    });
    for (const r of routers) {
      gNodes.push({
        id: `router:${r.id}`,
        type: 'topo',
        position: { x: 0, y: 0 },
        style: { width: NODE_W },
        data: {
          label: r.name,
          sublabel: `${r.type} · ${r.address}`,
          kind: 'router',
          visual: 'router',
          online: r.state === 'connected',
          meta: `${r.state}${r.readOnly ? ' · read-only' : ''} · router API`,
        },
      });
      gEdges.push(makeEdge(`e-internet-${r.id}`, 'internet', `router:${r.id}`, 'inferred'));
    }
    if (gatewayId) {
      gNodes.push({
        id: gatewayId,
        type: 'topo',
        position: { x: 0, y: 0 },
        style: { width: NODE_W },
        data: {
          label: 'Default gateway',
          sublabel: gateway,
          kind: 'router',
          visual: 'gateway',
          online: true,
          meta: `on ${defaultIface?.name ?? 'interface'} · OS routing table`,
        },
      });
      gEdges.push(makeEdge('e-internet-gateway', 'internet', gatewayId, 'inferred'));
    }

    // Level 2: network groups. Devices with no matching profile share an "unassigned" group.
    const netIds = new Set(filteredNetworks.map((n) => n.id));
    const hasUnassigned = networkFilter === 'all' && filteredDevices.some((d) => !d.networkId || !netIds.has(d.networkId));
    const groups: { id: string; data: TopoData; devices: Device[]; routerId?: string; connected?: boolean }[] = filteredNetworks.map((n) => {
      const matchedRouter = n.routerId && routerIds.includes(`router:${n.routerId}`) ? `router:${n.routerId}` : null;
      const source = matchedRouter ?? (gatewayId ?? (hasRouters ? routerIds[0] : 'internet')) ?? 'internet';
      return {
        id: `net:${n.id}`,
        routerId: source,
        connected: n.connected,
        data: {
          label: n.name,
          sublabel: n.cidr || n.ssid || humanize(n.kind),
          kind: 'network',
          visual: 'network',
          online: n.connected,
          meta: `${humanize(n.kind)} · ${n.deviceCount} device(s)${n.monitored ? '' : ' · not monitored'}`,
        },
        devices: filteredDevices.filter((d) => d.networkId === n.id),
      };
    });
    if (hasUnassigned) {
      groups.push({
        id: 'net:unassigned',
        routerId: gatewayId ?? (hasRouters ? routerIds[0] : undefined),
        connected: false,
        data: {
          label: 'Unassigned devices',
          sublabel: 'no matching profile',
          kind: 'network',
          visual: 'network',
          online: false,
          meta: 'not tied to a saved network profile',
        },
        devices: filteredDevices.filter((d) => !d.networkId || !netIds.has(d.networkId)),
      });
    }

    // Auto layout: network groups side by side, devices wrapped in rows under each group.
    const rowsPerGroup = 3;
    const maxCols = 4;
    const levelY = { internet: 0, router: 130, network: 260, device: 400 };
    let cursorX = 0;
    const groupCenters: { x: number; group: (typeof groups)[number] }[] = [];
    for (const g of groups) {
      const cols = Math.min(maxCols, Math.max(1, Math.ceil(g.devices.length / rowsPerGroup)));
      const width = Math.max(NET_W, cols * NODE_W + (cols - 1) * GAP_X);
      const centerX = cursorX + width / 2;
      groupCenters.push({ x: centerX, group: g });
      gNodes.push({ id: g.id, type: 'topo', position: { x: centerX - NET_W / 2, y: levelY.network }, style: { width: NET_W }, data: g.data });
      g.devices.forEach((d, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const rowCount = col === 0 ? Math.min(cols, g.devices.length - row * cols) : cols;
        const rowWidth = rowCount * NODE_W + (rowCount - 1) * GAP_X;
        const rowStart = centerX - rowWidth / 2;
        const active = (d.downloadBps ?? 0) > 0 || (d.uploadBps ?? 0) > 0;
        const hasTraffic = d.downloadBps !== null || d.uploadBps !== null;
        gNodes.push({
          id: `dev:${d.id}`,
          type: 'topo',
          position: { x: rowStart + col * (NODE_W + GAP_X), y: levelY.device + row * (104 + GAP_Y) },
          style: { width: NODE_W },
          data: {
            label: d.name || d.displayName || d.hostname || d.ipv4 || 'Unknown device',
            sublabel: `${humanize(d.category)} · ${humanize(d.connectionType || 'unknown')}`,
            kind: 'device',
            category: d.category,
            customIcon: d.customIcon || undefined,
            online: d.online,
            ip: d.ipv4 || d.ipv6,
            deviceId: d.id,
            traffic: active,
            bandwidth: active ? `↓${formatBps(d.downloadBps ?? 0)} ↑${formatBps(d.uploadBps ?? 0)}` : hasTraffic ? '0 bps' : undefined,
            meta: d.signal !== null && d.signal !== undefined ? `${Math.round(d.signal)} dBm` : undefined,
          },
        });
        const source = d.routerId && routerIds.includes(`router:${d.routerId}`) ? `router:${d.routerId}` : g.id;
        const kind: 'verified' | 'inferred' | 'traffic' = active ? 'traffic' : d.routerId && routerIds.includes(`router:${d.routerId}`) ? 'verified' : 'inferred';
        gEdges.push(makeEdge(`e-${source}-${d.id}`, source, `dev:${d.id}`, kind));
      });
      cursorX += width + GAP_X * 2;
    }

    const centerOf = groupCenters.length > 0 ? (groupCenters[0]!.x + groupCenters[groupCenters.length - 1]!.x) / 2 : 0;
    for (const n of gNodes) {
      if (n.id === 'internet') n.position = { x: centerOf - 75, y: levelY.internet };
    }
    for (const id of [...routerIds, ...(gatewayId ? [gatewayId] : [])]) {
      const node = gNodes.find((n) => n.id === id);
      if (node) node.position = { x: centerOf - NODE_W / 2, y: levelY.router };
    }
    for (const { group } of groupCenters) {
      const source = group.routerId;
      const target = group.id;
      if (!source || source === target) continue;
      const verified = source.startsWith('router:') ? networks.some((n) => `net:${n.id}` === target && n.routerId === source.slice(7)) : Boolean(group.connected);
      gEdges.push(makeEdge(`e-${source}-${target}`, source, target, verified ? 'verified' : 'inferred'));
    }

    return { nodes: gNodes, edges: gEdges, totalDevices: devices.length, shownDevices: filteredDevices.length };
  }, [devices, networks, routers, search, networkFilter, connFilter, gateway, defaultIface]);

  const nodes = React.useMemo<TopoNode[]>(
    () =>
      graph.nodes.map((n) => ({
        ...n,
        position: dragPositions[n.id] ?? overrides[n.id] ?? n.position,
      })),
    [graph.nodes, dragPositions, overrides],
  );

  const onNodesChange = React.useCallback((changes: NodeChange<TopoNode>[]) => {
    const updates: Record<string, { x: number; y: number }> = {};
    let any = false;
    for (const c of changes) {
      if (c.type === 'position' && c.position) {
        updates[c.id] = c.position;
        any = true;
      }
      if (c.type === 'remove') {
        // Deleting a node from the canvas is disabled with nodesDeletable={false}; ignore defensively.
      }
    }
    if (any) {
      setDragPositions((prev) => ({ ...prev, ...updates }));
      setOverrides((prev) => ({ ...prev, ...updates }));
    }
  }, []);

  const fit = React.useCallback((duration = 250) => {
    requestAnimationFrame(() => {
      try {
        void rf.fitView({ padding: 0.18, duration });
      } catch {
        // fitView needs measured nodes; safe to ignore before first paint.
      }
    });
  }, [rf]);

  React.useEffect(() => {
    const t = window.setTimeout(() => fit(0), 120);
    return () => window.clearTimeout(t);
    // Fit when the visible graph shape changes significantly.
  }, [fit, networkFilter, connFilter, search]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && fullscreen) setFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen, setFullscreen]);

  const toggleFullscreen = () => {
    setFullscreen(!fullscreen);
    window.setTimeout(() => fit(250), 80);
  };

  const autoLayout = () => {
    setOverrides({});
    setDragPositions({});
    fit(250);
    toast.success('Automatic layout restored');
  };

  const applyLayout = (layout: MapLayout) => {
    const pos = (layout.data as { positions?: Record<string, { x: number; y: number }> }).positions ?? {};
    setOverrides(pos);
    setDragPositions({});
    window.setTimeout(() => fit(250), 60);
    toast.success(`Applied layout “${layout.name}”`);
  };

  const saveLayout = async () => {
    const name = layoutName.trim();
    if (!name) {
      toast.error('Enter a layout name');
      return;
    }
    setSaving(true);
    try {
      const positions: Record<string, { x: number; y: number }> = { ...overrides, ...dragPositions };
      for (const n of nodes) positions[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
      await apiFetch('/api/v1/map/layouts', { method: 'POST', body: { name, data: { positions } } });
      await qc.invalidateQueries({ queryKey: ['map-layouts'] });
      setSaveOpen(false);
      setLayoutName('');
      toast.success(`Layout “${name}” saved`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save the layout');
    } finally {
      setSaving(false);
    }
  };

  const deleteLayout = async (layout: MapLayout) => {
    setDeleting(layout.id);
    try {
      await apiFetch(`/api/v1/map/layouts/${layout.id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: ['map-layouts'] });
      toast.success(`Layout “${layout.name}” deleted`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete the layout');
    } finally {
      setDeleting(null);
    }
  };

  const categories = React.useMemo(() => Array.from(new Set(devices.map((d) => d.connectionType || 'unknown'))).sort(), [devices]);
  const loading = devicesQ.isLoading || networksQ.isLoading;
  const error = devicesQ.error ?? networksQ.error;

  return (
    <Page>
      <PageBar title="Network Map" description="Topology from this computer's routing table, saved profiles, and router integrations. Blue edges are verified, grey dashed edges are inferred, and animated green edges mean measured per-device traffic.">
        <Button variant="outline" size="sm" onClick={autoLayout}><LayoutGrid /> Auto layout</Button>
        <Button variant="outline" size="sm" onClick={() => fit(250)}>Fit view</Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm"><FolderOpen /> Layouts{layouts.length > 0 ? ` (${layouts.length})` : ''}</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel>Saved layouts</DropdownMenuLabel>
            {layouts.length === 0 ? (
              <DropdownMenuItem disabled>No saved layouts yet</DropdownMenuItem>
            ) : (
              layouts.map((l) => (
                <DropdownMenuItem key={l.id} onSelect={() => applyLayout(l)}>
                  <FolderOpen /> <span className="flex-1 truncate">{l.name}</span>
                </DropdownMenuItem>
              ))
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => { setLayoutName(''); setSaveOpen(true); }}>
              <Save /> Save current layout…
            </DropdownMenuItem>
            {layouts.length > 0 ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Delete a layout</DropdownMenuLabel>
                {layouts.map((l) => (
                  <DropdownMenuItem key={`del-${l.id}`} disabled={deleting === l.id} onSelect={(e) => { e.preventDefault(); void deleteLayout(l); }} className="text-muted-foreground focus:text-destructive">
                    <Trash2 /> <span className="flex-1 truncate">{l.name}</span>
                  </DropdownMenuItem>
                ))}
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="outline" size="sm" onClick={() => setSaveOpen(true)}><Save /> Save layout</Button>
        <Button variant="outline" size="icon-sm" onClick={toggleFullscreen} aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'} title={fullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen'}>{fullscreen ? <Minimize2 /> : <Maximize2 />}</Button>
        <Button variant="outline" size="icon-sm" onClick={() => { void refetchAll(); }} aria-label="Refresh topology" title="Refresh"><RefreshCw className={devicesQ.isFetching || networksQ.isFetching ? 'animate-spin' : ''} /></Button>
      </PageBar>

      {error && !devicesQ.data ? (
        <div className="min-h-0 flex-1"><ErrorState message={error.message} onRetry={() => { void devicesQ.refetch(); void networksQ.refetch(); }} /></div>
      ) : loading ? (
        <div className="min-h-0 flex-1"><LoadingBlock rows={8} /></div>
      ) : (
        <div className={cn('flex min-h-0 flex-1 flex-col', fullscreen && 'fixed inset-0 z-50 bg-background p-3')}>
          <Panel
            title="Topology"
            icon={Network}
            className="min-h-0 flex-1"
            bodyClassName="flex min-h-0 flex-col p-0"
            actions={<span className="font-technical text-[10px] text-subtle">{graph.shownDevices}/{graph.totalDevices} devices · drag nodes to arrange · click a device for details</span>}
          >
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-2 py-1.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-subtle" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, IP, MAC…" className="h-7 w-48 pl-7 text-[11px]" aria-label="Search devices on the map" />
              </div>
              <Select value={networkFilter} onValueChange={setNetworkFilter}>
                <SelectTrigger className="h-7 w-[160px] text-[11px]" aria-label="Filter by network"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All networks</SelectItem>
                  {networks.map((n) => (<SelectItem key={n.id} value={n.id}>{n.name}</SelectItem>))}
                </SelectContent>
              </Select>
              <Select value={connFilter} onValueChange={setConnFilter}>
                <SelectTrigger className="h-7 w-[126px] text-[11px]" aria-label="Filter by connection type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All connections</SelectItem>
                  {categories.map((c) => (<SelectItem key={c} value={c}>{humanize(c)}</SelectItem>))}
                </SelectContent>
              </Select>
              {(search || networkFilter !== 'all' || connFilter !== 'all') ? (
                <Button variant="ghost" size="sm" onClick={() => { setSearch(''); setNetworkFilter('all'); setConnFilter('all'); }}>Clear filters</Button>
              ) : null}
              <div className="ml-auto flex flex-wrap items-center gap-2.5 text-[10px] text-subtle">
                <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-4 rounded bg-info" /> verified</span>
                <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-4 border-t border-dashed border-subtle" /> inferred</span>
                <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-4 rounded bg-primary" /> measured traffic</span>
              </div>
            </div>

            <div className="relative min-h-0 flex-1">
              {graph.shownDevices === 0 ? (
                <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center px-3">
                  <div className="pointer-events-auto max-w-md rounded-[var(--radius)] border border-border bg-card/95 px-3 py-2 text-center text-[11px] text-muted-foreground shadow-sm">
                    {devices.length === 0
                      ? 'No devices discovered yet. Run a scan from the Devices page to populate the map. Only infrastructure known from the OS is shown until then.'
                      : 'No devices match the current filters.'}
                  </div>
                </div>
              ) : null}
              <ReactFlow<TopoNode, Edge>
                nodes={nodes}
                edges={graph.edges}
                nodeTypes={nodeTypes}
                onNodesChange={onNodesChange}
                onNodeClick={(_, node) => {
                  const d = node.data;
                  if (d.kind === 'device' && d.deviceId) setPendingDeviceId(d.deviceId);
                }}
                nodesConnectable={false}
                nodesDraggable
                deleteKeyCode={null}
                elementsSelectable
                edgesFocusable={false}
                minZoom={0.2}
                maxZoom={2}
                fitView
                fitViewOptions={{ padding: 0.18 }}
                proOptions={{ hideAttribution: false }}
                className="hn-grid-bg"
              >
                <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="var(--border)" />
                <Controls showInteractive={false} position="bottom-left" />
                <MiniMap
                  pannable
                  zoomable
                  position="bottom-right"
                  nodeStrokeWidth={2}
                  nodeColor={(n) => {
                    const d = (n.data as TopoData | undefined);
                    if (!d) return '#26313b';
                    if (d.kind === 'internet') return '#00e6a0';
                    if (d.kind === 'router') return '#22b9ed';
                    if (d.kind === 'network') return '#22b9ed';
                    return d.online ? '#8c9aa8' : '#3a4652';
                  }}
                  maskColor="rgba(9, 12, 16, 0.7)"
                  style={{ width: 150, height: 96 }}
                />
              </ReactFlow>
              <div className="pointer-events-none absolute bottom-2 left-1/2 hidden -translate-x-1/2 rounded-[var(--radius)] border border-border bg-card/90 px-2.5 py-1 text-[10px] text-subtle md:block">
                Per-device bandwidth on nodes is only shown when a router integration reports it. Inferred edges come from subnet membership, not from observing traffic.
              </div>
            </div>
          </Panel>
        </div>
      )}

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Save map layout</DialogTitle>
            <DialogDescription>The node positions currently on screen are saved locally in the database. Layouts store positions only — no network data leaves this computer.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1">
            <label htmlFor="layout-name" className="text-[11px] text-muted-foreground">Layout name</label>
            <Input id="layout-name" value={layoutName} onChange={(e) => setLayoutName(e.target.value)} placeholder="Living room view" maxLength={60} />
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setSaveOpen(false)}>Cancel</Button>
            <Button size="sm" onClick={() => void saveLayout()} disabled={saving || !layoutName.trim()}><Save /> {saving ? 'Saving…' : 'Save layout'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );

  async function refetchAll() {
    await Promise.all([devicesQ.refetch(), networksQ.refetch(), routersQ.refetch(), layoutsQ.refetch()]);
  }
}


export default function MapPage() {
  const [fullscreen, setFullscreen] = React.useState(false);
  return (
    <ReactFlowProvider>
      <MapCanvas fullscreen={fullscreen} setFullscreen={setFullscreen} />
    </ReactFlowProvider>
  );
}
