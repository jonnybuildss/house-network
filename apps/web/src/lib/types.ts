/**
 * Shared API contracts. These mirror the JSON tags of the Go backend
 * (services/monitor/internal/model) so the two sides stay in sync.
 */

export type Severity = 'info' | 'low' | 'medium' | 'high' | 'critical';

export interface InterfaceInfo {
  name: string;
  hardwareAddr: string;
  mtu: number;
  flags: string[];
  up: boolean;
  loopback: boolean;
  ipv4: string[];
  ipv6: string[];
  isWireless: boolean;
  isDefault: boolean;
  defaultGateway?: string;
  ssid?: string;
  subnet?: string;
  mask?: string;
  dns?: string[];
  rxBytes: number;
  txBytes: number;
  rxBps: number;
  txBps: number;
  speedMbps?: number;
  isVPN: boolean;
  source: string;
}

export interface NetworkProfile {
  id: string;
  name: string;
  kind: string;
  ssid: string;
  bssid: string;
  gateway: string;
  subnet: string;
  subnetMask: string;
  cidr: string;
  dns: string[];
  interface: string;
  connectionType: string;
  security: string;
  signal: number | null;
  icon: string;
  color: string;
  monitored: boolean;
  authorizedSubnets: string[];
  routerId: string;
  isActive: boolean;
  detected: boolean;
  connected: boolean;
  deviceCount: number;
  lastMonitoredAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ServicePort {
  port: number;
  protocol: string;
  service: string;
}

export interface Device {
  id: string;
  name: string;
  displayName: string;
  hostname: string;
  category: string;
  manufacturer: string;
  model: string;
  os: string;
  ipv4: string;
  ipv6: string;
  mac: string;
  networkId: string;
  subnet: string;
  vlan: string;
  connectionType: string;
  accessPoint: string;
  signal: number | null;
  online: boolean;
  trusted: boolean;
  favorite: boolean;
  notes: string;
  tags: string[];
  customIcon: string;
  source: string;
  confidence: string;
  openServices: ServicePort[];
  downloadBps: number | null;
  uploadBps: number | null;
  totalRxBytes: number;
  totalTxBytes: number;
  activeConnections: number | null;
  firstSeen: string;
  lastSeen: string;
  connectedSince: string;
  lastIpChange: string;
  randomizedMac: boolean;
  isLocalHost: boolean;
  routerId: string;
  updatedAt: string;
}

export interface DevicePatch {
  displayName?: string;
  category?: string;
  trusted?: boolean;
  favorite?: boolean;
  notes?: string;
  tags?: string[];
  customIcon?: string;
}

export interface TrafficPoint {
  ts: string;
  rxBps: number;
  txBps: number;
  rxBytes?: number;
  txBytes?: number;
}

export interface TrafficSeries {
  range: string;
  resolution: string;
  points: TrafficPoint[];
  source: string;
}

export interface InterfaceLive {
  name: string;
  rxBps: number;
  txBps: number;
  rxBytes: number;
  txBytes: number;
  rxPackets: number;
  txPackets: number;
  up: boolean;
  isWireless: boolean;
  ssid: string;
  ipv4: string[];
  subnet: string;
  isDefault: boolean;
  isMonitored: boolean;
  source: string;
}

export interface TrafficSummary {
  available: boolean;
  range: string;
  resolution: string;
  currentRxBps: number;
  currentTxBps: number;
  avgRxBps: number;
  avgTxBps: number;
  peakRxBps: number;
  peakTxBps: number;
  totalRxBytes: number;
  totalTxBytes: number;
  rxPackets: number;
  txPackets: number;
  packetsPerSec: number;
  activeConnections: number;
  samples: number;
  source: string;
  interface: string;
  lastSampleAt: string;
}

export interface ProtocolSlice {
  protocol: string;
  count: number;
  sharePct: number;
  basis: string;
}

export interface InterfaceTrafficSummary {
  interface: string;
  rxBytes: number;
  txBytes: number;
  avgRxBps: number;
  avgTxBps: number;
  peakRxBps: number;
  peakTxBps: number;
  source: string;
}

export interface Connection {
  id: string;
  deviceId: string;
  deviceName: string;
  localIp: string;
  localPort: number;
  remoteIp: string;
  remotePort: number;
  protocol: string;
  service: string;
  state: string;
  processName: string;
  pid: number;
  hostname: string;
  interface: string;
  direction: string;
  bytesSent: number | null;
  bytesRecv: number | null;
  firstSeen: string;
  lastSeen: string;
  closedAt?: string;
  active: boolean;
}

export interface WifiNetwork {
  ssid: string;
  bssid: string;
  signalDbm: number | null;
  quality: string;
  channel: number;
  widthMhz: number;
  frequencyMhz: number;
  band: string;
  security: string;
  encryption: string;
  standard: string;
  manufacturer: string;
  connected: boolean;
  hidden: boolean;
  lastDetected: string;
}

export interface WifiScanResult {
  scannedAt: string;
  source: string;
  status: string;
  message: string;
  adapter: string;
  connectedSsid: string;
  networks: WifiNetwork[];
}

export interface ChannelStat {
  band: string;
  channel: number;
  frequencyMhz: number;
  networks: number;
  strongestDbm: number | null;
  estimatedUtilizationPct: number;
  connected: boolean;
}

export interface Recommendation {
  severity: string;
  title: string;
  detail: string;
}

export interface WifiAnalysis {
  band: string;
  channels: ChannelStat[];
  recommendations: Recommendation[];
  method: string;
}

export interface WifiSignalPoint {
  ts: string;
  ssid: string;
  bssid: string;
  signalDbm: number;
}

export interface BluetoothDevice {
  id: string;
  name: string;
  address: string;
  type: string;
  manufacturer: string;
  protocol: string;
  rssi: number | null;
  connected: boolean;
  paired: boolean;
  discoverable: boolean;
  trusted: boolean;
  services: string[];
  battery: number | null;
  firstDetected: string;
  lastDetected: string;
  source: string;
}

export interface BluetoothAdapter {
  id: string;
  name: string;
  address: string;
  powered: boolean;
  discoverable: boolean;
}

export interface BluetoothScanResult {
  scannedAt: string;
  source: string;
  status: string;
  message: string;
  scanning: boolean;
  adapters: BluetoothAdapter[];
  devices: BluetoothDevice[];
}

export interface BluetoothHistoryPoint {
  ts: string;
  rssi: number;
}

export interface RouterAdapterInfo {
  type: string;
  name: string;
  description: string;
  status: string;
  implemented: boolean;
  capabilities: string[];
  models: string;
  notes: string;
}

export interface RouterIntegration {
  id: string;
  name: string;
  type: string;
  address: string;
  pollIntervalSec: number;
  verifyTls: boolean;
  readOnly: boolean;
  enabled: boolean;
  state: string;
  lastOkAt: string;
  lastError: string;
  capabilities: string[];
  info: Record<string, unknown>;
  hasCredentials: boolean;
  username: string;
  createdAt: string;
  updatedAt: string;
}

export interface RouterTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
  capabilities: string[];
  info: Record<string, unknown>;
}

