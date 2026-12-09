import { getStructure } from '@mearl/browser-core';
import { findSdkMethodSuggestions } from './commandSuggestions.js';
import { serializeScriptError } from './scriptErrors.js';

const PROXY_PASSTHROUGH_PROPS = new Set(['then', 'toJSON', 'inspect']);

const pending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>();
let sequence = 0;
let session: unknown;
const call = (method: string, args: unknown[]) =>
  new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    process.send!({ type: 'call', id, method, args });
  });
process.on('disconnect', () => process.exit(1));
process.on('message', async (message: any) => {
  if (message.type === 'response') {
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    session = message.session ?? session;
    if (message.error) entry.reject(Object.assign(new Error(message.error.message), message.error));
    else entry.resolve(message.result);
    return;
  }
  if (message.type !== 'start') return;
  session = message.session;
  const methods: string[] = Array.isArray(message.methods) ? message.methods : [];
  const methodAliases: Record<string, string> =
    message.methodAliases && typeof message.methodAliases === 'object' ? message.methodAliases : {};
  const api: Record<string, unknown> = Object.fromEntries(
    methods.map((method: string) => [method, (...args: unknown[]) => call(method, args)]),
  );
  api.structure = getStructure;
  Object.defineProperty(api, 'session', { get: () => session, enumerable: true });
  const suggestableMethods = [...methods, 'structure'];
  const frozenApi = Object.freeze(api);
  const mearlProxy = new Proxy(frozenApi, {
    get(target, prop, receiver) {
      if (typeof prop !== 'string' || prop in target || PROXY_PASSTHROUGH_PROPS.has(prop)) {
        return Reflect.get(target, prop, receiver);
      }
      const suggestions = findSdkMethodSuggestions(prop, suggestableMethods, methodAliases);
      const hint =
        suggestions.length > 0
          ? ` Did you mean ${suggestions.map(name => `mearl.${name}`).join(' or ')}?`
          : '';
      const errorMessage = `Unknown SDK method "mearl.${prop}".${hint} Run mearl.help() to list available methods.`;
      return () => {
        throw new TypeError(errorMessage);
      };
    },
  });
  Object.defineProperty(globalThis, 'mearl', { value: mearlProxy, configurable: true });
  let failure;
  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const fn = new AsyncFunction(
      'mearl',
      '"use strict";\n' + message.code + '\n//# sourceURL=mearl-script.js',
    );
    await fn(mearlProxy);
    if (pending.size)
      throw Object.assign(new Error('Script finished with unawaited SDK calls'), {
        code: 'SCRIPT_PENDING_CALLS',
      });
  } catch (error) {
    failure = serializeScriptError(error);
  }
  await Promise.all([
    new Promise(resolve => process.stdout.write('', resolve)),
    new Promise(resolve => process.stderr.write('', resolve)),
  ]);
  process.send!(failure ? { type: 'error', error: failure } : { type: 'done' });
});
