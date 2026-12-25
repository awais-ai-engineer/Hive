import type { NextConfig } from 'next';

// In production the API runs on another domain. Auth calls are proxied through this site so the
// refresh cookie is first-party (see AUTH_URL in src/lib/api.ts).
// Tolerate pasted values with spaces, quotes or a trailing slash; ignore anything that isn't a URL.
const raw = (process.env.API_PROXY_TARGET ?? '').trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
const apiOrigin = /^https?:\/\//.test(raw) ? raw : process.env.NODE_ENV !== 'production' ? 'http://localhost:4000' : '';

const nextConfig: NextConfig = {
  transpilePackages: ['@hive/ui'],
  poweredByHeader: false,
  async headers() {
    // Protect authenticated UI and keep workspace/channel URLs out of external
    // referrers. Camera, mic and display capture must remain available to Huddles.
    return [{ source: '/:path*', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()' },
      ...(process.env.NODE_ENV === 'production' ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }] : []),
    ] }];
  },
  async rewrites() {
    return apiOrigin ? [{ source: '/api/auth/:path*', destination: `${apiOrigin}/api/auth/:path*` }] : [];
  },
};

export default nextConfig;
