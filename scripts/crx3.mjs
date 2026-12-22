import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CRX3_MAGIC = Buffer.from('Cr24', 'ascii');
const CRX3_VERSION = 3;
const CRX3_SIGNED_DATA_PREFIX = Buffer.from('CRX3 SignedData\0', 'ascii');
export const CHROME_EXTENSION_ID_PATTERN = /^[a-p]{32}$/;

function encodeVarint(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid protobuf varint: ${value}`);
  }
  const bytes = [];
  let remaining = value;
  while (remaining >= 0x80) {
    bytes.push((remaining & 0x7f) | 0x80);
    remaining = Math.floor(remaining / 128);
  }
  bytes.push(remaining);
  return Buffer.from(bytes);
}

function encodeLengthDelimitedField(fieldNumber, payload) {
  const tag = encodeVarint(fieldNumber * 8 + 2);
  const length = encodeVarint(payload.length);
  return Buffer.concat([tag, length, payload]);
}

function decodeVarint(buffer, offset) {
  let result = 0;
  let multiplier = 1;
  let pos = offset;
  while (pos < buffer.length) {
    const byte = buffer[pos++];
    result += (byte & 0x7f) * multiplier;
    if ((byte & 0x80) === 0) return { value: result, nextOffset: pos };
    multiplier *= 128;
    if (multiplier > Number.MAX_SAFE_INTEGER) {
      throw new Error('Protobuf varint overflow');
    }
  }
  throw new Error('Truncated protobuf varint');
}

function decodeLengthDelimitedFields(buffer) {
  const fields = [];
  let offset = 0;
  while (offset < buffer.length) {
    const { value: key, nextOffset: afterKey } = decodeVarint(buffer, offset);
    const wireType = key & 0x07;
    const fieldNumber = Math.floor(key / 8);
    if (wireType === 2) {
      const { value: length, nextOffset: start } = decodeVarint(buffer, afterKey);
      const end = start + length;
      if (end > buffer.length) throw new Error('Truncated protobuf field');
      fields.push({ fieldNumber, value: buffer.subarray(start, end) });
      offset = end;
    } else if (wireType === 0) {
      const { nextOffset } = decodeVarint(buffer, afterKey);
      offset = nextOffset;
    } else if (wireType === 1) {
      offset = afterKey + 8;
      if (offset > buffer.length) throw new Error('Truncated 64-bit protobuf field');
    } else if (wireType === 5) {
      offset = afterKey + 4;
      if (offset > buffer.length) throw new Error('Truncated 32-bit protobuf field');
    } else {
      throw new Error(`Unsupported protobuf wire type: ${wireType}`);
    }
  }
  return fields;
}

export function crxIdBytesToExtensionId(crxIdBytes) {
  if (crxIdBytes.length !== 16) {
    throw new Error(`Expected 16-byte CRX ID, got ${crxIdBytes.length}`);
  }
  let id = '';
  for (const byte of crxIdBytes) {
    id += String.fromCharCode(97 + ((byte >> 4) & 0x0f));
    id += String.fromCharCode(97 + (byte & 0x0f));
  }
  return id;
}

export function deriveCrxIdBytesFromPublicKeyDer(publicKeyDer) {
  return createHash('sha256').update(publicKeyDer).digest().subarray(0, 16);
}

export function deriveExtensionIdFromPublicKeyDer(publicKeyDer) {
  return crxIdBytesToExtensionId(deriveCrxIdBytesFromPublicKeyDer(publicKeyDer));
}

export function normalizePrivateKeyPem(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('-----BEGIN ')) {
    return trimmed.replace(/\\n/g, '\n');
  }
  const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
  if (decoded.includes('-----BEGIN ')) {
    return decoded;
  }
  throw new Error('Invalid CRX private key: expected PEM or base64-encoded PEM');
}

export function deriveExtensionIdFromPrivateKey(privateKeyInput) {
  const pem = normalizePrivateKeyPem(privateKeyInput);
  const privateKey = createPrivateKey(pem);
  if (privateKey.asymmetricKeyType !== 'rsa') {
    throw new Error(`CRX3 signing requires an RSA private key, got ${privateKey.asymmetricKeyType ?? 'unknown'}`);
  }
  const publicKeyDer = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  return deriveExtensionIdFromPublicKeyDer(publicKeyDer);
}

/**
 * Remove manifest.key before signing with an independent self-hosted private key so Chrome
 * does not reject the CRX3 for mismatched public keys.
 */
export function prepareSelfHostedZip(zipPath) {
  const staging = mkdtempSync(join(tmpdir(), 'mearl-crx-zip-'));
  try {
    const unpackedDir = join(staging, 'unpacked');
    execFileSync('unzip', ['-q', zipPath, '-d', unpackedDir], { stdio: 'pipe' });
    const manifestPath = join(unpackedDir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (typeof manifest.version !== 'string' || !manifest.version) {
      throw new Error('Extension manifest.json is missing version');
    }
    delete manifest.key;
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const repackedZipPath = join(staging, 'extension.zip');
    execFileSync('zip', ['-Xqr', repackedZipPath, '.'], {
      cwd: unpackedDir,
      env: { ...process.env, TZ: 'UTC' },
      stdio: 'pipe',
    });
    const minChromeRaw =
      typeof manifest.minimum_chrome_version === 'string' && manifest.minimum_chrome_version.trim()
        ? manifest.minimum_chrome_version.trim()
        : '120';
    const prodVersionMin = /^\d+$/.test(minChromeRaw) ? `${minChromeRaw}.0.0.0` : minChromeRaw;
    return {
      zipBytes: readFileSync(repackedZipPath),
      manifestVersion: manifest.version,
      releaseVersion: manifest.version_name ?? manifest.version,
      prodVersionMin,
    };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export function packCrx3(zipBytes, privateKeyInput) {
  const pem = normalizePrivateKeyPem(privateKeyInput);
  const privateKey = createPrivateKey(pem);
  if (privateKey.asymmetricKeyType !== 'rsa') {
    throw new Error(`CRX3 signing requires an RSA private key, got ${privateKey.asymmetricKeyType ?? 'unknown'}`);
  }
  const publicKeyDer = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  const crxIdBytes = deriveCrxIdBytesFromPublicKeyDer(publicKeyDer);
  const extensionId = crxIdBytesToExtensionId(crxIdBytes);

  const signedHeaderData = encodeLengthDelimitedField(1, crxIdBytes);
  const signedHeaderLength = Buffer.alloc(4);
  signedHeaderLength.writeUInt32LE(signedHeaderData.length, 0);

  const signedPayload = Buffer.concat([
    CRX3_SIGNED_DATA_PREFIX,
    signedHeaderLength,
    signedHeaderData,
    zipBytes,
  ]);
  const signature = sign('sha256', signedPayload, privateKey);

  const asymmetricKeyProof = Buffer.concat([
    encodeLengthDelimitedField(1, publicKeyDer),
    encodeLengthDelimitedField(2, signature),
  ]);
  const crxHeader = Buffer.concat([
    encodeLengthDelimitedField(2, asymmetricKeyProof),
    encodeLengthDelimitedField(10000, signedHeaderData),
  ]);

  const versionBytes = Buffer.alloc(4);
  versionBytes.writeUInt32LE(CRX3_VERSION, 0);
  const headerSizeBytes = Buffer.alloc(4);
  headerSizeBytes.writeUInt32LE(crxHeader.length, 0);

  return {
    crxBytes: Buffer.concat([CRX3_MAGIC, versionBytes, headerSizeBytes, crxHeader, zipBytes]),
    extensionId,
    publicKeyDer,
  };
}

export function verifyCrx3(crxBytes, expectedExtensionId) {
  if (crxBytes.length < 12) {
    throw new Error('CRX3 archive is too short');
  }
  if (!crxBytes.subarray(0, 4).equals(CRX3_MAGIC)) {
    throw new Error('Invalid CRX3 magic header');
  }
  const version = crxBytes.readUInt32LE(4);
  if (version !== CRX3_VERSION) {
    throw new Error(`Unsupported CRX version: ${version}`);
  }
  const headerSize = crxBytes.readUInt32LE(8);
  const zipOffset = 12 + headerSize;
  if (zipOffset >= crxBytes.length) {
    throw new Error('Invalid CRX3 header size');
  }

  const headerBytes = crxBytes.subarray(12, zipOffset);
  const zipBytes = crxBytes.subarray(zipOffset);
  const headerFields = decodeLengthDelimitedFields(headerBytes);
  const signedHeaderData = headerFields.find(field => field.fieldNumber === 10000)?.value;
  if (!signedHeaderData) {
    throw new Error('CRX3 header is missing signed_header_data');
  }
  const signedDataFields = decodeLengthDelimitedFields(signedHeaderData);
  const crxIdBytes = signedDataFields.find(field => field.fieldNumber === 1)?.value;
  if (!crxIdBytes || crxIdBytes.length !== 16) {
    throw new Error('CRX3 signed_header_data is missing 16-byte crx_id');
  }
  const extensionId = crxIdBytesToExtensionId(crxIdBytes);
  if (expectedExtensionId && extensionId !== expectedExtensionId) {
    throw new Error(`CRX3 extension ID mismatch: expected ${expectedExtensionId}, got ${extensionId}`);
  }

  const signedHeaderLength = Buffer.alloc(4);
  signedHeaderLength.writeUInt32LE(signedHeaderData.length, 0);
  const signedPayload = Buffer.concat([
    CRX3_SIGNED_DATA_PREFIX,
    signedHeaderLength,
    signedHeaderData,
    zipBytes,
  ]);

  const rsaProofs = headerFields.filter(field => field.fieldNumber === 2);
  if (rsaProofs.length === 0) {
    throw new Error('CRX3 header is missing RSA proof');
  }

  let matchedProof = false;
  for (const proof of rsaProofs) {
    const proofFields = decodeLengthDelimitedFields(proof.value);
    const publicKeyDer = proofFields.find(field => field.fieldNumber === 1)?.value;
    const signature = proofFields.find(field => field.fieldNumber === 2)?.value;
    if (!publicKeyDer || !signature) continue;
    if (deriveExtensionIdFromPublicKeyDer(publicKeyDer) !== extensionId) continue;
    const publicKey = createPublicKey({ key: publicKeyDer, format: 'der', type: 'spki' });
    if (publicKey.asymmetricKeyType !== 'rsa') {
      throw new Error(`CRX3 RSA proof contains non-RSA public key: ${publicKey.asymmetricKeyType ?? 'unknown'}`);
    }
    if (!verify('sha256', signedPayload, publicKey, signature)) {
      throw new Error('CRX3 RSA-SHA256 signature verification failed');
    }
    matchedProof = true;
    break;
  }
  if (!matchedProof) {
    throw new Error('CRX3 has no RSA proof matching signed crx_id');
  }

  return { extensionId, zipBytes };
}

function escapeXmlAttribute(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function buildChromeUpdateXml({ extensionId, codebaseUrl, version, prodVersionMin = '120.0.0.0' }) {
  if (!CHROME_EXTENSION_ID_PATTERN.test(extensionId)) {
    throw new Error(`Invalid Chrome extension ID: ${extensionId}`);
  }
  const parsedUrl = new URL(codebaseUrl);
  if (parsedUrl.protocol !== 'https:') {
    throw new Error(`Chrome update codebase URL must use HTTPS: ${codebaseUrl}`);
  }
  if (!/^\d+(?:\.\d+){0,3}$/.test(version)) {
    throw new Error(`Chrome update version must be dotted numeric: ${version}`);
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">',
    `  <app appid="${escapeXmlAttribute(extensionId)}">`,
    `    <updatecheck codebase="${escapeXmlAttribute(parsedUrl.href)}" version="${escapeXmlAttribute(version)}" prodversionmin="${escapeXmlAttribute(prodVersionMin)}" />`,
    '  </app>',
    '</gupdate>',
    '',
  ].join('\n');
}

export function parseChromeUpdateXml(xml) {
  const appTagMatch = /<app\b[^>]*\bappid="([a-p]{32})"[^>]*>/.exec(xml);
  const updateCheckMatch = /<updatecheck\b([^>]*)\/?>/.exec(xml);
  const updateAttrs = updateCheckMatch?.[1] ?? '';
  const codebaseMatch = /\bcodebase="([^"]+)"/.exec(updateAttrs);
  const versionMatch = /\bversion="([^"]+)"/.exec(updateAttrs);
  const prodMinMatch = /\bprodversionmin="([^"]+)"/.exec(updateAttrs);
  if (!appTagMatch || !codebaseMatch || !versionMatch) {
    throw new Error('Invalid Chrome update.xml: missing appid, codebase, or version');
  }
  return {
    extensionId: appTagMatch[1],
    codebaseUrl: codebaseMatch[1],
    version: versionMatch[1],
    ...(prodMinMatch ? { prodVersionMin: prodMinMatch[1] } : {}),
  };
}
