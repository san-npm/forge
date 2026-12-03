import bundleAnalyzer from '@next/bundle-analyzer';
import createNextIntlPlugin from 'next-intl/plugin';
import { allRedirects } from './src/lib/redirects.ts';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');
const withBundleAnalyzer = bundleAnalyzer({ enabled: process.env.ANALYZE === 'true' });

/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: false,
  cacheComponents: true,
  // Metadata is static and already in <head> of the cached shell, so bots don't
  // need a blocking render. A never-matching UA turns off the PPR cache bypass.
  // ponytail: if a page ever gets dynamic generateMetadata, drop this or LinkedIn/Slack previews may lose og tags.
  htmlLimitedBots: /^NO_BLOCKING_METADATA_BOTS$/,
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self), browsing-topics=(), interest-cohort=(), idle-detection=()' },
          { key: 'X-DNS-Prefetch-Control', value: 'on' },
          // AI-usage preferences (contentsignals.org) as a header, so robots.txt
          // stays standard/valid for Google + Bing parsers.
          { key: 'Content-Signal', value: 'search=yes, ai-input=yes, ai-train=no' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.googletagmanager.com https://www.google-analytics.com https://assets.calendly.com",
              "style-src 'self' 'unsafe-inline' https://assets.calendly.com",
              "img-src 'self' data: https: blob:",
              "font-src 'self' data:",
              "connect-src 'self' https://www.google-analytics.com https://www.googletagmanager.com https://region1.google-analytics.com https://calendly.com",
              "frame-src 'self' https://www.googletagmanager.com https://calendly.com",
            ].join('; '),
          },
        ],
      },
      {
        // Agent Skills discovery (cloudflare/agent-skills-discovery-rfc v0.2.0):
        // agents fetch index.json + SKILL.md cross-origin, so the static files
        // under public/.well-known/agent-skills/ need permissive CORS. The
        // Content-Type is set correctly by Next's static file server.
        source: '/.well-known/agent-skills/:path*',
        headers: [
          { key: 'Access-Control-Allow-Origin', value: '*' },
          { key: 'Access-Control-Allow-Methods', value: 'GET, HEAD, OPTIONS' },
          { key: 'Cache-Control', value: 'public, max-age=3600' },
        ],
      },
    ];
  },
  async rewrites() {
    return {
      // Locale + markdown routing (was src/proxy.ts), done by the router with no function.
      // beforeFiles = the slot Vercel gave the old proxy (before RSC/segment normalization).
      // Do NOT move the locale rules to afterFiles: Vercel strips /index.rsc there and / RSC/prefetch break.
      // Order matters: markdown, then '/', then EN; the lookaheads skip /api/md/* and /en.
      beforeFiles: [
        { source: '/:path((?!api|admin|_next|_vercel)[^.]*)', has: [{ type: 'header', key: 'accept', value: '(.*,)?\\s*text/markdown.*' }], destination: '/api/md/:path' },
        { source: '/', destination: '/en' },
        { source: '/:path((?!(?:en|fr|de|api|admin|_next|_vercel)(?:/|$))[^.]*)', destination: '/en/:path' },
      ],
      afterFiles: [
        { source: '/.well-known/api-catalog', destination: '/api/well-known/api-catalog' },
        { source: '/.well-known/openapi.yaml', destination: '/api/well-known/openapi' },
        { source: '/.well-known/agent-card.json', destination: '/api/well-known/agent-card' },
      ],
    };
  },
  async redirects() {
    // en is unprefixed: /en/* -> /* (308). Bare /en first: under next start '/:path*' gives it an empty Location.
    return [
      ...allRedirects(),
      { source: '/en', destination: '/', permanent: true },
      { source: '/en/:path*', destination: '/:path*', permanent: true },
    ];
  },
};

export default withBundleAnalyzer(withNextIntl(nextConfig));
