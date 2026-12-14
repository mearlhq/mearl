import { afterEach, expect, it, vi } from 'vitest';
import { fetchBrowserExtensionRelease } from '../browserExtension';

vi.mock('../setupVersion.js', () => ({ SETUP_VERSION: '3.0.9-beta.2' }));
afterEach(() => vi.unstubAllEnvs());

it('resolves a published beta tarball for its exact version from the npm registry', async () => {
  vi.stubEnv('MEARL_EXTENSION_CONFIG_URL', '');
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      version: '3.0.9-beta.2',
      dist: {
        tarball: 'https://registry.npmjs.org/@mearl/extension/-/extension-3.0.9-beta.2.tgz',
        integrity:
          'sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
      },
    }),
  );
  await expect(fetchBrowserExtensionRelease(fetcher)).resolves.toEqual({
    archiveFormat: 'npm-tarball',
    version: '3.0.9-beta.2',
    archiveUrl: 'https://registry.npmjs.org/@mearl/extension/-/extension-3.0.9-beta.2.tgz',
    integrity:
      'sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
  });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    'https://registry.npmjs.org/%40mearl%2Fextension/3.0.9-beta.2',
    {
      cache: 'no-store',
      headers: { Accept: 'application/vnd.npm.install-v1+json, application/json' },
    },
  );
});

it('falls back to its pinned GitHub archive without a release config request when npm returns 404', async () => {
  vi.stubEnv('MEARL_EXTENSION_CONFIG_URL', '');
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 404 }));
  await expect(fetchBrowserExtensionRelease(fetcher)).resolves.toEqual({
    version: '3.0.9-beta.2',
    archiveUrl:
      'https://github.com/mearlhq/mearl/releases/download/v3.0.9-beta.2/mearl-chrome-v3.0.9-beta.2.zip',
  });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    'https://registry.npmjs.org/%40mearl%2Fextension/3.0.9-beta.2',
    {
      cache: 'no-store',
      headers: { Accept: 'application/vnd.npm.install-v1+json, application/json' },
    },
  );
});

it('honors an explicit configuration source for beta installations', async () => {
  vi.stubEnv('MEARL_EXTENSION_CONFIG_URL', 'https://updates.example.com/config.json');
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      latestVersion: '3.0.9-beta.3',
      downloadUrl: 'https://updates.example.com/mearl-chrome-v3.0.9-beta.3.zip',
    }),
  );
  await expect(fetchBrowserExtensionRelease(fetcher)).resolves.toMatchObject({
    version: '3.0.9-beta.3',
  });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://updates.example.com/config.json', {
    cache: 'no-store',
  });
});
