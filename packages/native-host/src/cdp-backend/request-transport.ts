import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { SendRequestCsrfCookie } from '@mearl/browser-core';
import type { CdpSession } from './cdp-session.js';
import type { CdpChildSession } from './client.js';

export interface BrowserRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  withCookies: boolean;
  csrfCookie?: SendRequestCsrfCookie;
}

interface BrowserResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  attachedCookieCount?: number;
}

interface RequestState {
  initialized: boolean;
  released: boolean;
  failed: boolean;
  response?: Omit<BrowserResponse, 'attachedCookieCount'>;
  attachedCookieCount?: number;
}

interface PageResponse {
  body?: string;
  opaqueRedirect?: boolean;
  error?: boolean;
}

// Serialized into the browser-owned controller. Only sanitized results cross the host socket.
async function installController(input: {
  targetId: string;
  bootstrap: string;
  placeholder: string;
  title: string;
  request: BrowserRequest;
}): Promise<boolean> {
  type Header = { name: string; value: string };
  interface Interception {
    requestId: string;
    networkId?: string;
    request: { url: string };
    responseStatusCode?: number;
    responseStatusText?: string;
    responseHeaders?: Header[];
    responseErrorReason?: string;
  }
  const { targetId, bootstrap, placeholder, title, request } = input;
  const scope = globalThis as typeof globalThis & {
    mearlRequestProtocol: { send(message: string): void; onmessage(message: string): void };
    mearlRequestState?: () => RequestState;
  };
  const state: RequestState = {
    initialized: false,
    released: false,
    failed: false,
    ...(request.withCookies ? {} : { attachedCookieCount: 0 }),
  };
  let sequence = 0;
  let businessNetworkId: string | undefined;
  const pending = new Map<number, (reply: any) => void>();

  function command(method: string, params: object, sessionId?: string): Promise<any> {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      pending.set(id, reply => {
        if (reply.error) reject(new Error('Browser request command failed'));
        else resolve(reply.result);
      });
      scope.mearlRequestProtocol.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  async function handleInterception(event: Interception): Promise<void> {
    const { requestId, responseStatusCode } = event;
    if (event.responseErrorReason) {
      state.failed = true;
      await command('Fetch.continueRequest', { requestId }, child);
      return;
    }
    if (responseStatusCode !== undefined) {
      const headers = Object.fromEntries(
        (event.responseHeaders ?? [])
          .filter(({ name }) => !/^set-cookie2?$/i.test(name))
          .map(({ name, value }) => [name.toLowerCase(), value]),
      );
      state.response = {
        status: responseStatusCode,
        statusText: event.responseStatusText ?? '',
        headers,
      };
      await command('Fetch.continueResponse', { requestId }, child);
      return;
    }
    if (event.request.url === bootstrap && !state.initialized) {
      await command(
        'Fetch.fulfillRequest',
        {
          requestId,
          responseCode: 200,
          responseHeaders: [
            { name: 'Content-Type', value: 'text/html; charset=utf-8' },
            { name: 'Cache-Control', value: 'no-store' },
            { name: 'Content-Security-Policy', value: "default-src 'none'; connect-src 'self'" },
          ],
          body: btoa(`<!doctype html><title>${title}</title>`),
        },
        child,
      );
      state.initialized = true;
      return;
    }
    if (event.request.url !== placeholder || state.released || !state.initialized) {
      await command('Fetch.failRequest', { requestId, errorReason: 'Aborted' }, child);
      return;
    }
    const headers = Object.entries(request.headers).map(([name, value]) => ({ name, value }));
    if (request.withCookies) {
      const csrfSpec = request.csrfCookie;
      const normalizedMethod = request.method.toUpperCase();
      const shouldInjectCsrf = csrfSpec
        ? Array.isArray(csrfSpec.methods) && csrfSpec.methods.length > 0
          ? csrfSpec.methods.some(item => String(item).toUpperCase() === normalizedMethod)
          : !['GET', 'HEAD', 'OPTIONS'].includes(normalizedMethod)
        : true;
      const targetHeader = csrfSpec ? csrfSpec.header.trim() : 'X-XSRF-TOKEN';
      if (
        shouldInjectCsrf &&
        !headers.some(({ name }) => name.toLowerCase() === targetHeader.toLowerCase())
      ) {
        const { cookies } = await command('Network.getCookies', { urls: [request.url] }, child);
        const cookieList = cookies as {
          name: string;
          value: string;
          path: string;
          httpOnly?: boolean;
        }[];
        const cookieNames = csrfSpec
          ? Array.isArray(csrfSpec.cookie)
            ? csrfSpec.cookie
            : [csrfSpec.cookie]
          : ['XSRF-TOKEN'];
        for (const cookieName of cookieNames) {
          const token = cookieList
            .filter(
              cookie => cookie.name === cookieName && cookie.httpOnly !== true && cookie.value,
            )
            .sort((a, b) => b.path.length - a.path.length)[0];
          if (token) {
            let value = token.value;
            if (csrfSpec?.decode) {
              try {
                value = decodeURIComponent(value);
              } catch {
                // Keep raw value when cookie contains literal '%'.
              }
            }
            headers.push({ name: targetHeader, value });
            break;
          }
        }
      }
    }
    businessNetworkId = event.networkId;
    state.released = true;
    await command(
      'Fetch.continueRequest',
      {
        requestId,
        url: request.url,
        method: request.method,
        headers,
        ...(request.body === undefined ? {} : { postData: request.body }),
        interceptResponse: true,
      },
      child,
    );
  }

  function readMessage(payload: string) {
    const message = JSON.parse(payload);
    if (typeof message.id === 'number') {
      const callback = pending.get(message.id);
      pending.delete(message.id);
      callback?.(message);
      return undefined;
    }
    return message;
  }
  scope.mearlRequestProtocol.onmessage = readMessage;
  const { sessionId: child } = await command('Target.attachToTarget', { targetId, flatten: true });
  if (typeof child !== 'string' || !child)
    throw new Error('Browser request session is unavailable');
  scope.mearlRequestProtocol.onmessage = payload => {
    const message = readMessage(payload);
    if (message?.sessionId !== child) return;
    if (
      message.method === 'Network.requestWillBeSentExtraInfo' &&
      request.withCookies &&
      businessNetworkId &&
      message.params.requestId === businessNetworkId
    ) {
      const cookie = Object.entries(message.params.headers ?? {}).find(([name]) =>
        /^cookie$/i.test(name),
      )?.[1];
      state.attachedCookieCount =
        typeof cookie === 'string' ? cookie.split(';').filter(value => value.trim()).length : 0;
    }
    if (message.method === 'Fetch.requestPaused') {
      const event = message.params as Interception;
      void handleInterception(event).catch(() => {
        state.failed = true;
        void command(
          'Fetch.failRequest',
          { requestId: event.requestId, errorReason: 'Aborted' },
          child,
        ).catch(() => {});
      });
    }
  };
  if (request.withCookies) await command('Network.enable', {}, child);
  await command(
    'Fetch.enable',
    {
      patterns: [{ urlPattern: bootstrap }, { urlPattern: placeholder }],
    },
    child,
  );
  scope.mearlRequestState = () => state;
  return true;
}

// The page starts an empty GET. The browser-side controller supplies the business URL and body.
async function fetchPlaceholder(
  url: string,
  withCookies: boolean,
  timeout: number,
): Promise<PageResponse> {
  try {
    const response = await fetch(url, {
      credentials: withCookies ? 'include' : 'omit',
      redirect: 'manual',
      cache: 'no-store',
      mode: 'same-origin',
      signal: AbortSignal.timeout(timeout),
    });
    if (response.type === 'opaqueredirect') return { body: '', opaqueRedirect: true };
    const bytes = new Uint8Array(await response.arrayBuffer());
    const chunks: string[] = [];
    for (let offset = 0; offset < bytes.length; offset += 16384)
      chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 16384)));
    return { body: btoa(chunks.join('')) };
  } catch {
    return { error: true };
  }
}

