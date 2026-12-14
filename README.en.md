<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://img.alicdn.com/imgextra/i4/O1CN01jabKYTuwdSB2R3ey_!!6000000006036-49-tps-1200-400.webp" />
  <img src="https://img.alicdn.com/imgextra/i3/O1CN01vSNftsu4W4D2R3ey_!!6000000001430-49-tps-1200-400.webp" width="480" alt="" />
</picture>

<h1>Mearl</h1>

<p><strong>Browser, desktop, and mobile automation for AI agents.</strong></p>

<p>
  <a href="https://mearlhq.github.io/mearl/en.html">Website</a> ·
  <a href="https://mearlhq.github.io/mearl/en/installation.html">Installation</a> ·
  <a href="https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm">Chrome Web Store</a> ·
  <a href="https://github.com/mearlhq/mearl/releases">GitHub Releases</a> ·
  <a href="SECURITY.en.md">Security</a>
</p>

<p>
  <a href="https://www.npmjs.com/package/@mearl/client"><img src="https://img.shields.io/npm/v/@mearl/client?label=npm&color=2563eb" alt="npm version" /></a>
  <a href="https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm"><img src="https://img.shields.io/chrome-web-store/v/aoehhjnofngknnjefamjbplchbolghkm?label=Chrome%20Web%20Store&color=2563eb" alt="Chrome Web Store" /></a>
  <a href="https://glama.ai/mcp/servers/mearlhq/mearl"><img src="https://glama.ai/mcp/servers/mearlhq/mearl/badges/score.svg" alt="Glama MCP Score" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/mearlhq/mearl?color=64748b" alt="Apache-2.0 License" /></a>
</p>

<p>
  <a href="README.md">简体中文</a> ·
  <b>English</b>
</p>

</div>

Let your agent interact with web pages, inspect network requests and console logs, and verify results. Reuse open tabs and signed-in sessions in Chrome, and install official Providers to control native desktop apps and phones with the same workflow.

<p align="center">
  <a href="https://cloud.video.taobao.com/vod/n_l1SssIPus9Zkn4o2QEbK6XxBVtf67XneN_DuK2BHw.mp4">
    <img src="https://img.alicdn.com/imgextra/i2/O1CN01fZ9NIFSwHuH3thAe_!!6000000002077-0-tps-1920-1080.jpg" width="840" alt="Mearl 38s Demo: Browser debug & live mock, native desktop app, and mobile verification" />
  </a>
  <br />
  <sub>▶ <a href="https://cloud.video.taobao.com/vod/n_l1SssIPus9Zkn4o2QEbK6XxBVtf67XneN_DuK2BHw.mp4">Watch 38s Demo (EN)</a> · <a href="https://cloud.video.taobao.com/vod/JYrfFGEiMonQGrkofm6e7HZTvL0lsZ0WuIeR8m-83nA.mp4">中文演示</a></sub>
</p>

## What you can do

- **Automate web pages.** Use compact snapshots and element refs to read pages, click, fill forms, upload and download files, and take screenshots. Supports silent background interactions and control sessions that pause to hand off login or confirmation steps to a person.
- **Debug and verify web pages.** Inspect network requests, responses, and console logs. Mock responses in place to verify empty states and error paths.
- **Make authenticated requests.** Replay a captured request or call a known HTTP endpoint with matching browser cookies without opening or switching tabs.
- **Emulate mobile devices.** Change the viewport, touch input, user agent, and time zone, or enable App WebView emulation with App Profiles.
- **Control desktop apps and phones.** Install official Providers to automate native macOS, Windows, and Linux apps via system accessibility trees (including background keystrokes on macOS), or debug phone browsers, App WebViews, iOS simulators, and Android / iOS native interfaces.
- **Keep agent context lean and reuse workflows.** Use the CLI, Skills, `mearl run` scripts, TypeScript SDK, or optional MCP server. Package recurring tasks as Skills with instructions, executable commands, or a Toolbox interface.

## How Mearl compares

