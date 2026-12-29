'use client';

import { create } from 'zustand';
import { apiFetch, initApiConfig, setDemoBackend, subscribeEvents, type SseState } from './api';
import { DemoBackend } from './demo';
import type { Bootstrap, LiveTick, Settings } from './types';

const MODE_KEY = 'hn:mode';

let demo: DemoBackend | null = null;

export interface SessionState {
  boot: Bootstrap | null;
  loading: boolean;
  bootError: string | null;
  demo: boolean;
  sse: SseState;
  lastTick: LiveTick | null;
  lastTickLocalAt: number;
  activeInterface: string;
  commandOpen: boolean;
  pendingDeviceId: string | null;
  load: () => Promise<void>;
  refreshBootstrap: () => Promise<void>;
  applyBootstrap: (b: Bootstrap) => void;
  enterDemo: () => Promise<void>;
  exitDemo: () => Promise<void>;
  setTick: (tick: LiveTick) => void;
  setSse: (s: SseState) => void;
  setActiveInterface: (name: string) => void;
  setCommandOpen: (open: boolean) => void;
  setPendingDeviceId: (id: string | null) => void;
  patchSettings: (patch: Partial<Settings>) => Promise<Settings>;
  setSettingsLocal: (patch: Partial<Settings>) => void;
}

function applyAppearance(settings: Settings | undefined) {
  if (typeof document === 'undefined' || !settings) return;
  const root = document.documentElement;
  root.dataset.accent = settings.accent;
  root.dataset.theme = settings.theme;
  root.dataset.density = settings.density;
  root.dataset.reducedMotion = String(settings.reducedMotion);
  root.style.fontSize = settings.fontSize === 'sm' ? '12px' : settings.fontSize === 'lg' ? '14px' : '13px';
}

export const useSession = create<SessionState>((set, get) => ({
  boot: null,
  loading: true,
  bootError: null,
  demo: false,
  sse: 'connecting',
  lastTick: null,
  lastTickLocalAt: 0,
  activeInterface: '',
  commandOpen: false,
  pendingDeviceId: null,

  load: async () => {
    set({ loading: true, bootError: null });
    try {
      await initApiConfig();
      const b = await apiFetch<Bootstrap>('/api/v1/bootstrap');
      set({ boot: b, loading: false, demo: false, bootError: null });
      applyAppearance(b.settings);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Cannot reach the local service.';
      let savedMode: string | null = null;
      try {
        savedMode = typeof window !== 'undefined' ? window.localStorage.getItem(MODE_KEY) : null;
      } catch {
        savedMode = null;
      }
      if (savedMode === 'demo') {
        await get().enterDemo();
        return;
      }
      set({ boot: null, loading: false, bootError: message, demo: false });
    }
  },

  refreshBootstrap: async () => {
    try {
      const b = await apiFetch<Bootstrap>('/api/v1/bootstrap');
      get().applyBootstrap(b);
    } catch {
      // Keep the previous bootstrap; live status indicators show the outage.
    }
  },

  applyBootstrap: (b) => {
    set({ boot: b, demo: b.version.includes('demo') || demo !== null, bootError: null });
    applyAppearance(b.settings);
  },

  enterDemo: async () => {
    demo = new DemoBackend();
    setDemoBackend(
      (path, init) => demo!.handle(path, init),
      (path) => Promise.resolve(demo!.download(path)),
      (onEvent, onState) => demo!.events(onEvent, onState),
    );
    try {
      window.localStorage.setItem(MODE_KEY, 'demo');
    } catch {
      // storage may be unavailable; demo still works for this session
    }
    const b = (await demo.handle('/api/v1/bootstrap', { method: 'GET' })) as Bootstrap;
    set({ boot: b, loading: false, demo: true, bootError: null, lastTick: null, lastTickLocalAt: 0 });
    applyAppearance(b.settings);
  },

  exitDemo: async () => {
    demo = null;
    setDemoBackend(null, null, null);
    try {
      window.localStorage.removeItem(MODE_KEY);
    } catch {
      // ignore
    }
    set({ boot: null, loading: true, demo: false, lastTick: null, lastTickLocalAt: 0, bootError: null });
    await get().load();
  },

  setTick: (tick) => set({ lastTick: tick, lastTickLocalAt: Date.now() }),
  setSse: (s) => set({ sse: s }),
  setActiveInterface: (name) => set({ activeInterface: name }),
  setCommandOpen: (open) => set({ commandOpen: open }),
  setPendingDeviceId: (id) => set({ pendingDeviceId: id }),

  patchSettings: async (patch) => {
    const res = await apiFetch<{ settings: Settings }>('/api/v1/settings', { method: 'PATCH', body: patch });
    const cur = get().boot;
    if (cur) {
      set({ boot: { ...cur, settings: res.settings } });
    }
    applyAppearance(res.settings);
    return res.settings;
  },

  setSettingsLocal: (patch) => {
    const cur = get().boot;
    if (!cur) return;
    const next = { ...cur.settings, ...patch };
    set({ boot: { ...cur, settings: next } });
    applyAppearance(next);
  },
}));

/** Convenience selectors. */
export function useBoot(): Bootstrap | null {
  return useSession((s) => s.boot);
}

export function useSettings(): Settings | undefined {
  return useSession((s) => s.boot?.settings);
}

export function useIsDemo(): boolean {
  return useSession((s) => s.demo);
}

/** Subscribe a query invalidation callback to SSE lifecycle. */
export function startEventStream(onEvent: (type: string, data: unknown) => void): () => void {
  return subscribeEvents({
    onEvent,
    onState: (state) => useSession.getState().setSse(state),
  });
}
