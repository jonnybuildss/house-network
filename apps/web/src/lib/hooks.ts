'use client';

import { useCallback, useMemo, useState } from 'react';
import { useQuery, type UseQueryOptions, type UseQueryResult } from '@tanstack/react-query';
import { apiFetch } from './api';
import { useSettings } from './store';
import type { TimePrefs } from './format';

/** Small wrapper around React Query for local API GET calls. */
export function useApi<T>(
  key: unknown[],
  path: string | null,
  opts?: { refetchInterval?: UseQueryOptions<T, Error>['refetchInterval']; enabled?: boolean; staleTime?: number },
): UseQueryResult<T, Error> {
  return useQuery<T, Error>({
    queryKey: key,
    queryFn: () => apiFetch<T>(path as string),
    enabled: opts?.enabled !== false && path !== null,
    refetchInterval: opts?.refetchInterval,
    staleTime: opts?.staleTime,
  });
}

export function useTimePrefs(): TimePrefs {
  const s = useSettings();
  return useMemo(
    () => ({ timeFormat: s?.timeFormat ?? '24h', dateFormat: s?.dateFormat ?? 'iso', timezone: s?.timezone ?? 'local' }),
    [s?.timeFormat, s?.dateFormat, s?.timezone],
  );
}

export function useSpeedUnit() {
  return useSettings()?.speedUnits ?? 'bits';
}

export interface RangeState {
  range: string;
  from: string;
  to: string;
  params: string;
  setRange: (r: string) => void;
  setCustom: (fromIso: string, toIso: string) => void;
  label: string;
}

/** Time range state for pages with charts and tables. */
export function useRange(initial = '15m'): RangeState {
  const [range, setRangeRaw] = useState(initial);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const setRange = useCallback((r: string) => setRangeRaw(r), []);
  const setCustom = useCallback((f: string, t: string) => {
    setFrom(f);
    setTo(t);
    setRangeRaw('custom');
  }, []);
  const params = useMemo(() => {
    if (range === 'custom' && from && to) {
      return `range=custom&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    }
    return `range=${encodeURIComponent(range === 'custom' ? '15m' : range)}`;
  }, [range, from, to]);
  const label = RANGE_LABELS[range] ?? range;
  return { range, from, to, params, setRange, setCustom, label };
}

export const RANGE_LABELS: Record<string, string> = {
  '1m': 'Last minute',
  '5m': 'Last 5 minutes',
  '15m': 'Last 15 minutes',
  '1h': 'Last hour',
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  custom: 'Custom range',
};

export const RANGE_OPTIONS = [
  { value: '1m', label: 'Last minute' },
  { value: '5m', label: 'Last 5 minutes' },
  { value: '15m', label: 'Last 15 minutes' },
  { value: '1h', label: 'Last hour' },
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'custom', label: 'Custom range…' },
];
