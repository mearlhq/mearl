import { pluginRecoverySignature } from '../sdk/pluginRecoveryDefinition.js';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { PluginError } from '../pluginRegistry.js';
import type { PluginOptions, PluginApp, PluginCommandSchema } from '../sdk/plugin.js';
import type { PluginCommandContext } from './pluginExecution.js';
import { pluginExecutionError, serializePluginExecutionError } from './pluginExecutorProtocol.js';
import type { PluginExecutionError } from '@mearl/browser-core';

export interface PythonPluginCommand {
  description: string;
  signature: string;
  examples?: string[];
  schema?: PluginCommandSchema;
  toolboxOnly: boolean;
  runtimeOnly: boolean;
  recoveryOnly: boolean;
  migrationOnly: boolean;
}

export interface PythonPluginDescriptor {
  commands: PythonPluginCommand[];
  description?: string;
  name?: string;
  toolbox?: unknown;
  pageRuntime?: unknown;
  appProfiles?: unknown;
  stateStorage?: unknown;
  taskRecovery?: unknown;
  dependencies?: unknown;
}

export interface PythonPluginApp {
  state?: PluginApp['state'];
  model?: PluginApp['model'];
  checkpoint?: PluginApp['checkpoint'];
  page?: PluginApp['page'];
  schedules?: PluginApp['schedules'];
  readonly options: Readonly<PluginOptions>;
  invoke(action: string, payload?: Record<string, any>, options?: PluginOptions): Promise<any>;
  progress(message: string): void;
}

interface PythonWorkerMessage {
  [key: string]: unknown;
  type: string;
}

const STDERR_LIMIT = 64 * 1024;

