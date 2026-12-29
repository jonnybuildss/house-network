import { describe, expect, it } from 'vitest';
import { DemoBackend } from '@/lib/demo';
import type { Bootstrap, Device, Overview } from '@/lib/types';

describe('DemoBackend', () => {
  it('serves a complete, clearly synthetic bootstrap', async () => {
    const demo = new DemoBackend();
    const boot = (await demo.handle('/api/v1/bootstrap')) as Bootstrap;
    expect(boot.version).toContain('demo');
    expect(boot.os).toBe('Demo');
    expect(boot.keyringStatus).toBe('demo');
    expect(boot.onboardingDone).toBe(boot.settings.onboardingComplete);
    expect(boot.hostname).toBe('demo-workstation');
    expect(boot.interfaces.length).toBeGreaterThan(0);
    expect(boot.counts.devicesTotal).toBeGreaterThan(0);
    expect(boot.health.items.length).toBeGreaterThan(0);
    expect(boot.capabilities.length).toBeGreaterThan(0);
  });

  it('returns internally consistent devices and overview counts', async () => {
    const demo = new DemoBackend();
    const { devices } = (await demo.handle('/api/v1/devices')) as { devices: Device[] };
    expect(devices.length).toBeGreaterThan(3);
    expect(new Set(devices.map((d) => d.id)).size).toBe(devices.length);
    const overview = (await demo.handle('/api/v1/overview?range=15m')) as Overview;
    expect(overview.counts.devicesTotal).toBe(devices.length);
    expect(overview.counts.devicesOnline + overview.counts.devicesOffline).toBeLessThanOrEqual(devices.length);
    expect(overview.health.checked).toBe(true);
  });

  it('keeps pause/resume state separate per instance', async () => {
    const a = new DemoBackend();
    const b = new DemoBackend();
    const paused = (await a.handle('/api/v1/monitoring/pause', { method: 'POST' })) as { monitoring: { paused: boolean } };
    expect(paused.monitoring.paused).toBe(true);
    const bootA = (await a.handle('/api/v1/bootstrap')) as Bootstrap;
    const bootB = (await b.handle('/api/v1/bootstrap')) as Bootstrap;
    expect(bootA.monitoring.paused).toBe(true);
    expect(bootB.monitoring.paused).toBe(false);
  });

  it('rejects unknown endpoints instead of inventing data', async () => {
    const demo = new DemoBackend();
    await expect(demo.handle('/api/v1/definitely-not-a-route')).rejects.toThrow();
  });
});
