# @mearl/client

[简体中文](README.md) | [English](README.en.md)

Unified CLI and TypeScript SDK for Mearl. Control local and remote browsers, desktop apps, and mobile devices, inspect network requests and console logs, or invoke registered Skill plugins from the terminal or code. Installation, updates, and environment setup are managed by [`@mearl/setup`](../setup/README.en.md).

Built-in guides for first-time or topic lookup:

- `mearl guide`: core workflow
- `mearl guide --list`: list topics (such as `run`, `environment`, `browsers`, `skills`)
- `mearl <action> --help`: parameters, return shapes, and examples for a specific action

## Installation

```bash
npm install @mearl/client
# Or
pnpm add @mearl/client
```

## SDK usage

Provides both type-safe named methods (`getRequests`, `sendRequest`, `tabOpen`, etc.) and the generic `invoke(action, payload, options?)` entry point:

```typescript
import * as client from '@mearl/client';

// Type-safe named methods
const requests = await client.getRequests({ tabId: 12345, count: 5 });
const result = await client.sendRequest({
  url: 'https://api.example.com',
  method: 'GET',
  withCookies: true,
});

// Generic low-level call
const data = await client.invoke('send_request', { url: '...' });

// browser_list aggregates local and configured remote connectors and returns short IDs (b_…)
const browsers = await client.browserList();
await client.getLogs({ tabId: 12345 }, { browser: browsers.browsers[0].browserId });
```

Standard integrations should use the package root `@mearl/client`. Infrastructure components (such as `@mearl/cloud-connector`) import `@mearl/client/local` to talk directly to the local Native Host and avoid recursive routing.

## CLI usage

Installing the package provides the `mearl` command. `browser_list` and `browser_manage` return global `b_…` `browserId` values; pass them to `--browser` to route automatically to the right local or remote transport:

```bash
# Check environment and list available browsers
mearl check
mearl browser_list

# Inspect recent requests or proxy an authenticated HTTP request
mearl get_requests --payload '{"tabId":12345,"count":5}'
mearl send_request --payload '{"url":"https://api.example.com","method":"GET"}'

# Capture a screenshot (tabId comes from tab_open or tab_list)
mearl page_screenshot --payload '{"tabId":12345}' --output ./screenshot.png

# Record a Chrome tab (local Chrome 153+)
mearl page_record --payload '{"operation":"start","tabId":12345}'
mearl page_record --browser '<browserId>' --payload '{"operation":"stop","recordingId":"<recordingId>"}' --output ./repro.mp4

# Read large payloads from a file
mearl set_mock --payload-file ./mock-data.json

# Launch isolated headless Chrome instances
mearl browser_manage --payload '{"operation":"launch","name":"browser-a","url":"https://example.com"}'
mearl browser_manage --payload '{"operation":"release"}'
```

When given an unknown or misspelled action, the CLI returns up to three matching candidates with example invocations without connecting to a browser or running anything automatically.

### Common options and routing overrides

| Option | Description |
| --- | --- |
| `--payload <json>` | Pass JSON parameters inline |
| `--payload-file <path>` | Read JSON parameters from a file |
| `--timeout <seconds>` | Request timeout in seconds |
| `--compact` | Force compact JSON on stdout (compact by default when piped, pretty in a TTY) |
| `--output <path>` | Write result to a file (screenshots, recordings, downloads) |
| `--browser <id\|name>` | Target browser instance |
| `--session <id\|new>` | Attach to or create a control session |

Host selection overrides for scoping or troubleshooting (hidden from default help; see `mearl check --help`):

| Option | Description |
| --- | --- |
| `--connector <id\|name>` | Restrict to one remote machine |
| `--local` | Use the current machine only |
| `--server <url>` | Override the auto-detected cloud-server URL |

### Health checks and auto-updates

- `mearl check` verifies connectivity and browser availability; `mearl check --updates` also checks latest published versions of components and registered Providers; add `--json` for machine-readable output.
- A globally installed `mearl` CLI spawns a background update check once per local calendar day and runs `@mearl/setup update --yes --skip-skill` when runtime packages lag behind (state saved in `~/.mearl/cli-auto-update-state.json`; never modifies project dependencies, ephemeral `npx` copies, or browser extensions). Configure interval or disable in `~/.mearl/config.json`:

```json
{ "cliAutoUpdate": { "intervalDays": 7 } }
```

```json
{ "cliAutoUpdate": false }
```

### Agent scripts

`mearl run` reads JavaScript from stdin or `--file <path>` with the `mearl` SDK pre-injected, supporting top-level `await`, branching, loops, and data processing with no project dependencies:

```bash
mearl run --session new <<'JS'
const tab = await mearl.tabOpen({ url: 'https://example.com', reuse: 'prefer' });
console.log({ tabId: tab.tabId, session: mearl.session });
console.log(await mearl.pageSnapshot({ tabId: tab.tabId, mode: 'viewport' }));
JS

mearl run --session '<sessionId>' --file /absolute/path/next-step.mjs
```

