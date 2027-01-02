# @mearl/setup

[简体中文](README.md) | [English](README.en.md)

One-shot installer, updater, uninstaller, and configuration tool for Mearl environments. No global install required; requires **Node.js ≥ 20.18.0** (use `npx.cmd @mearl/setup` in Windows PowerShell).

```bash
npx @mearl/setup [install] [--local] [--cloud] [--cloud-mode <id>] [--mcp]
npx @mearl/setup update [--local] [--cloud] [--cloud-mode <id>] [--mcp]
npx @mearl/setup uninstall [--local] [--cloud] [--cloud-mode <id>] [--mcp] [--full]
npx @mearl/setup extension [--full] [--force]
npx @mearl/setup extension --extract
npx @mearl/setup preset apply [source] [--replace-skill <name>]
npx @mearl/setup preset <update|status|uninstall>
npx @mearl/setup profile install <source> [--browser <id-or-name>]
npx @mearl/setup plugin [name] <path>
npx @mearl/setup plugin install <skills add args...>
npx @mearl/setup plugin uninstall <name>
npx @mearl/setup provider <install|update|uninstall> <package|id> [--skip-skill]
```

## Integration paths

| Integration | Details |
| --- | --- |
| In-process CDP | Install `@mearl/native-host` and pass an authorized CDP connection to `createPageRuntime`; does not write extension registrations. |
| Desktop host IPC | CLI, MCP, and SDK talk to the host over a local Unix socket or Windows named pipe and can attach directly to CDP or managed browsers (verify with `mearl check --local`). |
| Chrome extension | Local install/update registers Skills mode and refreshes existing MCP registrations; the MCP wizard or `mearl-native-host --init` also registers explicitly. |

See [Native Host](../native-host/README.en.md) for in-process APIs and manual registration options.

## Installing, updating, and uninstalling environments

- **Defaults and combinations**: Running `npx @mearl/setup` defaults to `install --local`. Without profile flags, `update` and `uninstall` auto-detect installed `mearl-native-host`, `mearl-cloud-server`, and `mearl-mcp-server` on `PATH`. Combine `--local`, `--cloud`, and `--mcp` as needed; optional cloud protocols are installed via a Preset and selected with `--cloud-mode <id>` (see [`@mearl/plugin-qoder`](../../plugins/qoder/README.en.md) for Qoder pairing).
- **Versions and registries**: `npx @mearl/setup` uses the stable channel (pass `@beta` for prereleases). Stable installs resolve runtime packages within the Preset's declared range (or `latest`), overridable via `--target-version <ver>` or `--target-line <major.minor.x>` within that range. `@mearl/*` packages prefer the configured `@mearl:registry` (defaulting to public npm), overridable via `MEARL_SETUP_REGISTRY`.
- **Package managers and shared components**: Existing installs keep their original package manager and global prefix. `local` and `cloud` share one `@mearl/client` and global Mearl Skill. `uninstall` also removes `npm link` / `dev:link` symlinks while preserving repo source. `--mcp` client config is delegated to `@mearl/mcp-server`.
- **Standalone Mearl Skill**: If only this Skill fails to install, `install` completes the environment setup and explains how to install the Skill separately. Use `--skip-skill` to skip the standalone Skill without affecting Preset-managed resources.
- **Interactivity, non-TTY, and exit codes**:
  - Interactive terminals show prompts; in non-interactive terminals, `install` adopts defaults automatically without requiring `--yes`.
  - Non-interactive `uninstall` and `extension` (without `--extract`) require `--yes` / `--non-interactive`, exiting with code `2` before making changes otherwise.
  - Exit code `0` means complete, `1` means failed, `2` indicates invalid arguments or required interactivity, and `3` indicates pending Preset items. Install and update check local readiness. A standalone Skill installation warning or browser sync warning can accompany exit code `0`. Check each extension under `browsers` in `preset status`, resolve the reported issues, then retry synchronization with `preset apply`.
- **Full uninstall (`uninstall --full`)**: Removes all environments, registered Skill commands, and Providers, then stops local services and **permanently deletes `~/.mearl`** (local Presets, config, notes, unpacked extension, and caches). `~/.mearl` is kept if any item fails or a process still holds it.

## Browser extension

