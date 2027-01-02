<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://img.alicdn.com/imgextra/i1/O1CN01rvikM9zdiUC2R3ey_!!6000000001909-49-tps-1200-400.webp" />
  <img src="https://img.alicdn.com/imgextra/i4/O1CN01J5327WEZzqL2R3ey_!!6000000007207-49-tps-1200-400.webp" width="480" alt="" />
</picture>

<h1>Mearl</h1>

<p><strong>Let AI agents verify web, desktop, and mobile.</strong></p>

<p>
  <a href="https://mearlhq.github.io/mearl/en.html">Website</a> ·
  <a href="https://mearlhq.github.io/mearl/en/installation.html">Installation</a> ·
  <a href="https://github.com/mearlhq/mearl/releases">GitHub Releases</a> ·
  <a href="SECURITY.en.md">Security</a>
</p>

<p>
  <a href="https://www.npmjs.com/package/@mearl/client"><img src="https://img.shields.io/npm/v/@mearl/client?label=npm&color=2563eb" alt="npm version" /></a>
  <a href="https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm"><img src="https://img.shields.io/chrome-web-store/v/aoehhjnofngknnjefamjbplchbolghkm?label=Chrome%20Web%20Store&color=2563eb" alt="Chrome Web Store" /></a>
  <a href="https://microsoftedge.microsoft.com/addons/detail/cdobjbmmjoldanaaiakhoploddppmcoe"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fmicrosoftedge.microsoft.com%2Faddons%2Fgetproductdetailsbycrxid%2Fcdobjbmmjoldanaaiakhoploddppmcoe&query=%24.version&prefix=v&label=Edge%20Web%20Store&color=2563eb" alt="Edge Web Store" /></a>
  <br />
  <a href="https://skillhub.cn/skills?keyword=mearl&sortBy=stars"><img src="https://img.shields.io/badge/WorkBuddy-Install%20Skills-2563eb" alt="Install Skills in WorkBuddy" /></a>
  <a href="https://clawhub.ai/u/f-loat"><img src="https://img.shields.io/badge/ClawHub-Install%20Skills-2563eb" alt="Install Skills on ClawHub" /></a>
  <a href="https://glama.ai/mcp/servers/mearlhq/mearl"><img src="https://glama.ai/mcp/servers/mearlhq/mearl/badges/score.svg" alt="Glama MCP Score" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/mearlhq/mearl?color=64748b" alt="Apache-2.0 License" /></a>
</p>

<p>
  <a href="README.md">简体中文</a> ·
  <b>English</b>
</p>

</div>

Start right in the signed-in Chrome or Edge you already use with no extra browser download. One CLI, Skill, or optional MCP workflow covers web automation, network debugging, and live API mocks, and extends to native desktop apps and real phones via optional Providers.

Works with **Claude Code, Codex, Antigravity, WorkBuddy**, and any agent. Runs locally by default over local IPC and Native Messaging with no third-party relay, and supports instant human handoff at any step.

https://github.com/user-attachments/assets/7250c072-eb8c-404c-aa66-61df5208dcf3

## What you can do

- **Automate web pages**: Act on compact element-ref snapshots (`@e1`, `@e2`) to click, fill forms, upload/download files, and capture screenshots, with silent background execution, human handoff, and Chrome WebMCP support.
- **Debug and mock in place**: Use checkpoints to capture only new requests and console errors from a repro, and mock API responses live to test empty or error states.
- **Tabless authenticated API calls**: Call HTTP endpoints or replay captured requests with browser cookies—no tabs opened, no focus stolen, millisecond response.
- **Emulate mobile & WebViews**: Switch viewport, touch, user agent, and time zone in one call, or emulate App WebViews and JSBridge on desktop with [App Profiles](packages/app-profiles/README.en.md) ([Create a Profile](skills/mearl-profile-creator/SKILL.md)).
- **Control desktop apps and phones**: Add official Providers to automate native macOS, Windows, and Linux apps plus real Android and iOS devices or simulators without extensions.
- **Keep context lean and reuse workflows**: Turn captured APIs and recurring flows into tabless [Skills](skills/README.en.md) with optional Toolbox UIs (via CLI, `mearl run`, TS SDK, or MCP), while also running existing OpenCLI and bb-browser site adapters.

## Get started

### 1. Connect your agent

For Claude Code, Codex, Antigravity, etc. (Node.js ≥ 20.18.0):

```bash
npx @mearl/setup
```