- Method names match the camelCase SDK (`mearl.invoke(action, payload, options?)` for generic calls; `mearl.invokePlugin(name, { command, input }, options?)` for Skill plugins).
- In-script discovery: `await mearl.help()`, `await mearl.help('pageClick')`, or `await mearl.help({ plugin: 'notes', command: 'search' })` share definitions with CLI `--help`; `mearl.structure(value, options?)` (also exported from the SDK) extracts bounded shape and type samples.
- `--browser`, `--session`, `--connector`, and `--local` propagate to nested calls; `--session new` reuses the created session automatically. Each run executes in a fresh Node.js process with host Node permissions (not a security sandbox); use `await import(...)` and await all SDK calls.
- Default timeout is 60 seconds (`--timeout <seconds>`), source limit 1 MiB, combined stdout/stderr 256 KiB. Timeouts and cancellations terminate the process group and report `pendingActions` / `mayHaveLateEffects` so callers reconcile before retrying.
- SDK hosts can import `executeScript(code, options)` from `@mearl/client/script` to share the same runner. See [`guides/scripting.md`](guides/scripting.md) (`mearl guide run`) for full guidance.

### Control sessions and files

Create a short-ID (`s_…`) control session via `--session new` or `session_manage` to coordinate tab ownership, human handoff (`handoff` / `resume`), and cleanup (`end`):

```bash
mearl tab_open --session new --payload '{"url":"https://example.com"}'
mearl page_snapshot --session '<sessionId>' --payload '{"tabId":12345}'
mearl session_manage --session '<sessionId>' --payload '{"operation":"handoff","reason":"Please scan QR code"}'
mearl page_download --session '<sessionId>' --payload '{"tabId":12345,"trigger":{"selector":"#export"}}' --output /absolute/path/report.csv
mearl page_upload --session '<sessionId>' --payload '{"tabId":12345,"selector":"input[type=file]","files":[{"filePath":"/absolute/path/report.csv"}]}'
mearl session_manage --session '<sessionId>' --payload '{"operation":"end","keepTabIds":[12345]}'
```

- Sessions live in the control host's memory, route automatically across CLI invocations, and expire if the host exits. Always finish a created session with `end` (which detaches Mearl-managed tab groups before closing created tabs while preserving reused user tabs; override with `keepTabIds` or `closeCreatedTabs: false`). If all tabs owned by a session are closed externally, the session transitions to `released` automatically.
- Under the Chrome extension, only tabs created inside a control session join the collapsed `Mearl` tab group (or the expanded `Mearl · Action Needed` group for foreground or handed-off tabs); standalone `tab_open` calls do not create a Mearl group unless `group` is specified.
- `page_download` returns a browser artifact exportable via `--output` or SDK `saveArtifact`; `page_upload.files` accepts caller `{ filePath }` or `{ artifactId }` (up to 256 MiB per file, without requiring "Allow access to file URLs" in extension mode). See [`guides/api-browser-setup.md`](guides/api-browser-setup.md) for details.

### External browser Providers

