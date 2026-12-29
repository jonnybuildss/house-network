/**
 * Demo mode backend. Everything in this file is synthetic and lives only in
 * memory in the browser. It never reads or writes real measurements, and the
 * UI labels demo mode persistently.
 */

import type {
  ActivityLog,
  Alert,
  BackupFile,
  BluetoothDevice,
  BluetoothScanResult,
  Bootstrap,
  Capability,
  ChannelStat,
  ChecksResult,
  Connection,
  Counts,
  Device,
  DiagnosticResult,
  DNSResult,
  FirewallState,
  HealthPoint,
  HealthSnapshot,
  InterfaceInfo,
  LiveTick,
  MapLayout,
  MonitoringState,
  NetworkProfile,
  Overview,
  PingStats,
  ReportPayload,
  RouterAdapterInfo,
  RouterIntegration,
  SecurityFinding,
  Settings,
  SpeedTestResult,
  StorageInfo,
  SystemInfo,
  TrafficDashboard,
  TrafficPoint,
  TrafficSummary,
  TracerouteResult,
  WifiAnalysisPayload,
  WifiNetwork,
  WifiScanResult,
} from './types';
import type { SseState } from './api';

// ---------- deterministic pseudo random ----------

function hash(n: number): number {
  let x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  x -= Math.floor(x);
  return x;
}

function rand(seed: number, min: number, max: number): number {
  return min + hash(seed) * (max - min);
}

function round(v: number, d = 2): number {
  const p = 10 ** d;
  return Math.round(v * p) / p;
}

const DAY = 86400_000;

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function nowIso(): string {
  return iso(Date.now());
}

function agoIso(sec: number): string {
  return iso(Date.now() - sec * 1000);
}

// ---------- defaults ----------

function defaultAlertRules(): Settings['alertRules'] {
  return {
    new_device: { enabled: true, severity: 'info', threshold: 0, cooldownSec: 60 },
    unknown_device: { enabled: true, severity: 'medium', threshold: 0, cooldownSec: 300 },
    trusted_device_offline: { enabled: true, severity: 'low', threshold: 0, cooldownSec: 300 },
    trusted_device_online: { enabled: true, severity: 'info', threshold: 0, cooldownSec: 300 },
    internet_lost: { enabled: true, severity: 'high', threshold: 0, cooldownSec: 60 },
    internet_restored: { enabled: true, severity: 'info', threshold: 0, cooldownSec: 60 },
    gateway_unreachable: { enabled: true, severity: 'high', threshold: 0, cooldownSec: 120 },
    high_latency: { enabled: true, severity: 'low', threshold: 150, cooldownSec: 120, unit: 'ms' },
    packet_loss: { enabled: true, severity: 'medium', threshold: 5, cooldownSec: 120, unit: '%' },
    bandwidth_high: { enabled: false, severity: 'medium', threshold: 100, cooldownSec: 300, unit: 'Mbps' },
    data_usage_high: { enabled: false, severity: 'medium', threshold: 50, cooldownSec: 3600, unit: 'GB' },
    weak_wifi_signal: { enabled: true, severity: 'low', threshold: -75, cooldownSec: 600, unit: 'dBm' },
    wifi_weak_security: { enabled: true, severity: 'high', threshold: 0, cooldownSec: 3600 },
    router_unreachable: { enabled: true, severity: 'high', threshold: 0, cooldownSec: 300 },
    bluetooth_device: { enabled: false, severity: 'info', threshold: 0, cooldownSec: 300 },
    monitoring_error: { enabled: true, severity: 'medium', threshold: 0, cooldownSec: 300 },
  };
}

function demoSettings(): Settings {
  return {
    onboardingComplete: true,
    monitoredInterfaces: ['en0', 'eth0'],
    authorizedSubnets: ['192.168.1.0/24', '10.0.20.0/24'],
    activeNetworkId: 'net_demo1',
    appName: 'House Network',
    language: 'en',
    timeFormat: '24h',
    dateFormat: 'iso',
    timezone: 'local',
    speedUnits: 'bits',
    startupPage: '/',
    theme: 'dark',
    accent: 'green',
    density: 'default',
    fontSize: 'md',
    reducedMotion: false,
    sidebarCollapsed: false,
    chartStyle: 'area',
    discoveryIntervalSec: 60,
    trafficSampleIntervalSec: 2,
    wifiIntervalSec: 30,
    bluetoothAutoScan: false,
    bluetoothIntervalSec: 60,
    bluetoothScanDurationSec: 15,
    activeScanEnabled: true,
    activeScanIntervalSec: 300,
    connectionResolveDns: true,
    backgroundMonitoring: true,
    minimizeToTray: true,
    launchAtStartup: false,
    monitoringIntensity: 'normal',
    desktopNotifications: true,
    inAppNotifications: true,
    alertRules: defaultAlertRules(),
    quietHoursEnabled: false,
    quietHoursStart: '22:00',
    quietHoursEnd: '07:00',
    internetChecksEnabled: true,
    allowExternalRequests: false,
    metadataCollection: true,
    logRetentionDays: 30,
    retention: { rawHours: 24, minuteDays: 7, hourDays: 90, dayDays: 365, logDays: 30, wifiHours: 24, bluetoothDays: 7, diagDays: 90 },
  };
}

// ---------- synthetic traffic ----------

/** Synthetic throughput (bits per second) at a point in time. Always > 0. */
function trafficAt(ms: number): { rx: number; tx: number } {
  const t = ms / 1000;
  const day = (ms % DAY) / DAY;
  const evening = 0.7 + 0.5 * Math.sin(day * Math.PI * 2 - 1.6);
  const wave = 0.75 + 0.25 * Math.sin(t / 37) + 0.12 * Math.sin(t / 11.3);
  const burst = hash(Math.floor(t / 9)) > 0.88 ? 1.7 : 1;
  const rx = Math.max(180_000, 38_000_000 * evening * wave * burst * (0.9 + hash(t) * 0.2));
  const tx = Math.max(40_000, 7_500_000 * evening * (0.8 + 0.25 * Math.sin(t / 23)) * (0.85 + hash(t + 7) * 0.3));
  return { rx: Math.round(rx), tx: Math.round(tx) };
}

const RANGE_SECONDS: Record<string, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '24h': 86400,
  '7d': 7 * 86400,
  '30d': 30 * 86400,
};

function rangePoints(range: string, maxPoints = 72): TrafficPoint[] {
  const sec = RANGE_SECONDS[range] ?? 900;
  const step = Math.max(2, Math.ceil(sec / maxPoints));
  const end = Date.now();
  const start = end - sec * 1000;
  const pts: TrafficPoint[] = [];
  for (let t = start; t <= end; t += step * 1000) {
    const v = trafficAt(t);
    pts.push({ ts: iso(t), rxBps: round(v.rx * 0.9), txBps: round(v.tx * 0.9), rxBytes: Math.round((v.rx * 0.9 * step) / 8), txBytes: Math.round((v.tx * 0.9 * step) / 8) });
  }
  const last = pts[pts.length - 1];
  if (last) {
    const cur = trafficAt(Date.now());
    last.rxBps = cur.rx;
    last.txBps = cur.tx;
  }
  return pts;
}

function summarize(points: TrafficPoint[], range: string): TrafficSummary {
  const n = Math.max(1, points.length);
  let rx = 0;
  let tx = 0;
  let prx = 0;
  let ptx = 0;
  let brx = 0;
  let btx = 0;
  for (const p of points) {
    rx += p.rxBps;
    tx += p.txBps;
    prx = Math.max(prx, p.rxBps);
    ptx = Math.max(ptx, p.txBps);
    brx += p.rxBytes ?? 0;
    btx += p.txBytes ?? 0;
  }
  const last = points[points.length - 1];
  return {
    available: true,
    range,
    resolution: RANGE_SECONDS[range] && RANGE_SECONDS[range]! > 86400 ? 'day' : RANGE_SECONDS[range] && RANGE_SECONDS[range]! > 3600 ? 'hour' : 'raw',
    currentRxBps: last?.rxBps ?? 0,
    currentTxBps: last?.txBps ?? 0,
    avgRxBps: round(rx / n),
    avgTxBps: round(tx / n),
    peakRxBps: prx,
    peakTxBps: ptx,
    totalRxBytes: brx,
    totalTxBytes: btx,
    rxPackets: Math.round(brx / 830),
    txPackets: Math.round(btx / 610),
    packetsPerSec: round((brx + btx) / 720000 / Math.max(1, RANGE_SECONDS[range] ?? 900)),
    activeConnections: 18,
    samples: points.length,
    source: 'demo',
    interface: '',
    lastSampleAt: nowIso(),
  };
}

function makeSeries(range: string, points: TrafficPoint[]) {
  return { range, resolution: 'raw', points, source: 'demo' };
}

// ---------- demo data factory ----------

function makeInterfaces(): InterfaceInfo[] {
  const cur = trafficAt(Date.now());
  return [
    {
      name: 'en0',
      hardwareAddr: 'A4:83:E7:2C:10:5B',
      mtu: 1500,
      flags: ['up', 'broadcast', 'running', 'multicast'],
      up: true,
      loopback: false,
      ipv4: ['192.168.1.42'],
      ipv6: ['fe80::1c2:44ff:fe10:5b'],
      isWireless: true,
      isDefault: true,
      defaultGateway: '192.168.1.1',
      ssid: 'Casa Nova 5G',
      subnet: '192.168.1.0/24',
      mask: '255.255.255.0',
      dns: ['192.168.1.1', '1.1.1.1'],
      rxBytes: 8_412_669_120,
      txBytes: 1_208_331_776,
      rxBps: cur.rx,
      txBps: cur.tx,
      speedMbps: 1200,
      isVPN: false,
      source: 'demo',
    },
    {
      name: 'eth0',
      hardwareAddr: 'A4:83:E7:2C:10:5C',
      mtu: 1500,
      flags: ['up', 'broadcast', 'running', 'multicast'],
      up: true,
      loopback: false,
      ipv4: ['10.0.20.2'],
      ipv6: [],
      isWireless: false,
      isDefault: false,
      defaultGateway: '10.0.20.1',
      subnet: '10.0.20.0/24',
      mask: '255.255.255.0',
      dns: ['192.168.1.1', '1.1.1.1'],
      rxBytes: 1_204_112_000,
      txBytes: 188_220_100,
      rxBps: Math.round(cur.rx * 0.08),
      txBps: Math.round(cur.tx * 0.05),
      speedMbps: 1000,
      isVPN: false,
      source: 'demo',
    },
    { name: 'lo0', hardwareAddr: '', mtu: 16384, flags: ['up', 'loopback', 'running'], up: true, loopback: true, ipv4: ['127.0.0.1'], ipv6: ['::1'], isWireless: false, isDefault: false, dns: [], rxBytes: 0, txBytes: 0, rxBps: 0, txBps: 0, isVPN: false, source: 'demo' },
  ];
}

function makeNetworks(): NetworkProfile[] {
  const t = nowIso();
  return [
    {
      id: 'net_demo1', name: 'Casa Nova 5G', kind: 'primary', ssid: 'Casa Nova 5G', bssid: '9C:A2:F4:11:87:20', gateway: '192.168.1.1', subnet: '192.168.1.0/24', subnetMask: '255.255.255.0', cidr: '192.168.1.0/24',
      dns: ['192.168.1.1', '1.1.1.1'], interface: 'en0', connectionType: 'wifi', security: 'WPA3-Personal', signal: -52, icon: 'wifi', color: '#00E6A0', monitored: true, authorizedSubnets: ['192.168.1.0/24'], routerId: 'rtr_demo', isActive: true, detected: true, connected: true, deviceCount: 10, lastMonitoredAt: t, createdAt: agoIso(86_400 * 14), updatedAt: t,
    },
    {
      id: 'net_demo2', name: 'Casa Nova Guest', kind: 'guest', ssid: 'Casa Nova Guest', bssid: '9C:A2:F4:11:87:21', gateway: '10.0.20.1', subnet: '10.0.20.0/24', subnetMask: '255.255.255.0', cidr: '10.0.20.0/24',
      dns: ['192.168.1.1', '1.1.1.1'], interface: 'eth0', connectionType: 'ethernet', security: 'WPA2-Personal', signal: null, icon: 'shield', color: '#22B9ED', monitored: true, authorizedSubnets: ['10.0.20.0/24'], routerId: '', isActive: false, detected: true, connected: true, deviceCount: 2, lastMonitoredAt: t, createdAt: agoIso(86_400 * 14), updatedAt: t,
    },
  ];
}

