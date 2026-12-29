export const MAX_BUNDLE_BYTES = 16 * 1024 * 1024;
export const MAX_BUNDLE_MANIFEST_BYTES = 64 * 1024;
export const MAX_BROWSER_STORAGE_BYTES = 64 * 1024 * 1024;
export const MAX_PAGE_RUNTIME_BYTES = 2 * 1024 * 1024;
export const MAX_REQUEST_UI_BYTES = 64 * 1024;

export class BundleError extends Error {
  constructor(
    readonly code:
      | 'BUNDLE_INVALID'
      | 'BUNDLE_INTEGRITY'
      | 'BUNDLE_INCOMPATIBLE'
      | 'BUNDLE_CONFLICT'
      | 'BUNDLE_QUOTA',
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = 'BundleError';
  }
}

export interface CapabilityRuntimeDeclaration {
  entry: string;
  bindings: Record<string, string>;
}

export interface BundleLoadOptions {
  maxBytes: number;
  signal?: AbortSignal;
}

export type BundleLoader = (source: string, options: BundleLoadOptions) => Promise<Uint8Array>;

export interface PrepareBundleOptions {
  load: BundleLoader;
  mearlApiVersion: string;
  expectedId?: string;
  version?: string;
  signal?: AbortSignal;
}

export function bundleSourceUrl(source: string): string {
  try {
    const url = new URL(source);
    if (!['https:', 'http:', 'file:'].includes(url.protocol) || url.username || url.password)
      throw new BundleError('BUNDLE_INVALID', 'Invalid bundle source');
    url.hash = '';
    return url.href;
  } catch (error) {
    if (error instanceof BundleError) throw error;
    throw new BundleError(
      'BUNDLE_INVALID',
      'Expected an absolute HTTP(S)/file bundle source without credentials',
    );
  }
}

export async function bundleDigest(bytes: Uint8Array): Promise<string> {
  const buffer = bytes.buffer;
  // WebCrypto snapshots fixed, non-shared input views before hashing asynchronously.
  const data =
    buffer instanceof ArrayBuffer && !('resizable' in buffer && buffer.resizable)
      ? new Uint8Array(buffer, bytes.byteOffset, bytes.byteLength)
      : Uint8Array.from(bytes);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
