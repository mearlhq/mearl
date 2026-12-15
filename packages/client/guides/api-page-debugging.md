# Mearl Scenario: Page Debugging and Visual Verification

Read this file when you need to check layout, occlusion, or iframes, read state that structured actions cannot reach, or verify visual results. For regular interactions, see [Web Page Automation](./api-page-automation.md).

## Browser Extension Pages

When debugging Mearl's own extension pages, reuse the connected everyday browser. Use `tab_open` to open a known `chrome-extension://` page entry, and keep using the returned `tabId` for snapshots, interactions, and screenshots, with no need to start another browser. Browser-internal and extension pages do not request website domain authorization, and Chrome checks the actual debugging permission. If reading another extension or an internal page fails, handle the actual error. Opening a popup or side panel entry as a regular tab verifies the page content only. The real host context and browser-shell interactions need separate verification.

## Layout, Occlusion, and Scroll Containers

Prefer `page_inspect` over writing a page_eval script first. It can inspect CSS, refs, and the DevTools current selection `$0`. For text/role lookups, use page_snapshot.query first, then inspect the matches/ref.

`matches[].state` returns natively or ARIA-declared checked/selected/pressed/expanded/disabled/readonly. Each value carries a `source`, and mixed is supported. A missing field means there is no reliable semantic source.

- Match count and size: read count, boundingBox, and computedStyle. When scanTruncated is set, count is not the full scan result.
- Cannot click: when hitTest.receivesPointerEvents=false, check occludedBy. Do not click repeatedly or synthesize events directly.
- Horizontal page overflow: use horizontal-overflow to find the node, then check its styles and horizontal/vertical overflow amounts.
- Page does not scroll: use scrollable to find the container, or inspect scrollContainer and then scroll by selector/ref.
- User mentions the node currently selected in Elements: use `$0` to get resolvedSelector, attributes, XPath, and framework info, then do structured operations or an element screenshot.

## Locating iframes

Use `page_frames` to get frameId and URL/name. Do not guess frame IDs. For both extension and CDP, page_eval.frameId runs in the default context of the specified frame. When omitted, a container/device shell uses the current business frame, and a regular page uses the main frame. To read the outer container, pass the main frame ID explicitly.

When using coordinates obtained inside the target frame by the extension backend for clicks, pass both that frameId and coordinateSpace=active-frame. This avoids using the outer viewport or the coordinates of another business frame. CDP clicks do not yet support explicit frameId/active-frame coordinates. Do not infer page_eval's frame support for other actions.

Use screenshots for cross-origin iframes or visual content a snapshot cannot capture. For the input dispatch scope of the default business frame in a container versus an explicit frame, follow the backend support notes in the action help.

## Minimal-Scope Scripts

When structured snapshots, inspect, or scrolling cannot express the need, use read-only page_eval to read only the necessary state. It runs bare by default and returns only result. Enable observe/diagnostics explicitly only when you need change signals or diagnostics.

After getting a selector, go back to structured actions. Direct DOM rewrites or synthetic clicks may bypass the page's real logic, so a successful expression run alone does not prove business success.

## Visual Verification

Save with `page_screenshot --output <absolute-path>` and hand the file to an image-viewing capability. Avoid putting base64 stdout into the text context. Both the current viewport and a specified element can be captured. An element screenshot may scroll the target into view.

If a pure CDP background screenshot times out, retry with `captureMode: "visible"`. This mode activates the target tab if necessary and captures after confirming the page is visible. It suits windows where switching tabs is allowed.

Take screenshots only for Canvas, purely visual changes, cross-origin iframes, or UI checks the user explicitly asks for. They are not a fixed step after every action. Image width and height are in physical pixels, so interpret them as CSS size × DPR.
