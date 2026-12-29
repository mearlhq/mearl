import { invokeLocalHost, listLiveBrowsers } from '@mearl/client/local';
import { connectedPresetExtensions, createNodePresetLoader, PresetInstaller } from './preset.js';
import type { StagedPresetInstallation } from './preset.js';

interface BrowserSelection {
  browserId: string;
  presetId: string;
  presetSource: string;
  browserRevision: string | null;
}
interface Options {
  env?: NodeJS.ProcessEnv;
  writeLine?: (line: string) => void;
}
interface Dependencies {
  browsers?: typeof listLiveBrowsers;
  invoke?: typeof invokeLocalHost;
  load?: ReturnType<typeof createNodePresetLoader>;
}

function parseHttpsBrowserPresetSource(source: string): URL | undefined {
  try {
    const url = new URL(source);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) return undefined;
    return url;
  } catch {
    return undefined;
  }
}

/** Explicit setup may complete an installed HTTPS browser selection before installing any Skills. */
export async function prepareBrowserSetupPreset(
  options: Options = {},
  dependencies: Dependencies = {},
): Promise<StagedPresetInstallation | undefined> {
  const env = options.env ?? process.env;
  const directory = env.MEARL_CAPABILITY_DIR;
  const current = await new PresetInstaller({ directory }).store.current();
  if (current.activation || current.receipt) return;
  const browsers = dependencies.browsers ?? listLiveBrowsers;
  const invoke = dependencies.invoke ?? invokeLocalHost;
  const connected = () => connectedPresetExtensions(browsers(), env.MEARL_SOCKET_PATH?.trim());
  const read = async (): Promise<BrowserSelection[] | undefined> => {
    const targets = connected();
    if (!targets.length) return;
    return (
      await Promise.all(
        targets.map(async browser => {
          let value: any;
          try {
            value = await invoke(
              'preset_browser_status',
              {},
              { socketPath: browser.socketPath, timeoutSec: 5 },
            );
          } catch (error) {
            if (
              !connected().some(
                target =>
                  target.browserId === browser.browserId &&
                  target.socketPath === browser.socketPath,
              )
            )
              return [];
            const detail =
              error instanceof Error ? error.message.trim() : String(error ?? '').trim();
            throw new Error(
              `Cannot read preset from ${browser.browserId}${detail ? ` (${detail})` : ''}. Reconnect the extension and retry setup, or use --preset <source>.`,
            );
          }
          if (value?.error === 'EXTENSION_NOT_CONNECTED') return [];
          if (
            value?.error ||
            typeof value?.browserReady !== 'boolean' ||
            !Object.hasOwn(value, 'browserRevision') ||
            (value.presetId !== undefined &&
              (typeof value.presetId !== 'string' ||
                !value.presetId ||
                typeof value.presetSource !== 'string' ||
                typeof value.browserRevision !== 'string' ||
                value.browserReady !== true))
          )
            throw new Error(
              `Browser preset is unavailable in ${browser.browserId}. Reconnect the extension and retry setup, or use --preset <source>.`,
            );
          if (!value.presetId) {
            if (
              typeof value.pendingPresetId === 'string' &&
              value.pendingPresetId &&
              typeof value.pendingPresetSource === 'string' &&
              value.pendingPresetSource
            ) {
              return [
                {
                  browserId: browser.browserId,
                  presetId: value.pendingPresetId,
                  presetSource: value.pendingPresetSource,
                  browserRevision: null,
                },
              ];
            }
            return [];
          }
          return [
            {
              browserId: browser.browserId,
              presetId: value.presetId,
              presetSource: value.presetSource,
              browserRevision: value.browserRevision,
            },
          ];
        }),
      )
    ).flat();
  };
  const accepted = await read();
  if (!accepted?.length) return;
  const first = accepted[0];
  if (
    accepted.some(
      value => value.presetId !== first.presetId || value.presetSource !== first.presetSource,
    )
  )
    throw new Error(
      'Connected browsers use different presets. Select one explicitly with --preset <source>.',
    );
  if (!parseHttpsBrowserPresetSource(first.presetSource)) {
    if (accepted.every(value => value.browserRevision === null)) return;
    throw new Error(
      'The browser preset source must be an HTTPS URL without credentials. Install it explicitly with --preset <source>.',
    );
  }
  const load = dependencies.load ?? createNodePresetLoader();
  const installer = new PresetInstaller({
    directory,
    connectedExtensionsOnly: true,
    load: (source, resourceOptions) => {
      const url = new URL(source);
      if (url.protocol !== 'https:' || url.username || url.password)
        throw new Error('Browser preset resource must use an HTTPS URL without credentials');
      return load(source, resourceOptions);
    },
  });
  options.writeLine?.(`Using the browser's preset: ${first.presetId}`);
  return installer.stage(first.presetSource, {
    expectedId: first.presetId,
    expectedRevision: null,
    signal: AbortSignal.timeout(120_000),
    confirm: async () => {
      const latest = await read();
      if (
        !latest ||
        latest.length !== accepted.length ||
        accepted.some(
          value =>
            !latest.some(
              other =>
                value.browserId === other.browserId &&
                value.presetId === other.presetId &&
                value.presetSource === other.presetSource &&
                (value.browserRevision === other.browserRevision ||
                  (value.browserRevision === null && typeof other.browserRevision === 'string')),
            ),
        )
      ) {
        throw new Error('The browser preset changed during setup. Retry or use --preset <source>.');
      }
    },
  });
}
