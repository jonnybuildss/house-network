import { describe, expect, it } from 'vitest';
import {
  classifySignal,
  formatBps,
  formatBytes,
  formatDateTime,
  formatDuration,
  formatMs,
  formatPct,
  humanize,
  pct,
  severityTone,
  statusTone,
  timeAgo,
} from '@/lib/format';

describe('formatBps', () => {
  it('uses decimal units for bits per second', () => {
    expect(formatBps(0)).toBe('0 bps');
    expect(formatBps(1000)).toBe('1.0 Kbps');
    expect(formatBps(1000, 'bits', 2)).toBe('1.00 Kbps');
    expect(formatBps(12_500_000)).toBe('12.5 Mbps');
    expect(formatBps(2_400_000_000, 'bits', 2)).toBe('2.40 Gbps');
  });

  it('uses binary units per second for bytes', () => {
    expect(formatBps(1024, 'bytes')).toBe('1.0 KB/s');
    expect(formatBps(5 * 1024 * 1024, 'bytes', 2)).toBe('5.00 MB/s');
  });

  it('returns a dash for missing values instead of zero', () => {
    expect(formatBps(null)).toBe('—');
    expect(formatBps(undefined)).toBe('—');
    expect(formatBps(Number.NaN)).toBe('—');
  });
});

describe('other formatters', () => {
  it('formats byte counts', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(null)).toBe('—');
  });

  it('formats latency', () => {
    expect(formatMs(5.24)).toBe('5.2 ms');
    expect(formatMs(42)).toBe('42 ms');
    expect(formatMs(1500)).toBe('1.50 s');
    expect(formatMs(undefined)).toBe('—');
  });

  it('formats durations', () => {
    expect(formatDuration(59)).toBe('59s');
    expect(formatDuration(90)).toBe('1m 30s');
    expect(formatDuration(3660)).toBe('1h 1m');
    expect(formatDuration(90_000)).toBe('1d 1h 0m');
    expect(formatDuration(null)).toBe('—');
  });

  it('formats percentages and ratios', () => {
    expect(formatPct(99.456)).toBe('99.5%');
    expect(pct(1, 3)).toBe(33.3);
    expect(pct(1, 0)).toBe(0);
  });

  it('formats ISO date-times in UTC when requested', () => {
    expect(formatDateTime('2026-01-02T03:04:05Z', { timezone: 'UTC', timeFormat: '24h' })).toBe('2026-01-02 03:04:05');
    expect(formatDateTime('2026-01-02T03:04:05Z', { timezone: 'UTC', dateFormat: 'us', timeFormat: '24h' })).toContain('01/02/2026');
    expect(formatDateTime('not-a-date')).toBe('—');
  });
});

describe('classifications', () => {
  it('classifies Wi-Fi signal strength', () => {
    expect(classifySignal(-50).label).toBe('Excellent');
    expect(classifySignal(-60).label).toBe('Good');
    expect(classifySignal(-70).label).toBe('Fair');
    expect(classifySignal(-80).label).toBe('Weak');
    expect(classifySignal(-90).label).toBe('Very weak');
    expect(classifySignal(null)).toEqual({ label: 'Unavailable', tone: 'secondary' });
  });

  it('maps severity and status to tones', () => {
    expect(severityTone('critical')).toBe('destructive');
    expect(severityTone('medium')).toBe('warning');
    expect(severityTone('low')).toBe('info');
    expect(statusTone('pass')).toBe('success');
    expect(statusTone('permission_required')).toBe('info');
    expect(statusTone('something-else')).toBe('secondary');
  });

  it('humanizes identifiers', () => {
    expect(humanize('unsupported_os')).toBe('Unsupported Os');
    expect(humanize('')).toBe('');
  });

  it('formats relative time against an explicit clock', () => {
    const now = Date.parse('2026-01-02T12:00:00Z');
    expect(timeAgo('2026-01-02T11:59:30Z', now)).toBe('30s ago');
    expect(timeAgo('2026-01-02T09:00:00Z', now)).toBe('3h ago');
    expect(timeAgo(null, now)).toBe('never');
  });
});
