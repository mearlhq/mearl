# Releases

[简体中文](releases.md) | [English](releases.en.md)

The main repository is `mearlhq/mearl`, and release source is merged into `main`. In GitHub Actions, choose **Publish → Run workflow**, select `main`, and choose `beta`, `stable`, or `patch`.

## Release notes

Before dispatching the workflow, review the diff against the channel's baseline tag and prepare Simplified Chinese (`notes_zh`) and English (`notes_en`) notes. The workflow writes both bodies into a single GitHub Release under `## 简体中文` and `## English` and appends a version comparison link (initial releases link to the tagged source). Therefore, do **not** include `#`/`##` headings, duplicate language headers, emojis, or manual comparison links—use plain `###` headings only.

### Channel baselines and scope

| Channel | Diff baseline (matches workflow compare link) | Scope & craft |
| --- | --- | --- |
| `stable` (`X.Y.0`) | Previous published `stable` tag | High-craft cumulative summary. Optional 1–2 sentence lead summary and `### Highlights`. Deduplicate beta iterations and **exclude** fixes for regressions introduced and resolved within the same beta cycle. |
| `patch` (`X.Y.Z`) | Previous published `stable` tag on the same `X.Y` line | Concise and surgical (typically 1–5 bullets). No lead summary or `### Highlights`. State what broke, what is fixed, and any upgrade caveat. |
| `beta` (`X.Y.Z-beta.N`) | Previous `X.Y.Z-beta.(N-1)` tag (or previous `stable` for `beta.0`) | Delta-only preview notes. No lead summary or `### Highlights`. Add `### Preview Notes` only when known limitations or verification focus apply. |

### Fixed section order

Use the same ordered sections across all channels and **omit any empty section** (never write placeholders like "No breaking changes"):

1. `### Upgrade Notes` (**always first when applicable**): Breaking changes (prefixed with `**Breaking:**`), deprecations (prefixed with `**Deprecated:**`), CLI/SDK/MCP/Preset/Provider/Skill contract changes, Extension manifest permission changes, Node/OS requirement bumps, and config/data migrations or deletions. State **what changed**, **who is affected**, and the **exact migration action or doc link**.
2. `### Highlights` (`stable` only, optional): 1–3 flagship capabilities, each in 2–3 crisp sentences explaining what it unlocks and how to use it. **Do not repeat** `Highlights` items under `### Added` or `### Improved`.
3. `### Added`: User-visible new features, commands, APIs, or capabilities.
4. `### Improved`: Non-breaking enhancements, UX/workflow improvements, and observable performance or reliability gains.
5. `### Fixed`: User-facing bug fixes stating the broken symptom and scenario (for example, `Fixed <symptom> when <scenario>`).
6. `### Preview Notes` (`beta` only, optional): Known preview limitations or specific workflows to verify.

### Inclusion and exclusion rules

- **Include**: Breaking changes, added/removed/renamed public exports, CLI command/flag/exit-code/output changes, MCP/Preset/Provider/Skill contract changes, extension permission or runtime requirement changes, config/data migrations or deletions, user-visible features/UX changes/bug fixes, and dependency updates that fix a security issue, resolve a user-visible bug, or change runtime requirements.
- **Exclude**: Internal refactors with no observable behavior change, source-only tests/CI/harness/repo-internal guidance (`AGENTS.md`) updates, routine dependency or formatting bumps, micro-tweaks (trivial copy/punctuation edits or minor spacing nudges that do not fix a usability/layout defect), vague claims ("polished X") or marketing superlatives without concrete scope, and raw commit hashes, PR numbers, or internal filenames used in place of clear explanations.

### Style and bilingual rules

- **Surface prefixes and single-focus bullets**: When a section spans multiple surfaces, prefix each bullet with a bold canonical surface name (`Popup`, `DevTools`, `Toolbox`, `Extension`, `CLI`, `SDK`, `MCP`, `Native Host`, `Preset`, `Provider`, `Skills`, `Setup`, `Cloud`). Keep one change per bullet—do not combine unrelated changes with semicolons.
- **Concise and concrete**: Keep bullets under `Added`, `Improved`, and `Fixed` to 1–2 crisp sentences (~≤30 words). Wrap exact commands, flags, packages, config keys, and public exports in backticks. Screenshots and media embeds are not required.
- **Bilingual parity**: Keep `notes_zh` and `notes_en` identical in section order, technical scope, upgrade warnings, and code identifiers while phrasing each language naturally.

