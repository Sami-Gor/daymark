import path from 'path';
import fs from 'node:fs';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type PluginOption } from 'vite';

import runtimeErrorOverlay from '@replit/vite-plugin-runtime-error-modal';

// The hand-written public/sw.js contains a "__PRECACHE_ASSETS__" placeholder.
// After the build writes dist, patch it with the real hashed asset list so the
// service worker can precache the full app shell for offline use.
function swPrecache(): PluginOption {
  return {
    name: 'daymark-sw-precache',
    apply: 'build',
    closeBundle() {
      const outDir = path.resolve(import.meta.dirname, 'dist/public');
      const swPath = path.join(outDir, 'sw.js');
      const assetsDir = path.join(outDir, 'assets');
      if (!fs.existsSync(swPath) || !fs.existsSync(assetsDir)) return;
      const assets = fs
        .readdirSync(assetsDir)
        // Skip macOS AppleDouble sidecars (._name) that exFAT/SMB volumes
        // create next to every file; precaching them breaks SW install.
        .filter((file) => !file.startsWith('._') && /\.(js|css)$/.test(file))
        .sort()
        .map((file) => `./assets/${file}`);
      const source = fs.readFileSync(swPath, 'utf8').replace(
        '"__PRECACHE_ASSETS__"',
        JSON.stringify(['./index.html', ...assets]),
      );
      if (source.includes('"__PRECACHE_ASSETS__"')) {
        throw new Error('sw.js precache placeholder was not replaced');
      }
      fs.writeFileSync(swPath, source);
    },
  };
}

// Replit injects PORT and BASE_PATH; fall back to local dev defaults when absent.
const rawPort = process.env.PORT ?? '5173';

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH ?? '/';

// Security headers served by `vite preview` so the production-like local
// environment can be tested end-to-end. Must stay in sync with
// public/_headers, which carries the same set for Cloudflare Pages/Netlify
// hosting. style-src 'unsafe-inline' is required by React style attributes
// (data-driven meter positioning); scripts remain 'self' only.
const securityHeaders: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://api.open-meteo.com https://air-quality-api.open-meteo.com https://geocoding-api.open-meteo.com; manifest-src 'self'; upgrade-insecure-requests",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=(self)',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
};

// Capacitor serves the bundled shell without HTTP headers, so the production
// CSP is also embedded in index.html at build time. This mirrors the _headers
// policy minus `frame-ancestors` (not allowed in a meta tag). Injection is
// build-only to keep the Vite dev server working.
function nativeShellCsp(): PluginOption {
  const metaPolicy = securityHeaders['Content-Security-Policy']
    .split(';')
    .map((directive) => directive.trim())
    .filter((directive) => !directive.startsWith('frame-ancestors'))
    .join('; ');
  return {
    name: 'daymark-native-shell-csp',
    apply: 'build',
    transformIndexHtml(html) {
      const tag = `<meta http-equiv="Content-Security-Policy" content="${metaPolicy}" />`;
      return html.replace('</head>', `    ${tag}\n  </head>`);
    },
  };
}

// `preview.headers` is not honored by Vite, so the headers are applied
// through the preview-server middleware hook instead.
function previewSecurityHeaders(): PluginOption {
  return {
    name: 'daymark-preview-security-headers',
    apply: 'serve',
    configurePreviewServer(server) {
      server.middlewares.use((_req, res, next) => {
        for (const [name, value] of Object.entries(securityHeaders)) {
          res.setHeader(name, value);
        }
        next();
      });
    },
  };
}

export default defineConfig({
  base: basePath,
  plugins: [
    swPrecache(),
    nativeShellCsp(),
    previewSecurityHeaders(),
    react(),
    tailwindcss(),
    runtimeErrorOverlay(),
    ...(process.env.NODE_ENV !== 'production' &&
    process.env.REPL_ID !== undefined
      ? [
          await import('@replit/vite-plugin-cartographer').then((m) =>
            m.cartographer({
              root: path.resolve(import.meta.dirname, '..'),
            }),
          ),
          await import('@replit/vite-plugin-dev-banner').then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@assets': path.resolve(
        import.meta.dirname,
        '..',
        '..',
        'attached_assets',
      ),
    },
    dedupe: ['react', 'react-dom'],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/public'),
    emptyOutDir: true,
    // Stock Android WebViews on API 29 (Chrome 74) and API 30 (Chrome 83)
    // predate ES2020/ES2022 syntax. In particular, @radix-ui/react-collection
    // emits a class static block (Chrome 94+) which makes the single app
    // bundle fail to parse, leaving only a blank #root on those devices.
    // es2019 also lowers optional chaining, nullish coalescing, private class
    // fields and logical assignment so the bundle parses on the API 29/30
    // baseline WebView. This does not change minSdk.
    target: 'es2019',
  },
  server: {
    port,
    strictPort: true,
    host: '0.0.0.0',
    allowedHosts: true,
    fs: {
      strict: true,
    },
  },
  preview: {
    port,
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
