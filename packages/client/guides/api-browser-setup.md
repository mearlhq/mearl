# Mearl API Scenario: Browser Setup and Management

Read this file when you need to manage control sessions, pick a remote connector, pick a browser under that connector, or list, launch, close, or release regular and Provider-managed browser instances. For device, timezone, and Cookie operations, see [Page Test Environment Setup](./api-page-environment.md).

## Browser Instances

Omit `--browser` to use the default browser directly. Without a configured default, local routing picks the first connected browser in stable priority order (regular browsers ahead of managed or Provider instances, earliest connected first). Run `browser_list` to inspect `browsers`, `defaultBrowserId`, and `warnings` (`name` is the instance name and `source` identifies the local or remote origin), and pass `--browser <browserId>` when targeting a non-default instance. Run `mearl browser_manage --browser '<id|name>' --payload '{"operation":"select"}'` to persist a default across calls, or omit `--browser` to clear it; if a configured default is offline, commands fail instead of silently switching browsers.

- `type` is `regular` or `managed`.
- `status` is `connected`, `pairing`, `running_disconnected`, or `stopped`. Only `connected` instances can be targeted by page operations.
- Provider instances also return `provider`, `ownership`, `persistence`, `operations`, `references`, `details`, and an optional `pairing`. Use `operations` to see which lifecycle operations are currently available.

By default, `browser_manage` `launch` starts a standalone local Chrome. Providers use the generic structure below. For an external Provider's parameters, run `mearl <providerId>`.

```bash
mearl browser_manage --payload '{"operation":"launch","provider":"<providerId>","providerOptions":{}}'
```

When local and remote connectors both exist, use `--local` or `--connector <id|name>`. Alternatively, use `--browser <browserId>` to specify both the host and the source browser for Cookie/UA. Launching or attaching returns a `browserId` in `b_…` format, which can be used directly for page operations and detaching. Once a control session is established, `--session` pins the target for later page operations.

`browser_manage close` closes a managed instance. `deleteProfile: true` also deletes the Provider's persisted data. Whether close, delete, launch, Cookie sync, detach, or an access entry is supported depends on the instance's `operations` and the Provider command help.

