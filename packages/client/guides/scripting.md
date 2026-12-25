# Mearl scenario: composing code

When the target and next actions are settled, prefer `mearl run` to merge consecutive calls, especially to click right after waiting for readiness, so model round trips don't miss a short actionable window. Also use it for conditions, loops, filtering, or combining registered Skill commands. The `mearl` SDK is injected at runtime; no dependencies to install:

```bash
mearl run --session '<sessionId>' <<'JS'
const result = await mearl.invoke('get_requests', { tabId: 12345, count: 20 });
console.log(result);
// A Skill's command/input follow its help:
// const data = await mearl.invokePlugin('pluginName', { command: 'commandName', input: {} });
JS
```

For an example of acting right after a wait, and for timeout settings, see [General web automation](./api-page-automation.md#page_wait). The wait condition and click target must already be confirmed from the page; if the wait fails, stop instead of clicking anyway.

- Browser APIs use the lowerCamelCase form of CLI actions (common ones: `tabOpen` / `tabList` / `tabClose` / `pageSnapshot` / `pageClick` / `pageType` / `pagePress` / `pageHover` / `pageScroll` / `pageWait` / `pageNavigate` / `pageEval` / `pageScreenshot` / `sessionManage`). You can also use `mearl.invoke(action, payload, options?)` with the action name. Skill commands use `mearl.invokePlugin(name, { command, input }, options?)`. Parameters and return values match regular calls; still check `action.success`, dispatch status, and business effects.
- When a method, parameter, or result is unclear, print `console.log(await mearl.help('pageClick'))`. It shares help with `mearl page_click --help`, and `help()` lists methods and registered plugins. For plugins, use `help({ plugin: 'pluginName', command: 'commandName' })`. For dynamic results, print `mearl.structure(result)` to see fields and types. It inspects only values already obtained, takes limited depth, fields, and array samples by default, marks truncation and circular references, and is not a complete contract. No need to rerun business commands just to understand a structure.
- Routing parameters such as `--browser` / `--session` are inherited by all calls. With `--session new`, first await the browser call that creates the session, then run plugin or concurrent calls; the returned ID is then reused automatically and can be read from `mearl.session`. Each run starts a new Node process and JS variables are not kept, so keep passing the same `sessionId` and `tabId`.
- The script has the current host's Node permissions and inherits the working directory and environment; load modules with `await import()`. Put DOM code in `mearl.pageEval`, and prefer structured APIs for browser actions. Print only necessary results to stdout. If an unknown page needs the model's understanding, print a minimal observation and decide in the next round; don't pre-write unknown refs.
- `--file <path>` reads a script file, which also supports top-level await and dynamic import. For multi-step automation or smoke scripts, prefer `mearl run --file <path>` (or the `@mearl/client` SDK) instead of spawning `mearl` CLI subprocesses in a loop. `--timeout <seconds>` is the time limit for the whole script, 60 seconds by default; source is at most 1 MiB and output at most 256 KiB. Await all SDK calls; failures are not retried automatically. After a timeout or cancellation, check `pendingActions` / `mayHaveLateEffects` and verify dispatched operations first; don't replay the whole script.
- MCP uses the corresponding `browser_run_code` tool. Scripts suit flows that code can decide; keep `run_actions` for tight sequences that need no intermediate judgment. When model understanding or visual judgment is needed, go step by step.
