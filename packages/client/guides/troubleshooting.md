# Mearl installation and connection troubleshooting

Pick a troubleshooting flow by the machines the Agent and browser run on. For command parameters, read the relevant CLI's `--help`; on failure, first follow the hints in the error or the `check` output.

- **Local control**: the Agent and browser are on the same machine, and `@mearl/client` talks over the native host socket.
- **Remote control**: the Agent and browser are on different machines, and `@mearl/client` relays through cloud-server + cloud-connector.

<a id="environment-management"></a>

## Installing, updating, and uninstalling the environment

The CLI, Native Host, MCP, and cloud core runtime packages require Node.js >= 20.18.0. Confirm the version with `node --version` before installing; upgrade Node first if it doesn't meet this. Install the environment with `{{setup}} --yes`, keeping the package name, version or tag, and registry of the entry shown.
If you see `Unknown operation: plugin`, check the installer version with `{{setup}} --version`;
without a pinned version, npm may pick an older release because of Node incompatibility.

Manage the environment with `{{setup}} <install|update|uninstall>`; see each subcommand's `--help` for options. Running `install` in a non-interactive terminal uses defaults automatically; running `uninstall` or `extension` (without `--extract`) requires `--yes` or `--non-interactive`, while an interactive terminal can keep the interactive choices.

When actively installing or updating the local environment, setup prefers an explicit `--preset <manifest URL or path>`; otherwise it keeps the Preset already selected locally. If none is selected locally, after runtime initialization and before installing any Skill, it checks the trusted Preset of the connected extension and fills in local components. The first connection waits up to about a minute. If multiple browsers choose differently, the source is untrusted, or the state is unreadable, it stops and asks for an explicit choice rather than guessing. If no browser is connected, only the base environment is installed; rerun setup after connecting. Normal connections and background auto-updates don't trigger the first local Preset installation.

Pass `--full` to uninstall only when the user explicitly asks to remove all CLI plugins and browser Providers (and remove `~/.mearl` local data when no other environment remains, such as resetting a `--cloud` or local setup to an uninitialized state); this option doesn't remove the Chrome extension. `~/.mearl/` is a Mearl-managed runtime and configuration directory—do not write business task artifacts or test outputs into it. Normal browser tasks don't install or reinitialize on their own; use the troubleshooting below only after a connection failure.

---

<a id="local"></a>

## Local control

<a id="local-extension"></a>

### Installing the browser extension

Prefer the [Chrome Web Store version](https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm), where Chrome manages updates. If the store is unavailable or the user explicitly wants setup to manage it, run:

```bash
{{setup}} extension --full --yes
```

This command also prepares the local environment. When run manually in a terminal, `--yes` can be omitted.

<a id="local-check"></a>

### Command unavailable or connection failed

If the `mearl` or `mearl-native-host` command doesn't exist, install on the browser's machine:

```bash
{{setup}} --local --yes
```

If the command exists but the connection fails, first check the current link:

```bash
mearl check
```

To check only the current machine in isolation, use `mearl check --local`; to check whether installed Mearl components or local Providers have newer releases, use `mearl check --updates`; for scripts and automated readiness probes, prefer `mearl check --json` (checking `ok` and connected browsers) instead of relying only on `which mearl` or `mearl --version` (for routing parameters and configuration precedence, see `mearl check --help`). Update and reinitialize only when the check shows local components are missing, outdated, or incompletely initialized:

```bash
{{setup}} update --local --yes
```

<a id="eacces"></a>

### EACCES (permission denied)

Only when the native host's initialization lacks permission to write to a system directory, run on the browser's machine:

```bash
sudo mearl-native-host --init
```

If socket access is denied by the Agent sandbox, configure access as the error suggests; don't work around it with sudo or by changing socket permissions.

<a id="enoent"></a>

### ENOENT (socket not found)

The client automatically starts the native host and retries. If automatic recovery fails, check the local link as the error suggests; for the parameters to start it manually or to initialize a dev-build extension, see `mearl-native-host --help`. Don't keep the daemon alive by hand with `nohup`.