export interface RouterClient {
  mac: string;
  ip: string;
  hostname: string;
  online: boolean;
  signal: number | null;
  rxBytes: number | null;
  txBytes: number | null;
  downloadBps: number | null;
  uploadBps: number | null;
  connectionType: string;
  interface: string;
}

export interface FirewallRule {
  name: string;
  action: string;
  protocol: string;
  source: string;
  dest: string;
  port: string;
  enabled: boolean;
}

export interface FirewallState {
  supported: boolean;
  integrationId: string;
  integrationName: string;
  vendor: string;
  reason: string;
  status: string;
  readOnly: boolean;
  rules: FirewallRule[];
  blockedDevices: RouterClient[];
  portForwards: Record<string, unknown>[];
  events: Record<string, unknown>[];
  capabilities: string[];
}

export interface SecurityFinding {
  id: string;
  ruleId: string;
  title: string;
  description: string;
  severity: Severity;
  confidence: string;
  category: string;
  deviceId: string;
  deviceName: string;
  networkId: string;
  affected: string;
  evidence: Record<string, unknown>;
  detectionMethod: string;
  recommendation: string;
  status: string;
  confirmed: boolean;
  detectedAt: string;
  updatedAt: string;
}

export interface Alert {
  id: string;
  type: string;
  severity: Severity;
  title: string;
  message: string;
  deviceId: string;
  deviceName?: string;
  networkId: string;
  status: string;
  count: number;
  evidence: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  acknowledgedAt?: string;
  resolvedAt?: string;
}