`browser_manage` `release` selects a browser with `--browser <id|name>`. Call it only when the user explicitly asks to end debugging, stop taking over, or clean up the environment. It releases debugger/CDP control and cleans up Mocks, device/timezone emulation, and ongoing capture that depend on the current debugging connection. The browser, its tabs, and the existing attachment are kept. Browser-level release is rejected while a control session is active. For wrapping up session tasks, see [Control Sessions](#control-sessions). For wrapping up with an external Provider, see `mearl <providerId>`.

Browser access entries do not appear in `browser_list`. Run `mearl check --browser <id|name>` only when the user explicitly needs it. Treat the returned `browserAccess.url` as sensitive: do not write it to logs or forward it to unrelated parties.

<a id="electron-cdp"></a>

## Attach to an Existing Chrome or Electron

The CDP Provider can attach to a Chrome or Electron instance with remote debugging enabled and use its existing pages and login state. For Chrome, enable debugging at `chrome://inspect/#remote-debugging` and allow the connection in the browser if prompted.

When no extension is connected and no CDP instance is attached locally, `browser_list` discovers the default Chrome through the CDP Provider. Scripts that run browser commands such as `tab_list` directly also try discovery when no target is available. Default attachment reads `DevToolsActivePort` from Chrome's default Profile and probes local port 9222 when needed. You can attach explicitly with the following command.

```bash
mearl browser_manage --local --payload '{"operation":"attach","provider":"cdp","providerOptions":{}}'
```

To connect to Electron, pass the debugging port of an enabled renderer page. To enable debugging for an app, start it with `--remote-debugging-port=9223`. See [Electron debugging switch](https://www.electronjs.org/docs/latest/api/command-line-switches#--remote-debugging-portport).

```bash
mearl browser_manage --local --payload '{"operation":"attach","provider":"cdp","providerOptions":{"name":"Electron App","port":9223}}'
```

To attach to a remote or cloud CDP WebSocket, write the connection info to a private local file (permissions `0600`) and pass it through `endpointFile`. The file can contain a plain `ws://` / `wss://` URL, or JSON with auth handshake headers and a timeout (`{"url":"wss://...","headers":{"Authorization":"Bearer ..."},"handshakeTimeoutMs":15000}`):

```bash
mearl browser_manage --local --payload '{"operation":"attach","provider":"cdp","providerOptions":{"name":"Remote CDP","endpointFile":"/path/to/cdp-endpoint.json","headless":true}}'
```

Use the `browserId` from the response, or find it in `browser_list`:

```bash
mearl check --browser '<browserId>'
mearl tab_list --browser '<browserId>'
mearl page_snapshot --browser '<browserId>' --payload '{"tabId":12345,"mode":"viewport"}'
```

Use the real `tabId` returned by `tab_list`. For Electron, operations are limited to renderer pages. To stop taking over, run `mearl browser_manage --browser '<browserId>' --payload '{"operation":"detach"}'`. The browser and its tabs keep running.

<a id="control-sessions"></a>

## Control Sessions and Human Handoff

For Chrome extension and pure CDP control sessions, background focus emulation is attempted before the first click, input, key press, hover, drag, or scroll on a background HTTP(S) page. It does not switch tabs or windows. It applies in both states of the Do Not Disturb switch. Read-only operations, explicit DOM dispatch, and JavaScript native dialog responses keep their own execution paths. The emulation is turned off on handoff to the user, on control release, or when the page's control connection drops, and `preserveEnvironment` does not keep this temporary state. After handback, it is re-enabled on demand at the next interaction.

The extension's Do Not Disturb is on by default. With an explicit `tab_open active:true`, Do Not Disturb enables background focus emulation for HTTP(S) pages, and it takes effect on a new page before its first navigation. When the extension has Do Not Disturb off, or when `active:true` is used explicitly under pure CDP, the tab is truly activated and a minimized window is restored if possible. The extension result's `activation.mode` distinguishes `background` / `foreground`. After emulation, `document.visibilityState` can be `visible`; the actual foreground state depends on the tab and window. To explicitly activate an existing page, use `reuse:"require", active:true` with the same URL. Without a session, clean up through `browser_manage release`. External Providers keep their own activation capabilities.

Use `session_list` to list current sessions. Create an empty session explicitly with `session_manage` `new` and `--browser`, or pass `--session new` on the first `tab_open` / `page_snapshot` / `page_screenshot`. Then pass `--session <sessionId>` in later commands, using the full `session.sessionId` from the response. A session binds a browser and transport, and page operations must also specify `tabId`. Providers that only support visual perception can establish a session from a screenshot.

Pages created inside an extension control session are automatically placed in the Mearl tab group. A plain `tab_open` without a session does not create a group. Reused regular user pages keep their original group, and `tab_open.group` can specify a group explicitly. Pure CDP and external Providers keep their own page organization. In regular responses, `session` contains only the ID, browser, transport, state, and generation. Use `tab_list` to get the page list.

A session automatically records newly created and reused pages, runs operations on the same page serially, and prevents other sessions or session-less calls from taking over its pages. Use a separate session for each task. Sessions share Cookies and storage, so use a separate browser when accounts or resources conflict. Providers that support task sessions can bind a native task in `session_manage new`, and handoff and wrap-up run through the same session ID.

`session_manage` `operation:"handoff"` hands control to the user. Specify the session with `--session` or `sessionId`, and use `reason` to describe what the user needs to handle. The user takes over and hands back in the browser management page of the Mearl Popup. In environments without the extension UI, call `operation:"resume"` after the user explicitly confirms the handback.

- `CONTROL_SESSION_PAUSED`: stop dispatching actions. After handback, take a new snapshot or screenshot and continue from the current state. Do not replay an unfinished batch, because operations already dispatched may still take effect.
- `CONTROL_SESSION_NOT_FOUND`: the session does not exist or has expired. Run `tab_list` as a normal call in the original browser to get the current `tabId` and check the results of earlier operations. Then create a new session if the task needs one, avoiding duplicate write operations.

After establishing a control session, whether the task finishes or exits midway, you must wrap up by calling `session_manage --session <sessionId> --payload '{"operation":"end"}'`. Calling `tab_close` only closes a tab and does not release the session or end a Provider task. `end` releases control ownership, moves the related pages out of the Mearl tab group, closes tabs created by the session, and cleans up temporary files. Reused user pages are always kept. If all tabs owned by the session are closed externally, the session automatically becomes `released`. The payload supports these options:

| Parameter | Behavior |
| --- | --- |
| `keepTabIds` | Keep the specified result pages |
| `closeCreatedTabs:false` | Keep all tabs |
| `preserveEnvironment:false` | Clean up Mocks and emulated environment on session pages; kept pages retain their environment by default |
| `keepArtifactIds` | Keep the specified browser file artifacts; other session temporary files are cleaned up |

Releasing a session keeps the Provider instance. For a Provider without `tab_close`, pages are kept by default and the session is released. Close, detach, and Cookie sync use the original instance operations. If a control session is active, release the session that owns it first.

<a id="cloud-connectors"></a>

## Target Hosts and Advanced Routing Parameters

By default, omit host, connection, and transport override parameters. `browser_list` queries the current machine and all remote connectors together; `source` includes the remote machine's `connectorId` and `connectorName`. A global `browserId` (or unique instance name) works across CLI calls and selects local or remote transport automatically. Pass `--browser` on the first call when targeting a specific remote or non-default instance; once a control session exists, pass only `--session <sessionId>` unless session resolution reports cross-host ambiguity.

| Parameter | Purpose | When to use |
| --- | --- | --- |
| `--local` | Use only the current machine | Limit the list or check to the local machine, or run `browser_manage` locally |
| `--connector <id\|name>` | Use only one remote connector | Limit the list, check, or host launch to a remote connector; the name or ID fragment must be unique |
| `--server <url>` | Override the cloud-server URL for this call | When auto-configuration is unavailable or for temporary troubleshooting |

`--local` cannot be combined with `--connector`. A global remote `browserId` already contains the connector, so regular page actions do not pass `--connector` again. For the resolution order of `--server`, see `mearl check --help`. For connection troubleshooting, see [Setup and Connection Troubleshooting](./troubleshooting.md#cloud-agent). The advanced diagnostic command `mearl connector_list` is only for viewing connectors that have no listable browsers. Regular browser operations do not need to call it first.

<a id="browser-providers"></a>

## Optional Browser Providers

A Provider's parameters, configuration, and lifecycle evolve with its own package, so the Skill keeps only capabilities and install entry points. After installing, you must read the Provider's own current help and not infer fields from this file.

For commonly used optional Providers' tasks, commands, and npm install entry points, see the [main Mearl Skill](https://github.com/mearlhq/mearl/blob/main/skills/mearl/SKILL.md#on-demand-browser-providers). The `providers` field of the local list shows registered external Providers, even if no instance is connected yet.

Do not create an instance when only asked about capabilities or configuration. Before running a task, run `mearl browser_list` first. When targeting a Provider, match by `provider.id` with `transport: "provider"` rather than display `name`—a browser that also has the Mearl extension connected can appear twice under the same name (`regular` extension ahead of `managed` Provider). If a matching Provider instance has `status: "connected"`, reuse its global `browserId`. When you need to create, pair, attach, or wrap up, follow the corresponding Provider command help. Without a session, later unified page actions keep using that ID.

When Provider help requires querying devices or other candidates first, use `browser_list --local` with JSON parameters to query the dynamic form:

```bash
mearl browser_list --local --payload '{"provider":"<providerId>","launchForm":{"values":{}}}'
```

Fill in `values` per the Provider help, and pass `variant` when choosing a form mode. If `discovery.launchForm.blocked` is true, handle `message` first (and check `mearl <providerId> --help`, as some Providers allow passing a direct address such as `<ip:port>` or `<UDID>@<IP>` in `providerOptions.deviceId` via `browser_manage` even when dynamic discovery is empty or blocked). To attach, use `browser_manage --local` and pass `discovery.provider` and `discovery.openOperation` as `provider` and `operation`. Build `providerOptions` from the selected fields first, then add the fixed parameters from `discovery.launchForm.values`.

When controlling a remote host, use the same Connector ID or name for help, queries, and attaching. The Provider only needs to be installed on the Connector's machine. The Agent, Cloud Server, and Connector must all run a Mearl version that supports remote Provider queries.

```bash
mearl desktop --help --connector '<id-or-name>'
mearl browser_list --connector '<id-or-name>' --payload '{"provider":"desktop","launchForm":{"variant":"attach","values":{}}}'
mearl browser_manage --connector '<id-or-name>' --payload '{"operation":"attach","provider":"desktop","providerOptions":{"appId":"<discovered appId>"}}'
```

In the SDK, use `browserList({ provider }, { connector })` to get the help and input definitions in `providerDefinition`. In MCP, `browser_manage` (`operation: "list"`) accepts `{provider, connector}`. Add `launchForm` to query dynamic candidates, then attach with the same `connector`. For a local query, pass `{local: true}` in the SDK. In MCP, a local query runs when a Provider is specified and the Connector is omitted.

When the user only asks for a moved viewport, mobile UA, touch events, or device-model styling, use device emulation. No external Provider instance is needed. Attaching a remote browser through a connector is part of the control path, and the platform instance is managed by the corresponding Provider.

For attaching an existing Ego task, read-only candidate queries, and page target mapping, see [Working with Other Browser Tools](./browser-tool-cooperation.md). That flow only queries the local Provider the user explicitly chose and does not broadcast queries to all sources.
