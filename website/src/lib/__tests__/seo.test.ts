import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildRobotsTxt,
  buildSitemapXml,
  buildStructuredData,
  collectSitemapEntries,
  extractIndexablePage,
  serializeJsonLd,
} from '../seo.mjs';

describe('website SEO generation', () => {
  it('extracts canonical URL and sorted hreflang alternates from indexable pages', () => {
    const html = `<!doctype html><html><head>
      <link rel="canonical" href="https://mearlhq.github.io/mearl/" />
      <link rel="alternate" hreflang="zh-CN" href="https://mearlhq.github.io/mearl/" />
      <link rel="alternate" hreflang="en" href="https://mearlhq.github.io/mearl/en.html" />
      <link rel="alternate" hreflang="x-default" href="https://mearlhq.github.io/mearl/" />
    </head></html>`;

    expect(extractIndexablePage(html)).toEqual({
      loc: 'https://mearlhq.github.io/mearl/',
      alternates: [
        { hreflang: 'en', href: 'https://mearlhq.github.io/mearl/en.html' },
        { hreflang: 'x-default', href: 'https://mearlhq.github.io/mearl/' },
        { hreflang: 'zh-CN', href: 'https://mearlhq.github.io/mearl/' },
      ],
    });
  });

  it('excludes noindex pages and verification files without canonical links', () => {
    expect(
      extractIndexablePage(
        '<html><head><meta name="robots" content="noindex" /><link rel="canonical" href="https://example.com/bridge.html" /></head></html>',
      ),
    ).toBeNull();
    expect(extractIndexablePage('google-site-verification: google123.html')).toBeNull();
  });

  it('collects indexable HTML pages from dist and builds valid sitemap.xml and robots.txt', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mearl-seo-test-'));
    try {
      mkdirSync(join(dir, 'en'), { recursive: true });
      writeFileSync(
        join(dir, 'index.html'),
        '<head><link rel="canonical" href="https://mearlhq.github.io/mearl/"><link rel="alternate" hreflang="en" href="https://mearlhq.github.io/mearl/en.html"></head>',
      );
      writeFileSync(
        join(dir, 'en.html'),
        '<head><link rel="canonical" href="https://mearlhq.github.io/mearl/en.html"><link rel="alternate" hreflang="zh-CN" href="https://mearlhq.github.io/mearl/"></head>',
      );
      writeFileSync(
        join(dir, 'bridge.html'),
        '<head><meta name="robots" content="noindex" /></head>',
      );
      writeFileSync(
        join(dir, 'en', 'index.html'),
        '<head><meta name="robots" content="noindex" /></head>',
      );
      writeFileSync(
        join(dir, 'google6df041177c91bb9c.html'),
        'google-site-verification: google6df041177c91bb9c.html',
      );

      const entries = collectSitemapEntries(dir);
      expect(entries.map(entry => entry.loc)).toEqual([
        'https://mearlhq.github.io/mearl/',
        'https://mearlhq.github.io/mearl/en.html',
      ]);

      const xml = buildSitemapXml(entries);
      expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
      expect(xml).toContain('<loc>https://mearlhq.github.io/mearl/</loc>');
      expect(xml).toContain('<loc>https://mearlhq.github.io/mearl/en.html</loc>');
      expect(xml).not.toContain('bridge.html');
      expect(xml).not.toContain('google6df041177c91bb9c');

      const robots = buildRobotsTxt('https://mearlhq.github.io/mearl/');
      expect(robots).toBe(
        [
          'User-agent: *',
          'Allow: /',
          'Disallow: /mearl/bridge.html',
          'Disallow: /mearl/tools/',
          '',
          'Sitemap: https://mearlhq.github.io/mearl/sitemap.xml',
          '',
        ].join('\n'),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('builds Schema.org JSON-LD graph for home and documentation pages', () => {
    const homeData = buildStructuredData({
      siteUrl: 'https://mearlhq.github.io/mearl/',
      canonicalUrl: 'https://mearlhq.github.io/mearl/en.html',
      homeUrl: 'https://mearlhq.github.io/mearl/en.html',
      title: 'Mearl — Browser, Desktop & Mobile Automation for AI Agents (CLI & MCP)',
      description: 'Automate signed-in Chrome, desktop apps, and phones.',
      locale: 'en',
      page: 'home',
      imageUrl: 'https://mearlhq.github.io/mearl/og-image.png',
      logoUrl: 'https://mearlhq.github.io/mearl/favicon.png',
      version: '3.11.0',
      repositoryUrl: 'https://github.com/mearlhq/mearl',
      sameAs: [
        'https://github.com/mearlhq/mearl',
        'https://github.com/mearlhq',
        'https://github.com/mearlhq/mearl',
      ],
      downloadUrl:
        'https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm',
    });

    expect(homeData['@context']).toBe('https://schema.org');
    expect(homeData['@graph'].map(node => node['@type'])).toEqual([
      'Organization',
      'WebSite',
      'SoftwareApplication',
    ]);
    expect(homeData['@graph'][0].sameAs).toEqual([
      'https://github.com/mearlhq/mearl',
      'https://github.com/mearlhq',
    ]);
    expect(homeData['@graph'][2]).toMatchObject({
      '@type': 'SoftwareApplication',
      name: 'Mearl',
      applicationCategory: 'DeveloperApplication',
      softwareVersion: '3.11.0',
      sameAs: 'https://github.com/mearlhq/mearl',
    });

    const guideData = buildStructuredData({
      siteUrl: 'https://mearlhq.github.io/mearl/',
      canonicalUrl: 'https://mearlhq.github.io/mearl/en/quick-start.html',
      homeUrl: 'https://mearlhq.github.io/mearl/en.html',
      title: 'Quick start · Mearl',
      description: 'Install Mearl and run your first command.',
      locale: 'en',
      page: 'quick-start',
      imageUrl: 'https://mearlhq.github.io/mearl/og-image.png',
    });
    expect(guideData['@graph'].map(node => node['@type'])).toEqual([
      'Organization',
      'WebSite',
      'TechArticle',
      'BreadcrumbList',
    ]);
    expect(guideData['@graph'][3].itemListElement[0].item).toBe(
      'https://mearlhq.github.io/mearl/en.html',
    );

    const installedData = buildStructuredData({
      siteUrl: 'https://mearlhq.github.io/mearl/',
      canonicalUrl: 'https://mearlhq.github.io/mearl/en/installed.html',
      homeUrl: 'https://mearlhq.github.io/mearl/en.html',
      title: 'Mearl · Installed',
      description: 'Extension installed.',
      locale: 'en',
      page: 'installed',
    });
    expect(installedData['@graph'].map(node => node['@type'])).toEqual([
      'Organization',
      'WebSite',
      'WebPage',
      'BreadcrumbList',
    ]);
    expect(installedData['@graph'][2]).toMatchObject({
      '@type': 'WebPage',
      name: 'Mearl · Installed',
    });

    const raw = { text: '</script><script>alert(1)</script>\u2028\u2029' };
    const serialized = serializeJsonLd(raw);
    expect(serialized).not.toContain('</script>');
    expect(serialized).toContain('\\u003c/script>');
    expect(serialized).not.toContain('\u2028');
    expect(serialized).not.toContain('\u2029');
    expect(JSON.parse(serialized)).toEqual(raw);
  });
});
