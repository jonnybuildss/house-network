/**
 * Local API client.
 *
 * Runtime configuration is resolved in this order:
 *  1. window.__HN_CONFIG__ injected by the Go service or the Tauri shell
 *  2. NEXT_PUBLIC_HN_API / NEXT_PUBLIC_HN_TOKEN (development script)
 *  3. http://127.0.0.1:8787 with no token (shows a connection error)
 *
 * In demo mode every call is routed to the in-memory demo backend instead of
 * the real backend. The two data sources never mix.
 */

export interface ApiConfig {
  baseUrl: string;
  token: string;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

type DemoHandler = (path: string, init?: RequestInit) => Promise<unknown>;
type DemoDownloader = (path: string) => Promise<{ filename: string; blob: Blob }>;

let runtimeConfig: ApiConfig | null = null;
let demoHandler: DemoHandler | null = null;
let demoDownloader: DemoDownloader | null = null;
let demoEventStarter: ((onEvent: (type: string, data: unknown) => void, onState: (state: SseState) => void) => () => void) | null = null;

export function setDemoBackend(
  handler: DemoHandler | null,
  downloader: DemoDownloader | null,
  events: ((onEvent: (type: string, data: unknown) => void, onState: (state: SseState) => void) => () => void) | null,
) {
  demoHandler = handler;
  demoDownloader = downloader;
  demoEventStarter = events;
}

export function isDemoActive(): boolean {
  return demoHandler !== null;
}

function normalizeConfig(raw: { baseUrl?: string; token?: string }): ApiConfig {
  return {
    baseUrl: (raw.baseUrl ?? '').replace(/\/+$/, '') || (raw.baseUrl === '' ? '' : 'http://127.0.0.1:8787'),
    token: raw.token ?? '',
  };
}

function readWindowConfig(): ApiConfig | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { __HN_CONFIG__?: { baseUrl?: string; token?: string } };
  if (w.__HN_CONFIG__ && typeof w.__HN_CONFIG__.token === 'string') {
    const base = typeof w.__HN_CONFIG__.baseUrl === 'string' ? w.__HN_CONFIG__.baseUrl : '';
    return { baseUrl: base.replace(/\/+$/, ''), token: w.__HN_CONFIG__.token };
  }
  return null;
}

/** Resolve configuration, asking the Tauri shell when running in the desktop app. */
export async function initApiConfig(): Promise<ApiConfig> {
  if (runtimeConfig) return runtimeConfig;
  const injected = readWindowConfig();
  if (injected) {
    runtimeConfig = injected;
    return runtimeConfig;
  }
  const w = window as unknown as { __TAURI_INTERNALS__?: { invoke?: (cmd: string) => Promise<unknown> } };
  if (w.__TAURI_INTERNALS__?.invoke) {
    try {
      const cfg = (await w.__TAURI_INTERNALS__.invoke('get_api_config')) as { baseUrl?: string; token?: string };
      runtimeConfig = normalizeConfig(cfg);
      return runtimeConfig;
    } catch {
      // fall through to defaults below
    }
  }
  const envToken = process.env.NEXT_PUBLIC_HN_TOKEN ?? '';
  const envUrl = process.env.NEXT_PUBLIC_HN_API ?? 'http://127.0.0.1:8787';
  runtimeConfig = normalizeConfig({ baseUrl: envUrl, token: envToken });
  return runtimeConfig;
}

export function getApiConfig(): ApiConfig {
  return runtimeConfig ?? readWindowConfig() ?? normalizeConfig({ baseUrl: 'http://127.0.0.1:8787', token: '' });
}

export interface ApiFetchOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
}