export interface ActivityLog {
  id: number;
  ts: string;
  category: string;
  severity: string;
  source: string;
  deviceId: string;
  networkId: string;
  message: string;
  details: string;
}

export interface Capability {
  id: string;
  name: string;
  category: string;
  status: string;
  detail: string;
  source: string;
  setup?: string;
}

export interface HealthItem {
  label: string;
  status: string;
  detail: string;
}

export interface HealthSnapshot {
  ts: string;
  checked: boolean;
  internetAvailable: boolean | null;
  gatewayAvailable: boolean | null;
  dnsAvailable: boolean | null;
  latencyMs: number | null;
  packetLossPct: number | null;
  jitterMs: number | null;
  wifiSignalDbm: number | null;
  wifiSsid: string;
  uptimeSec: number;
  outages: number;
  checksDisabled: boolean;
  items: HealthItem[];
  source: string;
}

export interface HealthPoint {
  ts: string;
  latencyMs: number | null;
  lossPct: number | null;
  internetUp: boolean | null;
  gatewayUp: boolean | null;
}

export interface ScanState {
  running: boolean;
  kind: string;
  startedAt: string;
  finishedAt: string;
  message: string;
  scanned: number;
  found: number;
  total: number;
}

export interface MonitoringState {
  paused: boolean;
  lastTickAt: string;
  lastSampleAt: string;
  startedAt: string;
  uptimeSec: number;
  discoveryAt: string;
  wifiAt: string;
  bluetoothAt: string;
  routerAt: string;
  intensity: string;
  scan: ScanState;
}

export interface Counts {
  devicesTotal: number;
  devicesOnline: number;
  devicesOffline: number;
  devicesUnknown: number;
  devicesTrusted: number;
  activeNetworks: number;
  activeConnections: number;
  activeAlerts: number;
  openFindings: number;
  criticalFindings: number;
  bluetoothDevices: number;
  wifiNetworks: number;
  monitored: boolean;
}

export interface LiveTick {
  ts: string;
  totals: TrafficPoint;
  interfaces: InterfaceLive[];
  health: HealthSnapshot;
  monitoring: MonitoringState;
  counts: Counts;
}

export interface TopConsumer {
  deviceId: string;
  name: string;
  ipv4: string;
  category: string;
  downloadBps: number;
  uploadBps: number;
  totalBytes: number;
  sharePct: number;
  source: string;
  available: boolean;
}

export interface NetworkSummary {
  networkId: string;
  name: string;
  ssid: string;
  bssid: string;
  gateway: string;
  localIp: string;
  subnet: string;
  publicIp: string;
  publicIpCheckedAt: string;
  isp: string;
  connectionType: string;
  interface: string;
  dns: string[];
  coverage: string;
  monitoringSources: string[];
  monitoredInterfaces: string[];
}

export interface Overview {
  ts: string;
  range: string;
  counts: Counts;
  totals: TrafficPoint;
  traffic: TrafficSummary;
  series: TrafficSeries;
  health: HealthSnapshot;
  topConsumers: TopConsumer[];
  recentActivity: ActivityLog[];
  summary: NetworkSummary;
  monitoring: MonitoringState;
  perDeviceAvailable: boolean;
}

export interface NetworkTraffic {
  networkId: string;
  name: string;
  connectionType: string;
  rxBytes: number;
  txBytes: number;
  sharePct: number;
  source: string;
  available: boolean;
  monitored: boolean;
  deviceCount: number;
}

export interface TrafficDashboard {
  ts: string;
  range: string;
  resolution: string;
  series: TrafficSeries;
  summary: TrafficSummary;
  interfaces: InterfaceTrafficSummary[];
  protocols: ProtocolSlice[];
  byNetwork: NetworkTraffic[];
  topConsumers: TopConsumer[];
  perDeviceAvailable: boolean;
  paused: boolean;
  interface: string;
}