// The bootstrap ships with the Node client, so Python plugins need no extra host SDK install.
const PYTHON_BOOTSTRAP = String.raw`
import asyncio
import importlib.util
import inspect
import json
import os
import signal
import sys
from contextlib import contextmanager
from types import MappingProxyType
from urllib.parse import urlparse

_protocol_output = sys.stdout
sys.stdout = sys.stderr


def _send(message):
    encoded = json.dumps(message, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    _protocol_output.write(encoded + "\n")
    _protocol_output.flush()
    if message.get("type") in ("result", "error"):
        if _receive().get("type") != "terminal_ack":
            raise RuntimeError("Mearl host did not confirm the final execution state")


def _receive():
    line = sys.stdin.readline()
    if not line:
        raise RuntimeError("Mearl host disconnected")
    message = json.loads(line)
    if not isinstance(message, dict):
        raise RuntimeError("Mearl host sent an invalid message")
    return message


def _resolve(value):
    if inspect.isawaitable(value):
        return asyncio.run(value)
    return value


class _Signal:
    def __init__(self):
        self.aborted = False

    def throw_if_aborted(self):
        if self.aborted:
            raise RuntimeError("Plugin command canceled")


_TARGET_CHANGED = "Target tab closed or navigated to another origin after permission grant"


def _http_origin(value):
    if not isinstance(value, str):
        return None
    parsed = urlparse(value)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return None
    return parsed.scheme + "://" + parsed.netloc


def _validate_domain(domain):
    if not isinstance(domain, str) or not domain:
        raise ValueError("Invalid domain: " + str(domain))
    parsed = urlparse("https://" + domain)
    if (
        parsed.netloc != domain
        or parsed.username
        or parsed.password
        or parsed.path not in ("", "/")
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("Invalid domain: " + domain)
    return parsed


def _domain_matches_url(url, domain):
    expected = _validate_domain(domain)
    if not isinstance(url, str):
        return False
    actual = urlparse(url)
    if actual.scheme not in ("http", "https") or not actual.hostname or not expected.hostname:
        return False
    if actual.port != expected.port:
        return False
    return actual.hostname == expected.hostname or actual.hostname.endswith("." + expected.hostname)


def _guard_origin_expression(expression, origin, has_args):
    check = (
        "const { ancestorOrigins, origin: frameOrigin } = window.location;"
        "const topOrigin = ancestorOrigins?.[ancestorOrigins.length - 1] ?? frameOrigin;"
        f"if (topOrigin !== {json.dumps(origin)}) throw new Error({json.dumps(_TARGET_CHANGED)});"
    )
    if has_args:
        return f"async (...args) => {{ {check} const target = ({expression}); return typeof target === 'function' ? target(...args) : target; }}"
    return f"(async () => {{ {check} const target = ({expression}); return typeof target === 'function' ? target() : target; }})()"


class _SiteTabHandle:
    def __init__(self, context, state, tab_id, url):
        self._context = context
        self._state = state
        self.tabId = tab_id
        self.url = url

    @property
    def browserId(self):
        return self._state.get("browser")

    @property
    def sessionId(self):
        return self._state.get("session")

    def invoke(self, action, payload=None, options=None):
        merged = {"tabId": self.tabId, **(payload or {})}
        pre_origin = _http_origin(self.url)
        permission_url = merged["url"] if action == "page_navigate" and isinstance(merged.get("url"), str) else (self.url or None)
        result = self._context._invoke_with_retry(
            self._state, action, merged, options or {}, permission_url, pre_origin
        )
        if action == "page_navigate" and isinstance(merged.get("url"), str):
            self.url = (result or {}).get("url") or merged["url"]
        return result

    def eval(self, expression, *args):
        payload = {"expression": expression}
        if args:
            payload["args"] = list(args)
        result = self.invoke("page_eval", payload)
        return result.get("result") if isinstance(result, dict) and "result" in result else result

    def request(self, url, options=None):
        return self._context._execute_request(
            self._state, url, {"tabId": self.tabId, **(options or {})}, _http_origin(self.url)
        )


class _CommandContext:
    def __init__(self, app, identity):
        self._app = app
        self.identity = MappingProxyType({**identity, "host": MappingProxyType(identity["host"])})
        self.signal = _Signal()
        self.invoke = app.invoke
        self.progress = app.progress
        self.state = lambda collection, operation, payload=None: app.state(collection, operation, {**({"instanceId": identity["page"]["instanceId"]} if identity.get("page") else {}), **(payload or {})})
        self.model = app.model
        self.checkpoint = app.checkpoint
        self.recovery = identity.get("recovery")
        self.page = _BoundPage(app, identity["page"]["instanceId"]) if identity.get("page") else None
        app.identity = identity

    def cancel(self, *_):
        self.signal.aborted = True
        self.signal.throw_if_aborted()

    def _invoke_with_retry(self, state, action, payload, options, target_url=None, tab_origin=None, before_session=False):
        self.signal.throw_if_aborted()
        browser_bound = self.identity.get("source") == "toolbox"

        def build_routing(omit_session=False, drop_timeout=False):
            routing = {**dict(self._app.options), **(options or {})}
            if state.get("browser"):
                routing["browser"] = state["browser"]
            if state.get("session"):
                if omit_session:
                    routing.pop("session", None)
                else:
                    routing["session"] = state["session"]
            if drop_timeout:
                routing.pop("timeoutSec", None)
            return routing

        def run():
            req_payload = payload
            if (
                state.get("permissionGranted")
                and action == "page_eval"
                and isinstance(payload.get("expression"), str)
                and tab_origin
            ):
                req_payload = {
                    **payload,
                    "awaitPromise": True,
                    "expression": _guard_origin_expression(
                        payload["expression"], tab_origin, "args" in payload and payload["args"] is not None
                    ),
                }
            return self._app.invoke(action, req_payload, build_routing(before_session, False))

        try:
            result = run()
        except _InvocationError as error:
            parsed = urlparse(target_url) if isinstance(target_url, str) else None
            retryable = (
                not browser_bound
                and action != "run_actions"
                and error.code == "DOMAIN_PERMISSION_REQUIRED"
                and getattr(error, "requestDispatched", None) is False
                and getattr(error, "action", None) == action
                and parsed is not None
                and parsed.scheme in ("http", "https")
                and parsed.hostname == getattr(error, "domain", None)
            )
            if not retryable:
                raise
            perm_routing = build_routing(state.get("session") == "new", True)
            decision = self._app.invoke("request_permission", {"domain": error.domain}, perm_routing)
            if not isinstance(decision, dict) or decision.get("granted") is not True:
                raise _InvocationError("Permission denied for " + str(error.domain), code="DOMAIN_PERMISSION_REQUIRED", metadata={"domain": error.domain})
            state["permissionGranted"] = True
            if "tabId" in payload and tab_origin:
                listed = self._app.invoke("tab_list", {}, perm_routing)
                tabs = listed.get("tabs", []) if isinstance(listed, dict) else []
                current = next((t for t in tabs if (t.get("tabId") if "tabId" in t else t.get("id")) == payload["tabId"]), None)
                if not isinstance(current, dict) or _http_origin(current.get("url")) != tab_origin:
                    raise RuntimeError(_TARGET_CHANGED)
            result = run()

        if isinstance(result, dict) and isinstance(result.get("session"), dict) and result["session"].get("sessionId"):
            state["session"] = result["session"]["sessionId"]
            if result["session"].get("browserId"):
                state["browser"] = result["session"]["browserId"]
        return result

    def _execute_request(self, state, url, options=None, tab_origin=None):
        opts = options or {}
        parsed = urlparse(url) if isinstance(url, str) else None
        if parsed is None or parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise ValueError("context.request requires a valid http(s) URL")
        expect_json = opts.get("expectJson") is True or opts.get("responseType") == "json"
        method = str(opts.get("method", "GET")).upper()
        req_headers = dict(opts.get("headers") or {})
        req_body = opts.get("body")
        if opts.get("form") is not None:
            if any(opts.get(k) is not None for k in ("body", "formData", "files")):
                raise ValueError("context.request form cannot be combined with body, formData, or files")
            from urllib.parse import urlencode
            req_body = urlencode({str(k): str(v) for k, v in opts["form"].items()})
            if not any(k.lower() == "content-type" for k in req_headers):
                req_headers["Content-Type"] = "application/x-www-form-urlencoded"
        payload = {
            "url": url,
            "method": method,
            "responseType": opts.get("responseType") or ("auto" if expect_json else "text"),
        }
        if req_headers:
            payload["headers"] = req_headers
        if opts.get("params") is not None:
            cleaned_params = {str(k): str(v) for k, v in opts["params"].items() if v is not None}
            if cleaned_params:
                payload["params"] = cleaned_params
        if req_body is not None:
            payload["body"] = req_body
        for key in ("formData", "csrfCookie", "withCookies", "tabId", "files"):
            if key in opts and opts[key] is not None:
                payload[key] = opts[key]
        routing = {k: opts[k] for k in ("browser", "session", "timeoutSec") if k in opts and opts[k] is not None}
        response = self._invoke_with_retry(state, "send_request", payload, routing, url, tab_origin)
        status = response.get("status", 0) if isinstance(response, dict) else 0
        final_url = response.get("url") if isinstance(response, dict) and isinstance(response.get("url"), str) else None
        redirected = isinstance(response, dict) and response.get("redirected") is True
        body = response.get("body") if isinstance(response, dict) else None
        auth_expired = False
        auth_reason = None
        if status == 401:
            auth_expired, auth_reason = True, "http_401"
        elif redirected and final_url and final_url != url:
            fp = urlparse(final_url)
            login_re = re.compile(r"(?:^|[/._-])(login|signin|sign-in|sso|oauth|cas|authorize|auth)(?:$|[/._?-])", re.I)
            if (login_re.search(f"{fp.hostname or ''}{fp.path}") and not login_re.search(f"{parsed.hostname or ''}{parsed.path}")) or (expect_json and (fp.scheme, fp.netloc) != (parsed.scheme, parsed.netloc)):
                auth_expired, auth_reason = True, "login_redirect"
        elif expect_json and isinstance(body, str):
            trimmed = body.lstrip()[:64].lower()
            if (trimmed.startswith("<!doctype html") or trimmed.startswith("<html")) and status < 500:
                sample = body[:2048]
                if not re.search(r"\b(502|503|504)\b|bad gateway|service unavailable|gateway time-?out", sample, re.I) and re.search(r"<input[^>]+type=[\"']?password|<title>[^<]*(login|sign\s*in|sso|认证|登录)|location\.(href|replace)\s*=", sample, re.I):
                    auth_expired, auth_reason = True, "html_login_page"
        if auth_expired and opts.get("throwOnError", True) is not False:
            raise _InvocationError(f"Authentication expired requesting {parsed.scheme}://{parsed.netloc}{parsed.path}", code="AUTH_EXPIRED", metadata={"status": status, "reason": auth_reason})
        if opts.get("throwOnError", True) is not False and isinstance(status, int) and status >= 400:
            raise RuntimeError(f"HTTP {status} requesting {parsed.scheme}://{parsed.netloc}{parsed.path}")
        if expect_json and isinstance(body, str):
            trimmed = body.lstrip()[:64].lower()
            if trimmed.startswith("<!doctype html") or trimmed.startswith("<html"):
                if opts.get("throwOnError", True) is not False:
                    raise RuntimeError(f"Expected JSON from {parsed.hostname}, but received HTML (HTTP {status})")
            else:
                try:
                    body = json.loads(body)
                except Exception as error:
                    if opts.get("throwOnError", True) is not False:
                        raise RuntimeError(f"Invalid JSON response from {parsed.hostname}: {error}") from error
        result = {"status": status, "body": body, "raw": response}
        if isinstance(response, dict) and response.get("headers") is not None:
            result["headers"] = response["headers"]
        if final_url:
            result["url"] = final_url
        if redirected:
            result["redirected"] = True
        if auth_expired:
            result["authExpired"] = True
            result["authExpiredReason"] = auth_reason
        return result

    def request(self, url, options=None):
        opts = options or {}
        state = {"browser": opts.get("browser", self._app.options.get("browser")), "session": opts.get("session", self._app.options.get("session")), "permissionGranted": False}
        return self._execute_request(state, url, opts)

    @contextmanager
    def with_tab(self, target):
        opts = {"url": target} if isinstance(target, str) else (dict(target) if isinstance(target, dict) else {})
        if opts.get("domain") is not None:
            _validate_domain(opts["domain"])
        target_url = opts.get("url") or (f"https://{opts['domain']}/" if opts.get("domain") else None)
        if target_url is not None and _http_origin(target_url) is None:
            raise ValueError("Invalid target URL: " + str(target_url))
        state = {"browser": opts.get("browser", self._app.options.get("browser")), "session": opts.get("session", self._app.options.get("session")), "permissionGranted": False}
        before_session = state.get("session") == "new"
        tab_id = opts.get("tabId")
        current_url = target_url or ""
        created = False
        if tab_id is not None:
            if isinstance(tab_id, bool) or not isinstance(tab_id, int) or tab_id < 0:
                raise ValueError("Invalid tabId: " + str(tab_id))
            listed = self._invoke_with_retry(state, "tab_list", {}, {}, before_session=before_session)
            tabs = listed.get("tabs", []) if isinstance(listed, dict) else []
            matched = next((t for t in tabs if isinstance(t, dict) and (t.get("tabId") if "tabId" in t else t.get("id")) == tab_id), None)
            if not matched:
                raise RuntimeError("Tab not found: " + str(tab_id))
            current_url = matched.get("url") or current_url
            if opts.get("domain") and current_url and not _domain_matches_url(current_url, opts["domain"]):
                raise RuntimeError(f"Tab {tab_id} does not match domain {opts['domain']}")
        elif target_url:
            reuse = opts.get("reuse", "prefer")
            if reuse != "never":
                listed = self._invoke_with_retry(state, "tab_list", {}, {}, before_session=before_session)
                tabs = listed.get("tabs", []) if isinstance(listed, dict) else []
                expected_host = opts.get("domain") or urlparse(target_url).netloc
                for tab in tabs:
                    turl = tab.get("url") if isinstance(tab, dict) else None
                    if isinstance(turl, str) and _domain_matches_url(turl, expected_host):
                        tab_id = tab.get("tabId") if "tabId" in tab else tab.get("id")
                        current_url = turl
                        break
            if tab_id is None:
                if reuse == "always":
                    raise RuntimeError("No existing tab found for target")
                opened = self._invoke_with_retry(state, "tab_open", {"url": target_url}, {}, target_url)
                tab_obj = opened.get("tab", {}) if isinstance(opened, dict) else {}
                tab_id = opened.get("tabId") if isinstance(opened, dict) and "tabId" in opened else (tab_obj.get("tabId") or tab_obj.get("id"))
                current_url = (opened.get("url") if isinstance(opened, dict) else None) or tab_obj.get("url") or target_url
                created = True
        else:
            listed = self._invoke_with_retry(state, "tab_list", {}, {}, before_session=before_session)
            tabs = listed.get("tabs", []) if isinstance(listed, dict) else []
            active = next((t for t in tabs if isinstance(t, dict) and t.get("active")), tabs[0] if tabs else None)
            if not active:
                raise RuntimeError("No open browser tab available")
            tab_id = active.get("tabId") if "tabId" in active else active.get("id")
            current_url = active.get("url") or ""
        if isinstance(tab_id, bool) or not isinstance(tab_id, int):
            raise RuntimeError("Failed to resolve target tabId")
        handle = _SiteTabHandle(self, state, tab_id, current_url)
        try:
            yield handle
        finally:
            if opts.get("closeOnExit") and created:
                try:
                    self._app.invoke("tab_close", {"tabId": tab_id}, {**dict(self._app.options), **({"browser": state["browser"]} if state.get("browser") else {}), **({"session": state["session"]} if state.get("session") else {})})
                except Exception:
                    pass


class _BoundPage:
    def __init__(self, app, instance_id):
        self._app = app
        self._instance_id = instance_id

    def send(self, message, options=None):
        return self._app.page("send", {"instanceId": self._instance_id, "message": message, **({"timeoutSec": options["timeoutSec"]} if options and "timeoutSec" in options else {})})

    def get(self):
        return self._app.page("get", {"instanceId": self._instance_id})


class _InvocationError(RuntimeError):
    def __init__(self, message, code=None, details=None, metadata=None):
        super().__init__(message)
        self.code = code
        self.details = details
        self.metadata = metadata
        for key, value in (metadata or {}).items():
            if not key.startswith("_") and key not in ("code", "details", "metadata"):
                setattr(self, key, value)


class _App:
    def __init__(self, options):
        self.options = MappingProxyType(options)
        self.commands = []
        self.registering = True
        self.executing = False
        self.request_id = 0
        self.responses = {}
        self.observers = {}

    def command(self, signature, handler=None, description="", examples=None, schema=None):
        return self._register_command(signature, handler, description, False, examples=examples, schema=schema)

    def toolboxCommand(self, signature, handler=None, description="", examples=None, schema=None):
        return self._register_command(signature, handler, description, True, examples=examples, schema=schema)

    def runtimeCommand(self, signature, handler=None, description="", examples=None, schema=None):
        return self._register_command(signature, handler, description, False, runtime_only=True, examples=examples, schema=schema)

    def recoveryCommand(self, command, handler=None):
        return self._register_command(command, handler, "", False, True)

    def checkpointMigration(self, command, handler=None):
        return self._register_command(command, handler, "", False, False, True)

    def _register_command(self, signature, handler, description, toolbox_only, recovery_only=False, migration_only=False, runtime_only=False, examples=None, schema=None):
        if not self.registering:
            raise RuntimeError("Commands can only be declared during entry registration")
        if not isinstance(signature, str):
            raise TypeError("Command signature must be a string")
        if not isinstance(description, str):
            raise TypeError("Command description must be a string")
        if examples is not None and not isinstance(examples, list):
            raise TypeError("Command examples must be a list of strings")
        if schema is not None and not isinstance(schema, dict):
            raise TypeError("Command schema must be a dict")

        def add(candidate):
            if not callable(candidate):
                raise TypeError("Command handler must be callable")
            self.commands.append({
                "signature": signature,
                "description": description,
                "examples": examples,
                "schema": schema,
                "handler": candidate,
                "toolboxOnly": toolbox_only,
                "runtimeOnly": runtime_only,
                "recoveryOnly": recovery_only,
                "migrationOnly": migration_only,
            })
            return candidate

        if handler is None:
            return add
        add(handler)
        return None

    def invoke(self, action, payload=None, options=None, on_progress=None):
        if not self.executing:
            raise RuntimeError("app.invoke can only be called while a command is running")
        if not isinstance(action, str) or not action:
            raise TypeError("app.invoke action must be a non-empty string")
        if payload is None:
            payload = {}
        if options is None:
            options = {}
        if not isinstance(payload, dict) or not isinstance(options, dict):
            raise TypeError("app.invoke payload and options must be dicts")
        self.request_id += 1
        request_id = self.request_id
        if on_progress is not None:
            if not callable(on_progress):
                raise TypeError("on_progress must be callable")
            self.observers[request_id] = on_progress
        _send({
            "type": "invoke",
            "id": request_id,
            "action": action,
            "payload": payload,
            "options": options,
            "stream": on_progress is not None,
        })
        try:
            while request_id not in self.responses:
                message = _receive()
                if message.get("type") == "invoke-progress":
                    observer = self.observers.get(message.get("id"))
                    if observer:
                        _resolve(observer(message.get("progress")))
                elif message.get("type") == "response" and isinstance(message.get("id"), int):
                    self.responses[message["id"]] = message
                else:
                    raise RuntimeError("Mearl host returned an invalid invoke response")
            response = self.responses.pop(request_id)
        finally:
            self.observers.pop(request_id, None)
        error = response.get("error")
        if isinstance(error, dict):
            raise _InvocationError(str(error.get("message", "Invocation failed")), error.get("code"), error.get("details"), error.get("metadata"))
        return response.get("result")

    def state(self, collection, operation, payload=None):
        return self.invoke("plugin_state", {**(payload or {}), "plugin": self.identity["plugin"], "collection": collection, "operation": operation})

    def checkpoint(self, data, expectedSequence):
        return self.invoke("plugin_task_checkpoint", {"plugin": self.identity["plugin"], "data":data,"expectedSequence":expectedSequence})

    def model(self, request, on_progress=None):
        return self.invoke("plugin_model", {"plugin": self.identity["plugin"], "operation": "run", "request": request}, on_progress=on_progress)

    def page(self, operation, payload=None):
        if payload is None:
            payload = {}
        if not isinstance(operation, str) or not operation or not isinstance(payload, dict):
            raise TypeError("app.page requires a non-empty operation and a dict payload")
        return self.invoke("plugin_page", {**payload, "plugin": self.identity["plugin"], "operation": operation})

    def schedules(self, operation, payload=None):
        if payload is None:
            payload = {}
        if not isinstance(operation, str) or not operation or not isinstance(payload, dict):
            raise TypeError("app.schedules requires a non-empty operation and a dict payload")
        cleaned = {k: v for k, v in payload.items() if k != "owner"}
        return self.invoke("plugin_schedules", {**cleaned, "plugin": self.identity["plugin"], "operation": operation})

    def progress(self, message):
        if not self.executing:
            raise RuntimeError("app.progress can only be called while a command is running")
        if not isinstance(message, str) or not message:
            raise TypeError("app.progress requires a non-empty string")
        _send({"type": "progress", "message": message})


def _error_message(error):
    if isinstance(error, _InvocationError):
        return str(error)
    detail = str(error)
    return type(error).__name__ + (": " + detail if detail else "")


phase = "load"
try:
    if sys.version_info < (3, 9):
        current = ".".join(str(part) for part in sys.version_info[:3])
        raise RuntimeError("Python 3.9 or later is required; current version: " + current)

    initial = _receive()
    mode = initial.get("mode")
    options = initial.get("options", {})
    if mode not in ("describe", "run") or not isinstance(options, dict):
        raise RuntimeError("Mearl host sent an invalid init message")

    entry = os.path.abspath(sys.argv[1])
    entry_directory = os.path.dirname(entry)
    if entry_directory not in sys.path:
        sys.path.insert(0, entry_directory)
    spec = importlib.util.spec_from_file_location("mearl_skill_plugin", entry)
    if spec is None or spec.loader is None:
        raise RuntimeError("Cannot load Python plugin entry")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)

    plugin_name = getattr(module, "name", None)
    plugin_description = getattr(module, "description", None)
    plugin_toolbox = getattr(module, "toolbox", None)
    if plugin_name is not None and not isinstance(plugin_name, str):
        raise TypeError("Entry name must be a string")
    if plugin_description is not None and not isinstance(plugin_description, str):
        raise TypeError("Entry description must be a string")
    if plugin_toolbox is not None and not isinstance(plugin_toolbox, dict):
        raise TypeError("Entry toolbox must be an object")
    plugin_app_profiles = getattr(module, "appProfiles", None)
    register = getattr(module, "register", None)
    if not callable(register) and plugin_app_profiles is None:
        raise TypeError("Entry must export a register(app) function")

    app = _App(options)
    if callable(register):
        _resolve(register(app))
    app.registering = False
    if not app.commands and plugin_app_profiles is None:
        raise RuntimeError("Entry registered no commands")

    descriptor = {
        "type": "ready",
        "commands": [
            {
                "signature": item["signature"],
                "description": item["description"],
                **({"examples": item["examples"]} if item.get("examples") is not None else {}),
                **({"schema": item["schema"]} if item.get("schema") is not None else {}),
                "toolboxOnly": item["toolboxOnly"],
                "runtimeOnly": item["runtimeOnly"],
                "recoveryOnly": item["recoveryOnly"],
                "migrationOnly": item["migrationOnly"],
            }
            for item in app.commands
        ],
    }
    if plugin_name is not None:
        descriptor["name"] = plugin_name
    if plugin_description is not None:
        descriptor["description"] = plugin_description
    if plugin_toolbox is not None:
        descriptor["toolbox"] = plugin_toolbox
    if getattr(module, "pageRuntime", None) is not None:
        descriptor["pageRuntime"] = module.pageRuntime
    if getattr(module, "stateStorage", None) is not None:
        descriptor["stateStorage"] = module.stateStorage
    if getattr(module, "taskRecovery", None) is not None:
        descriptor["taskRecovery"] = module.taskRecovery
    if plugin_app_profiles is not None:
        descriptor["appProfiles"] = plugin_app_profiles
    if getattr(module, "dependencies", None) is not None:
        descriptor["dependencies"] = module.dependencies
    _send(descriptor)

    acknowledgement = _receive()
    if acknowledgement.get("type") != "ready_ack":
        raise RuntimeError("Mearl host did not confirm plugin registration")
    if mode == "run":
        command_name = initial.get("command")
        command_input = initial.get("input")
        if not isinstance(command_name, str) or not isinstance(command_input, dict):
            raise RuntimeError("Mearl host sent an invalid command")
        selected = next(
            (item for item in app.commands if item["signature"].strip().split()[0] == command_name and item["runtimeOnly"] == (initial.get("runtime") is True) and item["recoveryOnly"] == (initial.get("recovery") is True) and item["migrationOnly"] == (initial.get("recovery") == "migration")),
            None,
        )
        if selected is None:
            raise RuntimeError("Unknown subcommand: " + command_name)
        phase = "run"
        command_context = _CommandContext(app, initial["identity"])
        signal.signal(signal.SIGTERM, command_context.cancel)
        app.executing = True
        try:
            handler = selected["handler"]
            try:
                inspect.signature(handler).bind(command_input, command_context)
                takes_context = True
            except TypeError:
                takes_context = False
            result = _resolve(handler(command_input, command_context) if takes_context else handler(command_input))
        finally:
            app.executing = False
        _send({"type": "result", "result": result})
except BaseException as error:
    response = {"type": "error", "phase": phase, "message": _error_message(error)}
    code = getattr(error, "code", None)
    if isinstance(code, str):
        response["code"] = code
    for field in ("details", "metadata"):
        value = getattr(error, field, None)
        if isinstance(value, dict):
            response[field] = value
    try:
        _send(response)
    except BaseException as serialization_error:
        _send({
            "type": "error",
            "phase": phase,
            "message": "Return value is not JSON serializable: " + _error_message(serialization_error),
        })
    sys.exit(1)
`;