function makeDevices(): Device[] {
  const cur = trafficAt(Date.now());
  const base = nowIso();
  const mk = (d: Partial<Device> & { id: string; name: string }): Device => ({
    id: d.id ? d.id : '',
    name: d.name,
    displayName: d.displayName ?? '',
    hostname: d.hostname ?? d.name,
    category: d.category ?? 'unknown',
    manufacturer: d.manufacturer ?? '',
    model: d.model ?? '',
    os: d.os ?? '',
    ipv4: d.ipv4 ?? '',
    ipv6: d.ipv6 ?? '',
    mac: d.mac ?? '',
    networkId: d.networkId ?? 'net_demo1',
    subnet: d.subnet ?? '192.168.1.0/24',
    vlan: d.vlan ?? '',
    connectionType: d.connectionType ?? 'wifi',
    accessPoint: d.accessPoint ?? 'Casa Nova 5G',
    signal: d.signal ?? null,
    online: d.online ?? true,
    trusted: d.trusted ?? false,
    favorite: d.favorite ?? false,
    notes: d.notes ?? '',
    tags: d.tags ?? [],
    customIcon: d.customIcon ?? '',
    source: d.source ?? 'router',
    confidence: d.confidence ?? 'verified',
    openServices: d.openServices ?? [],
    downloadBps: d.downloadBps ?? null,
    uploadBps: d.uploadBps ?? null,
    totalRxBytes: d.totalRxBytes ?? 0,
    totalTxBytes: d.totalTxBytes ?? 0,
    activeConnections: d.activeConnections ?? null,
    firstSeen: d.firstSeen ?? agoIso(86400 * 9),
    lastSeen: d.lastSeen ?? base,
    connectedSince: d.connectedSince ?? agoIso(3600 * 5),
    lastIpChange: d.lastIpChange ?? '',
    randomizedMac: d.randomizedMac ?? false,
    isLocalHost: d.isLocalHost ?? false,
    routerId: d.routerId ?? 'rtr_demo',
    updatedAt: base,
  });

  return [
    mk({ id: 'local-host', name: 'jonny-macbook', displayName: 'Workstation', category: 'computer', manufacturer: 'Apple', model: 'MacBook Air M3', os: 'macOS 15.2', ipv4: '192.168.1.42', mac: 'A4:83:E7:2C:10:5B', signal: -52, trusted: true, favorite: true, source: 'local_host', confidence: 'verified', isLocalHost: true, connectionType: 'wifi', networkId: 'net_demo1', downloadBps: cur.rx, uploadBps: cur.tx, totalRxBytes: 8_412_669_120, totalTxBytes: 1_208_331_776, activeConnections: 14, openServices: [{ port: 22, protocol: 'tcp', service: 'SSH' }], tags: ['work'] }),
    mk({ id: 'dev-router', name: 'OpenWrt Router', category: 'router', manufacturer: 'GL.iNet', model: 'Flint 2 (GL-MT6000)', ipv4: '192.168.1.1', mac: '94:83:C4:AA:12:01', connectionType: 'ethernet', trusted: true, source: 'router', confidence: 'verified', downloadBps: round(cur.rx * 0.1), uploadBps: round(cur.tx * 0.1), totalRxBytes: 2_204_112_000, totalTxBytes: 412_000_000, openServices: [{ port: 80, protocol: 'tcp', service: 'HTTP' }, { port: 443, protocol: 'tcp', service: 'HTTPS' }], favorite: true, hostname: 'openwrt.lan', accessPoint: '' }),
    mk({ id: 'dev-nas', name: 'Home NAS', category: 'server', manufacturer: 'Synology', model: 'DS923+', os: 'DSM 7.2', ipv4: '192.168.1.10', mac: '00:11:32:8F:44:A1', connectionType: 'ethernet', accessPoint: '', hostname: 'nas.lan', trusted: true, source: 'router', downloadBps: round(cur.rx * 0.14), uploadBps: round(cur.tx * 0.22), totalRxBytes: 940_000_000_000, totalTxBytes: 210_000_000_000, openServices: [{ port: 445, protocol: 'tcp', service: 'SMB' }, { port: 5000, protocol: 'tcp', service: 'HTTP' }], tags: ['storage', 'backup'] }),
    mk({ id: 'dev-tv', name: 'Living Room TV', category: 'tv', manufacturer: 'LG', model: 'OLED C3', ipv4: '192.168.1.24', mac: 'AC:2B:6E:71:0D:92', hostname: 'LGwebOSTV', trusted: true, downloadBps: round(cur.rx * 0.55), uploadBps: round(cur.tx * 0.12), totalRxBytes: 1_840_000_000_000, totalTxBytes: 12_000_000_000, openServices: [{ port: 3000, protocol: 'tcp', service: 'HTTP' }] }),
    mk({ id: 'dev-phone1', name: 'Pixel 9', category: 'phone', manufacturer: 'Google', model: 'Pixel 9 Pro', os: 'Android 16', ipv4: '192.168.1.31', mac: 'D2:9A:41:7B:22:EE', hostname: 'pixel-9', trusted: true, signal: -58, randomizedMac: true, downloadBps: round(cur.rx * 0.06), uploadBps: round(cur.tx * 0.14), totalRxBytes: 48_000_000_000, totalTxBytes: 9_200_000_000 }),
    mk({ id: 'dev-phone2', name: "Maya's iPhone", category: 'phone', manufacturer: 'Apple', model: 'iPhone 15', os: 'iOS 19', ipv4: '192.168.1.33', mac: 'F2:0C:8B:1D:66:20', hostname: 'iPhone', trusted: true, signal: -64, randomizedMac: true, downloadBps: round(cur.rx * 0.04), uploadBps: round(cur.tx * 0.09), totalRxBytes: 31_000_000_000, totalTxBytes: 6_100_000_000 }),
    mk({ id: 'dev-console', name: 'PlayStation 5', category: 'console', manufacturer: 'Sony', model: 'CFI-1216A', ipv4: '192.168.1.51', mac: '70:20:84:1E:99:6C', hostname: 'PS5-7F2A', trusted: true, downloadBps: round(cur.rx * 0.05), uploadBps: round(cur.tx * 0.03), totalRxBytes: 320_000_000_000, totalTxBytes: 4_900_000_000, online: false, lastSeen: agoIso(7200), connectedSince: '' }),
    mk({ id: 'dev-printer', name: 'Office Printer', category: 'printer', manufacturer: 'Brother', model: 'HL-L3270CDW', ipv4: '192.168.1.60', mac: '3C:2A:F4:08:B1:4D', hostname: 'BRW3C2AF408B14D', trusted: true, connectionType: 'ethernet', accessPoint: '', downloadBps: round(cur.rx * 0.001), uploadBps: round(cur.tx * 0.001), totalRxBytes: 190_000_000, totalTxBytes: 44_000_000, openServices: [{ port: 9100, protocol: 'tcp', service: 'RAW Print' }, { port: 515, protocol: 'tcp', service: 'LPD' }] }),
    mk({ id: 'dev-cam', name: 'Front Door Cam', category: 'camera', manufacturer: 'Reolink', model: 'RLC-820A', ipv4: '192.168.1.71', mac: 'EC:71:DB:5A:39:F0', hostname: 'IPC', trusted: true, signal: -71, downloadBps: round(cur.rx * 0.012), uploadBps: round(cur.tx * 0.2), totalRxBytes: 4_100_000_000, totalTxBytes: 62_000_000_000, openServices: [{ port: 554, protocol: 'tcp', service: 'RTSP' }, { port: 80, protocol: 'tcp', service: 'HTTP' }] }),
    mk({ id: 'dev-unknown1', name: 'Unknown device (192.168.1.88)', category: 'unknown', manufacturer: 'Espressif', model: '', ipv4: '192.168.1.88', mac: '24:6F:28:3F:2A:11', hostname: '', trusted: false, signal: -74, downloadBps: round(cur.rx * 0.002), uploadBps: round(cur.tx * 0.006), totalRxBytes: 18_000_000, totalTxBytes: 6_000_000, firstSeen: agoIso(5400), connectedSince: agoIso(5400), notes: '' }),
    mk({ id: 'dev-guest', name: 'Guest Laptop', category: 'computer', manufacturer: 'Lenovo', model: 'ThinkPad X1', ipv4: '10.0.20.14', mac: '54:E1:AD:22:0B:73', hostname: 'thinkpad', trusted: true, connectionType: 'ethernet', accessPoint: '', networkId: 'net_demo2', subnet: '10.0.20.0/24', routerId: '', source: 'scan', downloadBps: round(cur.rx * 0.02), uploadBps: round(cur.tx * 0.02), totalRxBytes: 2_100_000_000, totalTxBytes: 310_000_000 }),
    mk({ id: 'dev-iot', name: 'Garage Door Opener', category: 'iot', manufacturer: 'Shelly', model: 'Shelly 1', ipv4: '192.168.1.92', mac: 'C4:5B:BE:11:9A:02', hostname: 'shelly1-9A02', trusted: true, signal: -79, downloadBps: round(cur.rx * 0.0004), uploadBps: round(cur.tx * 0.002), totalRxBytes: 3_000_000, totalTxBytes: 1_400_000 }),
  ];
}

function makeConnections(): Connection[] {
  const defs: Array<[string, number, string, number, string, string, string, string, string, number]> = [
    ['192.168.1.42', 51234, '142.250.72.14', 443, 'tcp', 'HTTPS', 'ESTABLISHED', 'Google', 'Google Chrome', 0.2],
    ['192.168.1.42', 51240, '104.18.32.7', 443, 'tcp', 'HTTPS', 'ESTABLISHED', 'Cloudflare', 'Google Chrome', 0.4],
    ['192.168.1.42', 51251, '162.159.135.42', 443, 'tcp', 'QUIC', 'ESTABLISHED', 'Discord', 'Discord', 0.5],
    ['192.168.1.42', 51255, '52.94.236.248', 443, 'tcp', 'HTTPS', 'ESTABLISHED', 'AWS', 'Code Helper', 0.1],
    ['192.168.1.42', 51260, '140.82.112.4', 443, 'tcp', 'HTTPS', 'ESTABLISHED', 'GitHub', 'git', 0.05],
    ['192.168.1.42', 51266, '192.168.1.1', 53, 'udp', 'DNS', 'ESTABLISHED', '', 'mDNSResponder', 0.01],
    ['192.168.1.42', 51270, '192.168.1.10', 445, 'tcp', 'SMB', 'ESTABLISHED', 'nas.lan', 'Finder', 0.08],
    ['192.168.1.42', 51274, '1.1.1.1', 853, 'tcp', 'DNS-over-TLS', 'ESTABLISHED', 'one.one.one.one', 'cloudflared', 0.02],
    ['192.168.1.42', 51280, '192.168.1.1', 80, 'tcp', 'HTTP', 'ESTABLISHED', 'openwrt.lan', 'LuCI', 0.03],
    ['192.168.1.42', 51284, '17.253.144.10', 443, 'tcp', 'HTTPS', 'ESTABLISHED', 'Apple', 'Spotify', 0.3],
    ['192.168.1.42', 51290, '151.101.1.140', 443, 'tcp', 'HTTPS', 'TIME_WAIT', 'Fastly', 'Safari', 1.1],
    ['192.168.1.42', 51294, '3.5.140.2', 443, 'tcp', 'HTTPS', 'CLOSE_WAIT', 'AWS', 'Slack', 2.4],
    ['192.168.1.42', 51298, '224.0.0.251', 5353, 'udp', 'mDNS', 'ESTABLISHED', '', 'mDNSResponder', 0.01],
    ['192.168.1.42', 0, '192.168.1.255', 67, 'udp', 'DHCP', 'ESTABLISHED', '', '', 0.01],
  ];
  return defs.map((d, i) => {
    const closed = d[5] === 'tcp' && (d[6] === 'TIME_WAIT' || d[6] === 'CLOSE_WAIT');
    return {
      id: `demo-conn-${i + 1}`,
      deviceId: 'local-host',
      deviceName: 'Workstation',
      localIp: d[0],
      localPort: d[1],
      remoteIp: d[2],
      remotePort: d[3],
      protocol: d[4],
      service: d[5],
      state: d[6],
      processName: d[8],
      pid: 4000 + i * 37,
      hostname: d[7],
      interface: 'en0',
      direction: d[4] === 'udp' ? 'local' : 'outbound',
      bytesSent: d[4] === 'udp' ? null : Math.round(rand(i + 1, 4000, 900000)),
      bytesRecv: d[4] === 'udp' ? null : Math.round(rand(i + 2, 20000, 9000000)),
      firstSeen: agoIso(60 + i * 240),
      lastSeen: agoIso(closed ? 30 + i * 10 : 2),
      closedAt: closed ? agoIso(10 + i) : '',
      active: !closed,
    };
  });
}

function makeWifi(): WifiNetwork[] {
  const mk = (ssid: string, bssid: string, dbm: number, channel: number, width: number, band: string, security: string, enc: string, std: string, mfr: string, connected = false, hidden = false): WifiNetwork => ({
    ssid, bssid, signalDbm: dbm, quality: dbm >= -55 ? 'excellent' : dbm >= -65 ? 'good' : dbm >= -75 ? 'fair' : 'weak', channel, widthMhz: width, frequencyMhz: band === '2.4 GHz' ? 2407 + channel * 5 : band === '5 GHz' ? 5000 + channel * 5 : 5950 + channel * 5, band, security, encryption: enc, standard: std, manufacturer: mfr, connected, hidden, lastDetected: nowIso(),
  });
  return [
    mk('Casa Nova 5G', '9C:A2:F4:11:87:20', -52, 44, 80, '5 GHz', 'WPA3-Personal', 'CCMP (AES)', 'Wi-Fi 6 (802.11ax)', 'Netgear', true),
    mk('Casa Nova 2.4', '9C:A2:F4:11:87:1F', -58, 6, 20, '2.4 GHz', 'WPA2/WPA3-Personal', 'CCMP (AES)', 'Wi-Fi 6 (802.11ax)', 'Netgear'),
    mk('Casa Nova Guest', '9C:A2:F4:11:87:21', -61, 36, 40, '5 GHz', 'WPA2-Personal', 'CCMP (AES)', 'Wi-Fi 5 (802.11ac)', 'Netgear'),
    mk('Casa Nova IoT', '9C:A2:F4:11:87:22', -64, 1, 20, '2.4 GHz', 'WPA2-Personal', 'CCMP (AES)', 'Wi-Fi 4 (802.11n)', 'Netgear'),
    mk('NETGEAR-A1B2', 'A0:04:60:11:22:33', -71, 11, 20, '2.4 GHz', 'WPA2-Personal', 'CCMP (AES)', 'Wi-Fi 4 (802.11n)', 'Netgear'),
    mk('xfinitywifi', 'B2:9F:2A:11:44:02', -76, 44, 80, '5 GHz', 'Open', 'None', 'Wi-Fi 5 (802.11ac)', 'CommScope', false, false),
    mk('Fritz!Box 7590 QX', '38:2C:4A:71:8B:10', -79, 100, 80, '5 GHz', 'WPA2-Personal', 'CCMP (AES)', 'Wi-Fi 5 (802.11ac)', 'AVM'),
    mk('Fritz!Box 7590 QX', '38:2C:4A:71:8B:11', -83, 40, 80, '5 GHz', 'WPA2-Personal', 'CCMP (AES)', 'Wi-Fi 5 (802.11ac)', 'AVM'),
    mk('', 'DE:AD:BE:EF:00:01', -81, 149, 80, '5 GHz', 'WPA2-Personal', 'CCMP (AES)', 'Wi-Fi 5 (802.11ac)', 'TP-Link', false, true),
    mk('Casa Nova 6E', '9C:A2:F4:11:87:30', -66, 37, 160, '6 GHz', 'WPA3-Personal', 'GCMP-256', 'Wi-Fi 6E (802.11ax)', 'Netgear'),
  ];
}

function makeBluetooth(): { devices: BluetoothDevice[]; adapters: BluetoothScanResult['adapters'] } {
  const d = (id: string, name: string, address: string, type: string, mfr: string, protocol: string, rssi: number | null, connected: boolean, paired: boolean, trusted: boolean, services: string[], battery: number | null): BluetoothDevice => ({
    id, name, address, type, manufacturer: mfr, protocol, rssi, connected, paired, discoverable: false, trusted, services, battery, firstDetected: agoIso(86400 * 6), lastDetected: nowIso(), source: 'demo',
  });
  return {
    adapters: [{ id: 'hci0', name: 'MacBook Air Bluetooth', address: 'A4:83:E7:2C:10:5F', powered: true, discoverable: false }],
    devices: [
      d('bt-1', 'Sony WH-1000XM5', 'AC:80:0A:22:11:9C', 'headphones', 'Sony', 'Bluetooth Classic + LE', -46, true, true, true, ['A2DP Audio Source', 'AVRCP', 'HFP'], 78),
      d('bt-2', 'Keychron K3 Pro', 'D4:9A:20:7B:33:41', 'keyboard', 'Keychron', 'BLE', -58, true, true, true, ['Human Interface Device'], 64),
      d('bt-3', 'MX Master 3S', 'C8:5B:76:11:AB:07', 'mouse', 'Logitech', 'BLE', -61, true, true, true, ['Human Interface Device'], 45),
      d('bt-4', 'Living Room TV', 'AC:2B:6E:71:0D:93', 'tv', 'LG', 'BLE', -76, false, true, true, ['Media Control'], null),
      d('bt-5', 'Tile Mate', 'E4:AA:12:90:0C:5E', 'tracker', 'Tile', 'BLE', -84, false, false, false, ['Find My Network'], null),
      d('bt-6', 'Unknown BLE Device', '71:22:0B:9C:44:E1', 'unknown', '', 'BLE', -89, false, false, false, [], null),
    ],
  };
}

