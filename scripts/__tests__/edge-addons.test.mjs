import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { edgeStoreRequest, prepareEdgeZip, submitEdgeReview } from '../edge-addons.mjs';

const version = '3.10.3';
const zip = Buffer.from('verified edge extension archive');

afterEach(() => vi.unstubAllGlobals());

it('strips manifest.key while validating the stable release manifest', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'mearl-edge-test-'));
  try {
    const manifest = {
      manifest_version: 3,
      version: '3.10.3.65535',
      version_name: '3.10.3',
      key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A',
      optional_host_permissions: ['<all_urls>'],
    };
    await writeFile(join(tempDir, 'manifest.json'), JSON.stringify(manifest));
    const archive = join(tempDir, 'mearl-chrome-v3.10.3.zip');
    execFileSync('zip', ['-q', archive, 'manifest.json'], { cwd: tempDir });

    const { bytes, version: crxVersion } = await prepareEdgeZip(archive, version);
    expect(crxVersion).toBe('3.10.3.65535');

    const edgeZipPath = join(tempDir, 'edge.zip');
    await writeFile(edgeZipPath, bytes);
    const extracted = JSON.parse(execFileSync('unzip', ['-p', edgeZipPath, 'manifest.json'], { encoding: 'utf8' }));
    expect(extracted.key).toBeUndefined();
    expect(extracted.version).toBe('3.10.3.65535');

    const original = JSON.parse(execFileSync('unzip', ['-p', archive, 'manifest.json'], { encoding: 'utf8' }));
    expect(original.key).toBe(manifest.key);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

it('uploads the package, polls until succeeded, publishes the draft, and polls publish status', async () => {
  const productId = '50cc6a22-6c81-47ee-8654-8155bcf83eb6';
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 202, headers: { Location: 'op-upload-1' } }))
    .mockResolvedValueOnce(Response.json({ status: 'InProgress' }))
    .mockResolvedValueOnce(Response.json({ status: 'Succeeded' }))
    .mockResolvedValueOnce(
      new Response(null, {
        status: 202,
        headers: { Location: `/v1/products/${productId}/submissions/operations/op-pub-2` },
      }),
    )
    .mockResolvedValueOnce(Response.json({ status: 'Succeeded' }));
  vi.stubGlobal('fetch', fetch);

  const request = edgeStoreRequest(productId, 'client-id', 'api-key');
  await expect(submitEdgeReview(request, zip, version, async () => {})).resolves.toBe('Succeeded');

  const base = `https://api.addons.microsoftedge.microsoft.com/v1/products/${productId}`;
  expect(fetch.mock.calls.map(([url, { method }]) => [url, method])).toEqual([
    [`${base}/submissions/draft/package`, 'POST'],
    [`${base}/submissions/draft/package/operations/op-upload-1`, 'GET'],
    [`${base}/submissions/draft/package/operations/op-upload-1`, 'GET'],
    [`${base}/submissions`, 'POST'],
    [`${base}/submissions/operations/op-pub-2`, 'GET'],
  ]);
  expect(fetch.mock.calls[0][1].headers).toMatchObject({
    Authorization: 'ApiKey api-key',
    'X-ClientID': 'client-id',
    'Content-Type': 'application/zip',
  });
});

it('stops without publishing when package upload validation fails', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce({ operationId: 'op-upload-1' })
    .mockResolvedValueOnce({ status: 'Failed', errorCode: 'InvalidPackage', message: 'Manifest rejected' });

  await expect(submitEdgeReview(request, zip, version, async () => {})).rejects.toThrow(
    'InvalidPackage: Manifest rejected',
  );
  expect(request.mock.calls).toEqual([
    ['upload', zip],
    ['uploadStatus', 'op-upload-1'],
  ]);
});

it('rejects missing Edge Add-ons credentials', () => {
  expect(() => edgeStoreRequest('', 'client', 'key')).toThrow('EDGE_ADDONS_PRODUCT_ID');
  expect(() => edgeStoreRequest('50cc6a22-6c81-47ee-8654-8155bcf83eb6', '', 'key')).toThrow('EDGE_ADDONS_CLIENT_ID');
  expect(() => edgeStoreRequest('50cc6a22-6c81-47ee-8654-8155bcf83eb6', 'client', '')).toThrow('EDGE_ADDONS_API_KEY');
});

it('preserves plain-text HTTP error bodies and rejects missing Location headers', async () => {
  const productId = '50cc6a22-6c81-47ee-8654-8155bcf83eb6';
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response('Unauthorized API key', { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status: 202 }));
  vi.stubGlobal('fetch', fetch);

  const request = edgeStoreRequest(productId, 'client-id', 'api-key');
  await expect(request('upload', zip)).rejects.toThrow('HTTP 401): Unauthorized API key');
  await expect(request('upload', zip)).rejects.toThrow('Location header');
});

it('fails when publish status reports Failed', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce({ operationId: 'op-upload-1' })
    .mockResolvedValueOnce({ status: 'Succeeded' })
    .mockResolvedValueOnce({ operationId: 'op-pub-2' })
    .mockResolvedValueOnce({ status: 'Failed', message: 'Submission conflict' });

  await expect(submitEdgeReview(request, zip, version, async () => {})).rejects.toThrow(
    'Submission conflict',
  );
});