### Submission and verification

Enter the Markdown for each language in the Publish workflow's `notes_zh` and `notes_en` inputs. To submit multiline notes, run `gh workflow run publish.yml --ref main --json` and pass a JSON object with `channel`, `notes_zh`, and `notes_en` on standard input. Verify the tag and candidate commit, both language sections, and the comparison link after publishing. Make corrections directly in the GitHub Release body without retagging.

<details>
<summary>Template example (<code>notes_en</code>)</summary>

```markdown
One-to-two sentence overview of the release theme (optional, `stable` only).

### Upgrade Notes

- **Breaking:** Removed the `@mearl/native-host/external-page-host` public export. Callers importing the legacy path must switch to `@mearl/native-host/page-runtime` before upgrading; see the migration guide.

### Highlights

- **Popup Formatter:** Added inline structured JSON Diff. Press `D` to pin a baseline or compare against the previous result, with automatic expansion of nested JSON and URL query parameters and continuation in a standalone tab.

### Added

- **Popup:** Drag to reorder top-bar tools.

### Improved

- **Toolbox:** Confirm plugin permission prompts directly inside the Popup.
- **Toolbox:** Hide the toolbox catalog and skip catalog fetches when Native Host is disconnected.

### Fixed

- **DevTools:** Fixed tracking parser errors interrupting network capture.
```

</details>

## Beta

Beta builds are iteration artifacts. The Action queries npm versions for all public packages and selects the highest published beta number plus one for the source target version, starting at beta.0. It exports the selected source commit into an independent build directory, synchronizes npm package versions, the extension Manifest, MCP metadata, and Skill directory versions, then builds, checks, tests, and packages. Publish from the existing source commit without a release-only version commit. The workflow writes version files only to the exported build directory.

The commit and prerelease tag identify the source. The automatically selected beta version identifies the artifacts. The source-version field in a tag may retain the development version. The GitHub prerelease includes bilingual notes, the extension ZIP, and the license. The `toolbox.json` catalog is deployed with the website. npm uses the `beta` tag.

The extension, CLI checks, and stable setup read default update configuration from the website's `/mearl/config.json`. The website deploys automatically after npm and GitHub Release publication succeeds, independently of store review submission. Regular builds read the deployed GitHub Pages configuration; stable and patch releases supply the newly published version, while beta releases preserve the existing default update configuration. Resolution failure stops deployment and preserves the live configuration. Beta setup downloads the extension ZIP matching its own version directly. ZIP downloads still use immutable Release URLs; releases do not attach update configuration.

Release workflow code changes automatically run validation only: full build, Node 20.18.0 runtime checks, type checks, tests, and packaging, saved as an Actions artifact. npm publishing and GitHub tag/prerelease writes run only on manual invocation.

An Actions cache preserves version records within a workflow run. Build, artifact verification, and publish are separate jobs: the build saves an immutable artifact; pre-release verification and publishing each download and validate it. On failure, choose **Re-run failed jobs** (`gh run rerun <run-id> --failed`) to retry only failed jobs with the same version and bytes, without rebuilding. Do not rerun a successful build to replace its artifact. If the artifact is missing or expired, stop, check partial publication state, and start a new run. Build retries also stop if the version cache is missing. New runs requery published versions. If the source target version is already stable, beta advances to the next unpublished patch version.

Publishing uses npm's trusted `publish.yml` OIDC identity. Validated tarballs are published individually from the clean original source directory, preserving pnpm's branch, worktree, and remote checks. Retries first verify integrity digests of existing npm versions: identical artifacts can be skipped, conflicts stop publishing. GitHub tags pin the original commit; existing download attachments must match these artifacts, without overwriting different commits or attachments.

## Standalone Providers

