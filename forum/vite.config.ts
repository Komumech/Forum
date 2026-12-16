import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { buildPrerenderRoutes, SITE_ORIGIN, type PrerenderRouteEntry } from './src/data/publicRoutesMeta';

function escapeHtmlAttr(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderStaticRouteMarkup(entry: PrerenderRouteEntry): string {
  const breadcrumbsHtml = entry.breadcrumbs
    .map(
      (b, idx) =>
        `<a href="${escapeHtmlAttr(b.path)}" style="color:#475569;text-decoration:none;">${escapeHtmlText(b.name)}</a>${
          idx < entry.breadcrumbs.length - 1 ? '<span style="color:#94a3b8;margin:0 8px;">/</span>' : ''
        }`
    )
    .join('');

  const bulletsHtml = entry.bullets
    .map((item) => `<li style="margin-bottom:8px;color:#334155;">${escapeHtmlText(item)}</li>`)
    .join('');

  const linksHtml = entry.relatedLinks
    .map((link) => {
      const isExternal = /^https?:\/\//i.test(link.path);
      return `<a href="${escapeHtmlAttr(link.path)}"${
        isExternal ? ' target="_blank" rel="noopener noreferrer me"' : ''
      } style="display:inline-block;margin:4px 12px 4px 0;color:#047857;font-size:14px;text-decoration:underline;">${escapeHtmlText(link.label)}</a>`;
    })
    .join('');

  return `<main data-prerender="true" style="max-width:960px;margin:0 auto;padding:48px 24px;font-family:'Plus Jakarta Sans',system-ui,sans-serif;color:#0f172a;background:#fbfbfa;">
  <header style="display:flex;justify-content:space-between;align-items:center;padding-bottom:24px;margin-bottom:32px;border-bottom:1px solid #e5e5e5;">
    <a href="/" style="font-weight:600;color:#0f172a;text-decoration:none;font-size:16px;">Komu Forum</a>
    <nav aria-label="Primary" style="display:flex;gap:20px;font-size:14px;">
      <a href="/features" style="color:#475569;text-decoration:none;">Features</a>
      <a href="/solutions" style="color:#475569;text-decoration:none;">Solutions</a>
      <a href="/faq" style="color:#475569;text-decoration:none;">FAQ</a>
      <a href="/security" style="color:#475569;text-decoration:none;">Security</a>
      <a href="/count" style="color:#475569;text-decoration:none;">Counter</a>
    </nav>
  </header>
  <nav aria-label="Breadcrumb" style="font-size:13px;margin-bottom:20px;">${breadcrumbsHtml}</nav>
  <h1 style="font-size:36px;line-height:1.15;font-weight:500;letter-spacing:-0.02em;margin:0 0 18px 0;">${escapeHtmlText(entry.h1)}</h1>
  <p class="aeo-direct-answer" style="font-size:17px;line-height:1.65;color:#334155;margin:0 0 24px 0;">${escapeHtmlText(entry.directAnswer)}</p>
  <ul style="padding-left:20px;margin:0 0 28px 0;line-height:1.6;">${bulletsHtml}</ul>
  <section aria-label="Related guides and workflows" style="padding-top:20px;border-top:1px solid #e5e5e5;">
    <p style="font-size:12px;text-transform:uppercase;letter-spacing:0.08em;color:#64748b;margin:0 0 10px 0;">Explore Komu Forum</p>
    <div>${linksHtml}</div>
  </section>
  <footer style="padding-top:20px;margin-top:24px;border-top:1px solid #e5e5e5;font-size:13px;color:#64748b;display:flex;flex-wrap:wrap;gap:16px;">
    <a href="https://x.com/komuforum" target="_blank" rel="noopener noreferrer me" style="color:#0f172a;text-decoration:underline;">X (@komuforum)</a>
    <a href="/sitemap.xml" style="color:#475569;text-decoration:none;">Sitemap</a>
    <a href="/llms.txt" style="color:#475569;text-decoration:none;">LLMs.txt</a>
  </footer>
</main>`;
}

function injectPrerenderIntoTemplate(templateHtml: string, entry: PrerenderRouteEntry): string {
  const canonicalUrl = `${SITE_ORIGIN}${entry.route === '/' ? '/' : entry.route}`;
  const keywordsMeta = entry.keywords.join(', ');
  const jsonLdStr = JSON.stringify(entry.jsonLd);

  let html = templateHtml;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlText(entry.title)}</title>`);
  html = html.replace(
    /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="description" content="${escapeHtmlAttr(entry.description)}" />`
  );
  html = html.replace(
    /<meta\s+name="keywords"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="keywords" content="${escapeHtmlAttr(keywordsMeta)}" />`
  );
  html = html.replace(
    /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
    `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}" />`
  );
  html = html.replace(
    /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}" />`
  );
  html = html.replace(
    /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:title" content="${escapeHtmlAttr(entry.title)}" />`
  );
  html = html.replace(
    /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:description" content="${escapeHtmlAttr(entry.description)}" />`
  );
  html = html.replace(
    /<meta\s+name="twitter:url"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="twitter:url" content="${escapeHtmlAttr(canonicalUrl)}" />`
  );
  html = html.replace(
    /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="twitter:title" content="${escapeHtmlAttr(entry.title)}" />`
  );
  html = html.replace(
    /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="twitter:description" content="${escapeHtmlAttr(entry.description)}" />`
  );
  html = html.replace(
    /<script\s+type="application\/ld\+json">[\s\S]*?<\/script>/i,
    `<script type="application/ld+json">${jsonLdStr}</script>`
  );
  html = html.replace(
    /<div\s+id="root"><\/div>/i,
    `<div id="root"></div>\n    <noscript>${renderStaticRouteMarkup(entry)}</noscript>`
  );

  return html;
}

function komuStaticPrerenderPlugin(): Plugin {
  return {
    name: 'komu-static-prerender',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      const indexHtmlPath = path.join(distDir, 'index.html');
      if (!fs.existsSync(indexHtmlPath)) return;

      const baseTemplate = fs.readFileSync(indexHtmlPath, 'utf8');
      const routes = buildPrerenderRoutes();

      for (const entry of routes) {
        const renderedHtml = injectPrerenderIntoTemplate(baseTemplate, entry);
        const targetPath = path.join(distDir, entry.filePath);
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, renderedHtml, 'utf8');
      }
      console.log(`[komu-static-prerender] Pre-rendered ${routes.length} static HTML routes into dist/`);
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'forum-logo.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'apple-touch-icon.png',
          'admin-manifest.webmanifest',
          'sw-push.js',
        ],
        manifest: false,
        workbox: {
          importScripts: ['/sw-push.js'],
          navigateFallback: null,
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          globIgnores: ['**/sw-push.js'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'classic',
        },
      }),
      komuStaticPrerenderPlugin(),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'react-vendor': ['react', 'react-dom', 'react-router-dom'],
            'firebase-vendor': ['firebase/app', 'firebase/auth', 'firebase/firestore'],
            'livekit-vendor': ['livekit-client', '@livekit/components-react', '@livekit/components-core', '@livekit/track-processors'],
            'media-export': ['mp4-muxer', '@breezystack/lamejs'],
            'ui-icons': ['lucide-react', 'motion'],
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