See the [product website comparison](https://mearlhq.github.io/mearl/en.html#comparison) for the visual matrix:

| Capability | Mearl | Playwright MCP | agent-browser | OpenCLI |
| --- | --- | --- | --- | --- |
| Signed-in browser reuse | Chrome extension on current profile or direct CDP | Companion extension or `--cdp-endpoint` | `--cdp` / `--auto-connect` to running Chrome | Browser Bridge extension on your Chrome profile |
| Agent interfaces | CLI, Skill, `mearl run` scripts, TS SDK, optional MCP | MCP-first; Playwright CLI / SDK separate | Lean Rust CLI with `@eN` snapshots; optional MCP | CLI, Skills, and 170+ built-in site adapters |
| Network debug & live mock | DevTools panel, checkpoint logs, in-place Fetch mocks | Logs & requests; mocking via route handlers | Lightweight traffic tracking; built for page actions | Built for site data & CLI actions, not DevTools debugging |
| Cookie-backed HTTP (no tab) | `send_request` replays HTTP with browser cookies | Requires scripting a separate request context | Focused on browser session actions | Site adapters can wrap endpoints; no general capture/replay panel |
| Desktop app control | macOS, Windows & Linux accessibility trees (background keys on macOS) | Browsers and Electron renderers only | Web browsers only | Browsers and Electron desktop apps |
| Real phones, simulators & WebViews | Physical iPhone / Android browsers, WebViews, iOS Simulator, native UI & App Profiles | Viewport emulation; Android WebView experimental | Viewport emulation and iOS Simulator Safari | Desktop browser automation |
| Human handoff & reusable Skills | Pause/handoff sessions; package as Skill, CLI & Toolbox | Focused on generating Playwright test code | Composable shell scripts | YAML / TypeScript site adapter ecosystem |

Pick Playwright MCP for cross-browser E2E suites, agent-browser for an ultra-light Rust browser CLI, or OpenCLI for ready-made site CLI adapters (use Chrome DevTools MCP for deep Chrome performance/heap traces, or Browser Use for a standalone Python web-agent loop). Dedicated AI browsers like Ego Lite work alongside Mearl through `@mearl/provider-ego`. Choose Mearl when your agent needs one workflow across signed-in Chrome, live API mocks, native desktop apps, and phones.

## Get started

### 1. Install local components and configure your agent

Run the installer with Node.js 20.18.0 or later and follow the prompts to select CLI / Skill agent integrations:

```bash
npx @mearl/setup
```

For MCP clients, run `npx @mearl/setup --mcp` and restart the client. [Installation guide](https://mearlhq.github.io/mearl/en/installation.html) · [MCP documentation](packages/mcp-server/README.en.md) · [Glama MCP](https://glama.ai/mcp/servers/mearlhq/mearl)

### 2. Choose how to connect (extension optional)

- **Reuse your signed-in Chrome profile:** Install the [Mearl extension](https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm) in the target Chrome profile (requires Chrome 120 or later).
- **Connect without the extension:** Use direct CDP or an official Provider below to control standalone browsers, native desktop apps, or phones.

### 3. Verify the connection and run your first task

Keep your target browser or Provider ready and check that it appears in the list:

```bash
mearl check
mearl browser_list
```

Try this prompt in an agent connected to Mearl. If multiple browsers are connected, give it the target `browserId`.

> Use Mearl to open <https://example.com>, tell me the page title, and take a screenshot.

### More targets: browsers, desktop apps, and phones

All of the options below use the same Mearl actions without requiring the Chrome extension:

- **CDP.** Connect to Chrome or Electron renderer pages with remote debugging enabled.
- **[Desktop App Provider](https://github.com/mearlhq/provider-desktop).** Install with `npx @mearl/setup provider install @mearl/provider-desktop` to launch or attach to native macOS, Windows, and Linux apps, inspect window structure, and interact with native controls.
- **[Mobile Provider](https://github.com/mearlhq/provider-mobile).** Install with `npx @mearl/setup provider install @mearl/provider-mobile` to debug Android Chrome, iOS Safari, and inspectable App WebViews, and control Android / iOS native interfaces and iOS simulators.
- **[Firefox Provider](https://github.com/mearlhq/provider-firefox).** Install with `npx @mearl/setup provider install @mearl/provider-firefox` to connect to Firefox through WebDriver BiDi.
- **[EgoLite Provider](https://github.com/mearlhq/provider-ego).** Install with `npx @mearl/setup provider install @mearl/provider-ego` to connect to Ego Lite or manage its Agent Spaces.
- **[External Providers](packages/provider/README.en.md).** Connect other local or remote browsers and devices through the same protocol. Available actions depend on the Provider.

After installing a Provider, run `mearl <providerId> --help` for setup and connection options. See the [CLI / SDK documentation](packages/client/README.en.md) for more connection options and permissions.

## CLI and SDK

Once connected, you can also open a page from your terminal and print its snapshot:

```bash
mearl browser_list
mearl run <<'JS'
const tab = await mearl.tabOpen({
  url: 'https://example.com',
  reuse: 'prefer',
});
console.log(await mearl.pageSnapshot({ tabId: tab.tabId, mode: 'viewport' }));
JS
```

If multiple browsers are connected, use a `browserId` returned by `mearl browser_list` with `mearl run --browser <browserId>`. Run `mearl guide` for the workflow, `mearl guide --list` for topics, and `mearl <action> --help` for arguments.

To use the TypeScript SDK in your project:

```bash
npm install @mearl/client
```

```typescript
import * as mearl from '@mearl/client';

const tab = await mearl.tabOpen({ url: 'https://example.com' });
const page = await mearl.pageSnapshot({ tabId: tab.tabId });
console.log(page.snapshot);
```

See the [CLI / SDK documentation](packages/client/README.en.md) for actions, control sessions, scripts, and plugins.

## Extend Mearl

| Extension | Purpose | Documentation |
| --- | --- | --- |
| Skill | Agent guidance, optionally with CLI commands and toolbox pages | [Skills](skills/README.en.md) · [Create a Skill](skills/mearl-skill-creator/SKILL.md) |
| Provider | Connect browser platforms or devices and declare supported actions and lifecycle | [Provider](packages/provider/README.en.md) · [Create a Provider](skills/mearl-provider-creator/SKILL.md) |
| Profile | Emulate an App WebView with its User-Agent, JSBridge, and container behavior | [App Profile](packages/app-profiles/README.en.md) |
| Preset | Install Profiles, integrations, Skills, and Providers together with defaults and permission requirements | [Preset](packages/preset/README.en.md) · [Installation](docs/preset-installation.en.md) |

The repository includes [installable Skills](skills/README.en.md) for web terminals, design overlays, bilingual reading, format conversion, notes, tab management, and image compression.

## Develop from source

Source builds require **Node.js ≥ 22.23.4** and **pnpm 10.34.5**.

```bash
pnpm install --frozen-lockfile
pnpm build
```

Load `packages/extension/dist_chrome` as an unpacked extension. Use `pnpm dev:website` to develop the website.

Run `pnpm dev:link` to build the checkout and symlink local CLI packages and commands (including `mearl`, `mearl-setup`, Native Host and MCP) into the global directory selected by `npm prefix -g`. This supports macOS/Linux and replaces existing installations without backups; repeated runs preserve correct links. Use `pnpm dev:link --dry-run` to preview or `pnpm dev:link --skip-build` to reuse existing build outputs. Ensure this prefix's `bin` directory is on `PATH` ahead of other Mearl installations.

Rebuild after source changes. This command does not install Skills, register Native Messaging hosts or restart running processes; load or reload the browser extension separately. Run `mearl-native-host --init` to register the local Native Host with browsers.

The pre-commit hook checks and formats staged source files. Run `pnpm lint` and `pnpm format:check` to check manually. [Development guidelines](AGENTS.md) · [Release guide](docs/releases.en.md)

| Directory | Responsibility |
| --- | --- |
| `packages/extension` | Browser extension and UI |
| `packages/client` · `packages/mcp-server` | CLI, SDK, and MCP integration |
| `packages/native-host` · `packages/cloud` | Local and remote connections |
| `packages/browser-core` · `packages/app-profiles` | Browser actions, shared protocols, and environment simulation |
| `packages/preset` · `packages/provider` | Presets, resource manifests, and Provider contracts |
| `packages/agent-runtime` · `packages/daemon-core` | Models, tasks, and process runtime |
| `packages/setup` | Installer |
| `plugins/qoder` · `plugins/tracking` | Optional Qoder integration and tracking parsers |
| `website` | Product website and installation guide |
| `skills` | Independently installable Skills, scripts, and toolbox assets |

## License

[Apache-2.0](LICENSE). Third-party dependencies and resources retain their own license notices.
