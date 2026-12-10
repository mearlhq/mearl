# Mearl MCP Server

[简体中文](README.md) | [English](README.en.md)

Give your MCP client access to browsers connected to Mearl to reuse open tabs and signed-in state and inspect requests and logs, or operate desktop apps and phones connected through official Providers.

<a id="installation"></a>

## Configure your client

If you're new to Mearl, follow the [installation guide](https://mearlhq.github.io/mearl/en/installation.html#agent) to set up the local components and connect a browser. Then run the MCP setup wizard.

```bash
npx @mearl/setup --mcp
```

Select your MCP client and restart it when setup is complete. Supported clients include VSCode Copilot, Claude Code, Cursor, Antigravity, Qoder, Codex, OpenCode, Pi, and DeepSeek Harness.

The configuration wizard explicitly registers Chrome extension access through Native Messaging. The MCP server uses desktop host IPC and can also use a browser attached through desktop CDP. Installing the npm runtime packages leaves extension registration untouched.

## Verify the connection

Keep the browser running and ask your agent to list browsers and their connection status with Mearl. Your browser should appear as `connected`. If the connection fails, run `mearl check` to diagnose it.

<a id="usage"></a>

## Run your first task

Send this prompt in your MCP client. If several browsers are connected, include the target `browserId`.

> Use Mearl to open <https://example.com>, tell me the page title, and take a screenshot.

The agent should return the title “Example Domain” and a screenshot of the page.

## Reference

- <a id="browser-interaction-workflow"></a>Find controls with a snapshot, then read each action's result to decide what to do next. [Browser automation guide](https://mearlhq.github.io/mearl/en/browser-automation.html#observe)
- <a id="code-composition"></a>Use `browser_run_code` to loop over pages or filter results in one call. [Agent scripts](https://mearlhq.github.io/mearl/en/reference/cli-sdk.html#agent-scripts)
- <a id="troubleshooting"></a><a id="uninstall"></a><a id="local-development"></a>The [tool and configuration reference](https://github.com/mearlhq/mearl/blob/main/packages/mcp-server/REFERENCE.en.md) covers tool parameters, Skill plugins, client settings, troubleshooting, and uninstalling.
- Browse tools, inspect quality scores, or test the server online with [MCP Inspector](https://glama.ai/mcp/inspector) on the [Glama MCP listing](https://glama.ai/mcp/servers/@mearlhq/mearl).

<a id="license"></a>[Apache-2.0](../../LICENSE)
