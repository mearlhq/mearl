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
    `Disallow: ${basePath}tools/`,
    '',
    `Sitemap: ${sitemapUrl}`,
    '',
  ].join('\n');
}

/**
 * @typedef {Object} StructuredDataOptions
 * @property {string | URL} siteUrl
 * @property {string} canonicalUrl
 * @property {string} [homeUrl]
 * @property {string} title
 * @property {string} description
 * @property {string} locale
 * @property {string} page
 * @property {string} [imageUrl]
 * @property {string} [logoUrl]
 * @property {string} [version]
 * @property {string} [repositoryUrl]
 * @property {string[]} [sameAs]
 * @property {string} [downloadUrl]
 */

/**
 * @param {StructuredDataOptions} options
 * @returns {{ '@context': string, '@graph': Array<Record<string, any>> }}
 */
export function buildStructuredData({
  siteUrl,
  canonicalUrl,
  homeUrl,
  title,
  description,
  locale,
  page,
  imageUrl,
  logoUrl,
  version,
  repositoryUrl,
  sameAs = [],
  downloadUrl,
}) {
  const rootUrl = siteUrl instanceof URL ? siteUrl.href : new URL(siteUrl).href;
  const orgId = `${rootUrl}#organization`;
  const websiteId = `${rootUrl}#website`;
  const uniqueSameAs = [...new Set(sameAs.filter(Boolean))];

  /** @type {Record<string, any>} */
  const organization = {
    '@type': 'Organization',
    '@id': orgId,
    name: 'Mearl',
    url: rootUrl,
    ...(logoUrl ? { logo: logoUrl } : {}),
    ...(uniqueSameAs.length > 0 ? { sameAs: uniqueSameAs } : {}),
  };

  /** @type {Record<string, any>} */
  const website = {
    '@type': 'WebSite',
    '@id': websiteId,
    name: 'Mearl',
    alternateName: ['MearlHQ', 'Mearl CLI'],
    url: rootUrl,
    inLanguage: ['zh-CN', 'en'],
    publisher: { '@id': orgId },
  };

  /** @type {Array<Record<string, any>>} */
  const graph = [organization, website];

  if (page === 'home') {
    graph.push({
      '@type': 'SoftwareApplication',
      '@id': `${rootUrl}#software`,
      name: 'Mearl',
      alternateName: ['Mearl CLI', 'Mearl MCP', 'Mearl Browser Extension'],
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'macOS, Windows, Linux',
      ...(version ? { softwareVersion: version } : {}),
      license: 'https://www.apache.org/licenses/LICENSE-2.0',
      url: canonicalUrl,
      ...(repositoryUrl ? { sameAs: repositoryUrl } : {}),
      ...(downloadUrl ? { downloadUrl } : {}),
      description,
      ...(imageUrl ? { image: imageUrl } : {}),
      inLanguage: locale,
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
      author: { '@id': orgId },
      publisher: { '@id': orgId },
    });
  } else {
    const isInstalled = page === 'installed';
    graph.push({
      '@type': isInstalled ? 'WebPage' : 'TechArticle',
      ...(isInstalled ? { name: title } : { headline: title }),
      description,
      url: canonicalUrl,
      inLanguage: locale,
      ...(imageUrl ? { image: imageUrl } : {}),
      isPartOf: { '@id': websiteId },
      author: { '@id': orgId },
      publisher: { '@id': orgId },
    });
    graph.push({
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: 'Mearl',
          item: homeUrl ?? rootUrl,
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: title,
          item: canonicalUrl,
        },
      ],
    });
  }

  return {
    '@context': 'https://schema.org',
    '@graph': graph,
  };
}

export function serializeJsonLd(data) {
  return JSON.stringify(data)
    .replaceAll('<', '\\u003c')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}