export interface UsagePoint {
  bucket: string;
  rxBytes: number;
  txBytes: number;
  avgRxBps: number;
  avgTxBps: number;
  peakRxBps: number;
  peakTxBps: number;
}

export interface ReportPayload {
  ts: string;
  range: string;
  groupBy: string;
  resolution: string;
  from: string;
  to: string;
  summary: TrafficSummary;
  usage: UsagePoint[];
  series: TrafficSeries;
  interfaces: InterfaceTrafficSummary[];
  topConsumers: TopConsumer[];
  peakPeriods: UsagePoint[];
  speedTests: SpeedTestResult[];
  health: HealthPoint[];
  uptimePct: number | null;
  outages: number;
  findingCounts: Record<string, number>;
  findingsTotal: number;
  alertCounts: Record<string, number>;
  deviceCount: number;
  perDeviceAvailable: boolean;
  note: string;
}

export interface AlertRule {
  enabled: boolean;
  severity: Severity;
  threshold: number;
  cooldownSec: number;
  unit?: string;
}

export interface RetentionSettings {
  rawHours: number;
  minuteDays: number;
  hourDays: number;
  dayDays: number;
  logDays: number;
  wifiHours: number;
  bluetoothDays: number;
  diagDays: number;
}

export interface Settings {
  onboardingComplete: boolean;
  monitoredInterfaces: string[];
  authorizedSubnets: string[];
  activeNetworkId: string;
  appName: string;
  language: string;
  timeFormat: '12h' | '24h';
  dateFormat: 'iso' | 'locale' | 'us';
  timezone: string;
  speedUnits: 'bits' | 'bytes';
  startupPage: string;
  theme: 'dark' | 'light';
  accent: string;
  density: string;
  fontSize: string;
  reducedMotion: boolean;
  sidebarCollapsed: boolean;
  chartStyle: string;
  discoveryIntervalSec: number;
  trafficSampleIntervalSec: number;
  wifiIntervalSec: number;
  bluetoothAutoScan: boolean;
  bluetoothIntervalSec: number;
  bluetoothScanDurationSec: number;
  activeScanEnabled: boolean;
  activeScanIntervalSec: number;
  connectionResolveDns: boolean;
  backgroundMonitoring: boolean;
  minimizeToTray: boolean;
  launchAtStartup: boolean;
  monitoringIntensity: string;
  desktopNotifications: boolean;
  inAppNotifications: boolean;
  alertRules: Record<string, AlertRule>;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  internetChecksEnabled: boolean;
  allowExternalRequests: boolean;
  metadataCollection: boolean;
  logRetentionDays: number;
  retention: RetentionSettings;
}

export interface Bootstrap {
  ts: string;
  version: string;
  os: string;
  arch: string;
  hostname: string;
  onboardingDone: boolean;
  interfaces: InterfaceInfo[];
  networks: NetworkProfile[];
  settings: Settings;
  capabilities: Capability[];
  counts: Counts;
  monitoring: MonitoringState;
  health: HealthSnapshot;
  routerAdapters: RouterAdapterInfo[];
  isDesktop: boolean;
  keyringStatus: string;
}

export interface PingStats {
  target: string;
  count: number;
  sent: number;
  received: number;
  lossPct: number;
  minMs: number;
  avgMs: number;
  maxMs: number;
  stddevMs: number;
  jitterMs: number;
  timesMs: number[];
  status: string;
  explanation: string;
  durationMs: number;
  source: string;
}

export interface TracerouteHop {
  hop: number;
  ip: string;
  hostname: string;
  timesMs: number[];
  timeout: boolean;
}

export interface TracerouteResult {
  target: string;
  hops: TracerouteHop[];
  status: string;
  explanation: string;
  durationMs: number;
}

export interface DNSRecord {
  type: string;
  value: string;
  ttl?: number;
  priority?: number;
}

export interface DNSResult {
  name: string;
  type: string;
  records: DNSRecord[];
  durationMs: number;
  resolver: string;
  status: string;
  explanation: string;
}

