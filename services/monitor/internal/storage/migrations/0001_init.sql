-- House Network initial schema. All timestamps are UTC RFC3339 strings with milliseconds.

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS network_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'primary',
  ssid TEXT NOT NULL DEFAULT '',
  bssid TEXT NOT NULL DEFAULT '',
  gateway TEXT NOT NULL DEFAULT '',
  subnet TEXT NOT NULL DEFAULT '',
  subnet_mask TEXT NOT NULL DEFAULT '',
  dns TEXT NOT NULL DEFAULT '[]',
  interface TEXT NOT NULL DEFAULT '',
  connection_type TEXT NOT NULL DEFAULT 'unknown',
  security TEXT NOT NULL DEFAULT '',
  signal REAL,
  icon TEXT NOT NULL DEFAULT 'wifi',
  color TEXT NOT NULL DEFAULT '#00E6A0',
  monitored INTEGER NOT NULL DEFAULT 1,
  authorized_subnets TEXT NOT NULL DEFAULT '[]',
  router_id TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 0,
  detected INTEGER NOT NULL DEFAULT 0,
  last_monitored_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT '',
  hostname TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'unknown',
  manufacturer TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  os TEXT NOT NULL DEFAULT '',
  ip4 TEXT NOT NULL DEFAULT '',
  ip6 TEXT NOT NULL DEFAULT '',
  mac TEXT NOT NULL DEFAULT '',
  network_id TEXT NOT NULL DEFAULT '',
  subnet TEXT NOT NULL DEFAULT '',
  vlan TEXT NOT NULL DEFAULT '',
  connection_type TEXT NOT NULL DEFAULT 'unknown',
  access_point TEXT NOT NULL DEFAULT '',
  signal REAL,
  online INTEGER NOT NULL DEFAULT 0,
  trusted INTEGER NOT NULL DEFAULT 0,
  favorite INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  custom_icon TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'arp',
  confidence TEXT NOT NULL DEFAULT 'observed',
  is_local_host INTEGER NOT NULL DEFAULT 0,
  open_services TEXT NOT NULL DEFAULT '[]',
  download_bps REAL,
  upload_bps REAL,
  total_rx_bytes INTEGER NOT NULL DEFAULT 0,
  total_tx_bytes INTEGER NOT NULL DEFAULT 0,
  active_connections INTEGER,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  connected_since TEXT NOT NULL DEFAULT '',
  last_ip_change TEXT NOT NULL DEFAULT '',
  router_id TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_devices_mac ON devices(mac);
CREATE INDEX IF NOT EXISTS idx_devices_ip4 ON devices(ip4);
CREATE INDEX IF NOT EXISTS idx_devices_online ON devices(online);

CREATE TABLE IF NOT EXISTS device_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  online INTEGER NOT NULL,
  download_bps REAL,
  upload_bps REAL,
  signal REAL
);
CREATE INDEX IF NOT EXISTS idx_device_history ON device_history(device_id, ts);

CREATE TABLE IF NOT EXISTS traffic_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  interface TEXT NOT NULL,
  rx_bps REAL NOT NULL,
  tx_bps REAL NOT NULL,
  rx_bytes INTEGER NOT NULL,
  tx_bytes INTEGER NOT NULL,
  rx_packets INTEGER NOT NULL,
  tx_packets INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_traffic_samples_ts ON traffic_samples(ts);
CREATE INDEX IF NOT EXISTS idx_traffic_samples_if_ts ON traffic_samples(interface, ts);

CREATE TABLE IF NOT EXISTS traffic_rollups (
  resolution TEXT NOT NULL,
  bucket TEXT NOT NULL,
  interface TEXT NOT NULL,
  rx_bps_avg REAL NOT NULL DEFAULT 0,
  tx_bps_avg REAL NOT NULL DEFAULT 0,
  rx_bps_max REAL NOT NULL DEFAULT 0,
  tx_bps_max REAL NOT NULL DEFAULT 0,
  rx_bytes INTEGER NOT NULL DEFAULT 0,
  tx_bytes INTEGER NOT NULL DEFAULT 0,
  rx_packets INTEGER NOT NULL DEFAULT 0,
  tx_packets INTEGER NOT NULL DEFAULT 0,
  samples INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (resolution, bucket, interface)
);

CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL DEFAULT '',
  local_ip TEXT NOT NULL DEFAULT '',
  local_port INTEGER NOT NULL DEFAULT 0,
  remote_ip TEXT NOT NULL DEFAULT '',
  remote_port INTEGER NOT NULL DEFAULT 0,
  protocol TEXT NOT NULL DEFAULT '',
  service TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  process_name TEXT NOT NULL DEFAULT '',
  pid INTEGER NOT NULL DEFAULT 0,
  hostname TEXT NOT NULL DEFAULT '',
  interface TEXT NOT NULL DEFAULT '',
  direction TEXT NOT NULL DEFAULT 'outbound',
  bytes_sent INTEGER,
  bytes_recv INTEGER,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  closed_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_connections_last_seen ON connections(last_seen);
