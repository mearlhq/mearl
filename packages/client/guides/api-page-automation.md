# Mearl Scenario: Regular Web Page Automation

For ordinary operations, follow the [Core Workflow](./core.md). Use this file for complex controls, dispatch differences, file operations, or cases where incremental results are not enough to decide. For layout, iframes, scripts, and visual verification, see [Page Debugging](./api-page-debugging.md). For device/App linkage, see [Environment Setup](./api-page-environment.md).

## Opening and Reusing Pages

`tabId` identifies a page within the current browser and transport. Once obtained, keep reusing it. A control session pins the target and control ownership through `--session`, and page actions still pass `tabId`. `opened` / `reused` distinguish new pages from existing ones, and reused pages should be kept. Mobile or App state for the first screen must be set when the page is created. These settings are not applied to reused pages, so use the corresponding settings action on an existing page.

Chrome extension and pure CDP sessions automatically enable background focus emulation before interacting with a background HTTP(S) page. To activate an existing page explicitly, pass `reuse: "require", active: true` (see [Control Sessions](./api-browser-setup.md#control-sessions)).

## Snapshot Scope and Non-Semantic Controls

Prefer viewport, a local root node, or query, and avoid full output for long pages. After each snapshot, use only the new refs it returns.

The @eN in snapshot text can be used directly in later operations. The internal node mapping is kept only at runtime. Groups with no name, no ref, and no state are collapsed, while control state and text content are kept.

When AX is empty or sparse, use dom explicitly. When interactive finds no AX controls, it falls back only to the AX viewport and does not switch sources automatically. If a background overlay is still transitioning, wait for an explicit visibility condition, or verify the structure with full + query.

Custom checkboxes, radio buttons, or switches without native/ARIA semantics may show only the adjacent label in AX. Take the label ref as the root, use dom with ancestorDepth 1–3 to get the local container, and locate the control from the browser-marked clickable ref inside it. Do not click static text directly or guess CSS. Verify the state through observation, a local snapshot, or inspect.

<a id="observe"></a>

## Interpreting Action Results

Interactive actions return the action and an incremental observation by default. `page_eval` runs bare by default, and `run_actions` steps carry no built-in observation.

With `observe: false` and diagnostics off, a bare action result is returned, with no `action` or `observation`. With diagnostics on, `{ action, diagnostics }` is returned. Judge by the structure actually returned, and do not treat a missing `action.success` as failure. For purely front-end UI toggles such as dropdown menus and radio buttons, if the page keeps tracking events or long-lived connections running, pass `observe: { network: false }`. This skips the network-quiet wait while keeping DOM deltas and automatic `@eN` refs.

- **Not dispatched**: with `action.stage: "precondition"`, fix the input per the error. For stale refs, rebuild a minimal snapshot. There is no observation/diagnostics in this case.
- **Uncertain outcome**: for `dispatch-uncertain`, first check the request target, resolved target, hit, coordinates, dispatch mode, and input sequence in the attempt to confirm the state. Then use the observation or a minimal snapshot to judge whether it took effect, and retry only after confirming it did not. The attempt itself does not prove the effect.
- **Target differences**: `resolvedTarget`, `dispatchTarget`, and `hitTarget` are expanded only when the targets actually differ. Omitted compatibility fields such as tag/text or strategy/distance do not mean dispatch was missing. When no clickable ancestor can be determined, actionableAncestorCandidates is for inspection only and is never clicked automatically.
- **Notifications**: effects.notifications are high-confidence notifications. transient means it appeared and then disappeared. Read only the text and do not keep clicking.
- **Controls and focus**: node.ref/selector in effects.interactives and effects.focus can be used for further operations. recreated means the same semantic control was rebuilt by the framework, not a new business entry. value/checked are not returned again when the state is unchanged.
- **Plain text**: effects.texts returns the selector and current text of short visible text on demand, such as a standalone count or amount. It does not infer business meaning and does not imply clickability. At most 8 items, 160 characters each. For hidden, occluded, complex, or over-limit content, still verify per the snapshot suggestion.
- **Snapshot suggestion**: use fullSnapshotRecommended and snapshotReasons to fetch minimal-scope content. Existing notifications/controls may still miss unclassified structures. changed=true with empty effects only means there is no high-confidence signal, and it cannot be judged a failure directly.
- **Navigation**: in mode=navigation, loaded only means the document is complete, and ready means you can continue. network-idle means related requests are quiet. content-stable is a readiness fallback for long-lived connections, based on content and skeleton/busy state.
- **Context rebuild**: when mode=unavailable, rebuild the snapshot. The delta's URL/title can be omitted when unchanged. For same-page requests, use network.ready/settledBy/pendingRequests.
- **New pages**: openedTabs reports only pages opened directly by the current target tab. When ready=true, take a snapshot of its tabId directly, with no need for tab_list.
- **Observation stability**: quiet waits a limited time for running animations, and infinite animations do not block. no-change does not automatically require a snapshot. On timeout, fall back using snapshotReasons.

The DOM delta defaults to the main document (`scope=main-document`). When an extension action explicitly targets a sub-frame via `frameId` or an iframe ref, observation follows that frame (`scope=target-frame` with `frameId`). Other iframes, Shadow DOM, Canvas, or purely visual changes still fall outside coverage; when `changed=false` and visible iframes exist in the observed document, `unobservedIframes` reports their count without forcing `fullSnapshotRecommended`. Inspect with `page_frames`, a local snapshot for the target, or screenshots for cross-origin iframes or visual tasks before assuming the action had no effect.

## page_click

When text matches multiple elements, narrow by candidate role/name or use a ref. A native select can be clicked by option text, with no need to change its value by script.

auto/dom selects a native option and fires input/change, returning `selectionState.valueBefore/valueAfter/selectedAfter`. This is the immediate state after event dispatch. `selectedAfter` false means the option did not stay selected (for example, a page handler restored the old value), so inspect the page before deciding the next step. Later asynchronous changes still need to be verified against business state. Disabled select, option, and optgroup elements are not force-selected. Custom ARIA options still use a normal click.

If a selector/ref target is clipped by a nested container, it is scrolled into view first. If it is still clipped or covered by an overlay, a precondition error is returned. Use page_inspect's hitTest.occludedBy to confirm the occlusion. The pre-dispatch hit check allows the target's own ancestors/descendants.

If the extension or CDP reports clipping or layout anomalies on a hidden page, use `tab_open` with `reuse: "require", active: true` to activate the same page (with Do Not Disturb on, background focus emulation is used), then observe again before acting.

On a visible page, auto uses trusted mouse/touch according to the device, and on a hidden page it falls back to DOM. The response's dispatchMode, pointerType, and fallbackReason show the actual path. Explicit touch requires visibility, and explicit mouse forces a trusted-input attempt. When the page needs a trusted gesture or hidden state affects layout, activate the same page as described above.

With pure CDP click observation on, if a background DOM click issues a `_blank` window-open request but no new page is observed, `action.data.hint` suggests checking the tabs first. When a trusted click is confirmed to be needed, pass `clickMode: "mouse"` explicitly.

For "Copy link" or similar buttons that write to the clipboard without exposing the text in the DOM, pass `captureClipboard: true`. This intercepts `navigator.clipboard.writeText`, `navigator.clipboard.write`, and `document.execCommand('copy')` during the click and returns `action.data.clipboard: { text, source }` without modifying the OS clipboard, including in background tabs and remote browsers.

## page_drag

The start point is scrolled into the viewport automatically, but the end point must be visible at the same time, otherwise scroll first. Coordinates suit Canvas or in-component gestures, and refs suit drag-and-drop of visible elements. The DOM fallback uses untrusted events. If the page rejects untrusted events, take over with trusted input on a visible page.

## page_type

After filling a form, check the target values and linked controls from the observation. Do not judge a form as submitted just because the input succeeded.

## page_hover

When hovering expands a menu and the next step depends on its content, run step by step. When the target is already known and a click follows immediately, use run_actions.

## page_press

Confirm focus first. On a hidden page, DOM input implements only some default behaviors. For editing, selection, arrow keys, or page scrolling, use keyboard on a visible page. Use defaultAction to judge whether the required semantics were emulated.

Native alert/confirm/prompt/beforeunload block page JS. The built-in extension and CDP paths return `dialog.id/type/message/defaultPrompt` through `page_snapshot` without running a DOM snapshot. The dialog text in an interrupted receipt has a length limit. To read it in full, raise the snapshot `maxChars` as needed. After confirming the meaning, handle it explicitly with the existing key interface:

```bash
mearl page_press --payload '{"tabId":12345,"dialogId":"<dialog.id>","key":"Escape"}'
mearl page_press --payload '{"tabId":12345,"dialogId":"<dialog.id>","key":"Enter","promptText":"prompt only"}'
```

A plain Enter does not handle a native dialog. A stale ID is rejected, with no automatic accept or retry. This branch returns a bare key result `dispatchMode:"native-dialog"` and does not enter DOM observation. Re-read the page afterwards: JS already dispatched in the page may keep running, and the tool does not replay old actions. When the action is confirmed successful and only the later observation was interrupted by the dialog, keep `action.success:true` and attach `dialog`. Without a confirmation receipt, verify business state as for `dispatch-uncertain`.

Only dialog events received by the current monitoring connection can be read. If a dialog was already open before attaching and blocks protocol initialization, follow the timeout hint and ask the user to close it and retry. When accepting a prompt, omit `promptText` to keep the default value, and pass `""` explicitly to clear it. When the default value is truncated (`truncated:true`), `promptText` must be passed explicitly.

## page_scroll

Use moved and atTop/atBottom to judge whether it moved or reached a boundary. When an inner container is discovered automatically, reuse containerSelector. When a ref points to a child node, use nearest to find the scrollable ancestor. To read the new viewport after scrolling, add a viewport snapshot.

After scrolling a virtual list, use `page_wait` to wait for the target item to render, then locate it from the current snapshot or the actual options. Scroll events on hidden pages may be delayed, and `moved: true` only means the scroll position changed. If the target item still does not appear, activate the same page as described above, then re-observe the list position and options before continuing.

## page_wait

Call it when there is no preceding action, or when the observation shows you still need to wait and you have a clear condition. Express business readiness with selector/text/condition. Use a fixed delay only when the task itself requires a period of time to pass.

For server-rendered pages, a node appearing does not mean the client is interactive. When needed, wait for a confirmed business-ready signal (for example, a countdown starting to update), so that later initialization does not overwrite input.

When you need to click a confirmed target immediately after waiting, await the wait and click right after it in the same `mearl run`. Do not split the two actions across different model turns:

```bash
mearl run --session '<sessionId>' --timeout 240 <<'JS'
const tabId = 12345;
const ready = await mearl.pageWait({
  tabId,
  condition: '!!document.querySelector("form button[type=submit]:not(:disabled)")',
  timeout: 200000,
  interval: 100,
});
if (!ready.waited) throw new Error('Target did not become ready');
console.log(await mearl.pageClick({ tabId, selector: 'form button[type=submit]:not(:disabled)' }));
JS
```

The overall `--timeout` must cover the wait limit and the later actions. A conditional wait takes at most 300000ms. This saves a model round trip, but the two actions still have transport and dispatch latency and are not guaranteed to be atomic. After the click, check the action result and the business confirmation state. On failure or uncertain dispatch, do not automatically replay the whole script.

## page_navigate

Navigate, refresh, or go forward/back within the same tabId, then take a new snapshot afterwards.

<a id="file-operations"></a>

## page_upload

Once you find input[type=file], upload directly, and hidden nodes work too. Specify the file source as follows:

- Caller file: `files:[{filePath:"/absolute/path"}]`, relayed to the browser host automatically.
- Browser artifact: `files:[{artifactId}]`, using an artifact returned by `page_download`. Session artifacts keep using their owning session.
- Browser or Provider host file: `filePaths:["/absolute/path"]`. The path belongs to the host performing the upload. For file relay on external platforms, follow the Provider help.

`files` and `filePaths` are mutually exclusive. Confirm the business state that shows the attachment or upload success on the page. For external Providers' file capabilities, follow their current help.

When connected through the Chrome extension, `files` supports file inputs on HTTP(S) pages, with chunked transfer up to 256 MiB in total, and does not require enabling "Allow access to file URLs". `filePaths` has Chrome read host files directly. It suits large files or sites that require native file-picker events, and requires that setting on extension connections. Uploads over direct CDP do not need this extension setting.

## page_download

Listen for the download first, then run the `trigger` click and wait for the download to finish. `trigger` uses `page_click` parameters without `tabId`. The target page is specified by the top-level `tabId`.

`--output <absolute-path>` saves the file to the caller. When omitted, `download.artifactId` is returned, the file stays on the browser host, and it can be used for a later `page_upload`. When the extension cannot confirm the download source through the referrer, pass the known `url`. On a download timeout or uncertain ownership, check the browser's download state first before deciding what to do, to avoid clicking again.

When direct CDP returns `DOWNLOAD_PATH_UNAVAILABLE`, Chrome has reported the download as complete but did not provide a host file path. Check the existing downloads first. If Mearl needs to collect the file later, use a Mearl-managed browser or a Chrome that can report download paths.

## File Artifacts and Transfer

The per-file limit for file relay is 256 MiB. Extension/CDP supports upload and download. External Providers use `page_upload` and `page_download` as declared in `capabilities.actions`. Session-less artifacts are reclaimed after one hour idle. Session artifacts are cleaned up by default with `session_manage --session <sessionId> --payload '{"operation":"end"}'`. To keep them, pass `keepArtifactIds`. When the host exits, staged files are cleaned up, and result files saved to the caller are kept.

## run_actions

Use it only to batch tight sequences that need no intermediate judgment. On failure, check only the completed steps and failedStep. Later steps were not executed, and partial success must not be treated as the whole task being done.

Known steps such as consecutive form filling can use `observe:false` in the same `mearl run`, and you check the form state before submit or the result page at the end. When you need to pick targets from intermediate results, keep step-by-step observation. A snapshot `query` must be an object, for example `{"query":{"text":"Submit","exact":false}}`. To switch tabs, use `tab_open` with `reuse:"require",active:true`. To refresh, use `page_navigate` with `refresh:true`. For native options, use `page_click` with `role:"option"`.