Default `install` / `update` does not install or replace the browser extension. For first-time setup, run `npx @mearl/setup` and install the extension from the Chrome Web Store or release ZIP (see [installation steps](../../README.en.md#get-started)).

- **Setup-managed extension**: Run `npx @mearl/setup extension` (add `--full` to install local CLI, Native Host, and Skill together). Downloads `mearl-chrome-v*.zip` from the matching release and extracts atomically to `~/.mearl/chrome-extension`. Initial load/migration uses browser-level CDP (`chrome://inspect/#remote-debugging`); subsequent updates verify the setup-managed marker, swap files atomically, and reload via Native Host. Store, policy, or other local installs stay untouched unless `--force` is passed.
- **Manual extraction**: Run `npx @mearl/setup extension --extract` to download and unpack into `~/.mearl/extension-downloads/` and print the path for Chrome's "Load unpacked" (no CDP required).
- **In-extension update prompt**: Setup-managed extensions notify in DevTools when a newer release exists and update/reload only when the user clicks "Update now"; Chrome Web Store installs passively listen to `runtime.onUpdateAvailable`.
- **Automatic local sync on extension minor/major upgrade**: When an extension on a higher `major.minor` line connects to an older Native Host, the host runs the matching `@mearl/setup` line in the background to update `@mearl/native-host` and `@mearl/client`, then exits so the extension reconnects to the new version (never downgrades; leaves cloud, MCP, and standalone Skills untouched).

## Presets and App Emulation (Profile)

- **Preset management**: `preset apply [source]` accepts a URL or local file path (omitting retries the saved snapshot), prepares resources, activates local selections, and syncs to connected extensions; `preset update` re-fetches the source while keeping user overrides; `preset status` prints JSON diagnostics; `preset uninstall` removes Preset-managed Profiles, integrations, and managed plugin registrations while keeping standalone installs and browser permissions.
- **Precedence and conflict overrides**: Active selection order is explicit `--preset` → existing local choice → connected browser's HTTPS preset → distribution default `MEARL_SETUP_DEFAULT_PRESET`. Pass repeatable `--replace-skill <name>` during retry to authorize replacing conflicting Skill sources or same-name legacy registrations (one-shot, not persisted). See the [preset installation contract](../../docs/preset-installation.en.md).
- **Install standalone Profiles**:

```bash
npx @mearl/setup profile install https://example.com/profiles/bundle.json
```

Accepts public GitHub `owner/repo[@ref]` or a `bundle.json` HTTPS URL while keeping the active Preset; pass `--browser` when multiple local extensions are connected. Profiles can also be added from the extension's Quick Settings client menu.

## Skills and Providers

### Skills

> The `plugin` subcommand installs Skills and manages their local CLI command and toolbox registrations; its name is preserved for compatibility.

```bash
# Install a Skill from the default repo and register its CLI / SDK / MCP commands and toolbox entry
npx @mearl/setup plugin install browser-tab-manager
mearl tabs summary

# Install a Skill from a third-party repository
npx @mearl/setup plugin install owner/repo --skill my-skill

# Register an existing local Skill directory or entry file (defaults to scripts/main.mjs or scripts/main.py)
npx @mearl/setup plugin /absolute/path/to/browser-tab-manager
npx @mearl/setup plugin custom ./skills/custom/entry.mjs

# Uninstall (global ~/.agents/skills/ entries are removed via skills CLI; manual paths unregister only)
npx @mearl/setup plugin uninstall tabs
```

- Registration name precedence: explicit `name` → entry `name` metadata → directory name. Python entries require `python3 >= 3.9` (configurable via `MEARL_PYTHON`; setup never runs `pip install`). JavaScript entries may export `setup({ runCommand })` to prepare dependencies during registration; see the [client contract](../client/README.en.md#skill-plugins) and [plugin runtime contract](../../docs/plugin-runtime.en.md).
- Both registration paths verify and bring `@mearl/client` and `@mearl/native-host` up to at least the setup version and idempotently initialize Skills mode. Set `MEARL_SKILLS_PATH` to use a custom Skills CLI.

### Providers

```bash
npx @mearl/setup provider install @example/mearl-provider-device
npx @mearl/setup provider update example-device
npx @mearl/setup provider uninstall example-device
```

- setup manages global Provider packages with the active npm package manager and registers validated entry points and schemas from `package.json#mearl.provider` (run `mearl <providerId> --help` after install for version-specific usage). When a Provider declares a companion `skill`, install, update, and uninstall synchronize that global Skill (preserving conflicting user Skills; pass `--skip-skill` on install/update to skip).
- Manual `npx @mearl/setup update` also upgrades standalone registered Providers to newer releases (skipping dev links and Preset-pinned Providers) and stops running Provider processes during upgrade.

## Examples

```bash
# Install local browser environment (same as install --local)
npx @mearl/setup

# Install cloud Agent environment, or both local and cloud
npx @mearl/setup --cloud
npx @mearl/setup --local --cloud

# Update all Mearl environments detected on PATH
npx @mearl/setup update

# Install complete local environment (client, Native Host, Skill, and extension)
npx @mearl/setup extension --full

# Non-interactive uninstall / full uninstall removing ~/.mearl
npx @mearl/setup uninstall --yes
npx @mearl/setup uninstall --full --yes
```

Direct npm/npx installation of individual runtime packages remains supported; setup is the unified entry point.
