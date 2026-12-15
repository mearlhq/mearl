import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
  buildGlobalPackageCommand,
  detectCliPackage,
  detectGlobalPackage,
  resolveInvokingPackageManager,
} from './packageManager.js';
import { prependCommandPath, runCommand, type CommandRunner } from '@mearl/daemon-core';
import { compareMearlReleaseVersions, isMearlReleaseVersion } from './version.js';
import { packageRegistryEnvironment } from './npmRegistry.js';
import { nativeHostRegistrationCommands, ownedNativeHostExtensionIds } from './nativeHost.js';

const require = createRequire(import.meta.url);
export const PLUGIN_RUNTIME_VERSION: string = require('../package.json').version;

/** Plugins use the runtime of the same version as the current setup; a newer installed version is left untouched. */
export async function ensurePluginRuntime(
  runner: CommandRunner = runCommand,
  registry?: string,
): Promise<void> {
  for (const [packageName, bin] of [
    ['@mearl/client', 'mearl'],
    ['@mearl/native-host', 'mearl-native-host'],
  ]) {
    const inspect = () => {
      const installed = detectCliPackage(packageName, [bin]);
      const manifest =
        installed && JSON.parse(readFileSync(join(installed.packageRoot, 'package.json'), 'utf8'));
      const version = manifest?.version;
      const pluginExport = manifest?.exports?.['./plugin']?.import;
      const supported =
        packageName !== '@mearl/client' ||
        (installed &&
          typeof pluginExport === 'string' &&
          existsSync(join(installed.packageRoot, pluginExport)));
      const current =
        isMearlReleaseVersion(version) &&
        compareMearlReleaseVersions(version, PLUGIN_RUNTIME_VERSION) >= 0;
      return { installed, version, current, ready: current && supported };
    };
    const before = inspect();
    const extensionIds =
      packageName === '@mearl/native-host'
        ? ownedNativeHostExtensionIds(before.installed?.packageRoot, process.env)
        : {};
    let ready = before;
    if (!before.ready) {
      if (
        before.current &&
        compareMearlReleaseVersions(before.version, PLUGIN_RUNTIME_VERSION) > 0
      ) {
        throw new Error(
          `${packageName}@${before.version} is missing the plugin entry; repair that installation and retry.`,
        );
      }
      const manager = detectGlobalPackage(packageName, [bin]) ?? resolveInvokingPackageManager();
      const command = buildGlobalPackageCommand(
        manager,
        'install',
        [packageName],
        PLUGIN_RUNTIME_VERSION,
      );
      console.error(
        `${packageName}: ${before.version ?? 'not installed'} → ${PLUGIN_RUNTIME_VERSION}`,
      );
      const result = await runner(command.command, command.args, {
        env: prependCommandPath(
          command.command,
          packageRegistryEnvironment(packageName, process.env, registry),
        ),
      });
      if (result.code !== 0)
        throw new Error(
          `${packageName} failed to install (exit ${result.code}); the plugin is not registered yet.`,
        );
      ready = inspect();
      if (!ready.ready || !ready.installed) {
        throw new Error(
          `${packageName} is still unavailable after the update; check that ${bin} on PATH points to a valid installation >= ${PLUGIN_RUNTIME_VERSION}.`,
        );
      }
    }
    if (packageName === '@mearl/native-host') {
      const executable = ready.installed!.executable;
      for (const { mode, args } of nativeHostRegistrationCommands(extensionIds)) {
        const initialized = await runner(executable, args, { env: prependCommandPath(executable) });
        if (initialized.code !== 0)
          throw new Error(
            `native-host ${mode} failed to initialize (exit ${initialized.code}); the plugin is not registered yet.`,
          );
      }
    }
  }
}
