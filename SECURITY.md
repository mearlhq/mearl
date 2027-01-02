# Security Policy

[English](SECURITY.md) | [简体中文](SECURITY.zh-CN.md)

## Supported Versions

Security fixes are provided for the latest stable release line. Please upgrade to the latest version before reporting an issue.

| Version | Supported |
| --- | --- |
| Latest stable release line (see [GitHub Releases](https://github.com/mearlhq/mearl/releases/latest)) | Yes |
| Older releases | No |

## Reporting a Vulnerability

**Please do not report undisclosed security vulnerabilities through public GitHub Issues, Pull Requests, or Discussions.**

Submit a private report through [GitHub Security Advisories](https://github.com/mearlhq/mearl/security/advisories/new). Whenever possible, please include:

- The affected package or component and version (for example, the Chrome extension, `@mearl/native-host`, `@mearl/client`, `@mearl/mcp-server`, or a standalone Provider);
- Minimal reproduction steps, prerequisites, or a proof of concept (PoC);
- Potential impact (such as unauthorized cookie access, domain authorization bypass, or unintended local IPC exposure);
- Suggested mitigations or fixes, if you have them.

Maintainers will acknowledge reports as quickly as possible, assess impact, and coordinate fixes and disclosure with the reporter. Once a fix is released, details and credit (unless anonymity is requested) will be published in the corresponding release notes or Security Advisory.

## Architecture and Permission Boundaries

Because Mearl connects AI agents to your real browser, desktop apps, and mobile devices, it enforces the following trust and permission boundaries:

- **Local-first communication:** The CLI, TypeScript SDK, MCP Server, and Skills communicate with the Native Host over local IPC, which connects to targets through Chrome Native Messaging, local CDP, or installed external Providers. Page content, network responses, console logs, and browser cookies stay local by default and are not sent to external servers. Cloud bridging (`@mearl/cloud-connector`) and standalone Skills that call third-party APIs (such as image compression) require explicit configuration or invocation.
- **Browser extension permissions:** The Chrome extension requests permissions such as `debugger`, `cookies`, `nativeMessaging`, `declarativeNetRequest`, `scripting`, `userScripts`, and clipboard access to support page interaction, network inspection, live response mocking, and signed-in requests. Site access is governed by per-origin grants and optional `<all_urls>` permissions. For sign-ins, payments, or high-impact actions, use control sessions to pause and hand off confirmation to a human.
- **External Provider permissions:** Desktop, mobile, Firefox, and other Providers are opt-in. Users install them explicitly and grant the corresponding operating-system permissions (such as macOS Accessibility and Screen Recording, Android ADB debugging, or iOS Web Inspector).
- **Skill and Toolbox isolation:** Executable Skill commands run in isolated workers. Toolbox pages run inside restricted extension `sandbox` pages governed by CSP, without direct access to host storage, communicating only through explicit host capability APIs.

## Hardening Recommendations

- Only install third-party Skills, Providers, or Presets from sources you trust, and review their declared permissions and scripts beforehand.
- When using direct CDP or Firefox BiDi, bind remote debugging ports to loopback rather than exposing them to external network interfaces.
- When automating sensitive or write-capable sites, combine per-origin grants with control-session human handoff for confirmation steps.