If it still fails after retrying, troubleshoot as follows:

**Using browser extension mode:**

Confirm Chrome is open and wait for the extension to connect. Each Chrome profile has its own extension installation and Agent service toggle, and closing all windows of a profile disconnects its extension; after switching Chrome profile windows, confirm the Mearl extension is installed, enabled, and has Agent service turned on in the active profile. If you only installed the npm package, the extension registration stays as is. Register with Setup or the MCP configuration wizard, or run `mearl-native-host --init` manually. For a dev-build extension, pass `--extension-id '<actual extension ID>'`, then reload the extension.

**Desktop host controlled via CDP:**

Enable debugging in Chrome and allow authorization, attach via the [CDP Provider](./api-browser-setup.md#electron-cdp), then verify the connection with `mearl check --browser '<browserId>'`.

<a id="econnrefused"></a>

### ECONNREFUSED / connection closed

The client handles the current user's stale socket and tries to recover the native host. If recovery fails, run `mearl check --local` and act on the diagnosis; avoid blindly deleting the socket or reinitializing repeatedly.

---

<a id="cloud"></a>

## Remote control

Remote control must be prepared on both the **Agent (controller)** and the **browser side**.

<a id="cloud-agent"></a>

### Agent (controller)

1. Install cloud-server, the unified client, and the global mearl Skill for the current Agent:

   ```bash
   {{setup}} --cloud --yes
   ```

   setup starts cloud-server and prints a connect command. Give the full printed command to the user to run on the browser's machine; don't assemble the address or token yourself.

2. To get the connect command again, use `mearl-cloud-server status`; for management and log commands, see `mearl-cloud-server --help`.

3. The client reads the connection configuration automatically. After the user completes the local connection, verify on the Agent side:

   ```bash
   mearl check
   ```

   Locate the faulty machine from the diagnosis, then fix it on that machine. By default, don't pass the server address each time; for override parameters, configuration precedence, and check scope, see `mearl check --help`. The connection URL may contain a token; don't write it to logs or forward it to unrelated parties.

<a id="cloud-browser"></a>

### Browser side

1. Run the full connect command printed on the Agent side to attach the browser to the remote control link.

2. The browser side must attach via desktop CDP, or have an extension with registered Native Messaging complete the handshake, so the connector can use the target browser over local IPC. For related errors (EACCES / ENOENT / ECONNREFUSED), follow the steps in [Local control](#local) above.

<a id="cloud-issues"></a>

### Common remote control issues

- **Agent can't connect to the server**: run `mearl check` and act on the failed item's hint.
- **Need to confirm which machine an action will land on**: run `mearl browser_list` and pass the returned global `--browser <browserId>` on the first operation; once a control session exists, `--session <sessionId>` pins the target, and without a session keep passing the chosen `--browser`. To limit to a specific remote machine, get the ID or name from `source` and pass `--connector <id|name>`.
- **Connector can't connect or keeps reconnecting**: on the browser side, run `mearl-cloud-connector status` and act on the status and error hints.
- **Connector is attached but the browser is unavailable or requests get no response**: on the browser side, run `mearl check --local`; to check the connector version and heartbeat, use `mearl connector_list` on the Agent side (see that command's `--help` for fields).

### Optional cloud connection protocol

Qoder Cloud Agent requires installing the Qoder integration `@mearl/plugin-qoder` on the browser machine first, then generating pairing info and configuring custom tools per that package's README and `docs/cloud-pairing.md`. Regular remote Agents use the WebSocket mode above. If the core doesn't have the protocol installed, it reports the missing capability and doesn't install it automatically or read that protocol's credentials.

---

## General issues

### Request timeout

A timeout may occur during connection, action execution, or result return, so you can't conclude that the action didn't run.

- Connection timeout: use `mearl check` to locate the link fault.
- Timeout on click, submit, upload, or write: first read the current page or business state to confirm the result, then decide whether to retry, to avoid duplicate side effects.
- Read-only query timeout: narrow the query, trim the result, or raise `--timeout` as the CLI suggests; the default is derived per action, not a uniform 30 seconds.
