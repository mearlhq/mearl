# Product website

[English](README.md) | [简体中文](README.zh-CN.md)

The site includes a product overview and separate guides for installation, the first agent task, browser connections, page automation, web debugging, authenticated requests, device and App emulation, desktop and mobile, EgoLite, Skill plugins, and bb-browser adapters. Simplified Chinese pages live under `zh.html` and `zh/`; English is the default. The language switch opens the matching Simplified Chinese page, and legacy `en.html` / `en/` paths redirect to the default English pages. Both languages follow the browser's color preference until the visitor switches themes.

The standard extension opens `installed.html` under the URL in `packages/preset/installation-site.json` on first installation. The default is `https://mearlhq.github.io/mearl/`. The welcome page includes toolbar, DevTools, and agent setup instructions.

```sh
pnpm dev:website
pnpm build:website
```

The static output is `website/dist/`. Astro uses the configured site URL path as its base.

Illustrations, icons, and social previews are loaded directly from public TPS CDN URLs (defined in `src/lib/site-assets.ts` and the stylesheets) rather than bundled in the repository.

To replace an image, upload the original, verify the format and content served at the public URL, and update its URL. For the devices illustration, also update the light and dark URLs in both root READMEs.

Regular builds read the offline ZIP version and download URL directly from GitHub Pages `config.json`, without GitHub API or CLI authentication. The stable and patch release workflows supply the newly published version through `MEARL_EXTENSION_RELEASE_VERSION` to refresh the Pages configuration. Previews retain the Chrome Web Store link when configuration is unavailable; full builds fail rather than publish an empty update configuration.

Reference pages compile the repository Markdown files listed in `src/lib/reference-docs.mjs`. Update the original English and Simplified Chinese files to change their site content. During compilation, links between selected files use the corresponding site routes. Other relative repository links lead to their source on GitHub.

Lead with the reader's outcome, group the key capabilities or decisions that support it, then show examples and reference details. Keep the introductory page and the guides in that order in both languages.

Position Mearl as a browser work environment for agents. Show a complete workflow: execute a task, inspect requests and logs, verify behavior under simulated conditions, and package the steps as a Skill. Label illustrative examples so they cannot be mistaken for actual runs. Installation follows setup → choose a browser connection → verify a task; the extension is optional for connecting an everyday browser. Describe capabilities within the limits of each connection and Provider.

## Deployment configuration

Set the Pages deployment source to GitHub Actions. The `Deploy installation website` workflow runs automatically when a push to `main` changes the website code, build dependencies, or reference documents rendered on the site. Other pushes skip the website workflow. You can also run it manually.

This website is an installation entry point. Installed capability packages must continue working without keeping the website open or online. The web-to-extension installation bridge is a separate integration step.

## Custom extension welcome page

Set one HTTPS website directory URL when building a team extension. The URL can include a subpath.

```sh
MEARL_WEBSITE_URL=https://team.example.com/mearl/ pnpm --filter @mearl/extension... build
```

For local builds, set `MEARL_WEBSITE_URL` in the untracked `packages/extension/.env.local` file. The release workflow reads the GitHub repository variable of the same name. Process environment variables take precedence over local configuration.

On first installation, the extension sends a credential-free `no-cors HEAD` request to `installed.html` under that directory and follows redirects. A completed request within five seconds opens the team welcome page. Otherwise, the extension opens the public welcome page. The probe does not depend on Manifest host permissions for the team website or read response content or HTTP status; an opaque response also indicates network reachability.

After opening the team welcome page, the extension selects the first Preset in `installation.json` alongside that page if neither the browser nor a reachable local service has selected a Preset. Reading the catalog requires Chrome site permission for the team website. When access is missing, the installation popup requests the permissions required to read the catalog or enable the selected capabilities. If the extension already has all required permissions, it installs the browser components directly. Users can also choose a Preset on the team website or run setup.

Team builds declare HTTPS host permission for the configured website in the Manifest. When Chrome has granted it, first-install automation and manual activation from the configured welcome page read the catalog alongside that page directly. Manual activation still requires confirmation in the popup, which requests any additional site permissions for the selected capabilities.