function pythonExecutable(): string {
  return process.env.MEARL_PYTHON?.trim() || 'python3';
}

function isObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseDescriptor(message: PythonWorkerMessage): PythonPluginDescriptor {
  if (!Array.isArray(message.commands))
    throw new Error('Python plugin did not return a command list');
  const commands = message.commands.map(value => {
    if (
      !isObject(value) ||
      typeof value.signature !== 'string' ||
      typeof value.description !== 'string' ||
      typeof value.toolboxOnly !== 'boolean' ||
      typeof value.runtimeOnly !== 'boolean'
    ) {
      throw new Error('Python plugin returned an invalid command descriptor');
    }
    return {
      signature: value.signature,
      description: value.description,
      ...(Array.isArray(value.examples) ? { examples: value.examples as string[] } : {}),
      ...(isObject(value.schema) ? { schema: value.schema as PluginCommandSchema } : {}),
      toolboxOnly: value.toolboxOnly,
      runtimeOnly: value.runtimeOnly,
      recoveryOnly: value.recoveryOnly === true,
      migrationOnly: value.migrationOnly === true,
    };
  });
  if (message.name !== undefined && typeof message.name !== 'string') {
    throw new Error('Python plugin returned an invalid name');
  }
  if (message.description !== undefined && typeof message.description !== 'string') {
    throw new Error('Python plugin returned an invalid description');
  }
  return {
    commands,
    ...(typeof message.name === 'string' ? { name: message.name } : {}),
    ...(typeof message.description === 'string' ? { description: message.description } : {}),
    ...(message.toolbox !== undefined ? { toolbox: message.toolbox } : {}),
    ...(message.pageRuntime !== undefined ? { pageRuntime: message.pageRuntime } : {}),
    ...(message.stateStorage !== undefined ? { stateStorage: message.stateStorage } : {}),
    ...(message.taskRecovery !== undefined ? { taskRecovery: message.taskRecovery } : {}),
    ...(message.appProfiles !== undefined ? { appProfiles: message.appProfiles } : {}),
  };
}

