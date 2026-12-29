import { describe, expect, it } from 'vitest';
import { ALL_NAV_ITEMS, NAV_GROUPS, PAGE_DESCRIPTIONS, titleForPath } from '@/lib/nav';

describe('navigation model', () => {
  it('has the five sidebar groups and every required page', () => {
    expect(NAV_GROUPS.map((g) => g.label)).toEqual(['Monitoring', 'Wireless', 'Security', 'Tools', 'System']);
    const labels = ALL_NAV_ITEMS.map((i) => i.label);
    for (const required of [
      'Overview',
      'Network Map',
      'Networks',
      'Devices',
      'Traffic Monitor',
      'Connections',
      'Wi-Fi Analyzer',
      'Bluetooth',
      'Security Center',
      'Alerts',
      'Firewall',
      'Diagnostics',
      'Network Tools',
      'Reports',
      'Activity & Logs',
      'Settings',
      'About',
    ]) {
      expect(labels).toContain(required);
    }
  });

  it('has unique hrefs and a description for every page', () => {
    const hrefs = ALL_NAV_ITEMS.map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const href of hrefs) {
      expect(PAGE_DESCRIPTIONS[href], `missing description for ${href}`).toBeTruthy();
    }
  });

  it('resolves titles for trailing-slash routes and falls back for unknown routes', () => {
    expect(titleForPath('/')).toBe('Overview');
    expect(titleForPath('/devices/')).toBe('Devices');
    expect(titleForPath('/settings')).toBe('Settings');
    expect(titleForPath('/not-a-page/')).toBe('House Network');
  });
});
