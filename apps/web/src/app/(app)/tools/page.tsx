'use client';

import * as React from 'react';
import { Binary, Cable, Calculator, Globe, Layers, ListTree, Network, PlugZap, Power, Radar, Search, Send, Server, Waypoints } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CopyButton, EmptyState, ErrorState, InfoRow, InlineNote, LoadingBlock, Metric, Page, PageBar, Panel, SourceBadge } from '@/components/common';
import { apiFetch } from '@/lib/api';
import { formatBps, formatBytes, formatCount, formatMs, humanize } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/store';
import type { ArpEntry, ArpTable, InterfaceInfo, MacLookup, PortCheckResult, PublicIPInfo, RoutingTable, SsdpResult, SubnetResult, WolResult } from '@/lib/types';

const TOOL_TABS = [
  ['lookup', 'Address lookup', Search],
  ['subnet', 'Subnet calculator', Calculator],
  ['wol', 'Wake-on-LAN', Power],
  ['port', 'Port check', PlugZap],
  ['ssdp', 'Service discovery', Radar],
  ['tables', 'Tables', ListTree],
] as const;

const COMMON_PORTS: Record<number, string> = {
  21: 'FTP', 22: 'SSH', 23: 'Telnet', 25: 'SMTP', 53: 'DNS', 80: 'HTTP', 110: 'POP3', 139: 'NetBIOS', 143: 'IMAP',
  443: 'HTTPS', 445: 'SMB', 631: 'IPP printing', 3306: 'MySQL', 3389: 'RDP', 5432: 'PostgreSQL', 5900: 'VNC',
  6379: 'Redis', 8000: 'HTTP alt', 8080: 'HTTP proxy', 8443: 'HTTPS alt', 9100: 'Printer (RAW)',
};