CREATE INDEX IF NOT EXISTS idx_connections_state ON connections(state);
CREATE INDEX IF NOT EXISTS idx_connections_remote ON connections(remote_ip);

CREATE TABLE IF NOT EXISTS wifi_observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  ssid TEXT NOT NULL DEFAULT '',
  bssid TEXT NOT NULL DEFAULT '',
  signal_dbm REAL,
  channel INTEGER NOT NULL DEFAULT 0,
  width_mhz INTEGER NOT NULL DEFAULT 0,
  frequency_mhz INTEGER NOT NULL DEFAULT 0,
  band TEXT NOT NULL DEFAULT '',
  security TEXT NOT NULL DEFAULT '',
  encryption TEXT NOT NULL DEFAULT '',
  standard TEXT NOT NULL DEFAULT '',
  connected INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'os'
);
CREATE INDEX IF NOT EXISTS idx_wifi_obs_ts ON wifi_observations(ts);

CREATE TABLE IF NOT EXISTS bluetooth_devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'unknown',
  manufacturer TEXT NOT NULL DEFAULT '',
  protocol TEXT NOT NULL DEFAULT '',
  rssi REAL,
  connected INTEGER NOT NULL DEFAULT 0,
  paired INTEGER NOT NULL DEFAULT 0,
  discoverable INTEGER NOT NULL DEFAULT 0,
  services TEXT NOT NULL DEFAULT '[]',
  battery INTEGER,
  trusted INTEGER NOT NULL DEFAULT 0,
  first_detected TEXT NOT NULL,
  last_detected TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'os'
);

CREATE TABLE IF NOT EXISTS bluetooth_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  rssi REAL
);
CREATE INDEX IF NOT EXISTS idx_bt_history ON bluetooth_history(device_id, ts);

CREATE TABLE IF NOT EXISTS router_integrations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  address TEXT NOT NULL,
  poll_interval_sec INTEGER NOT NULL DEFAULT 30,
  verify_tls INTEGER NOT NULL DEFAULT 1,
  read_only INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  state TEXT NOT NULL DEFAULT 'unknown',
  last_ok_at TEXT NOT NULL DEFAULT '',
  last_error TEXT NOT NULL DEFAULT '',
  capabilities TEXT NOT NULL DEFAULT '[]',
  info TEXT NOT NULL DEFAULT '{}',
  username TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS security_findings (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  severity TEXT NOT NULL,
  confidence TEXT NOT NULL DEFAULT 'medium',
  category TEXT NOT NULL DEFAULT '',
  device_id TEXT NOT NULL DEFAULT '',
  network_id TEXT NOT NULL DEFAULT '',
  evidence TEXT NOT NULL DEFAULT '{}',
  detection_method TEXT NOT NULL DEFAULT '',
  recommendation TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  confirmed INTEGER NOT NULL DEFAULT 0,
  detected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (rule_id, device_id, network_id)
);

CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  severity TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT '',
  network_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  dedupe_key TEXT NOT NULL DEFAULT '',
  evidence TEXT NOT NULL DEFAULT '{}',
  count INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  acknowledged_at TEXT NOT NULL DEFAULT '',
  resolved_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status, updated_at);
CREATE INDEX IF NOT EXISTS idx_alerts_dedupe ON alerts(dedupe_key, status);

CREATE TABLE IF NOT EXISTS activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL,
  source TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT '',
  network_id TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_logs_ts ON activity_logs(ts);
CREATE INDEX IF NOT EXISTS idx_logs_category ON activity_logs(category);

CREATE TABLE IF NOT EXISTS diagnostic_results (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  ts TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ok',
  summary TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_diag_ts ON diagnostic_results(ts);

CREATE TABLE IF NOT EXISTS speed_tests (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  server TEXT NOT NULL,
  external INTEGER NOT NULL DEFAULT 1,
  download_bps REAL NOT NULL DEFAULT 0,
  upload_bps REAL NOT NULL DEFAULT 0,
  latency_ms REAL NOT NULL DEFAULT 0,
  jitter_ms REAL NOT NULL DEFAULT 0,
  packet_loss_pct REAL,
  status TEXT NOT NULL DEFAULT 'ok',
  error TEXT NOT NULL DEFAULT '',
  bytes_down INTEGER NOT NULL DEFAULT 0,
  bytes_up INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS map_layouts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS health_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  target TEXT NOT NULL,
  kind TEXT NOT NULL,
  success INTEGER NOT NULL,
  latency_ms REAL,
  loss_pct REAL
);
CREATE INDEX IF NOT EXISTS idx_health_ts ON health_checks(ts);
