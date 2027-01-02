import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import { satteri } from '@astrojs/markdown-satteri';
import { localizedDocFile, referenceDocs } from './src/lib/reference-docs.mjs';
import { referenceLinksPlugin } from './src/lib/reference-links.mjs';
import { buildRobotsTxt, buildSitemapXml, collectSitemapEntries } from './src/lib/seo.mjs';
import { buildHostedTools, renderHostedToolHtml } from './src/lib/hosted-tools.mjs';

const site = JSON.parse(readFileSync(new URL('../packages/preset/installation-site.json', import.meta.url), 'utf8')).url;
const siteUrl = new URL(site);
if (siteUrl.protocol !== 'https:' || siteUrl.username || siteUrl.password || siteUrl.search || siteUrl.hash || !siteUrl.pathname.endsWith('/')) {
  throw new Error('Installation site must be an HTTPS directory URL');
}

export default defineConfig({
  site: siteUrl.origin,
  base: siteUrl.pathname,
  devToolbar: { enabled: false },
  output: 'static',
  markdown: {
    processor: satteri({ hastPlugins: [referenceLinksPlugin(siteUrl.pathname)] }),
    shikiConfig: { themes: { light: 'github-light', dark: 'github-dark' } },
  },
  build: { format: 'file', inlineStylesheets: 'always' },
  integrations: [{
    name: 'mearl-reference-watch',
    hooks: {
      'astro:server:setup': ({ server }) => {
        const repoRoot = new URL('../', import.meta.url);
        const sources = Object.values(referenceDocs).flatMap(file => [file, localizedDocFile(file, 'en')]);
        server.watcher.add(sources.map(file => fileURLToPath(new URL(file, repoRoot))));
      },
    },
  }, {
    name: 'mearl-hosted-tools',
    hooks: {
      'astro:server:setup': ({ server }) => {
        const repoRoot = fileURLToPath(new URL('../', import.meta.url));
        const prefix = new URL('tools/', siteUrl).pathname;
        server.middlewares.use(async (req, res, next) => {
          const rawUrl = req.url?.split('?', 1)[0] ?? '';
          if (!rawUrl.startsWith(prefix)) return next();
          const rest = rawUrl.slice(prefix.length).replace(/\/(?:index\.html)?$/, '');
          if (!rest || rest.includes('/')) return next();
          try {
            const html = await renderHostedToolHtml(repoRoot, rest, { fresh: true });
            if (!html) return next();
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(html);
          } catch (error) {
            next(error);
          }
        });
      },
      'astro:build:done': async ({ dir }) => {
        const repoRoot = fileURLToPath(new URL('../', import.meta.url));
        await buildHostedTools(repoRoot, fileURLToPath(dir));
      },
    },
  }, {
    name: 'mearl-site-metadata',
    hooks: {
      'astro:build:done': ({ dir }) => {
        writeFileSync(new URL('robots.txt', dir), buildRobotsTxt(siteUrl));
        writeFileSync(new URL('sitemap.xml', dir), buildSitemapXml(collectSitemapEntries(fileURLToPath(dir))));
      },
    },
  }],
});
