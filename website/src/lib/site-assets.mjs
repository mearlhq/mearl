import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

// Only dev and build need images. Keep the deployed URLs and CSS imports same-origin.
export async function prepareSiteAssets(root, assets) {
  await Promise.all(Object.entries(assets).map(async ([path, { url, sha256 }]) => {
    if (!/^(?:public\/(?:art\/|icons\/)?|src\/assets\/)[\w-]+\.(?:png|webp|svg)$/.test(path)) {
      throw new Error(`Invalid site image path: ${path}`);
    }
    const file = join(root, path);
    try {
      if (digest(await readFile(file)) === sha256) return;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }

    // Retry a transient CDN error once. Never publish a partial or transformed image.
    const bytes = await download(url).catch(() => download(url)).catch(error => {
      throw new Error(`Could not download ${path} from ${url}: ${error.message}`, { cause: error });
    });
    if (digest(bytes) !== sha256) throw new Error(`SHA-256 mismatch for ${path} from ${url}`);
    await mkdir(dirname(file), { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, bytes);
      await rename(temp, file);
    } finally {
      await rm(temp, { force: true });
    }
  }));
}
