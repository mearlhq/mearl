# Mearl scenario: API and tracking-event debugging

Read this file for cross-action diagnosis, reproducing browser HTTP/Protocol requests, handling domain permissions, or setting up Mocks/rules.

## Choosing a diagnostic channel and output scope

- get_requests queries all requests by default; source=requests returns only plain HTTP, and source=protocol only requests captured by protocol plugins. For large responses, first control output with includeBody=false, keysOnly, or fields. With a non-empty fields, the body is omitted by default; pass includeBody=true only if you also need the full text. When the body is omitted, the postData / responseBody fields are not returned.
- get_logs filters by level/content; for errors, prefer error.
- get_events queries RUM/aplus/ARMS and keeps only parsed fields by default; use includeRaw only to inspect raw reports. For an existing page, capture starts on the first query; if there's no history, refresh or re-trigger as the hint says.

A streaming request enters the buffer once it starts; isPending means it hasn't finished. SSE chunks accumulate in order, and protocol classification comes from installed request plugins. Don't mistake an unfinished stream for no response; Service Worker requests that can't be attributed to the current tab are not captured.

## Single action vs. cross-action boundaries

For a single action, pass diagnostics explicitly: the executor sets a boundary before dispatch and returns new content after observation. Don't add a checkpoint for every action. diagnostics=true includes error logs and business requests by default; enable tracking events explicitly with events. observe=false still returns diagnostics but doesn't wait for the DOM/navigation to settle.

Across multiple actions, create one tab_checkpoint, then use after to query records added by this operation:

```bash
mearl tab_checkpoint --payload '{"tabId":12345}'
# After performing the operation to investigate, use the cursor returned above
mearl get_logs --payload '{"tabId":12345,"after":"<cursor>","level":"error"}'
mearl get_requests --payload '{"tabId":12345,"after":"<cursor>","source":"all","includeBody":false}'
```

The same checkpoint cursor can serve as the initial boundary for logs, requests, and events separately. The nextCursor in a query result is scoped to its channel and is only for continuing reads of the same kind. hasMore means more records remain; gap means the buffer evicted records, so don't treat a gap as no events. The capture.cursor of tab_open is the boundary before navigation and can be used directly to read first-screen diagnostics.

Log time uses timestampMs (epoch milliseconds). Keep paging through a whole batch for one tracking-event report. If there's no history and captureStatus=armed, re-trigger; if inactive, check the capture chain per the hint.

## Choosing request capability and execution host

Use send_request for browser HTTP. For requests provided by installed plugins, use the plugin's command; its parameters, authentication, and business result structure follow the plugin help. HTTP success alone doesn't show business success.

For endpoints that need a managed identity, use the installed dedicated capability plugin and don't pass in the credentials it manages. For matching protocols to tasks, see [Related Skill routing](./related-skills.md).

Multipart file paths belong to the machine running the native host; use base64 when the caller can't reference remote files. `send_request` also supports `bodyFile: {filePath, contentType}` or `{base64, contentType}` to send raw binary directly (no multipart wrapping). It is mutually exclusive with body, formData, and files, and doesn't support GET/HEAD. The local file limit is 40 MiB and the Base64 decoded limit is 7 MiB. An identity plugin's file paths belong to the plugin's execution host; don't mix the two. In extension mode, send_request cookies never leave the extension. Decode binary responses per bodyType=base64 and save them; don't load them as large text.

## Domain permission failures

When send_request reports Cookie access not authorized / Permission denied / Host permission missing, call request_permission with the bare hostname from the error. The user decides in a dialog; retry the original request only if granted=true. If denied, dismissed, or timed out, stop retrying and say the domain authorization is missing. Standalone identity plugins follow their own permission flow.

## Request rule scope

Add rules with set_rule and check with get_rules; to delete, use enabled=false and ruleId. Extension rules persist, while CDP request-header rules belong to the current session; CDP supports only the request-header set of modifyHeaders. Choose by the current backend and Provider capabilities; don't assume every mode supports redirects, blocking, or response-header rewriting.

## Mock scenarios and verification

A full mockData suits replacing a response; fields suits fine-tuning a real response. To cover multiple cases for one endpoint, use subset matching with conditions to isolate by business input; a rule without conditions overrides. $index starts at 0 and describes the call order within one scenario; it is not matched as a business request field.

Use get_mocks to read back the target tabId's configuration, then trigger the page's business request to verify the effect (a successful setup doesn't mean the page received the Mock). To disable a target Mock, use `enabled: false`. For session-end rules on keeping/clearing Mocks, see [Control sessions](./api-browser-setup.md#control-sessions).

## Large payloads and file references

Use --payload-file for a whole payload; for a single large field, use a top-level string "@<absolute path>". The client tries to parse the file as JSON first and falls back to the raw text. Only the top level is expanded, not recursively; if the file can't be read, the string is kept. File expansion still uses the original transport channel and doesn't bypass message size limits.
