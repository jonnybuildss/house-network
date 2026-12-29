'use client';

import { useEffect, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Toaster, toast } from 'sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useSettings, useSession, startEventStream } from '@/lib/store';
import type { ActivityLog, Alert, LiveTick } from '@/lib/types';

type TauriInvoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

/** Returns the Tauri IPC invoke function when running inside the desktop app. */
function tauriInvoke(): TauriInvoke | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { __TAURI_INTERNALS__?: { invoke?: TauriInvoke } };
  return w.__TAURI_INTERNALS__?.invoke ?? null;
}

/** Forwards desktop preferences (tray, autostart, notifications) to the Tauri shell. */
function DesktopBridge() {
  const settings = useSettings();
  useEffect(() => {
    const invoke = tauriInvoke();
    if (!invoke || !settings) return;
    void invoke('apply_desktop_settings', {
      settings: {
        minimizeToTray: settings.minimizeToTray,
        launchAtStartup: settings.launchAtStartup,
        desktopNotifications: settings.desktopNotifications,
      },
    }).catch(() => {
      // Older shells or a missing plugin must not break the web UI.
    });
  }, [settings]);
  return null;
}

/** Applies live preference changes to the document element. */
function AppearanceSync() {
  const settings = useSettings();
  useEffect(() => {
    if (!settings || typeof document === 'undefined') return;
    const root = document.documentElement;
    root.dataset.accent = settings.accent;
    root.dataset.theme = settings.theme;
    root.dataset.density = settings.density;
    root.dataset.reducedMotion = String(settings.reducedMotion);
    root.style.fontSize = settings.fontSize === 'sm' ? '12px' : settings.fontSize === 'lg' ? '14px' : '13px';
  }, [settings]);
  return null;
}

/** Quiet hours check shared by in-app and desktop notifications. */
function inQuietHours(s: { quietHoursEnabled: boolean; quietHoursStart: string; quietHoursEnd: string }): boolean {
  if (!s.quietHoursEnabled) return false;
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = s.quietHoursStart.split(':').map(Number);
  const [eh, em] = s.quietHoursEnd.split(':').map(Number);
  const start = (sh ?? 22) * 60 + (sm ?? 0);
  const end = (eh ?? 7) * 60 + (em ?? 0);
  return start <= end ? mins >= start && mins < end : mins >= start || mins < end;
}

/** Connects the SSE stream once bootstrap data is available. */
function LiveBridge() {
  const hasBoot = useSession((s) => s.boot !== null);
  const demo = useSession((s) => s.demo);
  const qc = useQueryClient();

  useEffect(() => {
    if (!hasBoot) return;
    const stop = startEventStream((type, data) => {
      const st = useSession.getState();
      if (type === 'tick') {
        st.setTick(data as LiveTick);
        return;
      }
      if (type === 'activity') {
        const entry = data as ActivityLog;
        void qc.invalidateQueries({ queryKey: ['logs'] });
        if (entry.category === 'alert') {
          const prefs = useSession.getState().boot?.settings;
          const isActive = entry.message.includes('created');
          if (isActive && prefs?.inAppNotifications && !inQuietHours(prefs)) {
            toast.warning(entry.message, { description: entry.details || undefined });
          }
        }
        void qc.invalidateQueries({ queryKey: ['overview'] });
        return;
      }
      if (type === 'alerts') {
        void qc.invalidateQueries({ queryKey: ['alerts'] });
        void qc.invalidateQueries({ queryKey: ['overview'] });
        return;
      }
      if (type === 'security') {
        void qc.invalidateQueries({ queryKey: ['findings'] });
        void qc.invalidateQueries({ queryKey: ['overview'] });
        return;
      }
      if (type === 'device') {
        void qc.invalidateQueries({ queryKey: ['devices'] });
        void qc.invalidateQueries({ queryKey: ['device'] });
        return;
      }
      if (type === 'networks' || type === 'settings' || type === 'router' || type === 'monitoring') {
        void st.refreshBootstrap();
        void qc.invalidateQueries({ queryKey: ['networks'] });
        void qc.invalidateQueries({ queryKey: ['overview'] });
        void qc.invalidateQueries({ queryKey: ['routers'] });
      }
    });
    return stop;
  }, [hasBoot, demo, qc]);
  return null;
}

/** Desktop notifications for new active alerts (uses the browser Notification API when granted). */
function AlertTicker() {
  const qc = useQueryClient();
  const lastAlertCount = useRef<number | null>(null);
  const settings = useSettings();
  const boot = useSession((s) => s.boot);
  const demo = useSession((s) => s.demo);

  useEffect(() => {
    if (!boot) return;
    const count = boot.counts.activeAlerts;
    if (lastAlertCount.current !== null && count > lastAlertCount.current && settings?.desktopNotifications && !inQuietHours(settings)) {
      void (async () => {
        try {
          const res = await qc.fetchQuery<{ alerts: Alert[] }>({
            queryKey: ['alerts', 'recent-for-notify'],
            queryFn: async () => (await import('@/lib/api')).apiFetch<{ alerts: Alert[] }>('/api/v1/alerts?status=active&limit=3'),
            staleTime: 0,
          });
          const latest = res.alerts[0];
          if (!latest) return;
          const invoke = tauriInvoke();
          if (invoke) {
            await invoke('send_notification', { title: `House Network: ${latest.title}`, body: latest.message }).catch(() => {
              // Notification failures must never break alert processing.
            });
          } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            new Notification(`House Network: ${latest.title}`, { body: latest.message });
          }
        } catch {
          // ignore
        }
      })();
    }
    lastAlertCount.current = count;
  }, [boot, settings, qc, demo]);
  return null;
}

/** Keeps bootstrap counts fresh on every tick and refreshes bootstrap periodically. */
function TickSync() {
  const lastTick = useSession((s) => s.lastTick);
  const boot = useSession((s) => s.boot);
  useEffect(() => {
    if (!lastTick || !boot) return;
    const st = useSession.getState();
    if (boot.onboardingDone) {
      st.applyBootstrap({
        ...boot,
        counts: lastTick.counts,
        health: lastTick.health,
        monitoring: lastTick.monitoring,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastTick]);
  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 4000, refetchOnWindowFocus: false, retry: 1 },
        },
      }),
  );
  const load = useSession((s) => s.load);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <QueryClientProvider client={client}>
      <TooltipProvider delayDuration={250} skipDelayDuration={400}>
        <AppearanceSync />
        <DesktopBridge />
        <LiveBridge />
        <AlertTicker />
        <TickSync />
        {children}
        <Toaster
          position="bottom-right"
          closeButton
          toastOptions={{
            style: {
              background: 'var(--elevated)',
              border: '1px solid var(--border)',
              color: 'var(--foreground)',
              fontSize: '12px',
              borderRadius: 'var(--radius)',
            },
          }}
        />
      </TooltipProvider>
    </QueryClientProvider>
  );
}
