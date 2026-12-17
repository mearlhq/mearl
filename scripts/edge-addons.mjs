import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { storeZipVersion } from './chrome-webstore.mjs';
import { verifyRelease } from './ci-release.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const storeUrl = 'https://api.addons.microsoftedge.microsoft.com/v1/products';

function parseOperationId(location) {
  if (!location || typeof location !== 'string') return '';
  const trimmed = location.trim().replace(/\/+$/, '');
  const segment = trimmed.split('/').pop() ?? '';
  return /^[a-zA-Z0-9-]+$/.test(segment) ? segment : '';
}

function formatEdgeError(payload, fallback) {
  if (!payload || typeof payload !== 'object') return fallback;
  const parts = [];
  if (payload.errorCode) parts.push(payload.errorCode);
  if (payload.message) parts.push(payload.message);
  if (Array.isArray(payload.errors) && payload.errors.length) {
    parts.push(
      payload.errors
        .map(item => (typeof item === 'string' ? item : item?.message ?? JSON.stringify(item)))
        .join('; '),
    );
  }
  return parts.join(': ') || fallback;
}

export function edgeStoreRequest(productId, clientId, apiKey) {
  if (!/^[a-zA-Z0-9-]+$/.test(productId ?? '') || !clientId?.trim() || !apiKey?.trim()) {
    throw new Error('Configure EDGE_ADDONS_PRODUCT_ID, EDGE_ADDONS_CLIENT_ID, and EDGE_ADDONS_API_KEY.');
  }
  const base = `${storeUrl}/${productId}`;
  const authHeaders = {
    Authorization: `ApiKey ${apiKey.trim()}`,
    'X-ClientID': clientId.trim(),
  };

  return async (action, payload) => {
    let url;
    let method = 'GET';
    let body;
    const headers = { ...authHeaders };
    let timeoutMs = 30_000;

    switch (action) {
      case 'upload':
        url = `${base}/submissions/draft/package`;
        method = 'POST';
        headers['Content-Type'] = 'application/zip';
        body = payload;
        timeoutMs = 120_000;
        break;
      case 'uploadStatus':
        url = `${base}/submissions/draft/package/operations/${payload}`;
        break;
      case 'publish':
        url = `${base}/submissions`;
        method = 'POST';
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(payload ?? {});
        break;
      case 'publishStatus':
        url = `${base}/submissions/operations/${payload}`;
        break;
      default:
        throw new Error(`Unknown Edge Add-ons action: ${action}`);
    }

    const response = await fetch(url, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    }).catch(() => {
      throw new Error(`Edge Add-ons ${action} did not return a response. Check Partner Center before retrying.`);
    });

    if (!response.ok) {
      const rawBody = await response.text().catch(() => '');
      let result = null;
      try {
        result = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        result = null;
      }
      const fallback = rawBody.trim().slice(0, 300) || response.statusText || 'unknown error';
      throw new Error(
        `Edge Add-ons ${action} failed (HTTP ${response.status}): ${formatEdgeError(result, fallback)}`,
      );
    }

    if (action === 'upload' || action === 'publish') {
      const operationId = parseOperationId(response.headers.get('location'));
      if (!operationId) {
        throw new Error(`Edge Add-ons ${action} did not return a valid operation ID in the Location header.`);
      }
      return { operationId };
    }

    return response.json();
  };
}

async function pollOperation(request, statusAction, operationId, label, wait) {
  const deadline = Date.now() + 180_000;
  let result = await request(statusAction, operationId);
  while (result?.status === 'InProgress' && Date.now() < deadline) {
    await wait(3000);
    result = await request(statusAction, operationId);
  }
  if (result?.status !== 'Succeeded') {
    const detail = formatEdgeError(result, result?.status ?? 'unknown');
    throw new Error(`Edge Add-ons ${label} did not succeed: ${detail}. Check Partner Center before retrying.`);
  }
  return result;
}

export async function submitEdgeReview(request, bytes, version, wait = delay) {
  const { operationId: uploadOpId } = await request('upload', bytes);
  await pollOperation(request, 'uploadStatus', uploadOpId, 'package upload', wait);

  const { operationId: publishOpId } = await request('publish', {
    notes: `Automated release v${version} from mearlhq/mearl`,
  });
  const published = await pollOperation(request, 'publishStatus', publishOpId, 'submission', wait);
  return published.status;
}

export async function prepareEdgeZip(archivePath, releaseVersion) {
  const tempRoot = await mkdtemp(join(tmpdir(), 'mearl-edge-addons-'));
  try {
    const unpacked = join(tempRoot, 'unpacked');
    execFileSync('unzip', ['-q', archivePath, '-d', unpacked]);
    const manifestPath = join(unpacked, 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    const version = storeZipVersion(manifest, releaseVersion);
    delete manifest.key;
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    const edgeArchive = join(tempRoot, `mearl-edge-v${releaseVersion}.zip`);
    execFileSync('zip', ['-rq', edgeArchive, '.'], { cwd: unpacked });
    return { bytes: await readFile(edgeArchive), version };
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

async function main(artifacts, env) {
  const channel = env.RELEASE_CHANNEL ?? 'stable';
  if (channel !== 'stable' && channel !== 'patch') {
    throw new Error('Edge Add-ons submissions require a stable or patch release.');
  }
  const { release } = await verifyRelease(root, artifacts, channel, env);
  const filename = `mearl-chrome-v${release.version}.zip`;
  if (!release.assets.some(item => item.file === filename)) {
    throw new Error('The verified extension ZIP is missing.');
  }
  const archive = resolve(artifacts, filename);
  const { bytes, version } = await prepareEdgeZip(archive, release.version);
  const request = edgeStoreRequest(
    env.EDGE_ADDONS_PRODUCT_ID,
    env.EDGE_ADDONS_CLIENT_ID,
    env.EDGE_ADDONS_API_KEY,
  );
  const status = await submitEdgeReview(request, bytes, release.version);
  console.log(`Edge Add-ons version ${version}: ${status}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2], process.env).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
