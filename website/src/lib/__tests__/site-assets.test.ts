import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { prepareSiteAssets } from '../site-assets.mjs';

const path = 'public/art/example.webp';
const url = 'https://example.com/example.webp';
const sha256 = createHash('sha256').update('original').digest('hex');
const assets = { [path]: { url, sha256 } };
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mearl-site-assets-'));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(root, { recursive: true, force: true });
});

it('downloads missing images, reuses verified files and repairs damaged ones', async () => {
  const fetchImage = vi.fn(async () => new Response('original'));
  vi.stubGlobal('fetch', fetchImage);
  await prepareSiteAssets(root, assets);
  await prepareSiteAssets(root, assets);
  expect(fetchImage).toHaveBeenCalledTimes(1);
  expect(fetchImage).toHaveBeenCalledWith(url, expect.anything());
  const file = join(root, path);
  await writeFile(file, 'truncated');
  await prepareSiteAssets(root, assets);
  expect(fetchImage).toHaveBeenCalledTimes(2);
  expect(await readFile(file, 'utf8')).toBe('original');
});

it('retries a CDN failure once and rejects transformed content before writing', async () => {
  const fetchImage = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response('transformed'));
  vi.stubGlobal('fetch', fetchImage);
  await expect(prepareSiteAssets(root, assets)).rejects.toThrow('SHA-256 mismatch');
  expect(fetchImage).toHaveBeenCalledTimes(2);
  await expect(readFile(join(root, path))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('reports the missing asset when the CDN stays unavailable', async () => {
  const fetchImage = vi.fn(async () => new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', fetchImage);
  await expect(prepareSiteAssets(root, assets)).rejects.toThrow(`${path} from ${url}: HTTP 404`);
  expect(fetchImage).toHaveBeenCalledTimes(2);
});

it('rejects destinations outside the image directories', async () => {
  const fetchImage = vi.fn();
  vi.stubGlobal('fetch', fetchImage);
  await expect(
    prepareSiteAssets(root, { 'public/../example.svg': { url, sha256 } }),
  ).rejects.toThrow('Invalid site image path');
  expect(fetchImage).not.toHaveBeenCalled();
});
