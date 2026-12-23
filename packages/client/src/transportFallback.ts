export const BROWSER_TRANSPORT_UNAVAILABLE_CODES = [
  'BROWSER_SOCKET_UNAVAILABLE',
  'NO_CONNECTED_BROWSER',
  'BROWSER_NOT_FOUND',
  'BROWSER_PAIRING_REQUIRED',
  'BROWSER_ACTION_UNSUPPORTED',
  'CLOUD_TRANSPORT_UNAVAILABLE',
] as const;

export type BrowserTransportUnavailableCode = (typeof BROWSER_TRANSPORT_UNAVAILABLE_CODES)[number];

const UNAVAILABLE_CODE_SET = new Set<string>(BROWSER_TRANSPORT_UNAVAILABLE_CODES);

const NON_FALLBACK_CODE_SET = new Set<string>([
  'ABORT_ERR',
  'PLUGIN_EXECUTION_CANCELLED',
  'DOMAIN_PERMISSION_REQUIRED',
]);

// Narrow message match for uncoded pre-dispatch errors returned by older host or connector processes.
const LEGACY_UNAVAILABLE_MESSAGE_PATTERN =
  /^(?:No connected browser\b|No browser matches\b|No browser host is available\b|Provider browser is not connected\b|Provider browser does not support [a-z0-9_ ]+$|Browser .+ does not support [a-z0-9_]+$|Browser .+ is waiting for device pairing$)/;

export function createTransportError(
  message: string,
  code: BrowserTransportUnavailableCode,
  options?: ErrorOptions,
): Error & { code: BrowserTransportUnavailableCode } {
  return Object.assign(new Error(message, options), { code });
}

function errorChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  const seen = new Set<unknown>();
  let current = error;
  while (
    current &&
    (typeof current === 'object' || typeof current === 'function') &&
    !seen.has(current)
  ) {
    seen.add(current);
    chain.push(current);
    current = (current as { cause?: unknown }).cause;
  }
  return chain;
}

function isAbortError(error: unknown): boolean {
  return errorChain(error).some(item => {
    if (!item || typeof item !== 'object') return false;
    const record = item as { name?: unknown; code?: unknown };
    return (
      record.name === 'AbortError' ||
      record.code === 'ABORT_ERR' ||
      record.code === 'PLUGIN_EXECUTION_CANCELLED'
    );
  });
}

function safeErrorMessage(value: unknown, fallback = 'unknown error'): string {
  const raw = value instanceof Error ? value.message : String(value ?? '');
  const normalized = raw.replace(/[\r\n]+/g, ' ').trim();
  return normalized ? normalized.slice(0, 500) : fallback;
}

/**
 * Returns true when an error indicates the browser transport could not be reached
 * or could not accept the action before dispatch.
 *
 * Returns false for cancellations, domain permission denials, and post-dispatch failures
 * (such as timeouts or mid-flight disconnects) so callers do not double-submit requests.
 */
export function isBrowserTransportUnavailable(error: unknown): boolean {
  const chain = errorChain(error);
  if (chain.length === 0) return false;
  if (isAbortError(error)) return false;
  for (const item of chain) {
    const code = String((item as { code?: unknown }).code ?? '');
    if (NON_FALLBACK_CODE_SET.has(code)) return false;
  }
  for (const item of chain) {
    const code = String((item as { code?: unknown }).code ?? '');
    if (UNAVAILABLE_CODE_SET.has(code)) return true;
  }
  return chain.some(
    item => item instanceof Error && LEGACY_UNAVAILABLE_MESSAGE_PATTERN.test(item.message.trim()),
  );
}

export type TransportMode = 'primary' | 'fallback';

export interface TransportFallbackResult<TResponse> {
  value: TResponse;
  mode: TransportMode;
  fellBack: boolean;
  primaryError?: unknown;
}

