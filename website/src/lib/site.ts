import extensionPackage from '../../../packages/extension/package.json';
import installationSite from '@mearl/preset/installation-site.json';
import {
  localizedDocFile,
  localePrefix,
  referenceDocs,
  referenceRoute,
  repositoryUrl,
} from './reference-docs.mjs';
import { siteCopy } from './site-copy';

export type Locale = 'en' | 'zh-CN';
export const guidePages = [
  'introduction',
  'installation',
  'quick-start',
  'browsers',
  'browser-automation',
  'web-debugging',
  'authenticated-requests',
  'emulation',
  'desktop-and-mobile',
  'ego-lite',
  'skill-plugins',
  'bb-browser',
  'opencli',
] as const;
export type Guide = (typeof guidePages)[number];
export type Reference = keyof typeof referenceDocs;
export type Page = 'home' | 'extension' | 'installed' | Guide | `reference/${Reference}`;

export { repositoryUrl };
export const chromeStoreUrl = `https://chromewebstore.google.com/detail/mearl/${installationSite.extensionId}`;
export const edgeStoreUrl = installationSite.edgeExtensionId
  ? `https://microsoftedge.microsoft.com/addons/detail/${installationSite.edgeExtensionId}`
  : undefined;
export const softwareVersion = extensionPackage.version;
export const officialSameAs = [
  repositoryUrl,
  'https://github.com/mearlhq',
  chromeStoreUrl,
  edgeStoreUrl,
  'https://www.npmjs.com/org/mearl',
].filter((url): url is string => Boolean(url));
export const releaseLine = extensionPackage.version.split('.').slice(0, 2).join('.');
export const setupCommand = 'npx @mearl/setup';
export const firstTask = `mearl run <<'JS'
const { tabId } = await mearl
  .tabOpen({
    url: 'https://example.com',
  });
const page = await mearl
  .pageSnapshot({ tabId });
console.log(page.snapshot);
JS`;

export const siteBase = import.meta.env.BASE_URL.replace(/\/?$/, '/');

export function sitePath(locale: Locale, page: Page = 'home') {
  if (page === 'home') return siteBase + (locale === 'zh-CN' ? 'zh.html' : '');
  return siteBase + localePrefix(locale) + `${page}.html`;
}

export function docPath(locale: Locale, path: string, anchor = '') {
  const file = localizedDocFile(path, locale);
  const route = referenceRoute(file);
  return (route ? siteBase + route : `${repositoryUrl}/blob/main/${file}`) + anchor;
}

export function referenceLinks(locale: Locale) {
  const t = siteCopy[locale];
  return [
    { label: t.skillPlugins, page: 'skill-plugins', href: sitePath(locale, 'skill-plugins') },
    {
      label: t.providerDevelopment,
      page: 'reference/providers',
      href: sitePath(locale, 'reference/providers'),
    },
    {
      label: t.appProfileDevelopment,
      page: 'reference/app-profiles',
      href: sitePath(locale, 'reference/app-profiles'),
    },
    { label: t.cli, page: 'reference/cli-sdk', href: docPath(locale, referenceDocs['cli-sdk']) },
  ] satisfies Array<{ label: string; page: Page; href: string }>;
}

export function docsNavigation(locale: Locale) {
  const t = siteCopy[locale];
  return [
    {
      label: t.gettingStarted,
      links: [
        { page: 'introduction', label: t.intro },
        { page: 'installation', label: t.install },
        { page: 'quick-start', label: t.quickstart },
        { page: 'extension', label: t.chromeExtension },
        { page: 'browsers', label: t.connections },
      ],
    },
    {
      label: t.workflows,
      links: [
        { page: 'browser-automation', label: t.automation },
        { page: 'web-debugging', label: t.debugging },
        { page: 'authenticated-requests', label: t.authenticatedRequests },
        { page: 'emulation', label: t.emulation },
        { page: 'desktop-and-mobile', label: t.desktopAndMobile },
      ],
    },
    {
      label: t.integrations,
      links: [
        { page: 'reference/skills', label: t.skills },
        { page: 'reference/mcp', label: t.mcp },
        { page: 'ego-lite', label: 'EgoLite' },
        { page: 'bb-browser', label: t.bbAdapters },
        { page: 'opencli', label: t.opencliAdapters },
      ],
    },
  ] satisfies Array<{ label: string; links: Array<{ page: Page; label: string }> }>;
}