function bridgedError(message: PythonWorkerMessage): Error {
  const detail =
    typeof message.message === 'string' ? message.message : 'Python plugin execution failed';
  const restored = pluginExecutionError({
    message: detail,
    ...(typeof message.code === 'string' ? { code: message.code } : {}),
    ...(isObject(message.details) ? { details: message.details } : {}),
    ...(isObject(message.metadata) ? { metadata: message.metadata } : {}),
  });
  if (typeof message.code === 'string' && /^PLUGIN_[A-Z0-9_]+$/.test(message.code)) {
    return Object.assign(new PluginError(message.code, detail), restored);
  }
  return restored;
}

function errorResponse(error: unknown): PluginExecutionError {
  const serialized = serializePluginExecutionError(error);
  if (error instanceof PluginError) {
    const prefix = `${error.code}: `;
    return {
      ...serialized,
      code: error.code,
      message: error.message.startsWith(prefix)
        ? error.message.slice(prefix.length)
        : error.message,
    };
  }
  return serialized;
}

async function runPythonWorker(
  entry: string,
  initial: Record<string, unknown>,
  app?: PythonPluginApp,
  signal?: AbortSignal,
  expectedDescriptor?: PythonPluginDescriptor,
): Promise<{ descriptor: PythonPluginDescriptor; result?: unknown }> {
  return new Promise((resolve, reject) => {
    const executable = pythonExecutable();
    const child = spawn(executable, ['-u', '-c', PYTHON_BOOTSTRAP, entry], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const lines = createInterface({ input: child.stdout });
    let descriptor: PythonPluginDescriptor | undefined;
    let outcome: { error?: Error; hasResult?: boolean; result?: unknown } | undefined;
    let protocolError: Error | undefined;
    let stderr = '';

    const failProtocol = (error: unknown) => {
      if (protocolError) return;
      protocolError = error instanceof Error ? error : new Error(String(error));
      cancel();
    };
    const write = (message: Record<string, unknown>) => {
      try {
        child.stdin.write(`${JSON.stringify(message)}\n`);
      } catch (error) {
        failProtocol(error);
      }
    };

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => {
      stderr = `${stderr}${chunk}`.slice(-STDERR_LIMIT);
    });
    child.stdin.on('error', () => undefined);
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let terminalStopRequested = false;
    const armKill = () => {
      if (killTimer) return;
      killTimer = setTimeout(() => {
        terminalStopRequested =
          !protocolError &&
          !signal?.aborted &&
          Boolean(outcome || (initial.mode === 'describe' && descriptor));
        child.kill('SIGKILL');
      }, 1000);
      killTimer.unref();
    };
    const cancel = () => {
      child.kill('SIGTERM');
      armKill();
    };
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    child.once('error', error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        reject(
          new Error(
            `${executable} not found; Python plugins require Python 3.9 or later` +
              ' (set MEARL_PYTHON to choose an interpreter)',
          ),
        );
      } else {
        reject(error);
      }
    });

    lines.on('line', line => {
      if (protocolError) return;
      let message: PythonWorkerMessage;
      try {
        const value: unknown = JSON.parse(line);
        if (!isObject(value) || typeof value.type !== 'string') {
          throw new Error('Message is not an object');
        }
        message = value as PythonWorkerMessage;
      } catch (error) {
        failProtocol(
          new Error(
            `Python plugin emitted an invalid protocol message: ${line.slice(0, 200)}`,
            error instanceof Error ? { cause: error } : undefined,
          ),
        );
        return;
      }

      if (message.type === 'ready') {
        try {
          if (descriptor) throw new Error('Python plugin sent ready more than once');
          descriptor = parseDescriptor(message);
          if (initial.mode === 'run') {
            if (
              expectedDescriptor &&
              pluginRecoverySignature(descriptor) !== pluginRecoverySignature(expectedDescriptor)
            )
              throw new PluginError(
                'PLUGIN_DECLARATION_CHANGED',
                'Python execution declaration differs from its loaded metadata',
              );
          }
          write({ type: 'ready_ack' });
          if (initial.mode === 'describe') armKill();
        } catch (error) {
          failProtocol(error);
        }
        return;
      }
      if (message.type === 'progress') {
        if (!app || typeof message.message !== 'string') {
          failProtocol(new Error('Python plugin sent an invalid progress message'));
          return;
        }
        try {
          app.progress(message.message);
        } catch (error) {
          failProtocol(error);
        }
        return;
      }
      if (message.type === 'invoke') {
        if (
          !app ||
          typeof message.id !== 'number' ||
          typeof message.action !== 'string' ||
          !isObject(message.payload) ||
          !isObject(message.options)
        ) {
          failProtocol(new Error('Python plugin sent an invalid invoke message'));
          return;
        }
        const { action, payload, options } = message;
        void Promise.resolve()
          .then(() =>
            action === 'plugin_task_checkpoint' && app.checkpoint
              ? app.checkpoint(payload.data, payload.expectedSequence as number)
              : action === 'plugin_model' && payload.operation === 'run' && app.model
                ? app.model(
                    payload.request,
                    message.stream
                      ? {
                          onProgress: progress => {
                            if (!signal?.aborted && !outcome)
                              write({ type: 'invoke-progress', id: message.id, progress });
                          },
                        }
                      : undefined,
                  )
                : action === 'plugin_state' && app.state
                  ? app.state(payload.collection as string, payload.operation as string, payload)
                  : action === 'plugin_page' && app.page
                    ? app.page(payload.operation as string, payload)
                    : action === 'plugin_schedules' && app.schedules
                      ? app.schedules(payload.operation as any, payload)
                      : app.invoke(action, payload, options),
          )
          .then(result => {
            write({
              type: 'response',
              id: message.id,
              result: result === undefined ? null : result,
            });
          })
          .catch(error => {
            write({ type: 'response', id: message.id, error: errorResponse(error) });
          });
        return;
      }
      if (message.type === 'result') {
        if (!outcome) outcome = { hasResult: true, result: message.result };
        write({ type: 'terminal_ack' });
        armKill();
        return;
      }
      if (message.type === 'error') {
        if (!outcome) outcome = { error: bridgedError(message) };
        write({ type: 'terminal_ack' });
        armKill();
        return;
      }
      failProtocol(new Error(`Python plugin sent an unknown message type: ${message.type}`));
    });

    let finished = false;
    const finish = (code: number | null) => {
      if (finished) return;
      finished = true;
      signal?.removeEventListener('abort', cancel);
      if (killTimer) clearTimeout(killTimer);
      lines.close();
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      if (signal?.aborted) {
        reject(signal.reason ?? new Error('Plugin command cancelled'));
        return;
      }
      if (protocolError) {
        reject(protocolError);
        return;
      }
      if (outcome?.error) {
        reject(outcome.error);
        return;
      }
      if (code !== 0 && !terminalStopRequested) {
        reject(
          new Error(
            stderr.trim() ||
              `Python plugin process exited unexpectedly${code === null ? '' : ` (exit ${code})`}`,
          ),
        );
        return;
      }
      if (!descriptor) {
        reject(new Error('Python plugin did not return registration info'));
        return;
      }
      if (initial.mode === 'run' && !outcome?.hasResult) {
        reject(new Error('Python plugin did not return an execution result'));
        return;
      }
      resolve({ descriptor, ...(outcome?.hasResult ? { result: outcome.result } : {}) });
    };
    // Acknowledged frames precede process exit; inherited pipes cannot delay completion.
    child.once('exit', finish);
    child.once('close', finish);

    write(initial);
  });
}

export async function describePythonPlugin(
  entry: string,
  options: Readonly<PluginOptions>,
): Promise<PythonPluginDescriptor> {
  const { descriptor } = await runPythonWorker(entry, { mode: 'describe', options });
  return descriptor;
}

export async function runPythonPluginCommand(
  entry: string,
  command: string,
  input: Record<string, any> | import('@mearl/browser-core').PluginCheckpointMigrationInput,
  app: PythonPluginApp,
  context: PluginCommandContext,
  recovery: boolean | 'migration' = false,
  expectedDescriptor?: PythonPluginDescriptor,
  runtimeOnly = false,
): Promise<unknown> {
  const { result } = await runPythonWorker(
    entry,
    {
      mode: 'run',
      command,
      input,
      options: app.options,
      identity: context.identity,
      recovery,
      runtime: runtimeOnly,
    },
    app,
    context.signal,
    expectedDescriptor,
  );
  return result;
}