export default function ToolsPage() {
  const [tab, setTab] = React.useState('lookup');
  return (
    <Page>
      <PageBar title="Network Tools" description="Administration utilities for your own network. Active probes (port check, SSDP, Wake-on-LAN) target only the specific address you enter.">
        <span className="hidden font-technical text-[10px] text-subtle lg:inline">local lookups first · nothing scans ranges automatically</span>
      </PageBar>
      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="max-w-full shrink-0 justify-start overflow-x-auto hn-scroll">
          {TOOL_TABS.map(([value, label, Icon]) => (
            <TabsTrigger key={value} value={value}><Icon /> {label}</TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="lookup" className="mt-2.5 min-h-0"><LookupTool /></TabsContent>
        <TabsContent value="subnet" className="mt-2.5 min-h-0"><SubnetTool /></TabsContent>
        <TabsContent value="wol" className="mt-2.5 min-h-0"><WolTool /></TabsContent>
        <TabsContent value="port" className="mt-2.5 min-h-0"><PortTool /></TabsContent>
        <TabsContent value="ssdp" className="mt-2.5 min-h-0"><SsdpTool /></TabsContent>
        <TabsContent value="tables" className="mt-2.5 min-h-0"><TablesTool /></TabsContent>
      </Tabs>
    </Page>
  );
}

function ToolGrid({ left, right }: { left: React.ReactNode; right: React.ReactNode }) {
  return (
    <div className="grid h-full min-h-0 grid-cols-12 gap-2.5">
      <div className="col-span-12 flex min-h-0 flex-col gap-2.5 md:col-span-5">{left}</div>
      <div className="col-span-12 flex min-h-0 flex-col md:col-span-7">{right}</div>
    </div>
  );
}

// ---------- Address lookup ----------

function LookupTool() {
  const allowExternal = useSession((s) => s.boot?.settings.allowExternalRequests ?? false);
  const [mac, setMac] = React.useState('');
  const [macResult, setMacResult] = React.useState<MacLookup | null>(null);
  const [macError, setMacError] = React.useState('');
  const [macLoading, setMacLoading] = React.useState(false);
  const [pub, setPub] = React.useState<PublicIPInfo | null>(null);
  const [pubError, setPubError] = React.useState('');
  const [pubLoading, setPubLoading] = React.useState(false);

  const lookupMac = async () => {
    if (!mac.trim()) {
      toast.error('Enter a MAC address');
      return;
    }
    setMacLoading(true);
    setMacError('');
    try {
      const res = await apiFetch<MacLookup>('/api/v1/tools/mac', { method: 'POST', body: { mac: mac.trim() } });
      setMacResult(res);
    } catch (err) {
      const m = err instanceof Error ? err.message : 'MAC lookup failed';
      setMacError(m);
      toast.error(m);
    } finally {
      setMacLoading(false);
    }
  };

  const lookupPublic = async () => {
    setPubLoading(true);
    setPubError('');
    try {
      const res = await apiFetch<PublicIPInfo>('/api/v1/tools/public-ip', { method: 'POST', body: {} });
      setPub(res);
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Public IP lookup failed';
      setPubError(m);
      toast.error(m);
    } finally {
      setPubLoading(false);
    }
  };

  return (
    <ToolGrid
      left={
        <>
          <Panel title="MAC address lookup" icon={Search} bodyClassName="p-3">
            <div className="grid gap-2">
              <div className="grid gap-1">
                <Label htmlFor="mac-input">MAC address</Label>
                <Input id="mac-input" value={mac} onChange={(e) => setMac(e.target.value)} placeholder="A4:83:E7:12:34:56" className="font-technical" />
              </div>
              <Button size="sm" onClick={() => void lookupMac()} disabled={macLoading}><Search /> {macLoading ? 'Looking up…' : 'Look up manufacturer'}</Button>
              {macError ? <p className="text-[11px] text-destructive" role="alert">{macError}</p> : null}
              <p className="text-[10px] leading-snug text-subtle">Uses the embedded IEEE OUI registry (~40,800 prefixes) — purely local, no network request is made. Locally administered (randomized) MACs have no manufacturer entry.</p>
            </div>
          </Panel>
          <Panel title="Public IP address" icon={Globe} bodyClassName="p-3" actions={<Badge variant="warning">external request</Badge>}>
            <div className="grid gap-2">
              {!allowExternal ? <InlineNote tone="warning"><span className="text-[11px] leading-relaxed">External requests are turned off. Enable “Allow explicit external requests” in Settings → Privacy &amp; security to use the public IP lookup.</span></InlineNote> : null}
              <Button size="sm" variant="outline" onClick={() => void lookupPublic()} disabled={pubLoading || !allowExternal}><Globe /> {pubLoading ? 'Contacting speed.cloudflare.com…' : 'Look up public IP'}</Button>
              {pubError ? <p className="text-[11px] text-destructive" role="alert">{pubError}</p> : null}
              <p className="text-[10px] leading-snug text-subtle">Only runs when you click. Contacts <span className="font-technical">speed.cloudflare.com/meta</span> over HTTPS, which necessarily reveals your public IP to Cloudflare. Nothing about your local network is sent.</p>
            </div>
          </Panel>
        </>
      }
      right={
        <Panel title="Lookup results" icon={Binary} className="min-h-0 flex-1" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
          {!macResult && !pub ? (
            <EmptyState icon={Search} title="No lookups yet" detail="Look up a MAC address manufacturer locally, or explicitly query your public IP address. Results appear here with explanations." />
          ) : (
            <div className="flex flex-col gap-3">
              {macResult ? (
                <section>
                  <div className="hn-label mb-1.5 flex items-center gap-2">MAC address <SourceBadge source="local OUI database" /></div>
                  <div className="grid gap-x-4 sm:grid-cols-2">
                    <InfoRow label="Input" value={macResult.input || '—'} mono />
                    <InfoRow label="Normalized" value={macResult.mac || 'Not a valid MAC address'} mono />
                    <InfoRow label="Valid" value={macResult.valid ? 'Yes' : 'No'} />
                    <InfoRow label="Manufacturer" value={macResult.valid ? macResult.manufacturer || 'Not found in IEEE OUI registry' : '—'} />
                    <InfoRow label="OUI prefix" value={macResult.mac ? macResult.mac.slice(0, 8) : '—'} mono />
                    <div className="flex items-center justify-between gap-3 border-b border-border/60 py-1.5 text-[11px]">
                      <span className="text-subtle">Address flags</span>
                      <span className="flex flex-wrap justify-end gap-1">
                        {macResult.randomized ? <Badge variant="warning">locally administered</Badge> : null}
                        {macResult.multicast ? <Badge variant="info">multicast</Badge> : null}
                        {!macResult.randomized && !macResult.multicast && macResult.valid ? <Badge variant="secondary">universal (globally unique)</Badge> : null}
                        {!macResult.valid ? <span className="text-subtle">—</span> : null}
                      </span>
                    </div>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                    {!macResult.valid
                      ? 'That does not look like a 48-bit MAC address. Use six hexadecimal groups such as A4:83:E7:12:34:56, A4-83-E7-12-34-56, or A483.E712.3456.'
                      : macResult.randomized
                        ? 'The second-least-significant bit of the first octet is set: this is a locally administered address. Modern phones and laptops use these for privacy, so no manufacturer can be derived.'
                        : macResult.manufacturer
                          ? 'The first three octets identify the organization that registered this OUI prefix with IEEE. This is a local registry lookup, not proof of the device model.'
                          : 'This OUI prefix is not in the embedded IEEE registry. It may be unregistered, very new, or a virtual machine address.'}
                  </p>
                </section>
              ) : null}
              {pub ? (
                <section>
                  <div className="hn-label mb-1.5 flex items-center gap-2">Public IP <SourceBadge source="external service" /></div>
                  <div className="grid gap-x-4 sm:grid-cols-2">
                    <InfoRow label="Public IP" value={pub.ip || 'Not returned'} mono />
                    <InfoRow label="Network / ISP" value={pub.isp || 'Not returned'} />
                    <InfoRow label="Location" value={pub.location || 'Not returned'} />
                    <InfoRow label="Retrieved" value={pub.checkedAt} mono />
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                    The public IP is the address your router presents to the internet; it is shared by every device on your network. The organization and coarse location come from Cloudflare&apos;s metadata for the request. {pub.external ? 'This value was retrieved from an external service.' : ''}
                  </p>
                </section>
              ) : null}
            </div>
          )}
        </Panel>
      }
    />
  );
}

// ---------- Subnet calculator ----------

function SubnetTool() {
  const [cidr, setCidr] = React.useState('');
  const [result, setResult] = React.useState<SubnetResult | null>(null);
  const [error, setError] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const boot = useSession((s) => s.boot);
  const localCidr = boot?.interfaces.find((i) => i.isDefault)?.subnet || '';

  const calc = async (input: string) => {
    if (!input.trim()) {
      toast.error('Enter an IPv4 CIDR, e.g. 192.168.1.10/24');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<SubnetResult>('/api/v1/tools/subnet', { method: 'POST', body: { cidr: input.trim() } });
      setResult(res);
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Subnet calculation failed';
      setError(m);
      toast.error(m);
    } finally {
      setLoading(false);
    }
  };

  const explanation = React.useMemo(() => {
    if (!result) return '';
    if (result.prefix >= 31) {
      return `A /${result.prefix} prefix has ${result.totalAddresses} address(es) with no network/broadcast split (point-to-point or host route).`;
    }
    return `Addresses from ${result.network} to the broadcast address ${result.broadcast ?? '—'} share this prefix. ${formatCount(result.usableHosts)} addresses can be assigned to hosts; the network and broadcast addresses cannot. This is ${result.private ? 'a private (RFC 1918) range, not routable on the public internet' : 'a publicly routable range, unless your router blocks it'}. Class ${result.ipClass} is the historical classful designation and has no routing effect today.`;
  }, [result]);

  return (
    <ToolGrid
      left={
        <Panel title="CIDR calculator" icon={Calculator} bodyClassName="p-3">
          <div className="grid gap-2">
            <div className="grid gap-1">
              <Label htmlFor="cidr-input">IPv4 address with prefix length</Label>
              <Input id="cidr-input" value={cidr} onChange={(e) => setCidr(e.target.value)} placeholder="192.168.1.10/24" className="font-technical" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" onClick={() => void calc(cidr)} disabled={loading}><Calculator /> {loading ? 'Calculating…' : 'Calculate'}</Button>
              {localCidr ? <Button size="sm" variant="outline" onClick={() => { setCidr(localCidr); void calc(localCidr); }}>Use this PC ({localCidr})</Button> : null}
            </div>
            {error ? <p className="text-[11px] text-destructive" role="alert">{error}</p> : null}
            <p className="text-[10px] leading-snug text-subtle">IPv4 CIDR calculator (IPv6 prefixes are not supported by this tool). Results include network, netmask, wildcard mask, broadcast, usable host range, and host counts. Purely local calculation.</p>
          </div>
        </Panel>
      }
      right={
        <Panel title="Subnet details" icon={Layers} className="min-h-0 flex-1" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
          {!result ? (
            <EmptyState icon={Calculator} title="No subnet calculated yet" detail="Enter a CIDR (for example 192.168.1.10/24) to see network address, usable range, and host counts." />
          ) : (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                <Metric label="CIDR" value={result.cidr} sub={`input ${result.input}`} icon={Layers} />
                <Metric label="Prefix" value={`/${result.prefix}`} sub={`netmask ${result.netmask}`} icon={Binary} />
                <Metric label="Address type" value={result.private ? 'Private' : 'Public'} sub={`class ${result.ipClass}`} icon={Globe} tone={result.private ? 'info' : 'default'} />
                <Metric label="Usable hosts" value={formatCount(result.usableHosts)} sub={`${formatCount(result.totalAddresses)} total addresses`} icon={Network} />
              </div>
              <div className="grid gap-x-4 sm:grid-cols-2">
                <InfoRow label="Network" value={result.network} mono />
                <InfoRow label="Broadcast" value={result.broadcast ?? 'None (point-to-point / host)'} mono />
                <InfoRow label="First host" value={result.firstHost} mono />
                <InfoRow label="Last host" value={result.lastHost} mono />
                <InfoRow label="Netmask" value={result.netmask} mono />
                <InfoRow label="Wildcard" value={result.wildcard} mono />
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">{explanation}</p>
            </div>
          )}
        </Panel>
      }
    />
  );
}

// ---------- Wake-on-LAN ----------

function WolTool() {
  const [mac, setMac] = React.useState('');
  const [broadcast, setBroadcast] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [sent, setSent] = React.useState<{ mac: string; broadcast: string; message: string } | null>(null);
  const [error, setError] = React.useState('');

  const send = async () => {
    if (!mac.trim()) {
      toast.error('Enter the target MAC address');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<WolResult>('/api/v1/tools/wol', { method: 'POST', body: { mac: mac.trim(), broadcast: broadcast.trim() || undefined } });
      setSent({ mac: mac.trim(), broadcast: broadcast.trim() || '255.255.255.255 (port 9)', message: res.message });
      toast.success(res.message);
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Could not send the Wake-on-LAN packet';
      setError(m);
      toast.error(m);
    } finally {
      setLoading(false);
    }
  };

  return (
    <ToolGrid
      left={
        <Panel title="Send a magic packet" icon={Power} bodyClassName="p-3">
          <div className="grid gap-2">
            <div className="grid gap-1">
              <Label htmlFor="wol-mac">Target MAC address</Label>
              <Input id="wol-mac" value={mac} onChange={(e) => setMac(e.target.value)} placeholder="A4:83:E7:12:34:56" className="font-technical" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="wol-broadcast">Broadcast address (optional)</Label>
              <Input id="wol-broadcast" value={broadcast} onChange={(e) => setBroadcast(e.target.value)} placeholder="255.255.255.255 (default) or subnet broadcast" className="font-technical" />
            </div>
            <Button size="sm" onClick={() => void send()} disabled={loading}><Send /> {loading ? 'Sending…' : 'Send Wake-on-LAN packet'}</Button>
            {error ? <p className="text-[11px] text-destructive" role="alert">{error}</p> : null}
            <p className="text-[10px] leading-snug text-subtle">Sends a standard 102-byte magic packet over UDP port 9 to the broadcast address. The target must have Wake-on-LAN enabled in firmware/OS and be on the same Layer-2 network (or reachable via a WOL forwarder). House Network can only report that the packet was sent — not that the device woke.</p>
          </div>
        </Panel>
      }
      right={
        <Panel title="Result" icon={Power} className="min-h-0 flex-1" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3">
          {!sent ? (
            <EmptyState icon={Power} title="No packet sent yet" detail="Enter the MAC address of a device you own with Wake-on-LAN enabled. This only works on local networks — it is not a remote wake service." />
          ) : (
            <div className="flex flex-col gap-3">
              <InlineNote tone="info"><span className="text-[11px]">Magic packet transmitted. This confirms the packet was sent from this computer, not that the target device powered on.</span></InlineNote>
              <div className="grid gap-x-4 sm:grid-cols-2">
                <InfoRow label="MAC address" value={sent.mac} mono />
                <InfoRow label="Broadcast / port" value={sent.broadcast} mono />
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">{sent.message}</p>
              <p className="text-[10px] leading-snug text-subtle">If the device does not wake: confirm WOL is enabled in its BIOS/UEFI and network adapter settings, that it was shut down in a state that keeps standby power to the NIC, and that you are on the same subnet or have a WOL relay configured.</p>
            </div>
          )}
        </Panel>
      }
    />
  );
}

// ---------- Port check ----------

function PortTool() {
  const boot = useSession((s) => s.boot);
  const localIp = boot?.interfaces.find((i) => i.isDefault)?.ipv4[0] || '127.0.0.1';
  const [host, setHost] = React.useState(localIp);
  const [ports, setPorts] = React.useState('80,443,8080');
  const [loading, setLoading] = React.useState(false);
  const [results, setResults] = React.useState<PortCheckResult[]>([]);
  const [error, setError] = React.useState('');

  const check = async () => {
    const portList = Array.from(new Set(ports.split(/[,\s]+/).map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0 && n <= 65535)));
    if (!host.trim()) {
      toast.error('Enter an authorized host (IP address or hostname)');
      return;
    }
    if (portList.length === 0) {
      toast.error('Enter at least one TCP port between 1 and 65535');
      return;
    }
    if (portList.length > 8) {
      toast.error('Check at most 8 ports at a time');
      return;
    }
    setLoading(true);
    setError('');
    setResults([]);
    const collected: PortCheckResult[] = [];
    try {
      for (const port of portList) {
        const res = await apiFetch<PortCheckResult>('/api/v1/tools/port-check', { method: 'POST', body: { host: host.trim(), port } });
        collected.push(res);
        setResults([...collected]);
      }
      toast.success(`Checked ${collected.length} port(s) on ${host.trim()}`);
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Port check failed';
      setError(m);
      toast.error(m);
    } finally {
      setLoading(false);
    }
  };

  return (
    <ToolGrid
      left={
        <Panel title="TCP port availability" icon={PlugZap} bodyClassName="p-3">
          <div className="grid gap-2">
            <div className="grid gap-1">
              <Label htmlFor="port-host">Authorized host (private or loopback IP)</Label>
              <Input id="port-host" value={host} onChange={(e) => setHost(e.target.value)} placeholder="192.168.1.1" className="font-technical" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="port-ports">TCP ports (comma separated, max 8)</Label>
              <Input id="port-ports" value={ports} onChange={(e) => setPorts(e.target.value)} placeholder="80,443,22,3389" className="font-technical" />
            </div>
            <Button size="sm" onClick={() => void check()} disabled={loading}><PlugZap /> {loading ? 'Checking ports…' : 'Check ports'}</Button>
            {error ? <p className="text-[11px] text-destructive" role="alert">{error}</p> : null}
            <p className="text-[10px] leading-snug text-subtle">Performs a TCP connection attempt to each port (2 second timeout, checked one at a time). Only private, loopback, and link-local targets are accepted. “Filtered” means no reply within the timeout — a firewall may be dropping packets or the host is offline; it is not proof a service is down.</p>
          </div>
        </Panel>
      }
      right={
        <Panel title="Port results" icon={PlugZap} className="min-h-0 flex-1" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-3" actions={loading ? <span className="text-[10px] text-subtle">checking…</span> : null}>
          {results.length === 0 ? (
            <EmptyState icon={PlugZap} title={loading ? 'Checking ports…' : 'No ports checked yet'} detail="Enter a host on your own network and a few ports. Results show open, closed, filtered, and the time each probe took." />
          ) : (
            <div className="flex flex-col gap-2">
              {results.map((r) => (
                <div key={`${r.host}-${r.port}`} className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Server className="size-3.5 shrink-0 text-subtle" />
                      <span className="font-technical text-xs text-foreground">{r.host}:{r.port}</span>
                      <span className="truncate text-[11px] text-muted-foreground">{COMMON_PORTS[r.port] || 'unlisted port'}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-technical text-[10px] text-subtle">{r.latencyMs > 0 ? formatMs(r.latencyMs) : '—'}</span>
                      <Badge variant={r.status === 'open' ? 'success' : r.status === 'filtered' ? 'warning' : r.status === 'closed' ? 'secondary' : 'destructive'}>{r.status}</Badge>
                    </div>
                  </div>
                  {r.explanation ? <p className="mt-1 pl-6 text-[10px] leading-snug text-subtle">{r.explanation}{r.error && r.status !== 'open' ? <span className="font-technical"> ({r.error})</span> : null}</p> : null}
                </div>
              ))}
              <p className="mt-1 text-[11px] text-muted-foreground">Open ports on devices you do not recognize deserve attention. Close unused services on the device itself; House Network does not change device firewall settings.</p>
            </div>
          )}
        </Panel>
      }
    />
  );
}

// ---------- SSDP ----------

function SsdpTool() {
  const [seconds, setSeconds] = React.useState('3');
  const [loading, setLoading] = React.useState(false);
  const [result, setResult] = React.useState<SsdpResult | null>(null);
  const [error, setError] = React.useState('');

  const discover = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<SsdpResult>('/api/v1/tools/ssdp', { method: 'POST', body: { waitSec: Number(seconds) } });
      setResult(res);
      toast.success(`${res.devices.length} SSDP response(s) in ${res.durationMs} ms`);
    } catch (err) {
      const m = err instanceof Error ? err.message : 'SSDP discovery failed';
      setError(m);
      toast.error(m);
    } finally {
      setLoading(false);
    }
  };

  return (
    <ToolGrid
      left={
        <Panel title="SSDP / UPnP discovery" icon={Radar} bodyClassName="p-3">
          <div className="grid gap-2">
            <div className="grid gap-1">
              <Label htmlFor="ssdp-wait">Listen duration</Label>
              <Select value={seconds} onValueChange={setSeconds}>
                <SelectTrigger id="ssdp-wait"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {['2', '3', '5'].map((s) => (<SelectItem key={s} value={s}>{s} seconds</SelectItem>))}
                </SelectContent>
              </Select>
            </div>
            <Button size="sm" onClick={() => void discover()} disabled={loading}><Radar /> {loading ? 'Listening for SSDP responses…' : 'Discover local services'}</Button>
            {error ? <p className="text-[11px] text-destructive" role="alert">{error}</p> : null}
            <p className="text-[10px] leading-snug text-subtle">Sends a single standard SSDP M-SEARCH multicast to 239.255.255.250:1900 on the local link and lists responses. Only devices on this network segment that advertise via SSDP (smart TVs, media servers, NAS, IoT hubs) answer. No device is scanned or contacted directly.</p>
          </div>
        </Panel>
      }
      right={
        <Panel title="Responding services" icon={Radar} className="min-h-0 flex-1" bodyClassName="hn-scroll min-h-0 overflow-auto p-0" actions={result ? <span className="font-technical text-[10px] text-subtle">{result.devices.length} found · {result.durationMs} ms · waited {result.waitedSec}s</span> : null}>
          {!result ? (
            <EmptyState icon={Radar} title="No discovery run yet" detail="Run SSDP discovery to list UPnP devices on the local network segment." />
          ) : result.devices.length === 0 ? (
            <EmptyState icon={Radar} title="No SSDP services responded" detail="Either no UPnP devices are on this segment, multicast is filtered (common on guest/IoT VLANs), or the devices only advertise periodically. This does not mean the network has no devices." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Address</TableHead>
                  <TableHead>Service type</TableHead>
                  <TableHead>Server</TableHead>
                  <TableHead>Location</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.devices.map((s, i) => (
                  <TableRow key={`${s.address}-${s.usn ?? i}`}>
                    <TableCell className="whitespace-nowrap font-technical text-[11px]">{s.address}</TableCell>
                    <TableCell className="max-w-[170px] truncate font-technical text-[11px]" title={`${s.st ?? ''}\n${s.usn ?? ''}`}>{s.st || '—'}</TableCell>
                    <TableCell className="max-w-[170px] truncate text-[11px]" title={s.server ?? ''}>{s.server || <span className="text-subtle">—</span>}</TableCell>
                    <TableCell className="max-w-[220px] truncate font-technical text-[10px] text-muted-foreground" title={s.location ?? ''}>{s.location || '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Panel>
      }
    />
  );
}

// ---------- Routing / ARP / interfaces ----------

function TablesTool() {
  const routing = useApi<RoutingTable>(['tool-routing'], '/api/v1/tools/routing-table', { refetchInterval: 60000 });
  const arp = useApi<ArpTable>(['tool-arp'], '/api/v1/tools/arp-table', { refetchInterval: 60000 });
  const boot = useSession((s) => s.boot);
  const interfaces: InterfaceInfo[] = boot?.interfaces ?? [];

  return (
    <div className="grid h-full min-h-0 grid-cols-12 gap-2.5">
      <Panel title="Routing table" icon={Waypoints} className="col-span-12 min-h-0 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-auto p-0" actions={routing.data ? <CopyButton text={routing.data.raw} label="Copy" /> : null} footer={routing.data ? <span className="font-technical">{routing.data.source} · exit {routing.data.exitCode} · {formatMs(routing.data.durationMs)} · refreshed every 60 s</span> : undefined}>
        {routing.error && !routing.data ? (
          <ErrorState message={routing.error.message} onRetry={() => void routing.refetch()} />
        ) : !routing.data ? (
          <LoadingBlock rows={8} />
        ) : routing.data.raw.trim() === '' ? (
          <EmptyState icon={Waypoints} title="No routes reported" detail="The operating system returned no route entries." />
        ) : (
          <pre className="whitespace-pre p-2.5 font-technical text-[10px] leading-relaxed text-muted-foreground">{routing.data.raw}</pre>
        )}
      </Panel>

      <Panel title="ARP / neighbor table" icon={Cable} className="col-span-12 min-h-0 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-auto p-0" actions={<span className="flex items-center gap-1 text-[10px] text-subtle"><SourceBadge source="os" /> {arp.data ? `${arp.data.entries.length} entries` : ''}</span>}>
        {arp.error && !arp.data ? (
          <ErrorState message={arp.error.message} onRetry={() => void arp.refetch()} />
        ) : !arp.data ? (
          <LoadingBlock rows={8} />
        ) : arp.data.entries.length === 0 ? (
          <EmptyState icon={Cable} title="No ARP or neighbor entries" detail="The OS neighbor cache is empty. Entries appear after this computer communicates with local devices." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>IP address</TableHead>
                <TableHead>MAC address</TableHead>
                <TableHead>Interface</TableHead>
                <TableHead>Family</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {arp.data.entries.map((e: ArpEntry, i: number) => (
                <TableRow key={`${e.ip}-${i}`}>
                  <TableCell className="font-technical text-[11px]">{e.ip}</TableCell>
                  <TableCell className="font-technical text-[11px]">{e.mac || <span className="text-subtle">incomplete</span>}</TableCell>
                  <TableCell className="font-technical text-[10px] text-muted-foreground">{e.interface || '—'}</TableCell>
                  <TableCell><Badge variant="outline">{e.ipv6 ? 'IPv6' : 'IPv4'}</Badge></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>

      <Panel title="Network interfaces" icon={Network} className="col-span-12 min-h-0 md:col-span-4" bodyClassName="hn-scroll min-h-0 overflow-y-auto p-2.5" actions={<CopyButton text={interfaces.map((i) => `${i.name} ${i.subnet ?? ''} ${i.hardwareAddr} gw=${i.defaultGateway ?? ''}`).join('\n')} label="Copy" />}>
        {interfaces.length === 0 ? (
          <EmptyState icon={Network} title="No interfaces reported" detail="The monitoring service did not report any network interfaces." />
        ) : (
          <div className="flex flex-col gap-2">
            {interfaces.map((i) => (
              <div key={i.name} className="rounded-[var(--radius)] border border-border bg-surface px-2.5 py-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="flex items-center gap-1.5 font-technical text-xs text-foreground">
                    {i.name}
                    {i.isDefault ? <Badge variant="default">default route</Badge> : null}
                    {i.loopback ? <Badge variant="secondary">loopback</Badge> : null}
                    {i.isVPN ? <Badge variant="info">vpn</Badge> : null}
                  </span>
                  <Badge variant={i.up ? 'success' : 'secondary'}>{i.up ? 'up' : 'down'}</Badge>
                </div>
                <div className="mt-1.5 grid gap-0.5 text-[11px]">
                  <div className="flex justify-between gap-2"><span className="text-subtle">IPv4</span><span className="truncate text-right font-technical">{i.ipv4.length > 0 ? i.ipv4.join(', ') : '—'}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-subtle">Subnet</span><span className="truncate text-right font-technical">{i.subnet || '—'}{i.mask ? ` · ${i.mask}` : ''}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-subtle">IPv6</span><span className="truncate text-right font-technical">{i.ipv6.length > 0 ? i.ipv6.join(', ') : '—'}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-subtle">MAC</span><span className="font-technical">{i.hardwareAddr || '—'}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-subtle">Gateway</span><span className="font-technical">{i.defaultGateway || '—'}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-subtle">DNS</span><span className="truncate text-right font-technical">{(i.dns ?? []).length > 0 ? (i.dns ?? []).join(', ') : '—'}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-subtle">Type</span><span>{i.isWireless ? 'Wireless' : i.loopback ? 'Loopback' : 'Wired'}{i.ssid ? <span className="font-technical"> · {i.ssid}</span> : null}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-subtle">MTU / speed</span><span className="font-technical">{i.mtu || '—'} / {i.speedMbps ? `${i.speedMbps} Mbps` : '—'}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-subtle">Traffic now</span><span className="font-technical">↓ {formatBps(i.rxBps)} · ↑ {formatBps(i.txBps)}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-subtle">Counters</span><span className="font-technical">↓ {formatBytes(i.rxBytes)} · ↑ {formatBytes(i.txBytes)}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-subtle">Flags</span><span className="truncate text-right font-technical text-[10px] text-subtle">{humanize(i.flags.join(' ')) || '—'}</span></div>
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="mt-2 text-[10px] leading-snug text-subtle">Counters come from OS interface statistics and reset on interface down or OS reboot. <SourceBadge source="os" /></p>
      </Panel>
    </div>
  );
}
