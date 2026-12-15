import {
  MCP_DIAGNOSTICS_OPERATIONS,
  MCP_INTERCEPT_OPERATIONS,
  defineMcpTools,
} from './toolActions.js';

export function networkTools() {
  return defineMcpTools([
    {
      name: 'browser_diagnostics',
      description:
        'Query diagnostic data for a tab or set an incremental checkpoint. operation: checkpoint (set an incremental boundary for logs/requests/tracking and return a cursor), requests (historical network/protocol requests), logs (console logs and exceptions), events (tracking events parsed by installed tracking capabilities). Without after, returns the latest items; with after, pages from the earliest unread item.',
      annotations: { destructiveHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: Object.keys(MCP_DIAGNOSTICS_OPERATIONS),
            description: 'Diagnostic operation',
          },
          tabId: {
            type: 'number',
            description: 'Target tab ID (from browser_tab open/list)',
          },
          filter: {
            type: 'string',
            description:
              'Regex filter: for requests matches URL/API name, for logs matches log content, for events matches name/url',
          },
          since: {
            type: 'number',
            description: 'Only return data from the last N seconds (requests/logs/events)',
          },
          after: {
            type: 'string',
            description: 'Cursor from checkpoint or a previous query; only returns data after it',
          },
          source: {
            type: 'string',
            description:
              'Source filter. requests: protocol/requests/all (default all); events: an installed tracking source name or all (default all)',
          },
          limit: {
            type: 'number',
            description:
              'Max items returned. Default 100 for logs, 20 for events; for requests equivalent to count',
          },
          count: {
            type: 'number',
            description: 'requests: number of items returned, default 10, max 1000',
          },
          includeBody: {
            type: 'boolean',
            description:
              'requests: include request/response bodies; defaults to false when fields is set, otherwise true',
          },
          includeHeaders: {
            type: 'boolean',
            description: 'requests: include request/response headers, default false',
          },
          maxBodySize: {
            type: 'number',
            description: 'requests: max bytes per request/response body, default 50000',
          },
          fields: {
            type: 'array',
            items: { type: 'string' },
            description:
              'requests: field paths to extract from the response body (e.g. ["data.result.list", "data.total"])',
          },
          keysOnly: {
            type: 'boolean',
            description:
              'requests: return only the response body structure (paths and types) without leaf values, default false',
          },
          level: {
            type: 'string',
            enum: ['log', 'warn', 'error', 'info', 'all'],
            description: 'logs: log level filter, default all',
          },
          event_type: {
            type: 'string',
            description: 'events: regex filter on event type (e.g. "CLK", "PV")',
          },
          includeRaw: {
            type: 'boolean',
            description: 'events: return the full tracking URL, _raw, and _context, default false',
          },
        },
        required: ['operation', 'tabId'],
      },
    },
    {
      name: 'browser_intercept',
      description:
        'Manage per-tab API mocks and browser request rules. operation: get_mocks / set_mock (read/write API mocks by tabId), get_rules / set_rule (read/write browser request rules; with enabled=false and ruleId the rule is deleted).',
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: Object.keys(MCP_INTERCEPT_OPERATIONS),
            description: 'Mock or request rule operation',
          },
          tabId: {
            type: 'number',
            description: 'Required for get_mocks / set_mock: target tab ID',
          },
          apiName: {
            type: 'string',
            description:
              'Required for set_mock, optional for get_mocks: API name or regular expression',
          },
          mockData: {
            type: ['object', 'string'],
            description:
              'set_mock: full mock response object (alternative to fields; fields wins if both are given); for large bodies pass "@/abs/resp.json"',
          },
          fields: {
            type: 'array',
            description:
              'set_mock: modify fields of the real response by path (alternative to mockData)',
            items: {
              type: 'object',
              properties: {
                path: {
                  type: 'string',
                  description: 'Field path; supports dots and array indexes',
                },
                value: { description: 'Value to set' },
              },
              required: ['path', 'value'],
            },
          },
          enabled: {
            type: 'boolean',
            description:
              'set_mock: default true, false disables the mock and restores real data; set_rule: omit or true adds the rule, false with ruleId deletes it',
          },
          duration: {
            type: 'number',
            description: 'set_mock: total response duration in ms, to simulate loading or timeouts',
          },
          conditions: {
            type: 'object',
            additionalProperties: true,
            description:
              'set_mock: match a subset of request query/body; reserved field $index selects call order from 0',
          },
          payloadFile: {
            type: 'string',
            description:
              'set_mock: read config from a local JSON file (mutually exclusive with mockData/fields; highest priority)',
          },
          ruleId: {
            type: 'integer',
            minimum: 1,
            description: 'Required for set_rule deletion: rule ID from get_rules',
          },
          actionType: {
            type: 'string',
            enum: ['redirect', 'block', 'allow', 'upgradeScheme', 'modifyHeaders'],
            description: 'Required for set_rule add: rule action type',
          },
          filter: {
            type: 'string',
            description: 'Required for set_rule add: URL-matching regular expression',
          },
          redirectUrl: {
            type: 'string',
            description:
              'Required for set_rule actionType=redirect: target URL; supports \\1 \\2 capture groups',
          },
          requestHeaders: {
            type: 'array',
            description: 'set_rule actionType=modifyHeaders: request header modifications',
            items: {
              type: 'object',
              properties: {
                header: { type: 'string' },
                operation: { type: 'string', enum: ['set', 'append', 'remove'] },
                value: { type: 'string' },
              },
              required: ['header', 'operation'],
            },
          },
          responseHeaders: {
            type: 'array',
            description: 'set_rule actionType=modifyHeaders: response header modifications',
            items: {
              type: 'object',
              properties: {
                header: { type: 'string' },
                operation: { type: 'string', enum: ['set', 'append', 'remove'] },
                value: { type: 'string' },
              },
              required: ['header', 'operation'],
            },
          },
          initiatorDomains: {
            type: 'string',
            description: 'set_rule: initiator domain restriction (comma-separated)',
          },
          resourceTypes: {
            type: 'array',
            description: 'set_rule: resource type restriction',
            items: {
              type: 'string',
              enum: [
                'main_frame',
                'sub_frame',
                'script',
                'stylesheet',
                'image',
                'xmlhttprequest',
                'websocket',
                'other',
              ],
            },
          },
          priority: {
            type: 'number',
            description: 'set_rule: rule priority, higher number wins, default 1',
          },
          description: {
            type: 'string',
            description: 'set_rule: rule description',
          },
        },
        required: ['operation'],
      },
    },
    {
      name: 'browser_send_request',
      description:
        'Send an HTTP proxy request through the browser, automatically carrying cookies for the target domain (using the current browser login session). Supports JSON, multipart text fields, and file uploads; in extension mode, non-built-in domains must first be authorized with browser_manage request_permission.',
      inputSchema: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: 'Target request URL; must be a full URL (including http:// or https://)',
          },
          method: {
            type: 'string',
            enum: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'],
            description: 'HTTP method, default GET',
            default: 'GET',
          },
          headers: {
            type: 'object',
            description:
              'Custom request headers (key-value pairs), merged with the auto-generated Cookie header',
            additionalProperties: { type: 'string' },
          },
          params: {
            type: 'object',
            description: 'URL query parameters (key-value pairs), appended to the URL',
            additionalProperties: { type: 'string' },
          },
          body: {
            description:
              'Request body. An object is serialized as JSON with Content-Type: application/json; a string is sent as-is',
          },
          formData: {
            type: 'object',
            description:
              'multipart/form-data text fields (values may be string/number/boolean); cannot be used with body',
            additionalProperties: {
              anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
            },
          },
          files: {
            type: 'array',
            description:
              'multipart file list, up to 20 files and 40 MiB total. Locally pass an absolute filePath; remotely pass base64 + filename (Base64 total up to 7 MiB)',
            maxItems: 20,
            items: {
              type: 'object',
              properties: {
                fieldName: { type: 'string', description: 'multipart field name' },
                filePath: {
                  type: 'string',
                  description: 'Absolute file path on the machine running native-host',
                },
                base64: {
                  type: 'string',
                  description: 'File content as Base64; alternative to filePath',
                },
                filename: { type: 'string', description: 'Upload filename; required with base64' },
                contentType: {
                  type: 'string',
                  description: 'File MIME type; inferred from filename by default',
                },
              },
              required: ['fieldName'],
              oneOf: [{ required: ['filePath'] }, { required: ['base64', 'filename'] }],
            },
          },
          withCookies: {
            type: 'boolean',
            description: 'Carry cookies for the target domain automatically, default true',
            default: true,
          },
          responseType: {
            type: 'string',
            enum: ['json', 'text', 'auto'],
            description:
              'Response parsing mode, default auto; in auto mode binary content is returned as a base64 string (bodyType="base64")',
            default: 'auto',
          },
          timeout: {
            type: 'number',
            description: 'Request timeout in ms, default 30000',
            default: 30000,
          },
        },
        required: ['url'],
      },
    },
  ]);
}
