import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  MEARL_NATIVE_HOST_NAMES,
  readNativeHostRegistration,
  resolveNativeHostDirectory,
  type NativeHostIntegrationMode,
} from '@mearl/client/native-host';

export { MEARL_NATIVE_HOST_NAMES, resolveNativeHostDirectory, type NativeHostIntegrationMode };

const installationSite = createRequire(import.meta.url)('@mearl/preset/installation-site.json') as {
  extensionId: string;
  edgeExtensionId: string;
  crxExtensionId: string;
};
const DEFAULT_STORE_EXTENSION_IDS = new Set([
  installationSite.extensionId,
  installationSite.edgeExtensionId,
  installationSite.crxExtensionId,
]);

export type NativeHostExtensionIds = Partial<
  Record<NativeHostIntegrationMode, string | readonly string[]>
>;

function registrationPath(filePath: string): string {
  try {
    return fs.realpathSync(filePath);
  } catch {
    return path.resolve(filePath);
  }
}

// Read registrations before npm can replace the launcher's versioned package path.
export function ownedNativeHostExtensionIds(
  packageRoot: string | undefined,
  env: NodeJS.ProcessEnv,
  readRegistration = readNativeHostRegistration,
): NativeHostExtensionIds {
  const extensionIds: NativeHostExtensionIds = {};
  if (!packageRoot) return extensionIds;
  const entry = registrationPath(path.join(packageRoot, 'dist', 'index.js'));
  for (const mode of ['skills', 'mcp'] as const) {
    const registration = readRegistration(mode, { env });
    if (registration && registrationPath(registration.hostPath) === entry) {
      const ids =
        Array.isArray(registration.extensionIds) && registration.extensionIds.length > 0
          ? registration.extensionIds
          : [registration.extensionId];
      extensionIds[mode] = ids.length === 1 ? ids[0] : [...ids];
    }
  }
  return extensionIds;
}

export function nativeHostRegistrationCommands(
  extensionIds: NativeHostExtensionIds,
  extraExtensionIds: readonly string[] = [],
) {
  const modes = extensionIds.mcp ? (['skills', 'mcp'] as const) : (['skills'] as const);
  return modes.map(mode => {
    const args = ['--init', '--mode', mode];
    const existing = extensionIds[mode];
    const existingList =
      existing === undefined ? [] : Array.isArray(existing) ? [...existing] : [existing];
    const primary = existingList[0];
    if (primary) {
      args.push('--extension-id', primary);
    }
    const baseCovered = new Set(
      !primary || primary === installationSite.extensionId
        ? [...DEFAULT_STORE_EXTENSION_IDS]
        : [primary],
    );
    const mergedExtras = [...new Set([...existingList.slice(1), ...extraExtensionIds])].filter(
      id => !baseCovered.has(id),
    );
    for (const extraId of mergedExtras) {
      args.push('--extra-extension-id', extraId);
    }
    return { mode, args };
  });
}

export interface NativeHostCleanupOptions {
  mode?: NativeHostIntegrationMode | 'both';
  silent?: boolean;
}

export interface NativeHostCleanupDependencies {
  env?: NodeJS.ProcessEnv;
  existsSync?: typeof fs.existsSync;
  homedir?: () => string;
  hostDir?: string;
  platform?: NodeJS.Platform;
  unlinkSync?: typeof fs.unlinkSync;
  unregisterWindowsNativeHost?: (hostName: string) => void;
  writeLine?: (line: string) => void;
}

function unregisterWindowsNativeHost(hostName: string): void {
  const registryKey = `HKCU\\SOFTWARE\\Google\\Chrome\\NativeMessagingHosts\\${hostName}`;
  try {
    execFileSync('reg', ['delete', registryKey, '/f'], { stdio: 'pipe' });
  } catch {
    // A missing registry key is already the desired state.
  }
}

export function uninstallNativeHostArtifacts(
  options: NativeHostCleanupOptions = {},
  dependencies: NativeHostCleanupDependencies = {},
): boolean {
  const { mode = 'both', silent = false } = options;
  if (mode === 'both') {
    return (['skills', 'mcp'] as const)
      .map(integrationMode =>
        uninstallNativeHostArtifacts({ ...options, mode: integrationMode }, dependencies),
      )
      .every(Boolean);
  }

  const writeLine = dependencies.writeLine ?? (line => console.error(line));
  const log = (line: string): void => {
    if (!silent) writeLine(line);
  };

  try {
    const existsSync = dependencies.existsSync ?? fs.existsSync;
    const platform = dependencies.platform ?? process.platform;
    const hostDir =
      dependencies.hostDir ??
      resolveNativeHostDirectory({
        env: dependencies.env,
        homedir: dependencies.homedir,
        platform,
      });
    const unlinkSync = dependencies.unlinkSync ?? fs.unlinkSync;
    const unregister = dependencies.unregisterWindowsNativeHost ?? unregisterWindowsNativeHost;
    const hostName = MEARL_NATIVE_HOST_NAMES[mode];
    const launcherExtension = platform === 'win32' ? 'cmd' : 'sh';
    const artifacts = [
      path.join(hostDir, `${hostName}.json`),
      path.join(hostDir, `${hostName}-launcher.${launcherExtension}`),
    ];

    for (const artifact of artifacts) {
      if (!existsSync(artifact)) continue;
      unlinkSync(artifact);
      log(`✅ Removed: ${artifact}`);
    }
    if (platform === 'win32') unregister(hostName);
    return true;
  } catch (error) {
    log(`❌ Uninstall failed: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}
