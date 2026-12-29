/** Formatting helpers shared by every page. All values are display-only. */

export type SpeedUnit = 'bits' | 'bytes';

/** Format bits per second (or bytes per second when unit = 'bytes'). */
export function formatBps(bps: number | null | undefined, unit: SpeedUnit = 'bits', digits = 1): string {
  if (bps === null || bps === undefined || Number.isNaN(bps)) return '—';
  const v = Math.max(0, bps);
  if (unit === 'bytes') {
    const units = ['B/s', 'KB/s', 'MB/s', 'GB/s', 'TB/s'];
    return scale(v, 1024, units, digits);
  }
  const units = ['bps', 'Kbps', 'Mbps', 'Gbps', 'Tbps'];
  return scale(v, 1000, units, digits);
}

function scale(v: number, base: number, units: string[], digits: number): string {
  let n = v;
  let i = 0;
  while (n >= base && i < units.length - 1) {
    n /= base;
    i++;
  }
  const d = i === 0 ? 0 : digits;
  return `${n.toFixed(d)} ${units[i] ?? units[units.length - 1]}`;
}

/** Format a byte count using binary multiples (1 KB = 1024 bytes). */
export function formatBytes(bytes: number | null | undefined, digits = 1): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return '—';
  const v = Math.max(0, bytes);
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let n = v;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  const d = i === 0 ? 0 : digits;
  return `${n.toFixed(d)} ${units[i] ?? 'PB'}`;
}

export function formatCount(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return Math.round(n).toLocaleString('en-US');
}

export function formatNumber(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return n.toFixed(digits);
}

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${ms.toFixed(ms < 10 ? 1 : 0)} ms`;
}

export function formatDbm(dbm: number | null | undefined): string {
  if (dbm === null || dbm === undefined || Number.isNaN(dbm)) return '—';
  return `${Math.round(dbm)} dBm`;
}

export function formatPct(pct: number | null | undefined, digits = 1): string {
  if (pct === null || pct === undefined || Number.isNaN(pct)) return '—';
  return `${pct.toFixed(digits)}%`;
}

export function formatDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || Number.isNaN(sec)) return '—';
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${r}s`;
  return `${r}s`;
}

export interface TimePrefs {
  timeFormat?: '12h' | '24h';
  dateFormat?: 'iso' | 'locale' | 'us';
  timezone?: string;
}

function tzOf(prefs?: TimePrefs): string | undefined {
  if (!prefs?.timezone || prefs.timezone === 'local') {
    return undefined;
  }
  return prefs.timezone;
}

/** Format a timestamp as a clock time. */
export function formatClock(ts: string | null | undefined, prefs?: TimePrefs): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const tz = tzOf(prefs);
  try {
    return new Intl.DateTimeFormat('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: prefs?.timeFormat === '12h',
      timeZone: tz,
    }).format(d);
  } catch {
    return d.toISOString().slice(11, 19);
  }
}

export function formatClockShort(ts: string | null | undefined, prefs?: TimePrefs): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: prefs?.timeFormat === '12h',
      timeZone: tzOf(prefs),
    }).format(d);
  } catch {
    return d.toISOString().slice(11, 16);
  }
}

/** Format a timestamp as date + time according to user preferences. */
export function formatDateTime(ts: string | null | undefined, prefs?: TimePrefs): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const tz = tzOf(prefs);
  try {
    if (prefs?.dateFormat === 'us') {
      return new Intl.DateTimeFormat('en-US', {
        month: '2-digit',
        day: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: prefs?.timeFormat === '12h',
        timeZone: tz,
      }).format(d);
    }
    if (prefs?.dateFormat === 'locale') {
      return new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'medium',
        hour12: prefs?.timeFormat === '12h',
        timeZone: tz,
      }).format(d);
    }
    const parts = new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: prefs?.timeFormat === '12h' ? 'h12' : 'h23',
      timeZone: tz,
    }).formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
  } catch {
    return d.toISOString().replace('T', ' ').slice(0, 19);
  }
}

/** Human relative time such as "12s ago". */
export function timeAgo(ts: string | null | undefined, now = Date.now()): string {
  if (!ts) return 'never';
  const t = new Date(ts).getTime();
  if (Number.isNaN(t)) return 'never';
  const diff = Math.max(0, Math.floor((now - t) / 1000));
  if (diff < 2) return 'just now';
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export interface SignalClass {
  label: string;
  tone: 'success' | 'info' | 'warning' | 'destructive' | 'secondary';
}

/** Classify Wi-Fi signal strength using standard dBm thresholds. */
export function classifySignal(dbm: number | null | undefined): SignalClass {
  if (dbm === null || dbm === undefined) return { label: 'Unavailable', tone: 'secondary' };
  if (dbm >= -55) return { label: 'Excellent', tone: 'success' };
  if (dbm >= -65) return { label: 'Good', tone: 'success' };
  if (dbm >= -75) return { label: 'Fair', tone: 'info' };
  if (dbm >= -85) return { label: 'Weak', tone: 'warning' };
  return { label: 'Very weak', tone: 'destructive' };
}

export type Tone = 'success' | 'warning' | 'destructive' | 'info' | 'secondary' | 'default';

export function severityTone(sev: string | null | undefined): Tone {
  switch ((sev ?? '').toLowerCase()) {
    case 'critical':
    case 'high':
      return 'destructive';
    case 'medium':
      return 'warning';
    case 'low':
      return 'info';
    case 'info':
      return 'secondary';
    default:
      return 'secondary';
  }
}

export function statusTone(status: string | null | undefined): Tone {
  switch ((status ?? '').toLowerCase()) {
    case 'ok':
    case 'available':
    case 'online':
    case 'connected':
    case 'success':
    case 'pass':
    case 'resolved':
    case 'active':
      return 'success';
    case 'partial':
    case 'warning':
    case 'warn':
    case 'degraded':
    case 'cached':
    case 'pending':
    case 'acknowledged':
      return 'warning';
    case 'error':
    case 'fail':
    case 'offline':
    case 'unavailable':
    case 'unsupported':
    case 'unsupported_hardware':
    case 'unsupported_os':
    case 'dependency_required':
      return 'destructive';
    case 'permission_required':
    case 'router_required':
    case 'planned':
      return 'info';
    default:
      return 'secondary';
  }
}

export function humanize(id: string | null | undefined): string {
  if (!id) return '';
  return id
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function capabilityLabel(status: string): string {
  switch (status) {
    case 'available':
      return 'Available';
    case 'partial':
      return 'Partially available';
    case 'permission_required':
      return 'Permission required';
    case 'router_required':
      return 'Router integration required';
    case 'dependency_required':
      return 'Dependency required';
    case 'unsupported_os':
      return 'Unsupported OS';
    case 'unsupported_hardware':
      return 'Unsupported hardware';
    case 'unavailable':
      return 'Temporarily unavailable';
    case 'planned':
      return 'Planned';
    default:
      return humanize(status);
  }
}

/** Build a compact tooltip label for charts. */
export function chartTimeLabel(ts: string, range: string, prefs?: TimePrefs): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  try {
    if (range === '24h' || range === 'custom-long') {
      return new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: prefs?.timeFormat === '12h', timeZone: tzOf(prefs) }).format(d);
    }
    if (range === '7d' || range === '30d' || range === 'custom-days') {
      return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: tzOf(prefs) }).format(d);
    }
    return formatClockShort(ts, prefs);
  } catch {
    return ts.slice(11, 16);
  }
}

export function pct(part: number, whole: number): number {
  if (!whole) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

export function safeJsonPreview(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2) ?? '';
  } catch {
    return String(v);
  }
}
