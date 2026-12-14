# @mearl/native-host

[简体中文](README.md) | [English](README.en.md)

Mearl's local host process, providing local IPC (Unix socket on macOS/Linux, named pipe on Windows) for the CLI, SDK, MCP server, Cloud Connector, and Providers. The browser extension launches this host via Native Messaging; standalone CDP hosts manage local or managed browser connections and target discovery.

## In-process page runtime

Callers can import `createPageRuntime({ protocol: 'cdp', transport, targetId, tabId, url, assertControl })` from `@mearl/native-host/page-runtime` to reuse the same page executor, App Profile, JSBridge, capture, and cleanup logic as the desktop CDP host:

- The caller owns the browser connection, selects an authorized target, and throws when `assertControl` fails. Multiple pages on the same connection share one `CdpTransport` (which isolates request IDs across concurrent callers).
- The runtime opens a dedicated flat CDP session per target and rejects duplicate runtimes for the same target within one process. `invoke(action, data, { signal })` supports local cancellation (commands already sent to the browser may still take effect).
- Call `suspend()` when authorization is revoked to cancel pending actions and host Bridge calls (the next call revalidates and establishes a new lease once control returns). Call `dispose()` to clean up emulation, reload if needed, and detach the session (local cleanup only when revoked).

After building, run `node scripts/verify-page-runtime.mjs [chrome-executable]` to verify both the in-process entry point and desktop IPC.

### Migrating from external-page-host

`@mearl/native-host/external-page-host` has been removed. Update callers before upgrading:

- Import `createPageRuntime`, `CdpTransport`, `CdpPageRuntimeOptions`, and `CDP_PAGE_CAPTURE_ACTIONS` from `@mearl/native-host/page-runtime`, passing `protocol: 'cdp'`.
- Remove manual `Target.attachToTarget` calls and `sessionId` arguments—the runtime creates a dedicated session for the authorized `targetId`. Share one transport per browser connection, move connection closing to the connection owner's lifecycle, and unsubscribe listeners using the function returned by `subscribe`.
- Call `dispose()` when releasing a page runtime and `suspend()` when control is lost.

## Installation and registration

| Integration | Required setup |
| --- | --- |
| In-process CDP | `npm install @mearl/native-host`, then pass an authorized CDP connection to `createPageRuntime`. |
| Desktop host IPC | CLI, MCP, and SDK connect over a local Unix socket or Windows named pipe and can attach directly to CDP endpoints. |
| Chrome extension | Register Native Messaging via `@mearl/setup` local install/update, the MCP wizard, or `--init` below. |

Installing or upgrading the npm package alone does not create or overwrite extension registrations. Register the Native Messaging Host manifest:

```bash
# Register both Skills and MCP modes (default; both share one binary and socket)
mearl-native-host --init

# Register a single mode or specify a development extension ID
mearl-native-host --init --mode skills
mearl-native-host --init --mode mcp
mearl-native-host --init --extension-id <your-extension-id>
```

Programmatic entry points:

```typescript
import { installNativeHost } from '@mearl/native-host';
await installNativeHost(); // Registers both modes by default

// Runtime entry point (launched by browser or manually)
import '@mearl/native-host/runtime';
```

## CLI options

```bash
mearl-native-host [options]

  --init [--mode <skills|mcp|both>] [--extension-id <id>]   Register host manifest
  --daemon                                                   Standalone CDP daemon
  --cdp-port <port>                                          Specify CDP port
  --cdp-user-data-dir <dir>                                  Specify Chrome Profile
  --cdp-endpoint-file <path>                                 Read private remote CDP WebSocket URL or JSON config (url/headers/handshakeTimeoutMs) from file
  --skip-browser-registration                                Do not register a Provider's private CDP runtime as a standalone browser
  --browser-id <id>                                          Specify browser registration ID
  --browser-name <name>                                      Specify browser display name
  --version, -v                                             Show version
  --help, -h                                               Show help
```

Daemon flags apply only to the current process. The built-in CDP Provider reads `DevToolsActivePort` from the default Chrome profile (probing port 9222 when needed); when `chrome://inspect/#remote-debugging` disables HTTP discovery (returning 404), it connects to `/devtools/browser` over WebSocket and waits for Chrome's approval prompt. Electron apps specify their debugging port via `providerOptions.port` (see `mearl guide browsers`).

When connecting to a remote or cloud CDP browser with `--cdp-endpoint-file`, the file can contain either a single `ws://` / `wss://` URL or a JSON object with handshake headers and timeout (set file permissions to `0600` when storing tokens):

```json
{
  "url": "wss://browser.example.test/devtools/browser/session-id",
  "headers": { "Authorization": "Bearer <token>" },
  "handshakeTimeoutMs": 15000
}
```

## Architecture

```
Chrome Extension
  ↓ (Native Messaging)
@mearl/native-host  ← CDP →  Chrome
  ↓ (Unix Socket / Named Pipe)
@mearl/client  /  @mearl/cloud-connector
```

- On macOS, extension connections identify EgoLite, Chrome, and Edge from the parent process Bundle ID, independent of page UA or emulation state.
- `browser_manage launch` spawns a native-host child with an isolated CDP configuration per managed Chrome; external Providers can also reuse generic page actions via private remote CDP mode.

## Sidebar Agent Chat

The extension sidebar talks to native-host over Native Messaging to launch a persistent Codex app-server or installed Agent provider (supporting streaming, approvals, and interruption while reusing each CLI's local login state).

- Codex discovery probes local install paths and Codex App's bundled runtime, picking the latest compatible version; override explicitly with `MEARL_CODEX_PATH=/absolute/path/to/codex`.
- The sidebar install view installs missing Codex or Qoder components into `~/.mearl/agent-programs`. Qoder's local adapter is provided by [`@mearl/plugin-qoder`](../../plugins/qoder/README.en.md); Preset-provided adapters take precedence.

## Plugin host and capability bundles

The local host provides browser control, device emulation, default tracking parsers, and plugin execution adapters. See the [plugin runtime contract](../../docs/plugin-runtime.en.md) for tasks, models, page runtimes, transactional state, checkpoint recovery, and unified diagnostics; [Node capability packages](../../docs/node-capabilities.en.md) for Node hooks, resources, and rollback; and [preset installation](../../docs/preset-installation.en.md) for installation coordination.

## Build and validation

```bash
pnpm build      # esbuild bundle to dist/ (inlining browser-core / daemon-core)
pnpm typecheck  # Type checking only
```

After a core build, run `node scripts/verify-extension-agent-coordination.mjs` from the repository root to verify Native Messaging handshakes and browser profile isolation in a temporary directory.

## License

Apache-2.0
