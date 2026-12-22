import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  nativeHostRegistrationCommands,
  ownedNativeHostExtensionIds,
  resolveNativeHostDirectory,
  uninstallNativeHostArtifacts,
} from '../nativeHost.js';

describe('resolveNativeHostDirectory', () => {
  it('resolves supported per-platform locations', () => {
    expect(
      resolveNativeHostDirectory({
        homedir: () => '/Users/test',
        platform: 'darwin',
      }),
    ).toBe('/Users/test/Library/Application Support/Google/Chrome/NativeMessagingHosts');
    expect(
      resolveNativeHostDirectory({
        homedir: () => '/home/test',
        platform: 'linux',
      }),
    ).toBe('/home/test/.config/google-chrome/NativeMessagingHosts');
  });
});

describe('uninstallNativeHostArtifacts', () => {
  it('removes both Unix manifest and launcher pairs', () => {
    const hostDir = '/host';
    const artifacts = new Set([
      path.join(hostDir, 'ai.mearl.skills.json'),
      path.join(hostDir, 'ai.mearl.skills-launcher.sh'),
      path.join(hostDir, 'ai.mearl.mcp.json'),
      path.join(hostDir, 'ai.mearl.mcp-launcher.sh'),
    ]);
    const unlinkSync = vi.fn((artifact: string) => artifacts.delete(artifact));

    expect(
      uninstallNativeHostArtifacts(
        { mode: 'both', silent: true },
        {
          existsSync: artifact => artifacts.has(artifact),
          hostDir,
          platform: 'linux',
          unlinkSync,
        },
      ),
    ).toBe(true);

    expect(unlinkSync).toHaveBeenCalledTimes(4);
    expect(artifacts.size).toBe(0);
  });

  it('removes the Windows registry key even when files are already absent', () => {
    const unregisterWindowsNativeHost = vi.fn();

    expect(
      uninstallNativeHostArtifacts(
        { mode: 'mcp', silent: true },
        {
          existsSync: () => false,
          hostDir: 'C:\\hosts',
          platform: 'win32',
          unregisterWindowsNativeHost,
        },
      ),
    ).toBe(true);

    expect(unregisterWindowsNativeHost).toHaveBeenCalledWith('ai.mearl.mcp');
  });
});

describe('nativeHostRegistrationCommands & ownedNativeHostExtensionIds', () => {
  it('round-trips existing custom extra extension IDs and appends distribution extra IDs without duplicating store IDs', () => {
    const existingExtra = 'a'.repeat(32);
    const distExtra = 'b'.repeat(32);
    const owned = ownedNativeHostExtensionIds('/pkg/native-host', {}, mode =>
      mode === 'skills'
        ? {
            hostPath: '/pkg/native-host/dist/index.js',
            extensionId: 'aoehhjnofngknnjefamjbplchbolghkm',
            extensionIds: [
              'aoehhjnofngknnjefamjbplchbolghkm',
              'cdobjbmmjoldanaaiakhoploddppmcoe',
              existingExtra,
            ],
          }
        : undefined,
    );

    expect(nativeHostRegistrationCommands(owned, [distExtra, existingExtra])).toEqual([
      {
        mode: 'skills',
        args: [
          '--init',
          '--mode',
          'skills',
          '--extension-id',
          'aoehhjnofngknnjefamjbplchbolghkm',
          '--extra-extension-id',
          existingExtra,
          '--extra-extension-id',
          distExtra,
        ],
      },
    ]);
  });

  it('passes only --extra-extension-id for fresh default installations with distribution extras', () => {
    const distExtra = 'c'.repeat(32);
    expect(nativeHostRegistrationCommands({}, [distExtra])).toEqual([
      {
        mode: 'skills',
        args: ['--init', '--mode', 'skills', '--extra-extension-id', distExtra],
      },
    ]);
  });
});
