import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Static export lets Tauri bundle the UI and lets the Go service serve it directly.
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
};

export default nextConfig;
