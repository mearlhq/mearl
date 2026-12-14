# @mearl/app-profiles

[简体中文](README.md) | [English](README.en.md)

An App Profile emulates a mobile app’s WebView environment inside a browser—including its User-Agent, version, JSBridge objects, adjustable settings, scheme routes, and container behavior. `@mearl/app-profiles` validates and compiles Profiles and applies setting overrides.

## Quick start

The fastest way to create or update a Profile is with the [App Profile Creator](../../skills/mearl-profile-creator/SKILL.md) Skill. Give your agent a client UA sample, bridge documentation, or an existing definition:

```bash
npx skills add https://github.com/mearlhq/mearl --skill mearl-profile-creator --global
```

If you prefer authoring manually or wiring generation into a build script, follow three steps: **write a Profile JSON → generate `bundle.json` → install and verify in a fresh tab**.

## Minimal example

Save a minimal definition to `profiles/webview.json` with a name, version, and per-platform `uaTemplate` (`{v}` resolves to `defaultAppVersion`):

```json
{
  "name": "example-reader/webview",
  "label": "Example Reader WebView",
  "appName": "example-reader",
  "defaultAppVersion": "1.0.0",
  "uaTemplate": {
    "ios": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ExampleReader/{v}",
    "android": "Mozilla/5.0 (Linux; Android 17; {deviceModel}; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/152.0.0.0 Mobile Safari/537.36 ExampleReader/{v}"
  },
  "uaTokens": [],
  "globals": {},
  "bridges": [],
  "activeEvents": [],
  "actions": {
    "open": [],
    "close": [],
    "title": [],
    "systemInfo": [],
    "protocol": [],
    "noop": []
  },
  "schemes": []
}
```

Create `bundle.json` at the package root with each resource’s `sha256` and `byteLength`, and register the Profile path under `contributions.appProfiles`:

```json
{
  "schemaVersion": 1,
  "id": "example-reader",
  "version": "1.0.0",
  "requires": { "mearlApi": "^1" },
  "resources": {
    "profiles/webview.json": {
      "sha256": "<sha256 of profiles/webview.json>",
      "byteLength": 742
    }
  },
  "contributions": {
    "appProfiles": ["profiles/webview.json"]
  }
}
```

When a page requires custom JSBridge callbacks or container interactions, map a page runtime script under `contributions.pageRuntimes` and reference it via `pageRuntime`. For full manifest fields and runtime packaging details, see the [App Profile authoring reference](../../skills/mearl-profile-creator/references/app-profile.md), [resource manifest](../../docs/browser-bundles.en.md), and [runtime contracts](../../docs/capability-model.en.md).

## Install and verify

Standalone installation accepts a public GitHub repository (`owner/repo[@ref]`) or a direct HTTPS `bundle.json` URL:

```bash
# 1. Install the Profile into a browser running the Mearl extension (approve the source if prompted)
npx @mearl/setup profile install 'https://example.com/example-reader/bundle.json' --browser '<browser-id>'

# 2. Confirm the Profile appears in the capability catalog
mearl get_capabilities --browser '<browser-id>' --payload '{"app":"example-reader/webview"}'

# 3. Open a fresh tab with the Profile applied before first load
mearl tab_open --browser '<browser-id>' --payload '{"url":"https://example.com","reuse":"never","appProfile":"example-reader/webview","os":"android"}'
```

Verify the first request’s `User-Agent`, `navigator.userAgent`, and expected JSBridge calls on the test page. Clear the profile afterward with `set_app_profile` (`enabled: false`).

## Agent capability discovery and usage

Agents query the target browser’s catalog through `mearl get_capabilities`, SDK `getCapabilities()`, or MCP `browser_manage` (`operation: "capabilities"`):

- By default, the catalog returns supported actions, device presets, and App summaries. Pass `{ "app": "package/app" }` to expand bridge methods, adjustable settings, and default versions.
- A `partial` or `unsupported` catalog does not mean an App is absent; entries with `available=false` cannot be enabled.
- Methods are grouped by declaration: `responses` return fixed payloads, `noop` methods succeed without side effects, and `behaviors` simulate container behavior. None implies that real native sign-in or payment flows are available.

Each Profile may declare optional `usage` metadata so agents understand emulation limits and companion docs (browser bundles and Node/Skill plugins share this format):

```json
{
  "usage": {
    "description": "WebView and bridge behavior simulation",
    "limitations": ["Real device authorization requires the corresponding host capability"],
    "skills": ["example-skill"],
    "documentation": [{ "title": "Usage guide", "url": "https://example.com/docs" }]
  }
}
```

`usage` is limited to 4 KiB: `description` up to 512 characters, and `limitations`, `skills`, and `documentation` up to 8 entries each. Documentation URLs must use HTTPS without credentials. Queries read installed metadata only—they do not refresh plugins, open docs, install Skills, or expose bridge scripts or fixed response payloads.

## Host compilation API

Host integrators can invoke `@mearl/app-profiles` directly to validate and compile installed Profile definitions:

```ts
import { resolveAppProfileDefinition, type AppProfile } from '@mearl/app-profiles';

export function compileInstalledApp(definition: AppProfile) {
  return resolveAppProfileDefinition(definition, { os: 'android' });
}
```

- `resolveAppProfile` and `resolveAppProfileDefinition` accept validated dynamic definitions and preserve bridge, settings, and `pageRuntime` descriptors without executing capability code. Definitions and options are copied and bound to a `revision` so plugin upgrades do not mutate active documents directly.
- `resolveAppProfileUpdate`, `rebuildAppProfileConfig`, and `updateAppProfileSetting` preserve precedence across explicit options, device appearance, and method overrides (the host passes Preset defaults, and existing user selections take priority).
- Profiles in the same resource manifest can share a `settingsGroup` to appear together in the device shell’s gesture-bar settings while remaining individually selectable by Profile ID.
