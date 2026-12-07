import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  headers() {
    const approvalHeaders = [
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
    ];
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      { source: '/a/:path*', headers: approvalHeaders },
      { source: '/publicacao/:path*', headers: approvalHeaders },
      { source: '/portal/:path*', headers: [...approvalHeaders, { key: 'Cache-Control', value: 'private, no-store' }] },
    ];
  },
  experimental: {
    authInterrupts: true,
  },
};

export default nextConfig;