function makeFindings(): SecurityFinding[] {
  const t = nowIso();
  return [
    { id: 'fnd-demo-1', ruleId: 'unknown_device', title: 'Unknown device on the network', description: 'A device that is not marked as trusted was observed on Casa Nova 5G. It identifies itself with an Espressif chip, which is common in smart-home hardware.', severity: 'medium', confidence: 'high', category: 'device', deviceId: 'dev-unknown1', deviceName: 'Unknown device (192.168.1.88)', networkId: 'net_demo1', affected: '192.168.1.88 (24:6F:28:3F:2A:11)', evidence: { ip: '192.168.1.88', mac: '24:6F:28:3F:2A:11', manufacturer: 'Espressif', source: 'router' }, detectionMethod: 'Router client list compared with trusted device inventory', recommendation: 'If you recognize this device, open it in Devices and mark it as trusted. Otherwise, check your Wi-Fi password and consider blocking it on the router.', status: 'open', confirmed: true, detectedAt: agoIso(5400), updatedAt: t },
    { id: 'fnd-demo-2', ruleId: 'open_telnet', title: 'TELNET service exposed on Front Door Cam', description: 'TCP port 23 was found open on Front Door Cam during an authorized active scan of 192.168.1.0/24.', severity: 'medium', confidence: 'medium', category: 'exposure', deviceId: 'dev-cam', deviceName: 'Front Door Cam', networkId: 'net_demo1', affected: '192.168.1.71:23', evidence: { port: 23, protocol: 'tcp', service: 'Telnet' }, detectionMethod: 'Authorized TCP connect scan of the local subnet', recommendation: 'Disable Telnet in the camera settings if it is not needed. Use HTTPS and RTSP over TLS instead.', status: 'open', confirmed: true, detectedAt: agoIso(7600), updatedAt: t },
    { id: 'fnd-demo-3', ruleId: 'wifi_open_network', title: 'Open Wi-Fi network nearby: xfinitywifi', description: 'A nearby access point advertises no wireless encryption. This is informational only: the access point is not part of your network.', severity: 'low', confidence: 'high', category: 'wireless', deviceId: '', deviceName: '', networkId: 'net_demo1', affected: 'xfinitywifi (B2:9F:2A:11:44:02)', evidence: { ssid: 'xfinitywifi', bssid: 'B2:9F:2A:11:44:02', signalDbm: -76 }, detectionMethod: 'Wi-Fi scan security field', recommendation: 'Do not send sensitive data over open networks. Make sure your own networks use WPA2 or WPA3.', status: 'open', confirmed: false, detectedAt: agoIso(420), updatedAt: t },
    { id: 'fnd-demo-4', ruleId: 'router_default_creds', title: 'Router admin interface uses HTTP on the LAN', description: 'The OpenWrt router admin interface answers on plain HTTP (192.168.1.1:80). Credentials sent from this computer would not be encrypted in transit.', severity: 'low', confidence: 'high', category: 'configuration', deviceId: 'dev-router', deviceName: 'OpenWrt Router', networkId: 'net_demo1', affected: '192.168.1.1:80', evidence: { port: 80, service: 'HTTP' }, detectionMethod: 'Authorized service probe against the default gateway', recommendation: 'Enable HTTPS (uhttpd TLS) in LuCI and use https://192.168.1.1 for administration.', status: 'open', confirmed: true, detectedAt: agoIso(18000), updatedAt: t },
    { id: 'fnd-demo-5', ruleId: 'unknown_device', title: 'Unknown device on the network', description: 'A device that is not marked as trusted was observed on Casa Nova 5G. It was later marked as trusted by the user.', severity: 'medium', confidence: 'high', category: 'device', deviceId: 'dev-guest', deviceName: 'Guest Laptop', networkId: 'net_demo2', affected: '10.0.20.14 (54:E1:AD:22:0B:73)', evidence: { ip: '10.0.20.14', mac: '54:E1:AD:22:0B:73' }, detectionMethod: 'Router client list compared with trusted device inventory', recommendation: 'No action needed: the device is now trusted.', status: 'resolved', confirmed: true, detectedAt: agoIso(86400 * 2), updatedAt: t },
  ];
}

function makeAlerts(): Alert[] {
  return [
    { id: 'alt-demo-1', type: 'new_device', severity: 'info', title: 'New device discovered', message: 'Unknown device (192.168.1.88) joined Casa Nova 5G.', deviceId: 'dev-unknown1', deviceName: 'Unknown device (192.168.1.88)', networkId: 'net_demo1', status: 'active', count: 1, evidence: { ip: '192.168.1.88' }, createdAt: agoIso(5400), updatedAt: agoIso(5400) },
    { id: 'alt-demo-2', type: 'unknown_device', severity: 'medium', title: 'Unknown device connected', message: 'An untrusted device (Espressif) is active on Casa Nova 5G.', deviceId: 'dev-unknown1', deviceName: 'Unknown device (192.168.1.88)', networkId: 'net_demo1', status: 'active', count: 2, evidence: { mac: '24:6F:28:3F:2A:11' }, createdAt: agoIso(5350), updatedAt: agoIso(1800) },
    { id: 'alt-demo-3', type: 'weak_wifi_signal', severity: 'low', title: 'Weak Wi-Fi signal', message: 'Connected signal to Casa Nova 5G dropped to -76 dBm.', deviceId: '', networkId: 'net_demo1', status: 'acknowledged', count: 3, evidence: { signalDbm: -76 }, createdAt: agoIso(10800), updatedAt: agoIso(7200), acknowledgedAt: agoIso(7200) },
    { id: 'alt-demo-4', type: 'trusted_device_offline', severity: 'low', title: 'Trusted device disconnected', message: 'PlayStation 5 went offline 2 hours ago.', deviceId: 'dev-console', deviceName: 'PlayStation 5', networkId: 'net_demo1', status: 'resolved', count: 1, evidence: {}, createdAt: agoIso(7200), updatedAt: agoIso(7000), resolvedAt: agoIso(7000) },
    { id: 'alt-demo-5', type: 'bandwidth_high', severity: 'medium', title: 'Bandwidth threshold exceeded', message: 'Incoming throughput reached 128 Mbps, above the 100 Mbps threshold.', deviceId: '', networkId: 'net_demo1', status: 'resolved', count: 4, evidence: { mbps: 128 }, createdAt: agoIso(8600), updatedAt: agoIso(8400), resolvedAt: agoIso(8400) },
    { id: 'alt-demo-6', type: 'high_latency', severity: 'low', title: 'High latency', message: 'Average latency to 1.1.1.1 was 182 ms for 3 consecutive checks.', deviceId: '', networkId: 'net_demo1', status: 'resolved', count: 2, evidence: { latencyMs: 182 }, createdAt: agoIso(86400), updatedAt: agoIso(86000), resolvedAt: agoIso(86000) },
  ];
}

function makeLogs(): ActivityLog[] {
  const defs: Array<[number, string, string, string, string, string]> = [
    [4, 'system', 'info', 'monitor', 'Monitoring service started', 'version=0.1.0 os=macOS/arm64'],
    [12, 'network', 'info', 'networks', 'Network discovered: Casa Nova Guest', 'interface=eth0 subnet=10.0.20.0/24'],
    [30, 'device', 'info', 'router', 'Device online: Home NAS', 'source=router ip=192.168.1.10'],
    [48, 'wifi', 'info', 'wifi', 'Wi-Fi scan completed', 'networks=10 connected=Casa Nova 5G signal=-52 dBm'],
    [90, 'device', 'info', 'discovery', 'Device online: Living Room TV', 'source=router ip=192.168.1.24'],
    [120, 'security', 'warning', 'security', 'Security finding opened: Open Wi-Fi network nearby: xfinitywifi', 'rule=wifi_open_network'],
    [180, 'alert', 'info', 'alerts', 'Alert created: High latency', 'type=high_latency'],
    [240, 'settings', 'info', 'settings', 'Settings updated', 'fields=wifiIntervalSec'],
    [300, 'device', 'warning', 'router', 'Device offline: PlayStation 5', 'source=router ip=192.168.1.51'],
    [420, 'diagnostics', 'info', 'diagnostics', 'Ping 1.1.1.1: ok', 'received=4/4 avgMs=14.2 lossPct=0.0'],
    [600, 'router', 'info', 'routers', 'Router integration connected: OpenWrt Home Router', 'type=openwrt clients=11 model=GL-MT6000'],
    [900, 'traffic', 'info', 'monitor', 'Traffic sampling started', 'interval=2s interfaces=2'],
    [1400, 'security', 'info', 'security', 'Security finding opened: TELNET service exposed on Front Door Cam', 'rule=open_telnet'],
    [2400, 'network', 'info', 'tools', 'Public IP address looked up', 'Explicit external request to speed.cloudflare.com'],
    [3200, 'diagnostics', 'info', 'diagnostics', 'Internet speed test completed', 'downloadBps=482000000 uploadBps=41800000 latencyMs=14.2 jitterMs=2.1 server=speed.cloudflare.com'],
    [5200, 'device', 'info', 'discovery', 'New device discovered: Unknown device (192.168.1.88)', 'mac=24:6F:28:3F:2A:11 vendor=Espressif'],
    [5300, 'alert', 'info', 'alerts', 'Alert created: New device discovered', 'type=new_device'],
    [5350, 'alert', 'warning', 'alerts', 'Alert created: Unknown device connected', 'type=unknown_device'],
    [20000, 'system', 'info', 'onboarding', 'Onboarding completed', 'interfaces=2 authorizedSubnets=2'],
    [86400, 'system', 'info', 'monitor', 'Monitoring service started', 'version=0.1.0 os=macOS/arm64'],
  ];
  return defs.map((d, i) => ({
    id: 1000 - i,
    ts: agoIso(d[0]),
    category: d[1],
    severity: d[2],
    source: d[3],
    deviceId: '',
    networkId: '',
    message: d[4],
    details: d[5],
  }));
}

function makeSpeedTests(): SpeedTestResult[] {
  return [
    { id: 'spd-demo-1', ts: agoIso(3200), server: 'speed.cloudflare.com', external: true, downloadBps: 482_000_000, uploadBps: 41_800_000, latencyMs: 14.2, jitterMs: 2.1, packetLossPct: 0, status: 'ok' },
    { id: 'spd-demo-2', ts: agoIso(86_400 + 3200), server: 'speed.cloudflare.com', external: true, downloadBps: 461_000_000, uploadBps: 40_100_000, latencyMs: 15.8, jitterMs: 2.6, packetLossPct: 0, status: 'ok' },
    { id: 'spd-demo-3', ts: agoIso(2 * 86_400 + 3200), server: 'speed.cloudflare.com', external: true, downloadBps: 495_000_000, uploadBps: 42_300_000, latencyMs: 13.9, jitterMs: 1.8, packetLossPct: 0.4, status: 'ok' },
  ];
}

function makeCapabilities(): Capability[] {
  return [
    { id: 'interfaces', name: 'Network interfaces', category: 'monitoring', status: 'available', detail: '2 active interfaces detected (demo).', source: 'demo' },
    { id: 'local_traffic', name: 'Local traffic throughput', category: 'traffic', status: 'available', detail: 'Per-interface byte and packet counters are sampled. This measures traffic that passes through this computer.', source: 'demo' },
    { id: 'connections', name: 'Connection metadata', category: 'traffic', status: 'available', detail: 'TCP/UDP connection metadata (addresses, ports, state). Payloads are never captured.', source: 'demo' },
    { id: 'device_discovery', name: 'Device discovery', category: 'discovery', status: 'available', detail: 'ARP, IPv6 neighbor discovery, authorized TCP probes, and reverse DNS on 2 authorized subnets (demo).', source: 'demo' },
    { id: 'packet_capture', name: 'Packet capture (libpcap/Npcap)', category: 'traffic', status: 'unavailable', detail: 'Packet capture is not enabled in this build. House Network uses OS interface counters and connection metadata, which do not need elevated privileges.', source: 'unavailable', setup: 'Planned. Live capture needs libpcap/Npcap and a privileged helper; the UI and API will mark results from it separately.' },
    { id: 'per_device_traffic', name: 'Per-device traffic', category: 'traffic', status: 'router_required', detail: 'Per-device throughput in this demo comes from the synthetic OpenWrt router adapter. Real per-device counts need a router that exposes client counters.', source: 'demo', setup: 'Connect a supported router that exposes per-client counters.' },
    { id: 'router_integration', name: 'Router integrations', category: 'discovery', status: 'available', detail: 'OpenWrt (ubus, read-only) is implemented. UniFi, MikroTik, pfSense, OPNsense, ASUS, and TP-Link adapters are planned.', source: 'demo' },
    { id: 'firewall_management', name: 'Firewall management', category: 'security', status: 'unavailable', detail: 'No installed adapter supports reading or changing firewall rules. Firewall management is disabled instead of simulated.', source: 'unavailable' },
    { id: 'ping', name: 'Ping', category: 'diagnostics', status: 'available', detail: 'ICMP echo tests (synthetic results in demo mode).', source: 'demo' },
    { id: 'traceroute', name: 'Traceroute', category: 'diagnostics', status: 'available', detail: 'Hop discovery (synthetic results in demo mode).', source: 'demo' },
    { id: 'dns_lookup', name: 'DNS lookup', category: 'diagnostics', status: 'available', detail: 'A, AAAA, CNAME, MX, TXT, NS, and PTR queries (synthetic results in demo mode).', source: 'demo' },
    { id: 'speed_test', name: 'Internet speed test', category: 'diagnostics', status: 'available', detail: 'Synthetic speed test in demo mode. In the real app it uses speed.cloudflare.com only when you start it.', source: 'demo' },
    { id: 'iperf3', name: 'Local throughput test (iperf3)', category: 'diagnostics', status: 'available', detail: 'Synthetic iperf3 result in demo mode.', source: 'demo' },
    { id: 'wol', name: 'Wake-on-LAN', category: 'tools', status: 'available', detail: 'Magic packets are sent from this computer to the local broadcast address (simulated in demo mode).', source: 'demo' },
    { id: 'ssdp', name: 'Local service discovery (SSDP)', category: 'tools', status: 'available', detail: 'Sends an SSDP M-SEARCH on the local network (synthetic results in demo mode).', source: 'demo' },
    { id: 'wifi_scan', name: 'Wi-Fi scanning', category: 'wireless', status: 'available', detail: 'Nearby networks are scanned with operating system tools (synthetic results in demo mode).', source: 'demo' },
    { id: 'bluetooth_scan', name: 'Bluetooth discovery', category: 'wireless', status: 'partial', detail: 'Bluetooth devices exposed by the operating system are listed (synthetic results in demo mode).', source: 'demo' },
    { id: 'health_checks', name: 'Internet health checks', category: 'monitoring', status: 'available', detail: 'Every 15 seconds a small ICMP probe checks the gateway and 1.1.1.1 and resolves one.one.one.one (synthetic in demo mode).', source: 'demo' },
  ];
}

