const api = process.env.API_URL ?? 'http://localhost:4100';

/** @type {import('next').NextConfig} */
export default {
  poweredByHeader: false,
  // Browser tests build into their own directory so they never disturb a running dev server.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // Same-origin proxy so the session cookie can stay SameSite=Strict.
  rewrites: async () => [{ source: '/api/:path*', destination: `${api}/api/:path*` }],
  headers: async () => [{
    source: '/:path((?!api/).*)',
    headers: [
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'same-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload' },
    ],
  }],
};
