# Specialized Skills: usage and installation

When both the site or business object and the task intent match, prefer an installed specialized Skill. Keep using Mearl for generic web operations; do not switch tools just because keywords overlap. Reuse any Skill or tool already available for the task without prompting to install another. When no capable Skill or tool is available and a matching Skill is missing without prior install authorization, do not silently skip or guess private endpoints—inform the user which Skill is missing and ask whether to install it. Routing for specialized sites is provided by the corresponding Skill.

{{presetSkills}}

## Generic Skills

| Intent | Skill |
| --- | --- |
| Timestamps, Base64, image encoding, URL encoding/decoding | format-converter |
| Record or search notes and cross-session memory | notes-memory |
| Manage existing browser tab groups, close controlled tabs | browser-tab-manager |
| Read a Web terminal, send control keys or get script exit codes | web-terminal |
| The user explicitly asks to compress images with TinyPNG | tinypng-compress |
| Overlay a design mockup on a page and compare pixel differences | design-overlay |
| Continuous bilingual reading for web pages | immersive-translate |
| Manage, create, test, and debug Tampermonkey-compatible `.user.js` userscripts | agent-monkey |
| Manage local `/etc/hosts` profiles, remote subscriptions, `host://` resolution, and macOS `/etc/resolver` DNS | host-manager |
| Run bb-browser site adapters | mearl-bbrowser |
| Run OpenCLI web/API site adapters | mearl-opencli |
| Create, edit or review App WebView app profile configs | mearl-profile-creator |
| Develop or review external browser and real-device Providers | mearl-provider-creator |
| Turn website operations into a reusable Skill, CLI or toolbox GUI | mearl-skill-creator |

Skills with script entry points can be installed and auto-register a plugin:

```bash
{{setup}} plugin install mearlhq/mearl --skill <skill-name> --yes
```

Follow the instructions of any specialized Skill that is already available. Once authorized, install a missing Skill on demand and continue (for example, `web-terminal` registers as `terminal`; after installing, use `mearl terminal discover <tabId>` and `mearl terminal --help`). Use the generic flow for ordinary web operations.

## Development and collaboration guides

EgoLite uses the standalone `@mearl/provider-ego`; see tool cooperation (`mearl guide cooperation`) for the workflow. No extra cooperation Skill needs to be installed.

`mearl-profile-creator`, `mearl-provider-creator` and `mearl-skill-creator` are guidance Skills. Install the one you need with the standard Skills tool:

```bash
npx skills add https://github.com/mearlhq/mearl --skill mearl-profile-creator --global
```

If you already have the source, replace the Git source with the actual Skill directory. Before installing, confirm the chosen branch or tag contains the target Skill; do not install development guides proactively for ordinary tasks.
