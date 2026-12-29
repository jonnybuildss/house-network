export interface NavItem {
  href: string;
  label: string;
  icon: string;
  /** Optional alert badge source. */
  badge?: 'alerts' | 'findings';
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Monitoring',
    items: [
      { href: '/', label: 'Overview', icon: 'LayoutDashboard' },
      { href: '/map/', label: 'Network Map', icon: 'Network' },
      { href: '/networks/', label: 'Networks', icon: 'Router' },
      { href: '/devices/', label: 'Devices', icon: 'MonitorSmartphone' },
      { href: '/traffic/', label: 'Traffic Monitor', icon: 'Activity' },
      { href: '/connections/', label: 'Connections', icon: 'Cable' },
    ],
  },
  {
    label: 'Wireless',
    items: [
      { href: '/wifi/', label: 'Wi-Fi Analyzer', icon: 'Wifi' },
      { href: '/bluetooth/', label: 'Bluetooth', icon: 'Bluetooth' },
    ],
  },
  {
    label: 'Security',
    items: [
      { href: '/security/', label: 'Security Center', icon: 'ShieldAlert', badge: 'findings' },
      { href: '/alerts/', label: 'Alerts', icon: 'BellRing', badge: 'alerts' },
      { href: '/firewall/', label: 'Firewall', icon: 'Flame' },
    ],
  },
  {
    label: 'Tools',
    items: [
      { href: '/diagnostics/', label: 'Diagnostics', icon: 'Stethoscope' },
      { href: '/tools/', label: 'Network Tools', icon: 'Wrench' },
      { href: '/reports/', label: 'Reports', icon: 'FileBarChart' },
    ],
  },
  {
    label: 'System',
    items: [
      { href: '/logs/', label: 'Activity & Logs', icon: 'ScrollText' },
      { href: '/settings/', label: 'Settings', icon: 'Settings' },
      { href: '/about/', label: 'About', icon: 'Info' },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

export function titleForPath(pathname: string): string {
  const clean = pathname.replace(/\/+$/, '');
  const found = ALL_NAV_ITEMS.find((i) => i.href.replace(/\/+$/, '') === clean);
  return found?.label ?? 'House Network';
}

export const PAGE_DESCRIPTIONS: Record<string, string> = {
  '/': 'Live view of this computer and authorized network sources.',
  '/map/': 'Interactive topology built from observed and configured relationships.',
  '/networks/': 'Authorized network profiles, interfaces, and router integrations.',
  '/devices/': 'Inventory of devices discovered on authorized networks.',
  '/traffic/': 'Measured throughput, interface counters, and connection metadata.',
  '/connections/': 'Active and recently observed TCP/UDP connections (metadata only).',
  '/wifi/': 'Nearby access points, channel estimates, and signal history from this computer.',
  '/bluetooth/': 'Bluetooth devices exposed by the operating system.',
  '/security/': 'Explainable findings built from measured events.',
  '/alerts/': 'Notifications generated from real monitoring events.',
  '/firewall/': 'Firewall visibility through supported router integrations.',
  '/diagnostics/': 'Connectivity checks, ping, traceroute, DNS, and speed tests.',
  '/tools/': 'Network utilities restricted to authorized targets.',
  '/reports/': 'Historical analytics from locally stored measurements.',
  '/logs/': 'Searchable record of monitoring and application events.',
  '/settings/': 'Application, monitoring, notification, and storage preferences.',
  '/about/': 'Version, capabilities, documentation links, and acknowledgments.',
};

export const GITHUB_URL = 'https://github.com/jonnybuildss/house-network';
export const ISSUES_URL = 'https://github.com/jonnybuildss/house-network/issues';