- **MCP clients**: Run `npx @mearl/setup --mcp` and restart the client; see [MCP documentation](packages/mcp-server/README.en.md).
- **WorkBuddy**: Search for `mearl` in [SkillHub](https://skillhub.cn/skills?keyword=mearl&sortBy=stars) to install, then ask your agent to finish setting up Mearl—no manual terminal commands needed.

See the [Installation guide](https://mearlhq.github.io/mearl/en/installation.html) for more setup options.

### 2. Choose your target (extension optional)

- **Reuse your signed-in browser**: Install the [Chrome extension](https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm) (Chrome ≥ 120) or [Edge extension](https://microsoftedge.microsoft.com/addons/detail/cdobjbmmjoldanaaiakhoploddppmcoe).
- **Connect without an extension**: Use direct CDP or an official Provider for standalone browsers, desktop apps, or phones—see [Targets and Providers](#targets-and-providers).

### 3. Verify and try a prompt

```bash
mearl check
mearl browser_list
```

Try asking your connected agent (include `browserId` when multiple targets are connected):

- "Use Mearl to open the current dashboard tab, click Submit, and capture only the new failing requests."
- "Mock the list API to return an empty array, reload the page, and screenshot the empty state."
- "Use Mearl to open Settings on the connected phone and take a screenshot."

## CLI and SDK

Run multi-step browser scripts in your terminal (pass `--browser <browserId>` when multiple targets are connected):

```bash
mearl run <<'JS'
const tab = await mearl.tabOpen({ url: 'https://example.com', reuse: 'prefer' });
console.log(await mearl.pageSnapshot({ tabId: tab.tabId, mode: 'viewport' }));
JS
```

Or send authenticated HTTP requests with your browser's cookies without opening a tab (for example, starring or unstarring this repo):

```bash
# Star
mearl send_request --payload '{"url":"https://github.com/mearlhq/mearl/star","method":"POST","headers":{"GitHub-Verified-Fetch":"true","X-Requested-With":"XMLHttpRequest"}}'
```

```bash
# Unstar
mearl send_request --payload '{"url":"https://github.com/mearlhq/mearl/unstar","method":"POST","headers":{"GitHub-Verified-Fetch":"true","X-Requested-With":"XMLHttpRequest"}}'
```

Use the TypeScript SDK in your project:

```bash
npm install @mearl/client
```

```typescript
import * as mearl from '@mearl/client';

const tab = await mearl.tabOpen({ url: 'https://example.com' });
const page = await mearl.pageSnapshot({ tabId: tab.tabId });
console.log(page.snapshot);
```

Run `mearl guide` for workflows and `mearl <action> --help` for arguments; see the [CLI / SDK documentation](packages/client/README.en.md) for actions, control sessions, and scripts.

## Toolbox and Extensibility

Beyond the core `mearl` Skill, the repository ships ready-to-use [Skills and Toolbox apps](skills/README.en.md) (also installable directly from WorkBuddy [SkillHub](https://skillhub.cn/skills?keyword=mearl&sortBy=stars)):

- **[Agentmonkey (`agent-monkey`)](skills/agent-monkey/SKILL.md)**: Tampermonkey-compatible userscript manager with AI agent authoring, debugging, and a visual Toolbox UI.
- **[Design Inspect (`design-overlay`)](skills/design-overlay/SKILL.md)**: Inspect pages with rulers, grid, measurement, and a color picker, or overlay a design mockup for viewport pixel diffing.
- **[Immersive Translation (`immersive-translate`)](skills/immersive-translate/SKILL.md)**: Translate pages with a local model or browser APIs for side-by-side bilingual reading.
- **[Web Terminal (`web-terminal`)](skills/web-terminal/SKILL.md)**: Read browser-embedded terminals, send control keys, and retrieve script exit codes.
- **Built-in extension tools**: Out-of-the-box JSON page formatting (BigInt-safe) and Diff, URL formatting, and request rules.
- **More Toolbox Skills**: [Format Converter](skills/format-converter/SKILL.md) (timestamps, Base64/URL/JWT, colors, radix, and hashes), [Notes](skills/notes-memory/SKILL.md) (cross-session memory with images), [Tab Manager](skills/browser-tab-manager/SKILL.md), and [Image Compression](skills/tinypng-compress/SKILL.md).

Extend Mearl as needed:

| Extension | Purpose | Documentation |
| --- | --- | --- |
| Skill | Standalone functional extension: agent guidance, optionally with CLI commands and Toolbox pages | [Skills](skills/README.en.md) · [Create a Skill](skills/mearl-skill-creator/SKILL.md) |
| Provider | Standalone target driver: connect desktop apps, phones, or other browsers with unified actions | [Provider](packages/provider/README.en.md) · [Create a Provider](skills/mearl-provider-creator/SKILL.md) |
| Preset | One-shot team configuration: manages core capabilities and defaults together, plus optional Skills and Providers | [Preset](packages/preset/README.en.md) · [Installation](docs/preset-installation.en.md) |

## How Mearl compares

Quick overview by core focus (see the [product website comparison](https://mearlhq.github.io/mearl/en.html#comparison) for the full matrix):

| Capability | Mearl | Playwright MCP | agent-browser | OpenCLI |
| --- | --- | --- | --- | --- |
| Signed-in browser reuse | Extension on daily profile or direct CDP | Companion extension or `--cdp-endpoint` | `--cdp` / `--auto-connect` | Extension on current Chrome |
| Agent interfaces | CLI, Skill, `mearl run`, TS SDK, optional MCP | MCP-first | Lean Rust CLI, optional MCP | CLI, Skills & built-in site adapters |
| Network debug & mock | Checkpoints, live response mock, cookie-backed HTTP | Logs & route-based mocking | Lightweight traffic tracking | Site data scraping & CLI commands |
| Desktop & real phones | Native desktop apps + physical Android/iOS, WebViews & mirroring | Browsers / Electron + viewport emulation | Browsers + viewport / iOS Simulator | Browsers & Electron |
| Human handoff & reuse | Pause/handoff sessions; package as Skill & Toolbox | Focused on Playwright test generation | Composable shell scripts | Site adapter ecosystem |

## Targets and Providers

Every target shares the same Mearl actions; only the first row requires a browser extension:

| Target | Connection | Install / Entry |
| --- | --- | --- |
| Chrome / Edge (signed-in profile) | Browser extension | [Chrome Web Store](https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm) · [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/cdobjbmmjoldanaaiakhoploddppmcoe) |
| Chrome / Electron renderers | CDP | Attach directly to a remote debugging port |
| Native macOS, Windows & Linux apps | [Desktop App Provider](https://github.com/mearlhq/provider-desktop) | `npx @mearl/setup provider install @mearl/provider-desktop` |
| Physical Android / iOS, simulators, WebViews & mirroring | [Mobile Provider](https://github.com/mearlhq/provider-mobile) | `npx @mearl/setup provider install @mearl/provider-mobile` (USB / Wi-Fi; no APK, zero-`adb` Android Wi-Fi) |
| Firefox (WebDriver BiDi) | [Firefox Provider](https://github.com/mearlhq/provider-firefox) | `npx @mearl/setup provider install @mearl/provider-firefox` |
| Ego Lite browser & Agent Spaces | [EgoLite Provider](https://github.com/mearlhq/provider-ego) | `npx @mearl/setup provider install @mearl/provider-ego` |
| Other local or remote browsers / devices | [External Providers](packages/provider/README.en.md) | Connect via the shared Provider protocol |

Run `mearl <providerId> --help` after installing a Provider for setup and connection flags. See the [CLI / SDK documentation](packages/client/README.en.md) for more options.

## Develop from source

Source builds require **Node.js ≥ 22.23.4** and **pnpm 10.34.5**:

```bash
pnpm install --frozen-lockfile
pnpm build
```

Load `packages/extension/dist_chrome` as an unpacked extension. Run `pnpm dev:website` for the website, or `pnpm dev:link` to symlink local builds globally. See [AGENTS.md](AGENTS.md) and the [release guide](docs/releases.en.md) for development and publishing conventions.

<details>
<summary>Repository layout</summary>

| Directory | Responsibility |
| --- | --- |
| `packages/extension` | Browser extension and UI |
| `packages/client` · `packages/mcp-server` | CLI, SDK, and MCP integrations |
| `packages/native-host` · `packages/cloud` | Local and remote connectivity |
| `packages/browser-core` · `packages/app-profiles` | Browser actions, shared protocols, and emulation |
| `packages/preset` · `packages/provider` | Presets, resource manifests, and Provider contracts |
| `packages/agent-runtime` · `packages/daemon-core` | Model, task, and process runtimes |
| `packages/setup` | Installer |
| `plugins/qoder` · `plugins/tracking` | Optional Qoder integration and tracking parsers |
| `website` | Product website and installation guide |
| `skills` | Standalone installable Skills, scripts, and Toolbox assets |

</details>

## License

[Apache-2.0](LICENSE). Third-party dependencies and assets retain their respective licenses.
