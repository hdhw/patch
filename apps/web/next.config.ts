import path from 'node:path';
import type { NextConfig } from 'next';

const dev = process.env.NODE_ENV === 'development';
const api = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000';
// shortcut: inline scripts stay allowed because Next needs them on static pages, move to nonces if untrusted HTML is ever rendered.
const csp = [
  "default-src 'self'", `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data: https://avatars.githubusercontent.com",
  "font-src 'self'", `connect-src 'self'${dev ? ' ws:' : ''}`, "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

export default {
  transpilePackages: ['@patch/core'],
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  turbopack: { root: path.join(import.meta.dirname, '../..') },
  // Only the Docker image wants the standalone server. `next start` does not support it.
  ...(process.env.NEXT_STANDALONE ? { output: 'standalone' as const } : {}),
  poweredByHeader: false,
  devIndicators: false,
  // Otherwise `next dev` writes an AGENTS.md into the project, for two different reasons.
  agentRules: false,
  experimental: { agentUpgrade: false },
  headers: async () => [{
    source: '/:path*',
    headers: [
      { key: 'Content-Security-Policy', value: csp }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ],
  }],
  // For development. In production the reverse proxy sends these paths straight to the API.
  rewrites: async () => [{ source: '/api/:path*', destination: `${api}/api/:path*` }, { source: '/webhooks/:path*', destination: `${api}/webhooks/:path*` }],
} satisfies NextConfig;
