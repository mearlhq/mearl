# Working with other browser tools

When Mearl is used alone, follow the main Skill's page workflow. When the task already uses a tool such as Ego or agent-browser, keep that tool's task ownership and use Mearl's environment and debugging capabilities as needed. Being installed does not mean the current page is connected or cleared to run.

## EgoLite

Install and register the standalone Ego Provider with `{{setup}} provider install @mearl/provider-ego`. On hosts that support Provider task sessions, `browser_list` discovers running EgoLite instances.

- Run `session_manage` with `new` using the full `browserId`, and save the returned `sessionId`. The optional `providerOptions.name` names a new Space; a numeric `providerOptions.spaceId` attaches to an existing Agent Space.
- When the extension is connected, the Agent service is on, and it can match the same physical page, Mearl prefers to run page actions through the extension. The Provider manages the Space lifecycle and tab scope. The page channel is fixed when the session is created; see `session.task.pageTransport`.
- For later actions, pass `--session <sessionId>` and the page `tabId` returned by the current session. Check the current channel's capabilities with `get_capabilities`.
- Use `handoff`, `resume`, and `end` of `session_manage` for handoff, resume, and completion. Resume only after the user explicitly hands control back. Existing pages are kept; use `keepTabIds` to keep result pages created in this session.
- Older hosts can keep using `browser_manage` `launch`, then use the full task `browserId` it returns. `session_manage` for such tasks is also routed by that `browserId`.

## agent-browser and other tools

After enabling remote debugging at `chrome://inspect/#remote-debugging` in Chrome 144 or later, `agent-browser --auto-connect` can attach to the current Chrome; approve the connection in Chrome. Playwright attaches to the debugging address Chrome provides using `chromium.connectOverCDP()`. For how Mearl attaches to Chrome and Electron with debugging open, see [Browser management](./api-browser-setup.md#electron-cdp).

Tab IDs and element references from third-party tools are managed by those tools. Before handing off to Mearl, confirm both tools point at the same physical tab, then use the `tabId` returned by Mearl.
