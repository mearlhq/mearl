import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installNativeHost, uninstallNativeHost } from '../install.js';

const temporaryDirectories: string[] = [];

function createHostDirectory(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mearl-native-host-test-'));
  temporaryDirectories.push(directory);
  return directory;
}

function createArtifacts(directory: string, hostName: string): void {
  fs.writeFileSync(path.join(directory, `${hostName}.json`), '{}');
  fs.writeFileSync(path.join(directory, `${hostName}-launcher.sh`), '#!/bin/sh\n');
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('uninstallNativeHost', () => {
  it('removes only the selected integration artifacts', async () => {
    const hostDir = createHostDirectory();
    createArtifacts(hostDir, 'ai.mearl.skills');
    createArtifacts(hostDir, 'ai.mearl.mcp');

    await expect(
      uninstallNativeHost({ mode: 'skills', silent: true }, { hostDir, platform: 'darwin' }),
    ).resolves.toBe(true);

    expect(fs.existsSync(path.join(hostDir, 'ai.mearl.skills.json'))).toBe(false);
    expect(fs.existsSync(path.join(hostDir, 'ai.mearl.skills-launcher.sh'))).toBe(false);
    expect(fs.existsSync(path.join(hostDir, 'ai.mearl.mcp.json'))).toBe(true);
    expect(fs.existsSync(path.join(hostDir, 'ai.mearl.mcp-launcher.sh'))).toBe(true);
  });

  it('is idempotent when artifacts are already absent', async () => {
    const hostDir = createHostDirectory();

    await expect(
      uninstallNativeHost({ mode: 'both', silent: true }, { hostDir, platform: 'linux' }),
    ).resolves.toBe(true);
  });
});

describe('installNativeHost extraExtensionIds', () => {
  it('merges deduplicated extra extension IDs with default store IDs and enforces safety bounds', async () => {
    const fakeHome = createHostDirectory();
    const originalHome = process.env.HOME;
    const customId = 'a'.repeat(32);
    const secondCustomId = 'b'.repeat(32);
    process.env.HOME = fakeHome;
    try {
      await expect(
        installNativeHost({
          mode: 'skills',
          extraExtensionIds: [customId, customId, 'aoehhjnofngknnjefamjbplchbolghkm'],
          silent: true,
        }),
      ).resolves.toBe(true);

      const hostDir =
        process.platform === 'darwin'
          ? path.join(fakeHome, 'Library/Application Support/Google/Chrome/NativeMessagingHosts')
          : path.join(fakeHome, '.config/google-chrome/NativeMessagingHosts');
      const manifest = JSON.parse(
        fs.readFileSync(path.join(hostDir, 'ai.mearl.skills.json'), 'utf8'),
      );
      expect(manifest.allowed_origins).toEqual([
        'chrome-extension://aoehhjnofngknnjefamjbplchbolghkm/',
        'chrome-extension://cdobjbmmjoldanaaiakhoploddppmcoe/',
        'chrome-extension://ollpnmnefgkhlmmmiglhadmoknigfpoc/',
        `chrome-extension://${customId}/`,
      ]);

      // Reject empty string and characters outside Chrome's a-p base16 alphabet without writing artifacts.
      const cleanHome = createHostDirectory();
      process.env.HOME = cleanHome;
      await expect(
        installNativeHost({
          mode: 'skills',
          extraExtensionIds: [''],
          silent: true,
        }),
      ).resolves.toBe(false);
      await expect(
        installNativeHost({
          mode: 'skills',
          extraExtensionIds: ['z'.repeat(32)],
          silent: true,
        }),
      ).resolves.toBe(false);
      const cleanHostDir =
        process.platform === 'darwin'
          ? path.join(cleanHome, 'Library/Application Support/Google/Chrome/NativeMessagingHosts')
          : path.join(cleanHome, '.config/google-chrome/NativeMessagingHosts');
      expect(fs.existsSync(cleanHostDir)).toBe(false);
      process.env.HOME = fakeHome;

      // Reject more than 8 total allowed extension IDs (2 default store IDs + 7 extras = 9).
      const tooMany = Array.from({ length: 7 }, (_, i) => String.fromCharCode(97 + i).repeat(32));
      await expect(
        installNativeHost({
          mode: 'skills',
          extraExtensionIds: tooMany,
          silent: true,
        }),
      ).resolves.toBe(false);

      // Explicit custom primary ID still merges extraExtensionIds without forcing store IDs.
      await expect(
        installNativeHost({
          mode: 'skills',
          extensionId: customId,
          extraExtensionIds: [secondCustomId],
          silent: true,
        }),
      ).resolves.toBe(true);
      const customManifest = JSON.parse(
        fs.readFileSync(path.join(hostDir, 'ai.mearl.skills.json'), 'utf8'),
      );
      expect(customManifest.allowed_origins).toEqual([
        `chrome-extension://${customId}/`,
        `chrome-extension://${secondCustomId}/`,
      ]);
    } finally {
      if (originalHome === undefined) delete process.env.HOME;
      else process.env.HOME = originalHome;
    }
  });
});
