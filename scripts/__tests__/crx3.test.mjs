import { generateKeyPairSync } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildChromeUpdateXml,
  deriveExtensionIdFromPrivateKey,
  packCrx3,
  parseChromeUpdateXml,
  prepareSelfHostedZip,
  verifyCrx3,
} from '../crx3.mjs';

const tempDirs = [];

function createTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'mearl-oss-crx-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('crx3', () => {
  it('strips manifest.key, packs a valid CRX3, verifies RSA signature and ID, and rejects tampering', () => {
    const dir = createTempDir();
    const extDir = join(dir, 'ext');
    const zipPath = join(dir, 'mearl-chrome-v3.11.2.zip');
    execFileSync('mkdir', ['-p', extDir]);
    writeFileSync(
      join(extDir, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Mearl',
        version: '3.11.2.65535',
        version_name: '3.11.2',
        minimum_chrome_version: '120',
        key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAfakekey',
      }),
    );
    writeFileSync(join(extDir, 'background.js'), 'console.log("ok");\n');
    execFileSync('zip', ['-Xqr', zipPath, '.'], { cwd: extDir });

    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    const prepared = prepareSelfHostedZip(zipPath);
    const { crxBytes, extensionId } = packCrx3(prepared.zipBytes, privateKey);
    expect(extensionId).toMatch(/^[a-p]{32}$/);
    expect(extensionId).toBe(deriveExtensionIdFromPrivateKey(privateKey));

    const verified = verifyCrx3(crxBytes, extensionId);
    const verifiedZipPath = join(dir, 'verified.zip');
    writeFileSync(verifiedZipPath, verified.zipBytes);
    const manifest = JSON.parse(execFileSync('unzip', ['-p', verifiedZipPath, 'manifest.json'], { encoding: 'utf8' }));
    expect(manifest.key).toBeUndefined();
    expect(manifest.version).toBe('3.11.2.65535');

    const tampered = Buffer.from(crxBytes);
    tampered[tampered.length - 1] ^= 0xff;
    expect(() => verifyCrx3(tampered, extensionId)).toThrow(/signature verification failed/i);
  });

  it('builds and parses Chrome update.xml with strict HTTPS and numeric version checks', () => {
    const extensionId = 'ollpnmnefgkhlmmmiglhadmoknigfpoc';
    const xml = buildChromeUpdateXml({
      extensionId,
      codebaseUrl: 'https://github.com/mearlhq/mearl/releases/download/v3.11.2/mearl-chrome-v3.11.2.crx',
      version: '3.11.2.65535',
    });
    expect(parseChromeUpdateXml(xml)).toEqual({
      extensionId,
      codebaseUrl: 'https://github.com/mearlhq/mearl/releases/download/v3.11.2/mearl-chrome-v3.11.2.crx',
      version: '3.11.2.65535',
      prodVersionMin: '120.0.0.0',
    });
  });
});