/** Call the local API (or the demo backend when demo mode is active). */
export async function apiFetch<T>(path: string, opts: ApiFetchOptions = {}): Promise<T> {
  if (demoHandler) {
    return (await demoHandler(path, { method: opts.method ?? 'GET', body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, signal: opts.signal })) as T;
  }
  const cfg = await initApiConfig();
  const headers: Record<string, string> = { 'X-HN-Token': cfg.token };
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}${path}`, { method: opts.method ?? 'GET', headers, body, signal: opts.signal, cache: 'no-store' });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError('Cannot reach the local House Network service. Make sure it is running on this computer.', 0);
  }
  return parseResponse<T>(res);
}

/** Fetch raw bytes (for restore uploads). */
export async function apiUpload<T>(path: string, data: Blob, contentType = 'application/octet-stream'): Promise<T> {
  if (demoHandler) {
    return (await demoHandler(path, { method: 'POST', body: undefined })) as T;
  }
  const cfg = await initApiConfig();
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'X-HN-Token': cfg.token, 'Content-Type': contentType },
      body: data,
    });
  } catch {
    throw new ApiError('Cannot reach the local House Network service.', 0);
  }
  return parseResponse<T>(res);
}

async function parseResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (!res.ok) {
    let message = `Request failed with status ${res.status}`;
    if (parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error?: unknown }).error === 'string') {
      message = (parsed as { error: string }).error;
    }
    throw new ApiError(message, res.status);
  }
  return parsed as T;
}

function triggerBlobDownload(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Download an export endpoint (CSV or JSON) using the auth header. */
export async function apiDownload(path: string, fallbackName: string): Promise<void> {
  if (demoDownloader) {
    const { filename, blob } = await demoDownloader(path);
    triggerBlobDownload(filename || fallbackName, blob);
    return;
  }
  const cfg = await initApiConfig();
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}${path}`, { headers: { 'X-HN-Token': cfg.token }, cache: 'no-store' });
  } catch {
    throw new ApiError('Cannot reach the local House Network service.', 0);
  }
  if (!res.ok) {
    let message = `Export failed with status ${res.status}`;
    try {
      const j = (await res.json()) as { error?: string };
      if (j.error) message = j.error;
    } catch {
      // ignore
    }
    throw new ApiError(message, res.status);
  }
  const blob = await res.blob();
  let filename = fallbackName;
  const cd = res.headers.get('Content-Disposition') ?? '';
  const m = /filename="?([^";]+)"?/i.exec(cd);
  if (m?.[1]) filename = m[1];
  triggerBlobDownload(filename, blob);
}

export type SseState = 'connecting' | 'online' | 'offline' | 'paused';

export interface EventHandlers {
  onEvent: (type: string, data: unknown) => void;
  onState: (state: SseState) => void;
}

/**
 * Subscribe to real-time events. Uses fetch streaming so the auth header can be
 * sent (EventSource cannot send custom headers). Reconnects with exponential
 * backoff. In demo mode a local ticker produces synthetic tick events.
 */
export function subscribeEvents(handlers: EventHandlers): () => void {
  if (demoEventStarter) {
    return demoEventStarter(handlers.onEvent, handlers.onState);
  }
  let stopped = false;
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;

  const connect = async () => {
    if (stopped) return;
    handlers.onState(attempt === 0 ? 'connecting' : 'connecting');
    const cfg = await initApiConfig();
    controller = new AbortController();
    try {
      const res = await fetch(`${cfg.baseUrl}/api/v1/events`, {
        headers: { 'X-HN-Token': cfg.token, Accept: 'text/event-stream' },
        signal: controller.signal,
        cache: 'no-store',
      });
      if (!res.ok || !res.body) {
        throw new Error(`stream failed: ${res.status}`);
      }
      attempt = 0;
      handlers.onState('online');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx = buffer.indexOf('\n\n');
        while (idx >= 0) {
          const frame = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          idx = buffer.indexOf('\n\n');
          if (frame.startsWith(':')) continue;
          let eventType = 'message';
          const dataLines: string[] = [];
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) eventType = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
          }
          if (dataLines.length === 0) continue;
          try {
            handlers.onEvent(eventType, JSON.parse(dataLines.join('\n')));
          } catch {
            // ignore malformed frames
          }
        }
      }
    } catch {
      // handled below
    }
    if (stopped) return;
    handlers.onState('offline');
    attempt += 1;
    const delay = Math.min(30000, 1000 * 2 ** Math.min(attempt, 5));
    retryTimer = setTimeout(() => {
      void connect();
    }, delay);
  };

  void connect();
  return () => {
    stopped = true;
    controller?.abort();
    if (retryTimer) clearTimeout(retryTimer);
  };
}
