import extensionPackage from '../../../packages/extension/package.json';
import site from '@mearl/preset/installation-site.json';
import { repositoryUrl } from './reference-docs.mjs';

let download: Promise<{ version: string; url: string } | undefined> | undefined;

export function latestExtensionDownload() {
  return (download ??= resolveDownload().catch(error => {
    const reason = error instanceof Error ? error.message.split('\n')[0] : error;
    if (!process.env.CI && !process.env.VITEST) {
      console.warn(
        `Could not resolve the offline Chrome extension ZIP (${reason}); falling back to local extension version ${extensionPackage.version}.`,
      );
      return extensionZip(extensionPackage.version);
    }
    console.warn('Could not resolve the offline Chrome extension ZIP:', reason);
    return undefined;
  }));
}

function extensionZip(version: unknown) {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-beta\.\d+)?$/.test(version)) {
    throw new Error('Invalid extension version');
  }
  return {
    version,
    url: `${repositoryUrl}/releases/download/v${version}/mearl-chrome-v${version}.zip`,
  };
}

async function fetchPagesConfig(url: URL): Promise<Response> {
  const timeoutMs = process.env.CI ? 8000 : 4000;
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (response.ok || response.status < 500 || attempt === 1) return response;
      lastError = new Error(`Could not read GitHub Pages configuration (HTTP ${response.status})`);
    } catch (error) {
      lastError = error;
      if (attempt === 1) throw error;
    }
  }
  throw lastError;
}

async function resolveDownload() {
  // Release builds supply the published version before Pages has been refreshed.
  if (process.env.MEARL_EXTENSION_RELEASE_VERSION)
    return extensionZip(process.env.MEARL_EXTENSION_RELEASE_VERSION);

  const response = await fetchPagesConfig(new URL('config.json', site.url));
  if (!response.ok)
    throw new Error(`Could not read GitHub Pages configuration (HTTP ${response.status})`);
  const config = await response.json();
  const release = extensionZip(config?.latestVersion);
  if (config.downloadUrl !== release.url) throw new Error('Invalid extension download URL');
  return release;
}