Apply the Mearl [delivery rules](../AGENTS.md#agent-delivery) from each Provider repository's `main`. Release verified changes that need a new artifact to reach installed users. Changes limited to source tests, maintenance documentation, or CI ride with the next relevant release. Verify the exact remote candidate, its CI, the package version and tag, and the installable archive on the affected platform.

Choose an unused version in the Provider's `package.json`. Commit stable major and minor version bumps separately as `chore: v<version>`. Include patch and beta version bumps in the corresponding change commit. Prepare bilingual notes and explicitly dispatch the Provider's publication workflow. Stable versions use npm `latest`. Previews use `beta`. Verify the GitHub tag, npm version and dist-tag, and matching archives after publication. On failure, check published state and retry only the failed job with the verified artifact.

GitHub-hosted Providers reuse checks, packaging, and publication from [mearlhq/.github](https://github.com/mearlhq/.github/tree/main/.github/workflows). Each Provider's `AGENTS.md` records its platform checks and release entry point. Its own `publish.yml` identifies the package's npm trusted publisher.

## Stable releases

Select `stable` on `main` for a new major or minor release (`X.Y.0`). Run `pnpm bump <version>`, review the synchronized version files, and commit them separately as `chore: v<version>`. The commit version matches root `package.json`. The workflow uses the committed version. npm uses `latest`.

### Releasing PageRuntime and Ego

Mearl 3.3.0 removes the public `@mearl/native-host/external-page-host` entry point. Callers that import this path must update their imports and page authorization before upgrading, as described in the [Native Host migration guide](../packages/native-host/README.en.md#migrating-from-external-page-host). Once npm serves the stable package with the `page-runtime` export, update Ego's `@mearl/native-host` development dependency and lockfile. Verify a clean build and isolated Space handoff before publishing Ego.

### Automatic patch releases

Manually select `patch` on `main`. The workflow checks public npm package versions and Git tags, then increments the highest occupied patch on the latest stable release line. The candidate must match the source's major and minor and match or advance its patch number. For example, when the source and latest stable release are 3.0.0, the workflow selects 3.0.1. Use `stable` to start a new major or minor release line.

Publish from the existing source commit without a release-only version commit. The workflow writes the version only to the exported build directory. The Git tag points to the original source commit. npm uses `latest`. A failed-job retry reuses the workflow's retained version and artifacts. If the store already has a manually uploaded package for the same version, verify its status and origin in the Developer Dashboard.

### Store review

The `beta` channel builds the extension with Analytics disabled. To enable Analytics on the `stable` and `patch` channels, set the repository's Actions variable `VITE_MEARL_ANALYTICS_ID` and secret `VITE_MEARL_ANALYTICS_SECRET`. Leave both empty to disable reporting. The build embeds both values in the public extension JavaScript. Align the store's privacy disclosure with the data collected before release.

After npm publishing and GitHub Release creation, **Submit Chrome Web Store review** and **Submit Edge Add-ons review** submit the same verified extension ZIP in parallel (the Edge job strips `manifest.json`'s `key` field in a temporary copy before uploading). The stores publish automatically after approval. Both jobs run for manual `stable` and `patch` releases from `main`.

If the Chrome Web Store version in review is older than this release, the workflow cancels that submission, then uploads and submits the new version for review. A rerun for a version already in review keeps the existing submission. If a newer version is in review or an approved version is waiting to be published, the workflow stops and directs you to the Developer Dashboard.

Restrict the `chrome-webstore` GitHub environment to deployments from `main`. Set the publisher ID as the environment variable `CHROME_WEBSTORE_PUBLISHER_ID` and the authorized [Chrome Web Store service account](https://developer.chrome.com/docs/webstore/service-accounts) JSON as the environment secret `CHROME_WEBSTORE_SERVICE_ACCOUNT_JSON`. Restrict the `edge-addons` GitHub environment to `main`, set `EDGE_ADDONS_PRODUCT_ID` and `EDGE_ADDONS_CLIENT_ID` as environment variables, and store the Publish API v1.1 key as the environment secret `EDGE_ADDONS_API_KEY` (Microsoft Partner Center API keys expire after 72 days and must be rotated before expiry). If submission fails, check the upload and review status in the corresponding developer dashboard. Rerunning a failed job uses the original artifact.

Repository visibility determines access to GitHub extension attachments. Development validation can load local `packages/extension/dist_chrome`; release validation uses the extracted matching prerelease ZIP.

### SkillHub

Create a personal API key in [SkillHub API Keys](https://skillhub.cn/dashboard/keys) under the verified publishing account and save it as the repository Actions secret `SKILLHUB_TOKEN`. For the first sync or a backfill, open **Publish Skills to SkillHub → Run workflow** in GitHub Actions, select `main`, and enter an existing stable release tag such as `v3.1.0`.

After npm publishing and GitHub Release creation, `stable` and `patch` automatically submit every Skill with a `skills/<name>/SKILL.md` in that tag. The workflow preserves each Skill's resources and adds SkillHub metadata and the release version in temporary copies. Check review status under **My Skills** on SkillHub. If submission fails, rerun the job or manually submit the same tag. The workflow skips a version when SkillHub confirms it is already under review or approved for the same account.

### ClawHub

Obtain an API token for the publishing account via `clawhub login` (run `clawhub token` after signing in, or generate one in [ClawHub](https://clawhub.ai) account settings) and save it as the repository Actions secret `CLAWHUB_TOKEN`. To publish under a specific organization or publisher handle, set the Actions variable `CLAWHUB_OWNER`. For the first sync or a backfill, open **Publish Skills to ClawHub → Run workflow** in GitHub Actions, select `main`, and enter an existing stable release tag such as `v3.11.1`.

After npm publishing and GitHub Release creation, `stable` and `patch` automatically submit every Skill with a `skills/<name>/SKILL.md` in that tag to ClawHub (using the same `mearl` and `mearl-<name>` slugs with source repo, tag, commit SHA, and path metadata). The workflow skips a Skill when that version is already published.

## Automated acceptance & cross-platform verification

- **PR and branch CI (`.github/workflows/ci.yml`)**: On Linux, runs build, lint, typecheck, Node 20.18 runtime checks, Native Messaging coordination checks, unit tests, and real-Chrome `verify-page-runtime`, `verify-ui` (with light/dark viewport screenshot artifacts), `verify-browser-e2e` (Extension & CDP interaction parity, SDK worker, MCP stdio, and Cloud loopback), and `verify-website`. On Windows, runs runtime CLI and batch command checks. Pushes to `main` also run Linux candidate tarball installation and legacy upgrade verification.
- **Website deploy gate (`.github/workflows/website.yml`)**: Runs `verify-website.mjs` in real Chrome before deploying to GitHub Pages, verifying routes, `/en/` redirect, JSON config endpoints, and responsive layout.
- **Nightly cross-platform verification (`.github/workflows/nightly-verify.yml`)**: Runs daily across Linux, macOS, and Windows to verify candidate package installation, legacy upgrades, real Chrome handshakes, and end-to-end interactions.
- **Pre-release artifact gate (`.github/workflows/publish.yml`)**: Both release validation runs and `beta`, `patch`, or `stable` dispatches verify the exact packed tarballs and extension ZIP before npm publishing on Linux (`verify-native-host-installation.mjs --tarballs --version`) and Windows (`SMOKE_MODE=candidate smoke-windows.mjs`) with real Chrome registration, handshakes, page interaction, and cleanup.

To reproduce locally on macOS or Linux after building:

```bash
pnpm verify:e2e -- --artifacts /tmp/mearl-e2e
pnpm verify:ui -- --artifacts /tmp/mearl-ui
pnpm verify:install -- [--chrome <Chrome path>] [--tarballs <npm artifact directory>] [--version <version>]
```

## Windows release smoke checks

In addition to the pre-release gate and nightly candidate checks, run `gh workflow run windows-smoke.yml --ref main -f version=<exact-published-beta-version>` to audit an already-published npm beta and GitHub Release extension ZIP. A temporary Windows runner installs the official runtime packages with lifecycle scripts enabled, checks that package-only installation wrote no registration, explicitly registers with `mearl-native-host --init`, verifies Skills and MCP handshakes plus CLI named-pipe page interaction and cleanup, and saves the `windows-runtime-smoke` artifact.