function makeRouterAdapterList(): RouterAdapterInfo[] {
  return [
    { type: 'openwrt', name: 'OpenWrt (ubus)', description: 'Read-only access through the ubus JSON-RPC API (rpcd luci-rpc).', status: 'implemented', implemented: true, capabilities: ['clients', 'dhcp_leases', 'interface_stats', 'wireless', 'device_info'], models: 'OpenWrt 23.05+ with luci-rpc', notes: 'Read-only. Uses the router ubus endpoint over HTTP/HTTPS.' },
    { type: 'unifi', name: 'UniFi (Controller API)', description: 'UniFi Network controller API integration.', status: 'planned', implemented: false, capabilities: [], models: '', notes: 'Planned. Not available in this release.' },
    { type: 'mikrotik', name: 'MikroTik (RouterOS API)', description: 'RouterOS REST/API integration.', status: 'planned', implemented: false, capabilities: [], models: '', notes: 'Planned. Not available in this release.' },
    { type: 'pfsense', name: 'pfSense', description: 'pfSense REST/XML-RPC integration.', status: 'planned', implemented: false, capabilities: [], models: '', notes: 'Planned. Not available in this release.' },
    { type: 'opnsense', name: 'OPNsense', description: 'OPNsense API integration.', status: 'planned', implemented: false, capabilities: [], models: '', notes: 'Planned. Not available in this release.' },
    { type: 'asus', name: 'ASUS routers', description: 'ASUSWRT integration.', status: 'planned', implemented: false, capabilities: [], models: '', notes: 'Planned. Not available in this release.' },
    { type: 'tplink', name: 'TP-Link routers', description: 'TP-Link integration.', status: 'planned', implemented: false, capabilities: [], models: '', notes: 'Planned. Not available in this release.' },
  ];
}

// ---------- demo backend ----------

export class DemoBackend {
  private settings: Settings = demoSettings();
  private interfaces: InterfaceInfo[] = makeInterfaces();
  private networks: NetworkProfile[] = makeNetworks();
  private devices: Device[] = makeDevices();
  private connections: Connection[] = makeConnections();
  private wifiNetworks: WifiNetwork[] = makeWifi();
  private wifiAt: string = nowIso();
  private wifiHistory: { ts: string; ssid: string; bssid: string; signalDbm: number }[] = [];
  private bluetooth = makeBluetooth();
  private btScannedAt: string = nowIso();
  private btScanning = false;
  private findings: SecurityFinding[] = makeFindings();
  private alerts: Alert[] = makeAlerts();
  private logs: ActivityLog[] = makeLogs();
  private speedTests: SpeedTestResult[] = makeSpeedTests();
  private diagnostics: DiagnosticResult[] = [];
  private capabilities: Capability[] = makeCapabilities();
  private routerAdapters: RouterAdapterInfo[] = makeRouterAdapterList();
  private routers: RouterIntegration[] = [
    {
      id: 'rtr_demo', name: 'OpenWrt Home Router', type: 'openwrt', address: 'https://192.168.1.1', pollIntervalSec: 30, verifyTls: false, readOnly: true, enabled: true, state: 'connected', lastOkAt: nowIso(), lastError: '', capabilities: ['clients', 'dhcp_leases', 'interface_stats', 'wireless', 'device_info'], info: { model: 'GL.iNet GL-MT6000', firmware: 'OpenWrt 24.10.0', uptimeSec: 604800, cpuUsagePct: 14, memUsedPct: 38 },
      hasCredentials: true, username: 'readonly', createdAt: agoIso(86400 * 12), updatedAt: nowIso(),
    },
  ];
  private layouts: MapLayout[] = [
    { id: 'lay_demo1', name: 'Home (auto layout)', data: { positions: {}, filtered: false }, updatedAt: agoIso(86400 * 3) },
  ];
  private scan: MonitoringState['scan'] = { running: false, kind: '', startedAt: '', finishedAt: '', message: '', scanned: 0, found: 0, total: 0 };
  private paused = false;
  private startedAt = agoIso(3600 * 7);
  private lastTickAt = nowIso();
  private publicIP: { ip: string; isp: string; city: string; country: string; checkedAt: string } | null = null;

  constructor() {
    const cur = trafficAt(Date.now());
    for (let i = 48; i >= 0; i--) {
      this.wifiHistory.push({ ts: agoIso(i * 1800), ssid: 'Casa Nova 5G', bssid: '9C:A2:F4:11:87:20', signalDbm: round(-54 - Math.sin(i / 5) * 4 + (hash(i) - 0.5) * 3, 1) });
    }
    // keep interface counters moving with the synthetic clock
    this.interfaces[0]!.rxBps = cur.rx;
    this.interfaces[0]!.txBps = cur.tx;
  }

  // ----- bootstrap & helpers -----

  private counts(): Counts {
    let online = 0;
    let offline = 0;
    let unknown = 0;
    let trusted = 0;
    for (const d of this.devices) {
      if (d.online) online++;
      else offline++;
      if (d.trusted) trusted++;
      if (!d.trusted && !d.isLocalHost) unknown++;
    }
    const openFindings = this.findings.filter((f) => f.status === 'open');
    return {
      devicesTotal: this.devices.length,
      devicesOnline: online,
      devicesOffline: offline,
      devicesUnknown: unknown,
      devicesTrusted: trusted,
      activeNetworks: this.networks.filter((n) => n.monitored).length,
      activeConnections: this.connections.filter((c) => c.active).length,
      activeAlerts: this.alerts.filter((a) => a.status === 'active' || a.status === 'acknowledged').length,
      openFindings: openFindings.length,
      criticalFindings: openFindings.filter((f) => f.severity === 'high' || f.severity === 'critical').length,
      bluetoothDevices: this.bluetooth.devices.length,
      wifiNetworks: this.wifiNetworks.length,
      monitored: !this.paused,
    };
  }

  private health(): HealthSnapshot {
    const cur = trafficAt(Date.now());
    const latency = round(13 + (cur.rx / 60_000_000) * 5 + (hash(Date.now() / 15000) - 0.5) * 4, 1);
    const loss = hash(Math.floor(Date.now() / 60000)) > 0.85 ? 1.5 : 0;
    const sig = this.wifiHistory[this.wifiHistory.length - 1]?.signalDbm ?? -52;
    return {
      ts: nowIso(), checked: true, internetAvailable: true, gatewayAvailable: true, dnsAvailable: true,
      latencyMs: latency, packetLossPct: loss, jitterMs: round(1.2 + hash(Date.now() / 9000) * 2, 1), wifiSignalDbm: sig, wifiSsid: 'Casa Nova 5G',
      uptimeSec: 604800, outages: 1, checksDisabled: false, source: 'demo',
      items: [
        { label: 'Internet availability', status: 'ok', detail: '1.1.1.1 replied to ICMP echo (demo).' },
        { label: 'Gateway availability', status: 'ok', detail: '192.168.1.1 replied to ICMP echo (demo).' },
        { label: 'DNS resolution', status: 'ok', detail: 'one.one.one.one resolved (demo).' },
        { label: 'Latency', status: latency > 60 ? 'warn' : 'ok', detail: `Average ${latency} ms over the last health checks.` },
        { label: 'Packet loss', status: loss > 2 ? 'warn' : 'ok', detail: `${loss}% loss to 1.1.1.1.` },
        { label: 'Wi-Fi signal', status: sig >= -67 ? 'ok' : 'warn', detail: `${sig} dBm on Casa Nova 5G.` },
        { label: 'Security configuration', status: 'warn', detail: '2 open findings need review (demo).' },
      ],
    };
  }

  private monitoring(): MonitoringState {
    return {
      paused: this.paused, lastTickAt: this.lastTickAt, lastSampleAt: this.paused ? '' : nowIso(), startedAt: this.startedAt, uptimeSec: 3600 * 7, discoveryAt: agoIso(30), wifiAt: this.wifiAt, bluetoothAt: this.btScannedAt, routerAt: agoIso(12), intensity: this.settings.monitoringIntensity, scan: this.scan,
    };
  }

  private bootstrap(): Bootstrap {
    return {
      ts: nowIso(), version: '0.1.0-demo', os: 'Demo', arch: 'demo', hostname: 'demo-workstation', onboardingDone: this.settings.onboardingComplete,
      interfaces: this.interfaces, networks: this.networks, settings: this.settings, capabilities: this.capabilities, counts: this.counts(), monitoring: this.monitoring(), health: this.health(), routerAdapters: this.routerAdapters, isDesktop: false, keyringStatus: 'demo',
    };
  }

  private liveTick(): LiveTick {
    const cur = trafficAt(Date.now());
    const live = [
      { name: 'en0', rxBps: cur.rx, txBps: cur.tx, rxBytes: this.interfaces[0]!.rxBytes, txBytes: this.interfaces[0]!.txBytes, rxPackets: 0, txPackets: 0, up: true, isWireless: true, ssid: 'Casa Nova 5G', ipv4: ['192.168.1.42'], subnet: '192.168.1.0/24', isDefault: true, isMonitored: true, source: 'demo' },
      { name: 'eth0', rxBps: Math.round(cur.rx * 0.05), txBps: Math.round(cur.tx * 0.03), rxBytes: this.interfaces[1]!.rxBytes, txBytes: this.interfaces[1]!.txBytes, rxPackets: 0, txPackets: 0, up: true, isWireless: false, ssid: '', ipv4: ['10.0.20.2'], subnet: '10.0.20.0/24', isDefault: false, isMonitored: true, source: 'demo' },
    ];
    this.lastTickAt = nowIso();
    if (!this.paused) {
      this.interfaces[0]!.rxBytes += Math.round((cur.rx / 8) * 2);
      this.interfaces[0]!.txBytes += Math.round((cur.tx / 8) * 2);
    }
    return {
      ts: nowIso(),
      totals: { ts: nowIso(), rxBps: this.paused ? 0 : cur.rx, txBps: this.paused ? 0 : cur.tx },
      interfaces: live.map((l) => ({ ...l, rxBps: this.paused ? 0 : l.rxBps, txBps: this.paused ? 0 : l.txBps })),
      health: this.health(), monitoring: this.monitoring(), counts: this.counts(),
    };
  }

  /** Start synthetic live ticks. Returns an unsubscribe function. */
  events(onEvent: (type: string, data: unknown) => void, onState: (state: SseState) => void): () => void {
    onState('online');
    onEvent('hello', { ts: nowIso(), version: '0.1.0-demo', subscribers: 1 });
    const timer = setInterval(() => {
      onEvent('tick', this.liveTick());
    }, 2000);
    return () => {
      clearInterval(timer);
      onState('paused');
    };
  }

  private addLog(category: string, severity: string, source: string, message: string, details = '', deviceId = '', networkId = ''): ActivityLog {
    const entry: ActivityLog = { id: (this.logs[0]?.id ?? 1000) + 1, ts: nowIso(), category, severity, source, deviceId, networkId, message, details };
    this.logs.unshift(entry);
    if (this.logs.length > 500) this.logs.length = 500;
    return entry;
  }

  private deviceName(id: string): string {
    return this.devices.find((d) => d.id === id)?.name ?? '';
  }

  private filteredConnections(q: URLSearchParams): Connection[] {
    const active = q.get('active') ?? '1';
    const deviceId = q.get('deviceId') ?? '';
    const protocol = q.get('protocol') ?? '';
    const state = q.get('state') ?? '';
    const search = (q.get('search') ?? '').toLowerCase();
    const limit = Number(q.get('limit') ?? '500') || 500;
    let out = this.connections.filter((c) => {
      if (active === '1' && !c.active) return false;
      if (active === '0' && c.active) return false;
      if (deviceId && c.deviceId !== deviceId) return false;
      if (protocol && c.protocol !== protocol) return false;
      if (state && c.state !== state) return false;
      return true;
    });
    if (search) {
      out = out.filter((c) => [c.remoteIp, c.localIp, c.hostname, c.processName, c.service, c.deviceName, String(c.remotePort), String(c.localPort)].some((v) => v.toLowerCase().includes(search)));
    }
    return out.slice(0, limit);
  }

  private filteredLogs(q: URLSearchParams): ActivityLog[] {
    let out = [...this.logs];
    const cat = q.get('category');
    const sev = q.get('severity');
    const search = (q.get('search') ?? '').toLowerCase();
    if (cat) out = out.filter((l) => l.category === cat);
    if (sev) out = out.filter((l) => l.severity === sev);
    if (search) out = out.filter((l) => `${l.message} ${l.details} ${l.source}`.toLowerCase().includes(search));
    const limit = Number(q.get('limit') ?? '400') || 400;
    return out.slice(0, limit);
  }

  private seriesFor(range: string, iface: string): { points: TrafficPoint[]; summary: TrafficSummary } {
    const points = rangePoints(range).map((p) => (iface === 'eth0' ? { ...p, rxBps: round(p.rxBps * 0.06), txBps: round(p.txBps * 0.04), rxBytes: Math.round((p.rxBytes ?? 0) * 0.06), txBytes: Math.round((p.txBytes ?? 0) * 0.04) } : p));
    return { points, summary: summarize(points, range) };
  }

  private overview(range: string): Overview {
    const { points, summary } = this.seriesFor(range, '');
    const cur = trafficAt(Date.now());
    const counts = this.counts();
    return {
      ts: nowIso(), range, counts,
      totals: { ts: nowIso(), rxBps: cur.rx, txBps: cur.tx },
      traffic: summary,
      series: makeSeries(range, points),
      health: this.health(),
      topConsumers: this.topConsumers(),
      recentActivity: this.logs.slice(0, 8),
      summary: {
        networkId: 'net_demo1', name: 'Casa Nova 5G', ssid: 'Casa Nova 5G', bssid: '9C:A2:F4:11:87:20', gateway: '192.168.1.1', localIp: '192.168.1.42', subnet: '192.168.1.0/24', publicIp: this.publicIP?.ip ?? '', publicIpCheckedAt: this.publicIP?.checkedAt ?? '', isp: this.publicIP?.isp ?? '', connectionType: 'wifi', interface: 'en0', dns: ['192.168.1.1', '1.1.1.1'],
        coverage: 'Demo data. In the real app this computer measures its own traffic, discovers devices on authorized subnets, and can read client lists from a supported router.',
        monitoringSources: ['local_host', 'router (demo)'], monitoredInterfaces: this.settings.monitoredInterfaces,
      },
      monitoring: this.monitoring(), perDeviceAvailable: true,
    };
  }

  private topConsumers() {
    const cur = trafficAt(Date.now());
    const weight: Record<string, [number, number]> = {
      'local-host': [1, 1], 'dev-nas': [0.14, 0.22], 'dev-tv': [0.55, 0.12], 'dev-phone1': [0.06, 0.14], 'dev-phone2': [0.04, 0.09], 'dev-console': [0.05, 0.03], 'dev-printer': [0.001, 0.001], 'dev-cam': [0.012, 0.2], 'dev-unknown1': [0.002, 0.006], 'dev-guest': [0.02, 0.02], 'dev-iot': [0.0004, 0.002], 'dev-router': [0.1, 0.1],
    };
    const entries = this.devices.map((d) => {
      const w = weight[d.id] ?? [0.01, 0.01];
      return { d, dl: Math.round(cur.rx * (w[0] ?? 0.01)), ul: Math.round(cur.tx * (w[1] ?? 0.01)) };
    });
    const total = entries.reduce((s, e) => s + e.dl + e.ul, 0) || 1;
    return entries.map((e) => ({
      deviceId: e.d.id, name: e.d.name, ipv4: e.d.ipv4, category: e.d.category, downloadBps: e.dl, uploadBps: e.ul, totalBytes: e.d.totalRxBytes + e.d.totalTxBytes,
      sharePct: round(((e.dl + e.ul) / total) * 100, 1), source: e.d.isLocalHost ? 'local_host' : 'router', available: true,
    })).sort((a, b) => b.downloadBps + b.uploadBps - (a.downloadBps + a.uploadBps));
  }

