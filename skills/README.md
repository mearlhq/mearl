# Explore Mearl Skills

[English](README.md) | [简体中文](README.zh-CN.md)

Select a card title for instructions. Install the core `mearl` Skill with `npx @mearl/setup`; install other standalone official Skills with `npx @mearl/setup plugin install <Skill ID>`.

- [Mearl (Core Skill)](mearl/SKILL.md)

  Guides agents to automate and debug web pages, inspect requests and logs, mock responses, and control native desktop apps and phones through Mearl.

  `mearl`

## Development & Debugging

- [Design Inspect](design-overlay/SKILL.md)

  Inspect pages with rulers, grid, measurement, and a color picker, or overlay a design for viewport pixel diffing.

  `design-overlay`

- [Agentmonkey](agent-monkey/SKILL.md)

  Tampermonkey-compatible userscript manager with Agent authoring, debugging, and Toolbox UI.

  `agent-monkey`

- [Web Terminal](web-terminal/SKILL.md)

  Use `mearl terminal` to read browser terminals, send control keys, and get script exit codes from supported terminals.

  `web-terminal`

- [Host Manager](host-manager/SKILL.md)

  Manage local `/etc/hosts` profiles and macOS `/etc/resolver` DNS rules with remote subscriptions, one-click switching, and DNS cache flushing.

  `host-manager`

## Productivity & Toolbox

- [Immersive translation](immersive-translate/SKILL.md)

  Translate pages with a local model or the browser and read both languages as you browse.

  `immersive-translate`

- [Tab Manager](browser-tab-manager/SKILL.md)

  Summarize and group tabs, and close tabs controlled by Mearl.

  `browser-tab-manager`

- [Format converter](format-converter/SKILL.md)

  Auto-detect and convert timestamps, common encodings (Base64 / URL / JWT), colors, radix, and hashes locally.

  `format-converter`

- [Notes](notes-memory/SKILL.md)

  Keep notes with image attachments and give agents memory across sessions.

  `notes-memory`

- [Image compression](tinypng-compress/SKILL.md)

  Paste or drop PNG, JPEG, or WebP images into the Toolbox, then download the files compressed by TinyPNG.

  `tinypng-compress`

## Site Adapters

Optional adapters to reuse existing community site scripts over Mearl's signed-in session and per-domain authorization.

- [OpenCLI Adapters](mearl-opencli/SKILL.md)

  Run OpenCLI-format web and API site adapters (1,200+ community commands) through Mearl with Toolbox UI and background session keep-alive.

  `mearl-opencli`

- [bb-browser Adapters](mearl-bbrowser/SKILL.md)

  Run bb-browser site adapters over Mearl’s extension or CDP connection with community catalog browsing, per-domain authorization, and Toolbox UI.

  `mearl-bbrowser`

## Community Skills

Standalone Skills maintained by the community. Install them with the CLI below or in one click from **Mearl Toolbox → Install tools → Community**.

- [Video Downloader](https://github.com/F-loat/mearl-skills/blob/main/skills/video-downloader/SKILL.md)

  Download videos and audio from Bilibili, Douyin, Instagram, YouTube, and more via local `yt-dlp`, `ffmpeg`, and active-page stream extraction, with one-click dependency setup in the Toolbox UI.

  `video-downloader`

## Install Skills

### Install in WorkBuddy

Search for `mearl` in WorkBuddy's [SkillHub](https://skillhub.cn/skills?keyword=mearl&sortBy=stars) marketplace to install the core Mearl Skill and any standalone Skills directly. Once installed, ask your agent to finish setting up Mearl—no manual terminal commands needed.

### Install via ClawHub

Search for `mearl` on [ClawHub](https://clawhub.ai), or install the core Skill via CLI (standalone Skills use the slug `mearl-<Skill ID>`):

```bash
npx clawhub install mearl
```

### Install via CLI

Install the core `mearl` Skill and local components:

```bash
npx @mearl/setup
```

Use Mearl setup to install other standalone official Skills and register their plugins. This example installs Design Inspect:

```bash
npx @mearl/setup plugin install design-overlay
```

For third-party repositories, pass the source and Skill name explicitly:

```bash
npx @mearl/setup plugin install <owner/repo> --skill <skill-id>
```

The Toolbox and Node plugins require compatible local Mearl components. Image compression uploads images to TinyPNG. You can pin a Skill version by specifying a release tag in the installation source.

## How to use installed Skills

Depending on what a Skill ships, you can use it through one or more of the following entry points (select any card above to open its `SKILL.md` for full examples):

- **Through an AI agent**: Describe the task in chat (for example, opening a page and inspecting requests with Mearl, or organizing browser tabs). Your agent follows the installed `SKILL.md` automatically.
- **From the CLI**: Skills that include a plugin register as `mearl` subcommands. Run `--help` on any registered command to inspect its actions:

```bash
mearl terminal --help
mearl convert --help
mearl notes --help
```

- **In the Chrome extension Toolbox**: Skills with a Toolbox UI (such as Format Converter, Notes, Image Compression, and Design Inspect) appear in the Mearl extension popup under Toolbox so you can run them visually.

## Find more Skills

List the installable Skills in the repository:

```bash
npx skills add mearlhq/mearl --list
```