export interface SpeedTestResult {
  id: string;
  ts: string;
  server: string;
  external: boolean;
  downloadBps: number;
  uploadBps: number;
  latencyMs: number;
  jitterMs: number;
  packetLossPct: number | null;
  status: string;
  error?: string;
  bytesDown?: number;
  bytesUp?: number;
}

export interface CheckItem {
  id: string;
  name: string;
  status: string;
  detail: string;
  explanation: string;
  latencyMs: number;
  source: string;
  target: string;
}

export interface ChecksResult {
  ts: string;
  items: CheckItem[];
}

export interface IperfResult {
  available: boolean;
  binary: string;
  message: string;
  host: string;
  downloadBps: number;
  uploadBps: number;
  status: string;
}

export interface DiagnosticResult {
  id: string;
  kind: string;
  target: string;
  ts: string;
  status: string;
  summary: string;
  durationMs: number;
  data: unknown;
}

export interface MapLayout {
  id: string;
  name: string;
  data: Record<string, unknown>;
  updatedAt: string;
}

export interface SystemInfo {
  version: string;
  backendVersion: string;
  os: string;
  arch: string;
  hostname: string;
  cpuUsagePct: number;
  cpuCores: number;
  memUsedBytes: number;
  memTotalBytes: number;
  processMemBytes: number;
  uptimeSec: number;
  dataDir: string;
  dbPath: string;
  dbSizeBytes: number;
  dbStatus: string;
  schemaVersion: number;
  elevated: boolean;
  dependencies: Record<string, boolean>;
  permissions: PermissionInfo[];
  capabilities: Capability[];
  interfaces: InterfaceInfo[];
  keyringStatus: string;
}

export interface PermissionInfo {
  name: string;
  status: string;
  detail: string;
  setup?: string;
}

export interface BackupFile {
  name: string;
  sizeBytes: number;
  modTime: string;
}

export interface StorageInfo {
  dataDir: string;
  dbPath: string;
  backupDir: string;
  dbSizeBytes: number;
  schemaVersion: number;
  integrity: string;
  integrityOk: boolean;
  tableCounts: Record<string, number>;
  keyringStatus: string;
  backupFiles: BackupFile[];
}

export interface WifiAnalysisPayload {
  analysis: WifiAnalysis;
  history: WifiSignalPoint[];
  bands: string[];
  scan: WifiScanResult;
}

export interface DeviceDetailPayload {
  device: Device;
  history: { ts: string; online: boolean; downloadBps: number | null; uploadBps: number | null; signal: number | null }[];
  connections: Connection[];
  findings: SecurityFinding[];
  alerts: Alert[];
}

export interface PublicIPInfo {
  ip: string;
  isp: string;
  location: string;
  checkedAt: string;
  source: string;
  external: boolean;
}

export interface MacLookup {
  input: string;
  mac: string;
  valid: boolean;
  manufacturer: string;
  randomized: boolean;
  multicast: boolean;
}

export interface WolResult {
  ok: boolean;
  message: string;
}

export interface PortCheckResult {
  host: string;
  port: number;
  status: string;
  latencyMs: number;
  error?: string;
  explanation: string;
  source: string;
}

export interface ArpEntry {
  ip: string;
  mac: string;
  interface?: string;
  ipv6?: boolean;
}

export interface ArpTable {
  entries: ArpEntry[];
  raw: string;
  source: string;
}

export interface RoutingTable {
  raw: string;
  exitCode: number;
  durationMs: number;
  source: string;
}

export interface SsdpDevice {
  address: string;
  location?: string;
  server?: string;
  st?: string;
  usn?: string;
}

export interface SsdpResult {
  devices: SsdpDevice[];
  durationMs: number;
  waitedSec: number;
}

export interface SubnetResult {
  input: string;
  network: string;
  cidr: string;
  prefix: number;
  netmask: string;
  wildcard: string;
  broadcast: string | null;
  firstHost: string;
  lastHost: string;
  totalAddresses: number;
  usableHosts: number;
  private: boolean;
  ipClass: string;
}
