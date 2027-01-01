# Mearl core workflow

This guide covers the general workflow. Parameters and return fields follow the current CLI's `mearl <action> --help`, the SDK's `mearl.help()`, or the MCP tool schema. With MCP, use the tool names actually provided and don't guess command mappings. If only MCP is available and the CLI can't run, use the current MCP tool descriptions and schema directly.

## Starting a task

When the target and action are clear, act directly without a prior environment check. Use `mearl check` only when a command is unavailable or the connection fails; local connections recover on demand, so don't start or keep alive the native host by hand. For installation and troubleshooting, see [Connection troubleshooting](./troubleshooting.md).

```bash
mearl tab_open --session new --payload '{"url":"https://example.com","reuse":"prefer"}'
# Reuse session.sessionId and tabId from the open result; observe first, then pick a ref.
mearl page_snapshot --session '<sessionId>' --payload '{"tabId":12345,"mode":"viewport"}'
mearl page_click --session '<sessionId>' --payload '{"tabId":12345,"selector":"@e3"}'
mearl session_manage --session '<sessionId>' --payload '{"operation":"end"}'
```

## Targets and control ownership

Page actions keep reusing the same browser and the `tabId` returned by the transport. Open a page only when none is usable; for a known URL prefer `reuse:"prefer"`, and when bound to a dev page keep its `openerTabId`. Work in the background by default; activate the same page only when visible input is truly needed.

Use the default browser directly without passing `--browser` unless the user specifies another browser, device, or remote host. When you need to pick a non-default target or switch the default, run `browser_list` and pass its `browserId` (or persist a default with `browser_manage` `operation:"select"`). For remote connections and Provider selection, see [Browser management](./api-browser-setup.md).

Use a session by default for multi-step browser tasks. Pass `--session new` on the first `tab_open` / `page_snapshot` / `page_screenshot`, then reuse the full `session.sessionId` and `tabId`. Once a session exists, page actions usually pass only `--session <id>`, `tabId`, and business parameters, without repeating `--browser`; the CLI restores the browser and transport from the session. Pass `--browser` only when the host is ambiguous across hosts or you need to pin a host explicitly. Cookies and storage are still shared. Providers that support task sessions can bind a session to a native task, such as an Ego Space. When operating an external task directly by browser ID, follow that task's handoff and wrap-up flow. Verify the same instance and physical page across tools before acting. See [Tool cooperation](./browser-tool-cooperation.md).

## Observing, acting, and interpreting

1. When you need to understand the page or pick a target, take one `page_snapshot`; for native Apps and device screens, read the accessibility tree's text, roles, and coordinates. If only a screenshot is requested, just take it. Prefer viewport, a local root node, or query; take full only when you really need the whole picture; use dom when AX isn't enough. Use only refs from this snapshot.
2. Prefer structured actions such as click, type, and scroll. Tight steps on known targets can be combined; for conditions, loops, or clicking right after a wait, use `mearl run` (SDK method names are the lowerCamelCase form of CLI actions; see [Composing code](./scripting.md)). For an unknown page, output a minimal observation first and let the model choose the next step; don't pre-write unknown refs.
3. By default, check `action.success` for interactions. `precondition` means nothing was dispatched, so fix the input; `dispatch-uncertain` means it may have taken effect, so look at the attempt, observation, or a necessary snapshot instead of retrying directly. With observation off and no diagnostics, a bare result may be returned; interpret it by its actual structure.
4. Judge the effect from effects, navigation, and openedTabs. If a new page already has a tabId, use it directly. Actions have built-in observation, so don't routinely add waits, snapshots, or screenshots; add observation when a ref is stale, the increment is insufficient, or `fullSnapshotRecommended` appears. `changed:true` with empty effects doesn't mean failure.
5. Verify the end state the user asked for using the URL, page content, or actual configuration; a successful action or an intermediate page alone doesn't prove completion. Use screenshots for visuals, Canvas, and cross-origin iframes; when only a state switch such as device/time zone was requested, finish on the set response.

For complex controls, files, dialogs, and dispatch differences, see [Web automation](./api-page-automation.md); for occlusion, layout, and visual verification, see [Page troubleshooting](./api-page-debugging.md). For layout problems, start with `page_inspect`, do a minimal read-only `page_eval` if needed, and return to structured actions once you have the target.

## Enable environment and diagnostics on demand

Use `set_device_emulation` for mobile viewport, UA, and touch; use `tab_open.emulation` to apply from the first screen. Enable app profiles only when the user explicitly asks for a client, JSBridge, or container; a plain H5 page, an app-launch link, or a failed action is not a reason.

App availability follows the current target's `set_app_profile --help` or `get_capabilities`, using the current browser/session. `partial` and `unsupported` don't mean an empty catalog, and `available:false` can't be enabled. Read a Profile's usage guidance as needed and don't install automatically; a method existing doesn't prove that real authorization, payment, or other business capabilities work. For environment setup, see [Device and App](./api-page-environment.md).

Registered plugins are discovered via the current `mearl --help` or SDK `mearl.help()`; for specific calls, see the plugin help. The dedicated Skill list in this guide doesn't cover all installed extensions. Plugins and Providers supply their own business usage, and the core entry doesn't enumerate their parameters.

Enable diagnostics only when the task needs logs, requests, or tracking events; across actions, use one checkpoint, then query by cursor. For output scope, protocol plugins, domain permissions, and Mocks, see [API and tracking-event debugging](./api-request-debugging.md). Don't re-query the capability catalog for every action; verify again on attach, when required capabilities change, or when the connection becomes invalid.

## Human handoff and wrap-up

When a QR scan, CAPTCHA, or system interaction needs the user, hand off with `handoff` of `session_manage` and explain why. After the user takes over or `CONTROL_SESSION_PAUSED`, stop dispatching; after control returns, observe again and don't replay unfinished batches. Without an extension UI, resume only after the user explicitly confirms handing control back.

Once a control session is established, whether the task completes or exits midway, you must wrap up by calling `session_manage --session <id> --payload '{"operation":"end"}'`. Do not substitute `tab_close` for `end`: closing a tab does not release the session or end a Provider task. `end` first removes tabs from the Mearl-managed tab group, then by default closes tabs created by the session and releases control ownership; the user's original pages are always kept. If the user needs to view or keep using result pages, pass their IDs in `keepTabIds`. Mocks and emulated environments on kept pages are retained by default. Browser-level release without a session is only for when the user asks to end debugging or clean up the environment; external tools wrap up by their own conventions. See [Control sessions](./api-browser-setup.md#control-sessions).

## Going deeper

- [Composing code](./scripting.md): SDK, script context, timeouts, and uncertain results.
- [Web automation](./api-page-automation.md): controls, files, dialogs, and action results.
- [Page troubleshooting](./api-page-debugging.md): layout, occlusion, iframes, scripts, and visuals.
- [Environment setup](./api-page-environment.md): devices, App, time zone, cookies.
- [API and tracking-event debugging](./api-request-debugging.md): requests, logs, permissions, Mocks.
- [Browser management](./api-browser-setup.md): targets, sessions, remote, and Providers.
- [Tool cooperation](./browser-tool-cooperation.md): working with EgoLite and external browser tasks.
- [Using and installing dedicated Skills](./related-skills.md): entry points and on-demand installation for dedicated capabilities such as the web terminal and design comparison.
- [Connection troubleshooting](./troubleshooting.md): connection failures and environment management.