  private trafficDashboard(range: string, iface: string): TrafficDashboard {
    const { points, summary } = this.seriesFor(range, iface);
    const active = this.connections.filter((c) => c.active);
    const counts = new Map<string, number>();
    for (const c of active) counts.set(c.service || c.protocol, (counts.get(c.service || c.protocol) ?? 0) + 1);
    const total = active.length || 1;
    const protocols = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([protocol, count]) => ({ protocol, count, sharePct: round((count / total) * 100, 1), basis: 'active connection metadata' }));
    const eth = this.seriesFor(range, 'eth0');
    const totalBytes = summary.totalRxBytes + summary.totalTxBytes || 1;
    return {
      ts: nowIso(), range, resolution: summary.resolution, series: makeSeries(range, points), summary,
      interfaces: [
        { interface: 'en0', rxBytes: summary.totalRxBytes, txBytes: summary.totalTxBytes, avgRxBps: summary.avgRxBps, avgTxBps: summary.avgTxBps, peakRxBps: summary.peakRxBps, peakTxBps: summary.peakTxBps, source: 'demo' },
        { interface: 'eth0', rxBytes: eth.summary.totalRxBytes, txBytes: eth.summary.totalTxBytes, avgRxBps: eth.summary.avgRxBps, avgTxBps: eth.summary.avgTxBps, peakRxBps: eth.summary.peakRxBps, peakTxBps: eth.summary.peakTxBps, source: 'demo' },
      ],
      protocols, topConsumers: this.topConsumers(), perDeviceAvailable: true, paused: this.paused, interface: iface,
      byNetwork: this.networks.map((n) => {
        const isActive = n.isActive;
        const rx = isActive ? summary.totalRxBytes : 0;
        const tx = isActive ? summary.totalTxBytes : 0;
        return { networkId: n.id, name: n.name, connectionType: n.connectionType, rxBytes: rx, txBytes: tx, sharePct: isActive ? 100 : 0, source: isActive ? 'local_host' : 'unavailable', available: isActive && summary.samples > 0, monitored: n.monitored, deviceCount: this.devices.filter((d) => d.networkId === n.id).length };
      }),
      ...(totalBytes ? {} : {}),
    };
  }

  private report(range: string, groupBy: string): ReportPayload {
    const { points, summary } = this.seriesFor(range, '');
    const gb = groupBy === 'day' || (groupBy !== 'hour' && (RANGE_SECONDS[range] ?? 900) > 72 * 3600) ? 'day' : 'hour';
    const buckets = new Map<string, { rx: number; tx: number; count: number; peakRx: number; peakTx: number }>();
    for (const p of points) {
      const d = new Date(p.ts);
      const key = gb === 'day' ? iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())) : iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours()));
      const b = buckets.get(key) ?? { rx: 0, tx: 0, count: 0, peakRx: 0, peakTx: 0 };
      b.rx += p.rxBytes ?? 0;
      b.tx += p.txBytes ?? 0;
      b.count++;
      b.peakRx = Math.max(b.peakRx, p.rxBps);
      b.peakTx = Math.max(b.peakTx, p.txBps);
      buckets.set(key, b);
    }
    const usage = [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([bucket, b]) => ({ bucket, rxBytes: b.rx, txBytes: b.tx, avgRxBps: round(b.rx / Math.max(1, b.count) * 8 / 3600), avgTxBps: round(b.tx / Math.max(1, b.count) * 8 / 3600), peakRxBps: round(b.peakRx), peakTxBps: round(b.peakTx) }));
    const peaks = [...usage].sort((a, b) => b.rxBytes + b.txBytes - (a.rxBytes + a.txBytes)).slice(0, 5);
    const health: HealthPoint[] = [];
    for (let i = 23; i >= 0; i--) {
      const ts = agoIso(i * 3600);
      const lag = 14 + (hash(i * 3.3) - 0.5) * 10 + (i === 14 ? 160 : 0);
      health.push({ ts, latencyMs: round(lag, 1), lossPct: i === 14 ? 6.5 : 0, internetUp: true, gatewayUp: true });
    }
    const findingCounts: Record<string, number> = {};
    for (const f of this.findings) if (f.status === 'open') findingCounts[f.severity] = (findingCounts[f.severity] ?? 0) + 1;
    const alertCounts: Record<string, number> = {};
    for (const a of this.alerts) alertCounts[a.status] = (alertCounts[a.status] ?? 0) + 1;
    return {
      ts: nowIso(), range, groupBy: gb, resolution: gb, from: agoIso((RANGE_SECONDS[range] ?? 900) * (RANGE_SECONDS[range] ? 1 : 1)), to: nowIso(), summary, usage, series: makeSeries(range, points),
      interfaces: [{ interface: 'en0', rxBytes: summary.totalRxBytes, txBytes: summary.totalTxBytes, avgRxBps: summary.avgRxBps, avgTxBps: summary.avgTxBps, peakRxBps: summary.peakRxBps, peakTxBps: summary.peakTxBps, source: 'demo' }],
      topConsumers: this.topConsumers(), peakPeriods: peaks, speedTests: this.speedTests, health, uptimePct: 96.4, outages: 1, findingCounts, findingsTotal: this.findings.length, alertCounts, deviceCount: this.devices.length, perDeviceAvailable: true,
      note: 'Demo report with synthetic measurements. Real reports use measured interface counters stored locally in SQLite.',
    };
  }

  private wifiResult(): WifiScanResult {
    return { scannedAt: this.wifiAt, source: 'demo', status: 'ok', message: 'Synthetic Wi-Fi scan (demo mode).', adapter: 'en0', connectedSsid: 'Casa Nova 5G', networks: this.wifiNetworks };
  }

  private wifiAnalysis(band: string): WifiAnalysisPayload {
    const scan = this.wifiResult();
    const channels = new Map<number, ChannelStat>();
    for (const n of this.wifiNetworks) {
      if (n.band !== band) continue;
      const existing = channels.get(n.channel) ?? { band, channel: n.channel, frequencyMhz: n.frequencyMhz, networks: 0, strongestDbm: null, estimatedUtilizationPct: 0, connected: false };
      existing.networks++;
      const dbm = n.signalDbm ?? -95;
      if (existing.strongestDbm === null || dbm > existing.strongestDbm) existing.strongestDbm = dbm;
      if (n.connected) existing.connected = true;
      existing.estimatedUtilizationPct = Math.min(95, round(existing.estimatedUtilizationPct + Math.max(5, 60 + dbm) * 0.55, 1));
      channels.set(n.channel, existing);
    }
    const chans = [...channels.values()].sort((a, b) => a.channel - b.channel);
    const recs: WifiAnalysisPayload['analysis']['recommendations'] = [];
    if (band === '5 GHz') {
      recs.push({ severity: 'info', title: 'Channel 44 is the least congested 80 MHz channel', detail: 'Two access points share the lower 5 GHz band. Channels 149-161 show fewer overlapping networks in this demo scan.' });
    }
    recs.push({ severity: 'low', title: 'Estimated congestion is not a measurement', detail: 'Utilization is estimated from the number and strength of nearby networks. Only a spectrum analyzer or AP airtime counters can measure real channel utilization.' });
    return { analysis: { band, channels: chans, recommendations: recs, method: 'Estimated from nearby network count and RSSI (demo). This is not measured airtime utilization.' }, history: this.wifiHistory, bands: ['2.4 GHz', '5 GHz', '6 GHz'], scan };
  }

  private btResult(): BluetoothScanResult {
    return { scannedAt: this.btScannedAt, source: 'demo', status: 'partial', message: 'Synthetic Bluetooth inventory (demo mode). Not every device exposes RSSI, battery, or services.', scanning: this.btScanning, adapters: this.bluetooth.adapters, devices: this.bluetooth.devices };
  }

  private storage(): StorageInfo {
    const backups: BackupFile[] = [{ name: 'house-network-demo-backup.db', sizeBytes: 412_672, modTime: agoIso(86_400) }];
    return { dataDir: 'Demo (in-memory)', dbPath: 'Demo (in-memory)', backupDir: 'Demo (in-memory)', dbSizeBytes: 1_204_224, schemaVersion: 1, integrity: 'ok', integrityOk: true, tableCounts: { devices: this.devices.length, networks: this.networks.length, connections: this.connections.length, alerts: this.alerts.length, security_findings: this.findings.length, activity_logs: this.logs.length }, keyringStatus: 'demo', backupFiles: backups };
  }

  private system(): SystemInfo {
    return {
      version: '0.1.0-demo', backendVersion: '0.1.0-demo', os: 'Demo', arch: 'demo', hostname: 'demo-workstation', cpuUsagePct: 6.4, cpuCores: 8, memUsedBytes: 9_400_000_000, memTotalBytes: 17_179_869_184, processMemBytes: 42_000_000, uptimeSec: 3600 * 7, dataDir: 'Demo (in-memory)', dbPath: 'Demo (in-memory)', dbSizeBytes: 1_204_224, dbStatus: 'ok', schemaVersion: 1, elevated: false,
      dependencies: { ping: true, traceroute: true, iperf3: true, bluetoothctl: false, nmcli: false, powershell: false }, permissions: [
        { name: 'Administrator / root privileges', status: 'not_granted', detail: 'Not required for the core features.' },
        { name: 'Local network access', status: 'check_os', detail: 'Demo mode does not access the network.' },
        { name: 'Wi-Fi scanning / Location', status: 'check_os', detail: 'Demo mode uses synthetic Wi-Fi data.' },
        { name: 'Packet capture (libpcap/Npcap)', status: 'not_available', detail: 'Packet capture is not part of this build.' },
      ], capabilities: this.capabilities, interfaces: this.interfaces, keyringStatus: 'demo',
    };
  }

  private firewall(): FirewallState {
    return {
      supported: false, integrationId: '', integrationName: 'OpenWrt Home Router (demo)', vendor: 'OpenWrt', reason: 'Firewall management is not implemented in this release. Rules are never simulated: no firewall adapter exposes read or write support yet.', status: 'unsupported', readOnly: true, rules: [], blockedDevices: [], portForwards: [], events: [], capabilities: [],
    };
  }

  // ----- route dispatch -----

  async handle(path: string, init: RequestInit = {}): Promise<unknown> {
    const method = (init.method ?? 'GET').toUpperCase();
    const url = new URL(path, 'http://demo.local');
    const p = url.pathname.replace(/\/+$/, '');
    const q = url.searchParams;
    let body: Record<string, unknown> = {};
    if (typeof init.body === 'string' && init.body.length > 0) {
      try {
        body = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        body = {};
      }
    }
    const seg = p.split('/').filter(Boolean); // api, v1, ...
    const route = seg.slice(2).join('/');
    const range = q.get('range') ?? '15m';
    const iface = q.get('interface') ?? '';

    // ---- core ----
    if (route === 'bootstrap' && method === 'GET') return this.bootstrap();
    if (route === 'capabilities' && method === 'GET') return { capabilities: this.capabilities };
    if (route === 'interfaces' && method === 'GET') return { interfaces: this.interfaces };
    if (route === 'system' && method === 'GET') return this.system();
    if (route === 'onboarding/complete' && method === 'POST') {
      this.settings.onboardingComplete = true;
      if (Array.isArray(body.monitoredInterfaces)) this.settings.monitoredInterfaces = body.monitoredInterfaces as string[];
      if (Array.isArray(body.authorizedSubnets)) this.settings.authorizedSubnets = body.authorizedSubnets as string[];
      if (body.retention && typeof body.retention === 'object') this.settings.retention = { ...this.settings.retention, ...(body.retention as object) };
      this.addLog('system', 'info', 'onboarding', 'Onboarding completed (demo)', `interfaces=${this.settings.monitoredInterfaces.length} authorizedSubnets=${this.settings.authorizedSubnets.length}`);
      return this.bootstrap();
    }
    if (route === 'monitoring/pause' && method === 'POST') {
      this.paused = true;
      this.addLog('monitor', 'info', 'monitor', 'Monitoring paused by user (demo)');
      return { monitoring: this.monitoring() };
    }
    if (route === 'monitoring/resume' && method === 'POST') {
      this.paused = false;
      this.addLog('monitor', 'info', 'monitor', 'Monitoring resumed by user (demo)');
      return { monitoring: this.monitoring() };
    }
    if (route === 'overview' && method === 'GET') return this.overview(range);
    if (route === 'traffic' && method === 'GET') return this.trafficDashboard(range, iface);

    // ---- networks ----
    if (route === 'networks' && method === 'GET') return { networks: this.networks };
    if (route === 'networks' && method === 'POST') {
      const name = String(body.name ?? '').trim();
      if (!name) throw new Error('network name must be 1-80 characters');
      const id = `net_demo_${Date.now()}`;
      const net: NetworkProfile = {
        id, name, kind: String(body.kind ?? 'primary'), ssid: String(body.ssid ?? ''), bssid: String(body.bssid ?? ''), gateway: String(body.gateway ?? ''), subnet: String(body.subnet ?? ''), subnetMask: '255.255.255.0', cidr: String(body.subnet ?? ''), dns: Array.isArray(body.dns) ? (body.dns as string[]) : [], interface: String(body.interface ?? ''), connectionType: String(body.connectionType ?? 'ethernet'), security: String(body.security ?? ''), signal: null, icon: String(body.icon ?? 'wifi'), color: String(body.color ?? '#00E6A0'), monitored: body.monitored !== false, authorizedSubnets: Array.isArray(body.authorizedSubnets) ? (body.authorizedSubnets as string[]) : [], routerId: String(body.routerId ?? ''), isActive: false, detected: false, connected: false, deviceCount: 0, lastMonitoredAt: '', createdAt: nowIso(), updatedAt: nowIso(),
      };
      this.networks.push(net);
      this.addLog('network', 'info', 'networks', `Network profile created: ${name}`, `id=${id}`);
      return { network: net, networks: this.networks };
    }
    if (route === 'networks/discover' && method === 'POST') {
      this.addLog('network', 'info', 'networks', 'Connected networks refreshed (demo)');
      return { networks: this.networks };
    }
    if (route === 'networks/import' && method === 'POST') {
      const list = Array.isArray(body.networks) ? (body.networks as NetworkProfile[]) : [];
      let imported = 0;
      for (const n of list) {
        if (!n.name || this.networks.some((x) => x.id === n.id)) continue;
        this.networks.push({ ...n, id: n.id || `net_demo_${Date.now()}_${imported}`, isActive: false, connected: false, detected: false, deviceCount: 0, createdAt: nowIso(), updatedAt: nowIso() });
        imported++;
      }
      this.addLog('network', 'info', 'networks', `Imported ${imported} network profile(s) (demo)`);
      return { networks: this.networks, imported };
    }
    if (seg[2] === 'networks' && seg[3] && seg[4] === 'activate' && method === 'POST') {
      const net = this.networks.find((n) => n.id === seg[3]);
      if (!net) throw new Error('network profile not found');
      for (const n of this.networks) n.isActive = n.id === net.id;
      this.settings.activeNetworkId = net.id;
      this.addLog('network', 'info', 'networks', `Active network set to ${net.name}`, '', '', net.id);
      return { networks: this.networks };
    }
    if (seg[2] === 'networks' && seg[3] && seg[4] === undefined) {
      const idx = this.networks.findIndex((n) => n.id === seg[3]);
      if (idx < 0) throw new Error('network profile not found');
      if (method === 'PATCH') {
        const cur = this.networks[idx]!;
        const next: NetworkProfile = { ...cur };
        if (typeof body.name === 'string') next.name = body.name;
        if (typeof body.kind === 'string') next.kind = body.kind;
        if (typeof body.ssid === 'string') next.ssid = body.ssid;
        if (typeof body.gateway === 'string') next.gateway = body.gateway;
        if (typeof body.subnet === 'string') { next.subnet = body.subnet; next.cidr = body.subnet; }
        if (typeof body.interface === 'string') next.interface = body.interface;
        if (typeof body.icon === 'string') next.icon = body.icon;
        if (typeof body.color === 'string') next.color = body.color;
        if (typeof body.monitored === 'boolean') next.monitored = body.monitored;
        if (Array.isArray(body.dns)) next.dns = body.dns as string[];
        if (Array.isArray(body.authorizedSubnets)) next.authorizedSubnets = body.authorizedSubnets as string[];
        next.updatedAt = nowIso();
        this.networks[idx] = next;
        this.addLog('network', 'info', 'networks', `Network profile updated: ${next.name}`, `id=${next.id}`, '', next.id);
        return { network: next, networks: this.networks };
      }
      if (method === 'DELETE') {
        if (this.networks.length <= 1) throw new Error('at least one network profile is required');
        const [removed] = this.networks.splice(idx, 1);
        if (removed?.isActive && this.networks[0]) {
          this.networks[0].isActive = true;
          this.settings.activeNetworkId = this.networks[0].id;
        }
        this.addLog('network', 'info', 'networks', `Network profile removed: ${removed?.name ?? ''}`, '', '', removed?.id ?? '');
        return { ok: true, networks: this.networks };
      }
    }

    // ---- devices ----
    if (route === 'devices' && method === 'GET') return { devices: this.devices, counts: this.counts(), scan: { ...this.scan } };
    if (route === 'devices/scan' && method === 'POST') {
      if (this.scan.running) throw new Error('a scan is already running');
      this.scan = { running: true, kind: 'manual', startedAt: nowIso(), finishedAt: '', message: 'Scanning authorized subnets (demo)', scanned: 0, found: 0, total: 24 };
      this.addLog('scan', 'info', 'discovery', 'Active scan started (demo)', 'subnets=192.168.1.0/24, 10.0.20.0/24');
      setTimeout(() => {
        const alive = this.devices.filter((d) => d.online).length;
        this.scan = { running: false, kind: 'manual', startedAt: this.scan.startedAt, finishedAt: nowIso(), message: `Scan complete: ${alive} devices responded (demo).`, scanned: 24, found: alive, total: 24 };
        this.addLog('scan', 'info', 'discovery', 'Active scan completed (demo)', `scanned=24 found=${alive}`);
      }, 3500);
      return { scan: { ...this.scan } };
    }
    if (route === 'devices/scan/cancel' && method === 'POST') {
      if (this.scan.running) {
        this.scan = { ...this.scan, running: false, finishedAt: nowIso(), message: 'Scan cancelled by user (demo).' };
      }
      return { scan: { ...this.scan } };
    }
    if (seg[2] === 'devices' && seg[3] && seg[4] === 'wake' && method === 'POST') {
      const d = this.devices.find((x) => x.id === seg[3]);
      if (!d) throw new Error('device not found');
      if (!d.mac) throw new Error('this device has no known MAC address; Wake-on-LAN needs a MAC address');
      this.addLog('device', 'info', 'tools', `Wake-on-LAN packet sent to ${d.name} (demo)`, `mac=${d.mac}`, d.id, d.networkId);
      return { ok: true, message: `Wake-on-LAN magic packet sent for ${d.name} (demo).` };
    }
    if (seg[2] === 'devices' && seg[3] && (seg[4] === 'block' || seg[4] === 'unblock') && method === 'POST') {
      throw new Error('Device blocking is not available: no connected router integration supports blocking in this release. Blocking is never simulated and is not done with ARP spoofing.');
    }
    if (seg[2] === 'devices' && seg[3] && seg[4] === undefined) {
      const idx = this.devices.findIndex((d) => d.id === seg[3]);
      if (idx < 0) throw new Error('device not found');
      const d = this.devices[idx]!;
      if (method === 'GET') {
        const history = [];
        for (let i = 23; i >= 0; i--) {
          const w = trafficAt(Date.now() - i * 600_000);
          history.push({ ts: agoIso(i * 600), online: true, downloadBps: d.isLocalHost || d.routerId ? Math.round(w.rx * (d.isLocalHost ? 1 : 0.05)) : null, uploadBps: d.isLocalHost || d.routerId ? Math.round(w.tx * (d.isLocalHost ? 1 : 0.05)) : null, signal: d.signal !== null ? round(d.signal + Math.sin(i / 3) * 3, 1) : null });
        }
        return { device: d, history, connections: this.connections.filter((c) => c.deviceId === d.id), findings: this.findings.filter((f) => f.deviceId === d.id), alerts: this.alerts.filter((a) => a.deviceId === d.id) };
      }
      if (method === 'PATCH') {
        const next: Device = { ...d };
        if (typeof body.displayName === 'string') next.displayName = body.displayName;
        if (typeof body.category === 'string') next.category = body.category;
        if (typeof body.trusted === 'boolean') next.trusted = body.trusted;
        if (typeof body.favorite === 'boolean') next.favorite = body.favorite;
        if (typeof body.notes === 'string') next.notes = body.notes;
        if (Array.isArray(body.tags)) next.tags = body.tags as string[];
        if (typeof body.customIcon === 'string') next.customIcon = body.customIcon;
        if (next.displayName) next.name = next.displayName;
        next.updatedAt = nowIso();
        this.devices[idx] = next;
        if (body.trusted === true) {
          for (const f of this.findings) {
            if (f.deviceId === next.id && f.status === 'open') f.status = 'resolved';
          }
        }
        this.addLog('device', 'info', 'inventory', `Device updated: ${next.name}`, typeof body.trusted === 'boolean' ? `trusted=${body.trusted}` : '', next.id, next.networkId);
        return { device: next };
      }
      if (method === 'DELETE') {
        if (d.isLocalHost) throw new Error('the local computer cannot be removed');
        this.devices.splice(idx, 1);
        this.addLog('device', 'info', 'inventory', `Device removed from inventory: ${d.name}`, '', '', d.networkId);
        return { ok: true };
      }
    }
    if (route === 'connections' && method === 'GET') {
      const connections = this.filteredConnections(q);
      return { connections, activeConnections: this.connections.filter((c) => c.active).length };
    }

    // ---- wifi / bluetooth ----
    if (route === 'wifi' && method === 'GET') {
      return { scan: this.wifiResult(), interfaces: this.interfaces.filter((i) => i.isWireless).map((i) => ({ name: i.name, ssid: i.ssid ?? '', up: i.up, subnet: i.subnet ?? '' })), monitoring: this.monitoring(), capability: this.capabilities.find((c) => c.id === 'wifi_scan') ?? { id: 'wifi_scan', status: 'available' } };
    }
    if (route === 'wifi/scan' && method === 'POST') {
      this.wifiAt = nowIso();
      for (const n of this.wifiNetworks) n.lastDetected = this.wifiAt;
      const sig = round(-53 - hash(Date.now()) * 5, 1);
      this.wifiHistory.push({ ts: this.wifiAt, ssid: 'Casa Nova 5G', bssid: '9C:A2:F4:11:87:20', signalDbm: sig });
      this.addLog('wifi', 'info', 'wifi', 'Wi-Fi scan requested (demo)', `status=ok networks=${this.wifiNetworks.length}`);
      return { scan: this.wifiResult() };
    }
    if (route === 'wifi/analysis' && method === 'GET') return this.wifiAnalysis(q.get('band') || '5 GHz');
    if (route === 'bluetooth' && method === 'GET') return this.btResult();
    if (route === 'bluetooth/scan' && method === 'POST') {
      this.btScanning = true;
      this.btScannedAt = nowIso();
      this.addLog('bluetooth', 'info', 'bluetooth', 'Bluetooth scan started (demo)');
      setTimeout(() => {
        this.btScanning = false;
        this.btScannedAt = nowIso();
        for (const d of this.bluetooth.devices) {
          d.lastDetected = this.btScannedAt;
          if (d.rssi !== null) d.rssi = round(d.rssi + (hash(Date.now()) - 0.5) * 6, 1);
        }
      }, 2500);
      return this.btResult();
    }
    if (seg[2] === 'bluetooth' && seg[3] && seg[4] === 'history' && method === 'GET') {
      const d = this.bluetooth.devices.find((x) => x.id === seg[3]);
      const points = [];
      const base = d?.rssi ?? -70;
      for (let i = 23; i >= 0; i--) points.push({ ts: agoIso(i * 600), rssi: round(base + Math.sin(i / 3) * 4 + (hash(i + 1) - 0.5) * 3, 1) });
      return { deviceId: seg[3], since: agoIso(86400), points };
    }
    if (seg[2] === 'bluetooth' && seg[3] && seg[4] === undefined && method === 'PATCH') {
      const d = this.bluetooth.devices.find((x) => x.id === seg[3]);
      if (!d) throw new Error('Bluetooth device not found');
      if (typeof body.trusted !== 'boolean') throw new Error("body must include a boolean 'trusted' field");
      d.trusted = body.trusted;
      this.addLog('bluetooth', 'info', 'bluetooth', 'Bluetooth device trust updated (demo)', `id=${d.id} trusted=${d.trusted}`);
      return { ok: true };
    }

    // ---- security / alerts / firewall ----
    if (route === 'security/findings' && method === 'GET') {
      const status = q.get('status') ?? '';
      const severity = q.get('severity') ?? '';
      const search = (q.get('search') ?? '').toLowerCase();
      let findings = [...this.findings];
      if (status && status !== 'all') findings = findings.filter((f) => f.status === status);
      if (severity) findings = findings.filter((f) => f.severity === severity);
      if (search) findings = findings.filter((f) => `${f.title} ${f.description} ${f.affected}`.toLowerCase().includes(search));
      const byStatus: Record<string, number> = {};
      const bySeverity: Record<string, number> = {};
      const openBySeverity: Record<string, number> = {};
      for (const f of this.findings) {
        byStatus[f.status] = (byStatus[f.status] ?? 0) + 1;
        bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
        if (f.status === 'open') openBySeverity[f.severity] = (openBySeverity[f.severity] ?? 0) + 1;
      }
      return { findings, total: this.findings.length, byStatus, bySeverity, openBySeverity, openTotal: byStatus.open ?? 0, confirmedOpen: this.findings.filter((f) => f.status === 'open' && f.confirmed).length };
    }
    if (seg[2] === 'security' && seg[3] === 'findings' && seg[4] && method === 'PATCH') {
      const f = this.findings.find((x) => x.id === seg[4]);
      if (!f) throw new Error('finding not found');
      const status = String(body.status ?? '').toLowerCase();
      if (!['open', 'resolved', 'dismissed'].includes(status)) throw new Error('status must be open, resolved, or dismissed');
      f.status = status;
      f.updatedAt = nowIso();
      this.addLog('security', 'info', 'security', `Security finding marked ${status}: ${f.title}`, `rule=${f.ruleId}`, f.deviceId, f.networkId);
      return { finding: f };
    }
    if (route === 'alerts' && method === 'GET') {
      const status = q.get('status') ?? '';
      const severity = q.get('severity') ?? '';
      const type = q.get('type') ?? '';
      const search = (q.get('search') ?? '').toLowerCase();
      let alerts = [...this.alerts];
      if (status && status !== 'all') alerts = alerts.filter((a) => a.status === status);
      if (severity) alerts = alerts.filter((a) => a.severity === severity);
      if (type) alerts = alerts.filter((a) => a.type === type);
      if (search) alerts = alerts.filter((a) => `${a.title} ${a.message}`.toLowerCase().includes(search));
      const counts: Record<string, number> = {};
      for (const a of this.alerts) counts[a.status] = (counts[a.status] ?? 0) + 1;
      return { alerts, counts };
    }
    if (seg[2] === 'alerts' && seg[3] && seg[4] === undefined && method === 'PATCH') {
      const a = this.alerts.find((x) => x.id === seg[3]);
      if (!a) throw new Error('alert not found');
      const status = String(body.status ?? '').toLowerCase();
      if (!['active', 'acknowledged', 'resolved', 'dismissed'].includes(status)) throw new Error('status must be active, acknowledged, resolved, or dismissed');
      a.status = status;
      a.updatedAt = nowIso();
      if (status === 'acknowledged') a.acknowledgedAt = nowIso();
      if (status === 'resolved') a.resolvedAt = nowIso();
      if (status === 'active') { a.acknowledgedAt = ''; a.resolvedAt = ''; }
      this.addLog('alert', 'info', 'alerts', `Alert marked ${status}: ${a.title}`, `type=${a.type}`, a.deviceId, a.networkId);
      return { alert: a };
    }
    if (route === 'firewall' && method === 'GET') return this.firewall();

    // ---- routers ----
    if (route === 'routers' && method === 'GET') return { integrations: this.routers, adapters: this.routerAdapters };
    if (route === 'routers/test' && method === 'POST') {
      const type = String(body.type ?? '');
      const adapter = this.routerAdapters.find((a) => a.type === type);
      if (!adapter || !adapter.implemented) return { ok: false, message: 'This router integration type is not implemented in this release. Only the OpenWrt (ubus) adapter is available.', latencyMs: 0, capabilities: [], info: {} };
      const address = String(body.address ?? '');
      if (!/^https?:\/\//.test(address)) return { ok: false, message: 'Router address must be a full URL such as https://192.168.1.1', latencyMs: 0, capabilities: [], info: {} };
      if (!body.username || !body.password) return { ok: false, message: 'Router username and password are required for the connection test (demo).', latencyMs: 0, capabilities: [], info: {} };
      await new Promise((r) => setTimeout(r, 500));
      return { ok: true, message: 'Connected to the OpenWrt ubus endpoint (demo).', latencyMs: 42, capabilities: ['clients', 'dhcp_leases', 'interface_stats', 'wireless', 'device_info'], info: { model: 'GL.iNet GL-MT6000 (demo)', firmware: 'OpenWrt 24.10.0' } };
    }
    if (route === 'routers' && method === 'POST') {
      const adapter = this.routerAdapters.find((a) => a.type === String(body.type ?? ''));
      if (!adapter || !adapter.implemented) throw new Error('router integration type is not implemented in this release');
      if (!body.username || !body.password) throw new Error('router username and password are required');
      const rec: RouterIntegration = { id: `rtr_demo_${Date.now()}`, name: String(body.name || adapter.name), type: adapter.type, address: String(body.address ?? ''), pollIntervalSec: Number(body.pollIntervalSec ?? 30) || 30, verifyTls: body.verifyTls !== false, readOnly: true, enabled: body.enabled !== false, state: 'pending', lastOkAt: '', lastError: '', capabilities: adapter.capabilities, info: {}, hasCredentials: true, username: String(body.username), createdAt: nowIso(), updatedAt: nowIso() };
      this.routers.push(rec);
      this.addLog('router', 'info', 'routers', `Router integration saved: ${rec.name} (demo)`, `type=${rec.type} address=${rec.address} pollIntervalSec=${rec.pollIntervalSec} readOnly=true`);
      return { integration: rec };
    }
    if (seg[2] === 'routers' && seg[3] && seg[4] === undefined) {
      const idx = this.routers.findIndex((r) => r.id === seg[3]);
      if (idx < 0) throw new Error('router integration not found');
      const rec = this.routers[idx]!;
      if (method === 'PATCH') {
        const next = { ...rec };
        if (typeof body.name === 'string' && body.name.trim()) next.name = body.name.trim();
        if (typeof body.address === 'string' && body.address.trim()) next.address = body.address.trim();
        if (typeof body.username === 'string' && body.username.trim()) next.username = body.username.trim();
        if (typeof body.pollIntervalSec === 'number') next.pollIntervalSec = Math.max(10, Math.min(3600, body.pollIntervalSec));
        if (typeof body.enabled === 'boolean') next.enabled = body.enabled;
        if (typeof body.verifyTls === 'boolean') next.verifyTls = body.verifyTls;
        next.updatedAt = nowIso();
        this.routers[idx] = next;
        this.addLog('router', 'info', 'routers', `Router integration updated: ${next.name} (demo)`, `id=${next.id}`);
        return { integration: next };
      }
      if (method === 'DELETE') {
        this.routers.splice(idx, 1);
        this.addLog('router', 'info', 'routers', `Router integration removed: ${rec.name} (demo)`, '', '', '');
        return { ok: true };
      }
    }
    if (seg[2] === 'routers' && seg[3] && seg[4] === 'test' && method === 'POST') {
      const rec = this.routers.find((r) => r.id === seg[3]);
      if (!rec) throw new Error('router integration not found');
      await new Promise((r) => setTimeout(r, 400));
      rec.state = 'connected';
      rec.lastOkAt = nowIso();
      rec.lastError = '';
      rec.updatedAt = nowIso();
      this.addLog('router', 'info', 'routers', `Router connection test succeeded: ${rec.name} (demo)`, 'latencyMs=38');
      return { integration: rec, result: { ok: true, message: 'Connected to the OpenWrt ubus endpoint (demo).', latencyMs: 38, capabilities: rec.capabilities, info: rec.info } };
    }
    if (seg[2] === 'routers' && seg[3] && seg[4] === 'poll' && method === 'POST') {
      const rec = this.routers.find((r) => r.id === seg[3]);
      if (!rec) throw new Error('router integration not found');
      rec.lastOkAt = nowIso();
      rec.state = 'connected';
      return { integration: rec };
    }

    // ---- diagnostics ----
    if (route === 'diagnostics/ping' && method === 'POST') {
      const target = String(body.target ?? '').trim();
      if (!target) throw new Error('target is required');
      if (!/^[a-zA-Z0-9.:_-]+$/.test(target)) throw new Error('target must be a hostname or IP address');
      const count = Math.max(1, Math.min(20, Number(body.count ?? 4) || 4));
      const base = target === '127.0.0.1' || target === 'localhost' ? 0.08 : target.startsWith('192.168.') ? 2 + hash(Date.now()) * 3 : 12 + hash(Date.now()) * 10;
      const times = Array.from({ length: count }, (_, i) => round(base + (hash(i + Date.now() / 1000) - 0.5) * 4 + (i === 1 ? 9 : 0), 2));
      const avg = times.reduce((s, v) => s + v, 0) / count;
      const res: PingStats = { target, count, sent: count, received: count, lossPct: 0, minMs: Math.min(...times), avgMs: round(avg, 2), maxMs: Math.max(...times), stddevMs: round(Math.max(...times) - Math.min(...times), 2), jitterMs: round(Math.abs(times[count - 1]! - times[0]!) / 2, 2), timesMs: times, status: 'ok', explanation: `All ${count} replies arrived with an average round trip of ${round(avg, 1)} ms (demo).`, durationMs: 1010, source: 'demo' };
      this.diagnostics.unshift({ id: `diag-demo-${Date.now()}`, kind: 'ping', target, ts: nowIso(), status: 'ok', summary: `received=${count}/${count} avgMs=${round(avg, 1)} lossPct=0.0`, durationMs: 1010, data: res });
      this.addLog('diagnostics', 'info', 'diagnostics', `Ping ${target}: ok`, `received=${count}/${count} avgMs=${round(avg, 1)} lossPct=0.0`);
      return res;
    }
    if (route === 'diagnostics/traceroute' && method === 'POST') {
      const target = String(body.target ?? '').trim();
      if (!target) throw new Error('target is required');
      const res: TracerouteResult = {
        target, status: 'ok', explanation: 'The destination answered after 7 hops. Hop 4 did not reply to probes (demo).', durationMs: 4200,
        hops: [
          { hop: 1, ip: '192.168.1.1', hostname: 'openwrt.lan', timesMs: [1.2, 1.1, 1.3], timeout: false },
          { hop: 2, ip: '100.64.0.1', hostname: '', timesMs: [6.8, 7.2, 6.9], timeout: false },
          { hop: 3, ip: '172.16.4.1', hostname: '', timesMs: [9.4, 9.8, 9.5], timeout: false },
          { hop: 4, ip: '', hostname: '', timesMs: [], timeout: true },
          { hop: 5, ip: '80.156.12.1', hostname: 'core1.example-isp.net', timesMs: [11.2, 11.6, 11.4], timeout: false },
          { hop: 6, ip: '162.158.20.1', hostname: 'cloudflare-edge.net', timesMs: [12.8, 13.1, 12.9], timeout: false },
          { hop: 7, ip: target === '1.1.1.1' ? '1.1.1.1' : '93.184.216.34', hostname: target, timesMs: [13.4, 13.6, 13.5], timeout: false },
        ],
      };
      this.diagnostics.unshift({ id: `diag-demo-${Date.now()}`, kind: 'traceroute', target, ts: nowIso(), status: 'ok', summary: 'hops=7 status=ok', durationMs: res.durationMs, data: res });
      this.addLog('diagnostics', 'info', 'diagnostics', `Traceroute ${target}: ok`, 'hops=7 status=ok');
      return res;
    }
    if (route === 'diagnostics/dns' && method === 'POST') {
      const name = String(body.name ?? '').trim();
      if (!name) throw new Error('name is required');
      const type = String(body.type ?? 'A').toUpperCase();
      const records: DNSResult['records'] = [];
      if (type === 'A') records.push({ type: 'A', value: '93.184.216.34', ttl: 300 }, { type: 'A', value: '93.184.216.35', ttl: 300 });
      else if (type === 'AAAA') records.push({ type: 'AAAA', value: '2606:2800:220:1:248:1893:25c8:1946', ttl: 300 });
      else if (type === 'MX') records.push({ type: 'MX', value: 'mail.example.com', priority: 10, ttl: 600 }, { type: 'MX', value: 'mail2.example.com', priority: 20, ttl: 600 });
      else if (type === 'TXT') records.push({ type: 'TXT', value: 'v=spf1 include:_spf.example.com ~all', ttl: 300 });
      else if (type === 'NS') records.push({ type: 'NS', value: 'ns1.example.com', ttl: 3600 }, { type: 'NS', value: 'ns2.example.com', ttl: 3600 });
      else if (type === 'CNAME') records.push({ type: 'CNAME', value: `www.${name.replace(/^www\./, '')}`, ttl: 600 });
      else if (type === 'PTR') records.push({ type: 'PTR', value: 'one.one.one.one', ttl: 600 });
      else records.push({ type: 'A', value: '93.184.216.34', ttl: 300 });
      const res: DNSResult = { name, type, records, durationMs: 14, resolver: '192.168.1.1', status: 'ok', explanation: `${records.length} ${type} record(s) returned by 192.168.1.1 in 14 ms (demo).` };
      this.diagnostics.unshift({ id: `diag-demo-${Date.now()}`, kind: 'dns', target: name, ts: nowIso(), status: 'ok', summary: `type=${type} records=${records.length} status=ok`, durationMs: 14, data: res });
      this.addLog('diagnostics', 'info', 'diagnostics', `DNS lookup ${name} (${type}): ok`, `type=${type} records=${records.length} status=ok`);
      return res;
    }
    if (route === 'diagnostics/speedtest' && method === 'POST') {
      if (body.confirm !== true) throw new Error('speed tests send data to an external service and require confirm=true');
      await new Promise((r) => setTimeout(r, 900));
      const base = 460_000_000 + hash(Date.now()) * 50_000_000;
      const res: SpeedTestResult = { id: `spd-demo-${Date.now()}`, ts: nowIso(), server: 'speed.cloudflare.com', external: true, downloadBps: Math.round(base), uploadBps: Math.round(base * 0.088), latencyMs: round(13 + hash(Date.now() / 7) * 4, 1), jitterMs: round(1.5 + hash(Date.now() / 11) * 1.5, 1), packetLossPct: 0, status: 'ok' };
      this.speedTests.unshift(res);
      if (this.speedTests.length > 30) this.speedTests.length = 30;
      this.addLog('diagnostics', 'info', 'diagnostics', 'Internet speed test completed (demo)', `downloadBps=${res.downloadBps} uploadBps=${res.uploadBps} latencyMs=${res.latencyMs} jitterMs=${res.jitterMs} server=${res.server}`);
      return res;
    }
    if (route === 'diagnostics/speedtests' && method === 'GET') return { speedTests: this.speedTests.slice(0, Number(q.get('limit') ?? '30') || 30) };
    if (route === 'diagnostics/checks' && method === 'POST') {
      await new Promise((r) => setTimeout(r, 500));
      const h = this.health();
      const res: ChecksResult = {
        ts: nowIso(), items: [
          { id: 'gateway', name: 'Gateway availability', status: 'ok', detail: 'Gateway 192.168.1.1 replied.', explanation: 'The router that connects this network to the internet answers.', latencyMs: 1.2, source: 'demo', target: '192.168.1.1' },
          { id: 'internet', name: 'Internet availability', status: 'ok', detail: '1.1.1.1 replied.', explanation: 'A public address answered an ICMP echo.', latencyMs: 13.4, source: 'demo', target: '1.1.1.1' },
          { id: 'dns', name: 'DNS availability', status: 'ok', detail: 'one.one.one.one resolved in 3 ms.', explanation: 'The configured DNS server answered a lookup.', latencyMs: 3, source: 'demo', target: 'one.one.one.one' },
          { id: 'dns_reverse', name: 'Reverse DNS (PTR)', status: 'ok', detail: '1.1.1.1 resolves to one.one.one.one.', explanation: 'PTR lookups map addresses back to hostnames.', latencyMs: 9, source: 'demo', target: '1.1.1.1' },
          { id: 'ipv6', name: 'IPv6 connectivity', status: 'warn', detail: 'No global IPv6 address on the primary interface.', explanation: 'IPv6 is not required for normal browsing, but some services prefer it.', latencyMs: 0, source: 'demo', target: '' },
          { id: 'interfaces', name: 'Interface status', status: 'ok', detail: '2 active interfaces, 1 loopback.', explanation: 'Interfaces that are up and not loopback.', latencyMs: 0, source: 'demo', target: '' },
          { id: 'loss', name: 'Packet loss (recent)', status: 'ok', detail: `${h.packetLossPct}% loss measured by the last health checks.`, explanation: 'Loss above 5% triggers an alert.', latencyMs: 0, source: 'demo', target: '1.1.1.1' },
          { id: 'routing', name: 'Default route', status: 'ok', detail: 'default via 192.168.1.1 dev en0', explanation: 'The default route decides where internet traffic is sent.', latencyMs: 0, source: 'demo', target: '' },
        ],
      };
      this.diagnostics.unshift({ id: `diag-demo-${Date.now()}`, kind: 'checks', target: 'local', ts: nowIso(), status: 'ok', summary: 'items=8 failures=0', durationMs: 500, data: res });
      this.addLog('diagnostics', 'info', 'diagnostics', 'Network checks completed (demo)', 'items=8 failures=0');
      return res;
    }
    if (route === 'diagnostics/history' && method === 'GET') {
      const kind = q.get('kind') ?? '';
      return { results: this.diagnostics.filter((d) => !kind || d.kind === kind).slice(0, Number(q.get('limit') ?? '30') || 30) };
    }
    if (route === 'diagnostics/iperf' && method === 'GET') return { available: true, binary: 'iperf3 (demo)', message: 'iperf3 is available (demo). Start an iperf3 server on the other authorized device, then run the test.' };
    if (route === 'diagnostics/iperf' && method === 'POST') {
      const host = String(body.host ?? '').trim();
      if (!host) throw new Error('host is required');
      await new Promise((r) => setTimeout(r, 700));
      const res = { available: true, binary: 'iperf3 (demo)', message: 'Synthetic throughput test completed (demo).', host, downloadBps: Math.round(round(840 + hash(Date.now()) * 120, 1) * 1_000_000), uploadBps: Math.round(round(770 + hash(Date.now() / 3) * 90, 1) * 1_000_000), status: 'ok' };
      this.diagnostics.unshift({ id: `diag-demo-${Date.now()}`, kind: 'iperf3', target: host, ts: nowIso(), status: 'ok', summary: res.message, durationMs: 700, data: res });
      this.addLog('diagnostics', 'info', 'diagnostics', `Local throughput test (${host}): ok`, res.message);
      return res;
    }

    // ---- tools ----
    if (route === 'tools/mac' && method === 'POST') {
      const raw = String(body.mac ?? '');
      const hex = raw.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
      const valid = hex.length === 12;
      const mac = valid ? hex.match(/.{2}/g)!.join(':') : '';
      const prefix = mac.slice(0, 8);
      const ouiMap: Record<string, string> = { 'A4:83:E7': 'Apple, Inc.', '9C:A2:F4': 'Netgear', '94:83:C4': 'GL Technologies', '00:11:32': 'Synology', 'AC:2B:6E': 'LG Electronics', '70:20:84': 'Sony Interactive Entertainment', '3C:2A:F4': 'Brother Industries', 'EC:71:DB': 'Reolink', '24:6F:28': 'Espressif Inc.', 'C4:5B:BE': 'Shelly / Allterco Robotics', '54:E1:AD': 'Lenovo', 'D4:9A:20': 'Keychron', 'C8:5B:76': 'Logitech', 'AC:80:0A': 'Sony Corporation' };
      const second = valid ? parseInt(hex.slice(0, 2), 16) : 0;
      return { input: raw, mac, valid, manufacturer: valid ? ouiMap[prefix] ?? '' : '', randomized: valid && (second & 0x02) !== 0 && (second & 0x01) === 0, multicast: valid && (second & 0x01) !== 0 };
    }
    if (route === 'tools/wol' && method === 'POST') {
      const hex = String(body.mac ?? '').replace(/[^0-9a-fA-F]/g, '');
      if (hex.length !== 12) throw new Error('enter a valid MAC address');
      const mac = hex.toUpperCase().match(/.{2}/g)!.join(':');
      this.addLog('network', 'info', 'tools', 'Wake-on-LAN magic packet sent (demo)', `mac=${mac}`);
      return { ok: true, message: `Magic packet sent for ${mac} (demo).` };
    }
    if (route === 'tools/port-check' && method === 'POST') {
      const host = String(body.host ?? '').trim();
      const port = Number(body.port ?? 0);
      if (!host) throw new Error('host is required');
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('port must be between 1 and 65535');
      const device = this.devices.find((d) => d.ipv4 === host);
      const openSvc = device?.openServices.find((s) => s.port === port);
      const res = { host, port, status: openSvc ? 'open' : device ? 'closed' : 'filtered', latencyMs: round(1 + hash(port) * 12, 1), message: openSvc ? `Port ${port} (${openSvc.service}) is open on ${host} (demo).` : `Port ${port} did not accept a TCP connection on ${host} (demo).` };
      this.addLog('network', 'info', 'tools', 'Port availability checked (demo)', `host=${host} port=${port} status=${res.status}`);
      return res;
    }
    if (route === 'tools/ssdp' && method === 'POST') {
      await new Promise((r) => setTimeout(r, 600));
      const devices = [
        { address: '192.168.1.24', server: 'Linux/5.10 UPnP/1.0 WebOS/1.0', location: 'http://192.168.1.24:3000/description.xml', usn: 'uuid:demo-lg-tv', st: 'urn:schemas-upnp-org:device:MediaRenderer:1', name: 'Living Room TV' },
        { address: '192.168.1.1', server: 'OpenWrt uhttpd', location: 'http://192.168.1.1:80/upnp.xml', usn: 'uuid:demo-router', st: 'urn:schemas-upnp-org:device:InternetGatewayDevice:1', name: 'OpenWrt Router' },
        { address: '192.168.1.10', server: 'Synology/DSM', location: 'http://192.168.1.10:5000/ssdp/device-desc.xml', usn: 'uuid:demo-nas', st: 'urn:schemas-upnp-org:device:Basic:1', name: 'Home NAS' },
      ];
      this.addLog('network', 'info', 'tools', 'SSDP discovery completed (demo)', 'responses=3');
      return { devices, durationMs: 600, waitedSec: 3 };
    }
    if (route === 'tools/routing-table' && method === 'GET') {
      return { raw: 'Routing tables\n\nInternet:\nDestination        Gateway            Flags        Netif Expire\ndefault            192.168.1.1        UGScg          en0\n127                127.0.0.1          UCS            lo0\n192.168.1.0/24     link#5             UCS            en0\n10.0.20.0/24       link#6             UCS            eth0\n', exitCode: 0, durationMs: 6, source: 'demo' };
    }
    if (route === 'tools/arp-table' && method === 'GET') {
      const entries = this.devices.filter((d) => d.ipv4 && d.mac).map((d) => ({ ip: d.ipv4, mac: d.mac, interface: d.connectionType === 'wifi' ? 'en0' : 'eth0', state: 'reachable', ipv6: false, source: 'demo' }));
      return { entries, raw: entries.map((e) => `${e.ip} (${e.ip}) at ${e.mac.toLowerCase()} on ${e.interface} ifscope [ethernet]`).join('\n'), source: 'demo' };
    }
    if (route === 'tools/public-ip' && method === 'POST') {
      this.publicIP = { ip: '203.0.113.42', isp: 'Example Broadband ISP (demo)', city: 'Demo City', country: 'Demo', checkedAt: nowIso() };
      this.addLog('network', 'info', 'tools', 'Public IP address looked up (demo)', 'Synthetic demo result. No external request was made.');
      return { ...this.publicIP, source: 'demo' };
    }
    if (route === 'tools/subnet' && method === 'POST') {
      return subnetCalcDemo(String(body.cidr ?? ''));
    }

    // ---- reports / logs / settings / storage ----
    if (route === 'reports' && method === 'GET') return this.report(range, q.get('groupBy') ?? '');
    if (route === 'logs' && method === 'GET') { const logs = this.filteredLogs(q); return { logs, limit: Number(q.get('limit') ?? '400') || 400, offset: 0 }; }
    if (route === 'logs' && method === 'DELETE') {
      if (body.confirm !== true) throw new Error('clearing logs requires explicit confirmation');
      this.logs = [];
      this.addLog('system', 'warning', 'settings', 'Activity logs cleared (demo)', 'All previous activity log entries were removed by the user.');
      return { ok: true };
    }
    if (route === 'settings' && method === 'GET') return { settings: this.settings };
    if (route === 'settings' && method === 'PATCH') {
      const next = { ...this.settings } as unknown as Record<string, unknown>;
      const allowed = Object.keys(this.settings);
      for (const [k, v] of Object.entries(body)) {
        if (k === 'onboardingComplete') continue;
        if (allowed.includes(k)) next[k] = v;
      }
      this.settings = next as unknown as Settings;
      this.settings.onboardingComplete = true;
      if (!Array.isArray(this.settings.monitoredInterfaces)) this.settings.monitoredInterfaces = [];
      if (!Array.isArray(this.settings.authorizedSubnets)) this.settings.authorizedSubnets = [];
      this.settings.sidebarCollapsed = !!this.settings.sidebarCollapsed;
      this.addLog('settings', 'info', 'settings', 'Settings updated (demo)', `fields=${Object.keys(body).sort().join(',')}`);
      return { settings: this.settings };
    }
    if (route === 'storage' && method === 'GET') return this.storage();
    if (route === 'storage/backup' && method === 'POST') {
      const name = `house-network-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}.db`;
      this.addLog('database', 'info', 'storage', 'Database backup created (demo)', `file=${name}`);
      return { ok: true, name, sizeBytes: 412_672, downloadUrl: `/api/v1/storage/backups/${name}` };
    }
    if (route === 'storage/restore' && method === 'POST') {
      this.addLog('database', 'info', 'storage', 'Database restored from backup (demo)', '');
      return { ok: true, message: 'Database restored (demo). Monitoring restarted with the restored settings.' };
    }
    if (route === 'storage/prune' && method === 'POST') return { ok: true };
    if (route === 'storage/clear-history' && method === 'POST') {
      if (body.confirm !== true) throw new Error('deleting historical data requires explicit confirmation');
      this.addLog('database', 'warning', 'storage', 'Historical monitoring data deleted (demo)', '');
      return { ok: true };
    }
    if (route === 'storage/reset' && method === 'POST') {
      if (body.confirm !== true) throw new Error('resetting the application requires explicit confirmation');
      const freshSettings = demoSettings();
      freshSettings.onboardingComplete = false;
      this.settings = freshSettings;
      this.networks = makeNetworks();
      this.devices = makeDevices();
      this.connections = makeConnections();
      this.findings = makeFindings();
      this.alerts = makeAlerts();
      this.speedTests = makeSpeedTests();
      this.diagnostics = [];
      this.paused = false;
      this.logs = [];
      this.addLog('system', 'warning', 'settings', 'Application reset (demo)', 'All demo data was restored to its initial state.');
      return { ok: true, bootstrap: this.bootstrap() };
    }

    // ---- map layouts ----
    if (route === 'map/layouts' && method === 'GET') return { layouts: this.layouts };
    if (route === 'map/layouts' && method === 'POST') {
      const name = String(body.name ?? '').trim();
      if (!name) throw new Error('layout name must be 1-60 characters');
      const id = String(body.id ?? '') || `lay_demo_${Date.now()}`;
      const idx = this.layouts.findIndex((l) => l.id === id);
      const layout: MapLayout = { id, name, data: (body.data as Record<string, unknown>) ?? {}, updatedAt: nowIso() };
      if (idx >= 0) this.layouts[idx] = layout;
      else this.layouts.push(layout);
      this.addLog('configuration', 'info', 'topology', `Topology layout saved: ${name} (demo)`, '');
      return { layout };
    }
    if (seg[2] === 'map' && seg[3] === 'layouts' && seg[4] && method === 'DELETE') {
      this.layouts = this.layouts.filter((l) => l.id !== seg[4]);
      return { ok: true };
    }

    throw new Error(`This demo action is not available: ${method} ${p}`);
  }

  /** Produce a demo downloadable file. */
  download(path: string): { filename: string; blob: Blob } {
    const url = new URL(path, 'http://demo.local');
    const p = url.pathname;
    const q = url.searchParams;
    const format = (q.get('format') ?? 'csv').toLowerCase();
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15).replace('.', '');
    const json = (name: string, data: unknown) => ({ filename: `${name}.json`, blob: new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }) });
    const csv = (name: string, text: string) => ({ filename: `${name}.csv`, blob: new Blob([text], { type: 'text/csv' }) });

    if (p.endsWith('/traffic/export')) {
      const d = this.trafficDashboard(q.get('range') ?? '15m', q.get('interface') ?? '');
      if (format === 'json') return json(`house-network-traffic-${stamp}`, { exportedAt: nowIso(), range: d.range, summary: d.summary, series: d.series, interfaces: d.interfaces, protocols: d.protocols, topConsumers: d.topConsumers });
      const lines = ['timestamp,rx_bps,tx_bps,rx_bytes,tx_bytes', ...d.series.points.map((pt) => `${pt.ts},${pt.rxBps},${pt.txBps},${pt.rxBytes ?? 0},${pt.txBytes ?? 0}`)];
      return csv(`house-network-traffic-${stamp}`, lines.join('\n'));
    }
    if (p.endsWith('/devices/export')) {
      if (format === 'json') return json(`house-network-devices-${stamp}`, { exportedAt: nowIso(), devices: this.devices });
      const lines = ['name,hostname,category,manufacturer,ipv4,mac,network_id,connection_type,online,trusted,download_bps,upload_bps,total_rx_bytes,total_tx_bytes,first_seen,last_seen'];
      for (const d of this.devices) lines.push([d.name, d.hostname, d.category, d.manufacturer, d.ipv4, d.mac, d.networkId, d.connectionType, d.online, d.trusted, d.downloadBps ?? '', d.uploadBps ?? '', d.totalRxBytes, d.totalTxBytes, d.firstSeen, d.lastSeen].map((v) => csvCell(String(v))).join(','));
      return csv(`house-network-devices-${stamp}`, lines.join('\n'));
    }
    if (p.endsWith('/connections/export')) {
      const conns = this.filteredConnections(q);
      if (format === 'json') return json(`house-network-connections-${stamp}`, { exportedAt: nowIso(), connections: conns });
      const lines = ['active,protocol,service,state,local_ip,local_port,remote_ip,remote_port,hostname,process,pid,device,interface,direction,first_seen,last_seen'];
      for (const c of conns) lines.push([c.active, c.protocol, c.service, c.state, c.localIp, c.localPort, c.remoteIp, c.remotePort, c.hostname, c.processName, c.pid, c.deviceName, c.interface, c.direction, c.firstSeen, c.lastSeen].map((v) => csvCell(String(v))).join(','));
      return csv(`house-network-connections-${stamp}`, lines.join('\n'));
    }
    if (p.endsWith('/alerts/export')) {
      if (format === 'json') return json(`house-network-alerts-${stamp}`, { exportedAt: nowIso(), alerts: this.alerts });
      const lines = ['created_at,type,severity,status,count,title,message,device,network_id'];
      for (const a of this.alerts) lines.push([a.createdAt, a.type, a.severity, a.status, a.count, a.title, a.message, a.deviceName ?? '', a.networkId].map((v) => csvCell(String(v))).join(','));
      return csv(`house-network-alerts-${stamp}`, lines.join('\n'));
    }
    if (p.endsWith('/logs/export')) {
      const logs = this.filteredLogs(q);
      if (format === 'json') return json(`house-network-logs-${stamp}`, { exportedAt: nowIso(), logs });
      const lines = ['timestamp,category,severity,source,message,details', ...logs.map((l) => [l.ts, l.category, l.severity, l.source, l.message, l.details].map((v) => csvCell(v)).join(','))];
      return csv(`house-network-logs-${stamp}`, lines.join('\n'));
    }
    if (p.endsWith('/networks/export')) return json('house-network-profiles', { exportedAt: nowIso(), kind: 'house-network-profiles', version: 1, networks: this.networks });
    if (p.endsWith('/reports/export')) {
      const rep = this.report(q.get('range') ?? '24h', q.get('groupBy') ?? '');
      if (format === 'json') return json(`house-network-report-${stamp}`, rep);
      const lines = ['bucket,rx_bytes,tx_bytes,avg_rx_bps,avg_tx_bps,peak_rx_bps,peak_tx_bps', ...rep.usage.map((u) => `${u.bucket},${u.rxBytes},${u.txBytes},${u.avgRxBps},${u.avgTxBps},${u.peakRxBps},${u.peakTxBps}`)];
      return csv(`house-network-report-${stamp}`, lines.join('\n'));
    }
    if (p.endsWith('/storage/export')) {
      return json(`house-network-export-${stamp}`, { exportedAt: nowIso(), demo: true, settings: this.settings, devices: this.devices, networks: this.networks, alerts: this.alerts, findings: this.findings });
    }
    if (p.includes('/storage/backups/')) {
      const name = decodeURIComponent(p.split('/').pop() ?? 'backup.db');
      return { filename: name, blob: new Blob(['SQLite format 3\0(demo backup placeholder - not a real database)'], { type: 'application/octet-stream' }) };
    }
    return csv(`house-network-export-${stamp}`, 'demo,export\n');
  }
}

