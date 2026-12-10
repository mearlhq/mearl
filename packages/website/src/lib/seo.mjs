import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const NOINDEX_RE = /<meta\s+[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex[^"']*["'][^>]*>/i;
const NOINDEX_REV_RE = /<meta\s+[^>]*content=["'][^"']*noindex[^"']*["'][^>]*name=["']robots["'][^>]*>/i;
const LINK_TAG_RE = /<link\s+([^>]+)>/gi;
const ATTR_RE = /([a-zA-Z0-9:_-]+)=["']([^"']*)["']/g;

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function parseAttributes(rawAttrs) {
  const attrs = {};
  for (const match of rawAttrs.matchAll(ATTR_RE)) {
    attrs[match[1].toLowerCase()] = match[2];
  }
  return attrs;
}

const HEAD_RE = /<head\b[^>]*>([\s\S]*?)<\/head>/i;

/**
 * Extract canonical URL and hreflang alternates from a built HTML document.
 * Pages marked `noindex` or lacking a canonical URL (such as verification files) are excluded.
 */
export function extractIndexablePage(html) {
  const head = html.match(HEAD_RE)?.[1] ?? html;
  if (NOINDEX_RE.test(head) || NOINDEX_REV_RE.test(head)) return null;

  let canonical = '';
  const alternates = [];

  for (const match of head.matchAll(LINK_TAG_RE)) {
    const attrs = parseAttributes(match[1]);
    const rel = attrs.rel?.toLowerCase();
    if (rel === 'canonical' && attrs.href) {
      canonical = attrs.href;
    } else if (rel === 'alternate' && attrs.hreflang && attrs.href) {
      alternates.push({ hreflang: attrs.hreflang, href: attrs.href });
    }
  }

  if (!canonical) return null;
  alternates.sort((a, b) => a.hreflang.localeCompare(b.hreflang));
  return { loc: canonical, alternates };
}

function walkHtmlFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) walkHtmlFiles(fullPath, out);
    else if (entry.name.endsWith('.html')) out.push(fullPath);
  }
  return out;
}

export function collectSitemapEntries(distDir) {
  const byLoc = new Map();
  for (const file of walkHtmlFiles(distDir)) {
    const entry = extractIndexablePage(readFileSync(file, 'utf8'));
    if (entry && !byLoc.has(entry.loc)) {
      byLoc.set(entry.loc, entry);
    }
  }
  return [...byLoc.values()].sort((a, b) => a.loc.localeCompare(b.loc));
}

export function buildSitemapXml(entries) {
  const hasAlternates = entries.some(entry => entry.alternates.length > 0);
  const urlsetAttrs = hasAlternates
    ? 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml"'
    : 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

  const urls = entries.map(entry => {
    const lines = [`  <url>`, `    <loc>${escapeXml(entry.loc)}</loc>`];
    for (const alt of entry.alternates) {
      lines.push(
        `    <xhtml:link rel="alternate" hreflang="${escapeXml(alt.hreflang)}" href="${escapeXml(alt.href)}" />`,
      );
    }
    lines.push('  </url>');
    return lines.join('\n');
  });

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset ${urlsetAttrs}>\n${urls.join('\n')}\n</urlset>\n`;
}

export function buildRobotsTxt(siteUrl) {
  const url = siteUrl instanceof URL ? siteUrl : new URL(siteUrl);
  const basePath = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;
  const sitemapUrl = new URL('sitemap.xml', `${url.origin}${basePath}`).href;
  return [
    'User-agent: *',
    'Allow: /',
    `Disallow: ${basePath}bridge.html`,
    '',
    `Sitemap: ${sitemapUrl}`,
    '',
  ].join('\n');
}