export async function sendBrowserRequest(
  session: CdpSession,
  request: BrowserRequest,
  deadline: number,
): Promise<BrowserResponse & { body: string; opaqueRedirect?: boolean }> {
  const remaining = () => {
    const value = deadline - Date.now();
    if (value <= 0) throw new Error('send_request timed out');
    return Math.min(value, 0x7fffffff);
  };
  const browser = await session.getBrowserClient();
  const targets: string[] = [];
  let browserContextId: string | undefined;
  let requestStarted = false;
  let released: boolean | undefined;
  const create = async (hidden: boolean, context?: string) => {
    const targetId = await session.createRequestTarget(
      browser,
      {
        hidden,
        ...(context ? { browserContextId: context } : {}),
      },
      remaining(),
    );
    targets.push(targetId);
    return targetId;
  };
  const attach = async (targetId: string) => {
    const { sessionId } = await browser.sendCommand(
      'Target.attachToTarget',
      {
        targetId,
        flatten: true,
      },
      remaining(),
    );
    return browser.createChildSession(sessionId);
  };
  const evaluate = async <T>(target: CdpChildSession, expression: string): Promise<T> => {
    const result = await target.sendCommand(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
      },
      remaining(),
    );
    if (result.exceptionDetails) throw new Error('Browser request execution failed');
    return result.result.value as T;
  };
  try {
    // The privileged controller and any cold-start seed are disposed with the connection.
    ({ browserContextId } = await browser.sendCommand(
      'Target.createBrowserContext',
      {
        disposeOnDetach: true,
      },
      remaining(),
    ));
    if (!browserContextId) throw new Error('CDP did not create an isolated request context');
    let seed: string | undefined;
    let controllerId: string;
    try {
      controllerId = await create(true, browserContextId);
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !error.message.includes(
          'Hidden target can be created only when remote debugging is enabled',
        )
      )
        throw error;
      // Chromium requires a frame target before it can create a hidden target.
      seed = await create(false, browserContextId);
      controllerId = await create(true, browserContextId);
    }
    const requestId = await create(true, request.withCookies ? undefined : browserContextId);
    if (seed) await session.closeRequestTarget(browser, seed);
    const controller = await attach(controllerId);
    const page = await attach(requestId);
    await page.sendCommand('Emulation.setScriptExecutionDisabled', { value: true }, remaining());
    await page.sendCommand('Network.setBypassServiceWorker', { bypass: true }, remaining());
    await browser.sendCommand(
      'Target.exposeDevToolsProtocol',
      {
        targetId: controllerId,
        bindingName: 'mearlRequestProtocol',
        inheritPermissions: false,
      },
      remaining(),
    );

    const origin = new URL(request.url).origin;
    const title = randomUUID();
    const bootstrap = `${origin}/.mearl-request-${title}/document`;
    const placeholder = `${origin}/.mearl-request-${title}/dispatch`;
    // Fetch resumes paused traffic when its interceptor detaches. Chrome blocks
    // both placeholder URLs at the network layer even if the controller is gone.
    const guard = await page.sendCommand(
      'Network.emulateNetworkConditionsByRule',
      {
        offline: true,
        matchedNetworkConditions: [bootstrap, placeholder].map(urlPattern => ({
          urlPattern,
          latency: 0,
          downloadThroughput: 0,
          uploadThroughput: 0,
        })),
      },
      remaining(),
    );
    if (guard.ruleIds?.length !== 2) throw new Error('CDP could not protect the request page');
    await evaluate(
      controller,
      `(${installController.toString()})(${JSON.stringify({
        targetId: requestId,
        bootstrap,
        placeholder,
        title,
        request,
      })})`,
    );
    const navigation = await page.sendCommand('Page.navigate', { url: bootstrap }, remaining());
    if (navigation.errorText) throw new Error('CDP could not initialize the request page');
    const readState = () => evaluate<RequestState>(controller, 'mearlRequestState()');
    const ready = `location.href === ${JSON.stringify(bootstrap)} && document.title === ${JSON.stringify(title)}`;
    for (;;) {
      const state = await readState();
      if (state.failed) throw new Error('CDP could not initialize the request page');
      if (state.initialized && (await evaluate<boolean>(page, ready).catch(() => false))) break;
      await delay(Math.min(20, remaining()));
    }
    requestStarted = true;
    const response = await evaluate<PageResponse>(
      page,
      `(${fetchPlaceholder.toString()})(${JSON.stringify(placeholder)},${request.withCookies},${Math.max(1, remaining() - 5)})`,
    );
    const state = await readState();
    released = state.released;
    if (response.error || state.failed || !state.response || response.body === undefined)
      throw new Error('Chrome did not return a complete HTTP response');
    return {
      ...state.response,
      attachedCookieCount: state.attachedCookieCount,
      body: response.body,
      opaqueRedirect: response.opaqueRedirect,
    };
  } catch (error) {
    if (requestStarted && released !== false) {
      const reason = Date.now() >= deadline ? 'timed out' : 'failed';
      throw new Error(`send_request ${reason} after dispatch; delivery may have completed`, {
        cause: error,
      });
    }
    throw error;
  } finally {
    // Close the traffic target before detaching its interceptor.
    for (const targetId of targets.reverse()) await session.closeRequestTarget(browser, targetId);
    if (browserContextId && !browser.closed) {
      await browser
        .sendCommand('Target.disposeBrowserContext', { browserContextId }, 2000)
        .catch(() => {});
    }
  }
}