function csvCell(v: string): string {
  if (v === '') return '';
  if (/[",\r\n]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
  return v;
}

function subnetCalcDemo(input: string): {
  input: string; network: string; cidr: string; prefix: number; netmask: string; wildcard: string; broadcast: string | null; firstHost: string; lastHost: string; totalAddresses: number; usableHosts: number; private: boolean; ipClass: string;
} {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(input.trim());
  if (!m) throw new Error('enter a valid CIDR, for example 192.168.1.0/24');
  const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (octets.some((o) => o > 255)) throw new Error('enter a valid CIDR, for example 192.168.1.0/24');
  const prefix = Number(m[5]);
  if (prefix > 32) throw new Error('prefix must be between 0 and 32');
  const ipNum = ((octets[0]! << 24) | (octets[1]! << 16) | (octets[2]! << 8) | octets[3]!) >>> 0;
  const maskNum = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const netNum = (ipNum & maskNum) >>> 0;
  const bcastNum = (netNum | (~maskNum >>> 0)) >>> 0;
  const toIp = (n: number) => `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
  const size = 2 ** (32 - prefix);
  const usable = size > 2 ? size - 2 : size === 2 ? 2 : 0;
  const first = prefix < 31 ? netNum + 1 : netNum;
  const last = prefix < 31 ? bcastNum - 1 : bcastNum;
  const firstOctet = octets[0]!;
  return {
    input, network: toIp(netNum), cidr: `${toIp(netNum)}/${prefix}`, prefix, netmask: toIp(maskNum), wildcard: toIp(~maskNum >>> 0), broadcast: prefix <= 30 ? toIp(bcastNum) : null, firstHost: toIp(first), lastHost: toIp(last), totalAddresses: size, usableHosts: usable,
    private: firstOctet === 10 || (firstOctet === 172 && octets[1]! >= 16 && octets[1]! <= 31) || (firstOctet === 192 && octets[1] === 168) || firstOctet === 127 || (firstOctet === 169 && octets[1] === 254),
    ipClass: firstOctet < 128 ? 'A' : firstOctet < 192 ? 'B' : firstOctet < 224 ? 'C' : firstOctet < 240 ? 'D (multicast)' : 'E (reserved)',
  };
}