External Providers (desktop apps, mobile devices, Firefox, Ego Lite, etc.) appear alongside extension and CDP browsers in `browser_list` and share global `browserId` routing. Lifecycle commands are handled by [`@mearl/setup`](../setup/README.en.md#skills-and-providers):

```bash
npx @mearl/setup provider install @example/mearl-provider-device
mearl example-device --help
mearl browser_manage --payload '{"operation":"launch","provider":"example-device","providerOptions":{}}'
```

- Providers installed on a remote host can be queried and attached with `--connector <id-or-name>`.
- `pairing` instances return `pairing.url` and an optional pairing code; once paired and `connected`, use the same `browserId` for normal actions. See [`@mearl/provider`](../provider/README.en.md) for the protocol.

## Skill plugins

Install or register script-backed Skills via [`@mearl/setup`](../setup/README.en.md#skills-and-providers) to invoke them through CLI, SDK, or MCP:

```bash
npx @mearl/setup plugin install mearlhq/mearl --skill browser-tab-manager --yes
mearl tabs summary
mearl tabs --help
mearl tabs --version
```

```typescript
import { invokePlugin } from '@mearl/client';

const result = await invokePlugin(
  'tabs',
  { command: 'summary', input: {} },
  { browser: 'work' },
);
```

- **Entry points and registration**: Directories default to `scripts/main.mjs` or `scripts/main.py` (both export `register(app)`; Python requires `python3 >= 3.9`, configurable via `MEARL_PYTHON`). Register public commands with `app.command(signature, handler, options | description?, examples?, schema?)` (supporting declarative argument schemas and `--help` rendering), toolbox-only commands with `app.toolboxCommand(...)`, use `context.request()` / `context.withTab()` for site requests and tab handling with single-shot domain permission retry and origin-drift checks, reuse browser context or nest plugins with `app.invoke(...)`, and emit progress with `app.progress(...)` (printed to stderr with CLI `--verbose`). Local CLI debugging supports `mearl plugin run <dir-or-entry>` without registration.
- **Dependency setup**: JavaScript entries may export `setup({ runCommand })` to prepare dependencies during registration; first-use dependency checks remain the Skill's responsibility.
- **Arguments and errors**: CLI accepts positional args, `--name=value` / `--name value` string options (`--kebab-case` maps to camelCase `input` fields), or `--payload` with `{ command, input }` (use `--payload` for non-string values or fields colliding with host options). Failures exit non-zero with stderr JSON `{ "error": { "code", "message" } }`.
- **Execution host and toolbox**: Node plugins run on the host executing CLI/SDK/MCP. Plugins may export `toolbox` metadata so registration bundles local HTML/CSS/JS/images into an immutable sandbox iframe package inside the extension Popup (`window.mearl.ready()`, `window.mearl.invoke()`, `window.mearl.mountComponent()`, optional `page.runtime: 'preact'` and `page.components` host-overlay components, `drawer` / `workspace` / `inline` Agent layouts, and `--mearl-*` theme variables). Right-clicking a tool in the toolbox toggles its Skill manifest (`SKILL.md`).
- **`toolbox.icon` contract**: Accepts a built-in icon name (up to 40 chars), inline SVG (rendered as a theme-tinted mask when using `currentColor`, otherwise full color), credential-free HTTP(S) image URL (no referrer), or Data URL; up to 32,768 chars; relative file paths are unsupported.
- **Persistent tasks, page runtimes, models, state, and recovery**: The SDK exports `PluginTaskClient`, `PluginPageClient`, `PluginModelClient`, `PluginStateClient`, and shared transport `PluginHostConnection`. Background services isolate by registry directory and start on demand (set `MEARL_DEBUG=1` to write `.host/service.log`). See the [plugin runtime contract](../../docs/plugin-runtime.en.md) for full limits, semantics, and error codes.
- **Preset Skill catalog**: `mearl guide skills` displays the active Preset's `defaults.skillCatalog` (using `defaults.skillCatalogSource` or per-entry `source`); installation hosts maintain the managed catalog via `replaceOfficialPluginCatalog` from `@mearl/client/plugin`.

## Supported actions

| Category | Actions |
| --- | --- |
| API debugging | `tab_checkpoint` `get_requests` `get_logs` `get_events` |
| Mocks & rules | `set_mock` `get_mocks` `set_rule` `get_rules` |
| Network requests | `send_request` `request_permission` |
| Tabs | `tab_open` `tab_list` `tab_close` |
| Page perception | `page_snapshot` `page_inspect` `page_screenshot` `page_frames` `page_record` |
| Page interaction | `page_click` `page_drag` `page_type` `page_hover` `page_scroll` `page_press` `page_wait` `page_navigate` `page_upload` `page_download` `page_eval` `page_call_tool` |
| Page runtime | `page_runtime` (internal document adapter; plugins use `app.page`) |
| Composition | `run_actions` |
| Environment & cookies | `get_capabilities` `set_device_emulation` `set_app_profile` `set_timezone` `get_cookie` `set_cookie` |
| Browsers | `browser_list` `browser_manage` |
| Control sessions | `session_list` `session_manage` |

**Key behaviors:**

- **Observation and diagnostics**: Page interactions wait for asynchronous settlement by default and return `{ action, observation }`, distinguishing `precondition` vs. `dispatch-uncertain` failures with `action.attempt` evidence. Pass `observe: false` for bare actions, `observe: { network: false }` to skip network quiet waits, or `diagnostics: true` for newly observed error logs and requests. `page_eval` runs bare by default.
- **Snapshots and inspection**: `page_snapshot` supports `full`, `viewport`, `interactive`, and `dom` modes, `rootSelector` / `rootRef`, and `query`; returned `@eN` refs work directly in subsequent actions. `page_inspect` inspects CSS selectors, `@ref`, or DevTools `$0` for layout, occlusion, and overflow diagnostics.
- **Background execution**: Extension and CDP sessions emulate background focus automatically; `page_click` and `page_press` default to `auto` (DOM fallback on hidden tabs), so background tasks do not steal focus.
- **Requests and cookies**: `get_requests` omits bodies when `fields` is set unless `includeBody: true`. `send_request` attaches matching standard and first-party CHIPS cookies (CDP uses a temporary page without needing a `tabId`); `withCookies: false` disables cookie attachment and write-back.
- **Discovery and release**: When no local extension is connected, `browser_list` attempts to discover a remote-debugging Chrome via the built-in CDP Provider. `browser_manage release` clears temporary control state while keeping attachment; `detach` disconnects while keeping the browser open; inspect access URLs on demand via `mearl check --browser <id|name>`.

See `mearl guide` or [`guides/`](guides/core.md) for detailed workflows and edge cases.

## Architecture

```
@mearl/client (CLI / SDK)
  ├─ Local → @mearl/native-host → Chrome Extension / CDP
  ├─ Local → @mearl/provider runtime → External Provider
  └─ WebSocket → @mearl/cloud-server → @mearl/cloud-connector
                                      ├─ @mearl/native-host → Chrome Extension / CDP
                                      └─ @mearl/provider runtime → External Provider
```

## Build

```bash
pnpm build      # Compile with tsc into dist/ and make cli.js executable
pnpm dev        # tsc --watch
pnpm typecheck  # Type checking only
```

## License

Apache-2.0
