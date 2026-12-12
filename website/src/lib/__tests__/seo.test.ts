import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildRobotsTxt,
  buildSitemapXml,
  collectSitemapEntries,
  extractIndexablePage,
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
          '',
          'Sitemap: https://mearlhq.github.io/mearl/sitemap.xml',
          '',
        ].join('\n'),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