export interface TransportFallbackOptions<TRequest, TResponse> {
  primary: (request: TRequest, signal?: AbortSignal) => Promise<TResponse>;
  fallback: (request: TRequest, signal?: AbortSignal) => Promise<TResponse>;
  /** Defaults to `isBrowserTransportUnavailable`. */
  shouldFallbackOnError?: (error: unknown, request: TRequest) => boolean;
  /** Optional response predicate (for example, an unauthenticated HTTP response). */
  shouldFallbackOnResult?: (response: TResponse, request: TRequest) => boolean;
  /** Optional initial mode (for example, restored from a persisted session). */
  initialMode?: TransportMode;
  /** Pin the transport to `'fallback'` once a fallback call succeeds. Defaults to `true`. */
  stickyFallback?: boolean;
  /** Optional reason string when falling back due to a primary result. */
  formatPrimaryResultReason?: (response: TResponse, request: TRequest) => string;
  /** Optional formatter when both primary and fallback fail. */
  formatCombinedError?: (primaryReason: unknown, fallbackError: unknown) => Error;
}

export interface FallbackTransport<TRequest, TResponse> {
  readonly mode: TransportMode;
  execute(
    request: TRequest,
    options?: { signal?: AbortSignal },
  ): Promise<TransportFallbackResult<TResponse>>;
  reset(mode?: TransportMode): void;
}

function defaultCombinedError(primaryReason: unknown, fallbackError: unknown): Error {
  const primaryMessage = safeErrorMessage(primaryReason);
  const fallbackMessage = safeErrorMessage(fallbackError);
  const error = new Error(
    `Primary transport failed (${primaryMessage}); fallback transport also failed (${fallbackMessage})`,
    { cause: fallbackError },
  );
  const fallbackCode = (fallbackError as { code?: unknown } | null)?.code;
  if (typeof fallbackCode === 'string' && fallbackCode) {
    Object.assign(error, { code: fallbackCode });
  }
  return error;
}

export function createFallbackTransport<TRequest, TResponse>(
  options: TransportFallbackOptions<TRequest, TResponse>,
): FallbackTransport<TRequest, TResponse> {
  const {
    primary,
    fallback,
    shouldFallbackOnError = isBrowserTransportUnavailable,
    shouldFallbackOnResult,
    stickyFallback = true,
    formatPrimaryResultReason,
    formatCombinedError = defaultCombinedError,
  } = options;
  let currentMode: TransportMode = options.initialMode ?? 'primary';

  const runFallback = async (
    request: TRequest,
    signal: AbortSignal | undefined,
    primaryReason: unknown,
    primaryError?: unknown,
  ): Promise<TransportFallbackResult<TResponse>> => {
    signal?.throwIfAborted();
    try {
      const value = await fallback(request, signal);
      signal?.throwIfAborted();
      if (stickyFallback) currentMode = 'fallback';
      return {
        value,
        mode: 'fallback',
        fellBack: true,
        ...(primaryError !== undefined ? { primaryError } : {}),
      };
    } catch (fallbackError) {
      signal?.throwIfAborted();
      if (isAbortError(fallbackError)) throw fallbackError;
      throw formatCombinedError(primaryReason, fallbackError);
    }
  };

  return {
    get mode(): TransportMode {
      return currentMode;
    },
    async execute(
      request: TRequest,
      execOptions?: { signal?: AbortSignal },
    ): Promise<TransportFallbackResult<TResponse>> {
      const signal = execOptions?.signal;
      signal?.throwIfAborted();
      if (currentMode === 'fallback') {
        const value = await fallback(request, signal);
        signal?.throwIfAborted();
        return { value, mode: 'fallback', fellBack: false };
      }
      let primaryResponse: TResponse;
      try {
        primaryResponse = await primary(request, signal);
      } catch (primaryError) {
        signal?.throwIfAborted();
        if (isAbortError(primaryError) || !shouldFallbackOnError(primaryError, request)) {
          throw primaryError;
        }
        return runFallback(request, signal, primaryError, primaryError);
      }
      signal?.throwIfAborted();
      if (!shouldFallbackOnResult?.(primaryResponse, request)) {
        return { value: primaryResponse, mode: 'primary', fellBack: false };
      }
      const primaryReason =
        formatPrimaryResultReason?.(primaryResponse, request) ??
        'primary transport required fallback';
      return runFallback(request, signal, primaryReason);
    },
    reset(mode: TransportMode = 'primary'): void {
      currentMode = mode;
    },
  };
}
