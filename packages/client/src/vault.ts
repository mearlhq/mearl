import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const VAULT_FILE_VERSION = 1;
const KEYCHAIN_SERVICE = 'mearl-vault-master';
const KEYCHAIN_ACCOUNT = 'default';
const KEY_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export interface VaultEntryMetadata {
  name: string;
  origins?: string[];
  apps?: string[];
  allowNonPassword?: boolean;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface VaultEntry extends VaultEntryMetadata {
  value: string;
}

export interface SetVaultSecretOptions {
  origins?: string[];
  apps?: string[];
  allowNonPassword?: boolean;
  description?: string;
  vaultDir?: string;
}

export interface VaultTargetContext {
  url?: string;
  appId?: string;
  title?: string;
}

interface EncryptedVaultPayload {
  version: number;
  iv: string;
  tag: string;
  ciphertext: string;
}

interface StoredVaultData {
  version: number;
  entries: Record<string, VaultEntry>;
}

export function resolveVaultDir(override?: string): string {
  const envDir = process.env.MEARL_VAULT_DIR?.trim();
  return override ?? (envDir || join(homedir(), '.mearl', 'vault'));
}

export function validateVaultKeyName(name: string): string {
  const trimmed = name.trim();
  if (!KEY_NAME_PATTERN.test(trimmed)) {
    throw new Error(
      'Invalid vault key name. Use 1–64 letters, digits, ".", "_" or "-", starting with a letter or digit.',
    );
  }
  return trimmed;
}

export function normalizeVaultOrigin(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Vault origin must not be empty.');
  const wildcardMatch = /^(https?):\/\/\*\.([^/:?#]+)(?::(\d+))?\/?$/i.exec(trimmed);
  if (wildcardMatch) {
    const scheme = wildcardMatch[1]!.toLowerCase();
    const hostSuffix = wildcardMatch[2]!.toLowerCase();
    const port = wildcardMatch[3] ? `:${wildcardMatch[3]}` : '';
    if (!hostSuffix.includes('.') || hostSuffix.startsWith('.') || hostSuffix.endsWith('.')) {
      throw new Error(`Invalid wildcard vault origin: ${raw}`);
    }
    return `${scheme}://*.${hostSuffix}${port}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid vault origin: ${raw}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Vault origins must use http or https: ${raw}`);
  }
  if (
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.pathname !== '/'
  ) {
    throw new Error(`Vault origin must not include credentials, path, query, or fragment: ${raw}`);
  }
  return parsed.origin.toLowerCase();
}

function defaultPortForProtocol(protocol: string): string {
  return protocol === 'https:' ? '443' : protocol === 'http:' ? '80' : '';
}

export function matchesVaultOrigin(urlString: string, allowedOrigin: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const normalizedAllowed = normalizeVaultOrigin(allowedOrigin);
  if (normalizedAllowed.includes('://*.')) {
    const match = /^(https?):\/\/\*\.([^:]+)(?::(\d+))?$/.exec(normalizedAllowed);
    if (!match) return false;
    const expectedProtocol = `${match[1]}:`;
    const suffix = match[2]!;
    const expectedPort = match[3] ?? defaultPortForProtocol(expectedProtocol);
    const actualPort = parsed.port || defaultPortForProtocol(parsed.protocol);
    const host = parsed.hostname.toLowerCase();
    return (
      parsed.protocol === expectedProtocol &&
      actualPort === expectedPort &&
      host.length > suffix.length + 1 &&
      host.endsWith(`.${suffix}`)
    );
  }
  return parsed.origin.toLowerCase() === normalizedAllowed;
}

function shouldUseMacKeychain(vaultDir: string): boolean {
  if (process.platform !== 'darwin') return false;
  if (process.env.MEARL_VAULT_BACKEND === 'file') return false;
  if (process.env.MEARL_VAULT_DIR?.trim()) return false;
  return vaultDir === join(homedir(), '.mearl', 'vault');
}

function readMacKeychainKey(): Buffer | null {
  try {
    const hex = execFileSync(
      'security',
      ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT, '-w'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 },
    ).trim();
    const key = Buffer.from(hex, 'hex');
    return key.length === 32 ? key : null;
  } catch {
    return null;
  }
}

function writeMacKeychainKey(key: Buffer): boolean {
  try {
    execFileSync(
      'security',
      [
        'add-generic-password',
        '-U',
        '-s',
        KEYCHAIN_SERVICE,
        '-a',
        KEYCHAIN_ACCOUNT,
        '-w',
        key.toString('hex'),
      ],
      { stdio: ['ignore', 'ignore', 'ignore'], timeout: 3000 },
    );
    return true;
  } catch {
    return false;
  }
}

function ensureVaultDir(vaultDir: string): void {
  if (!existsSync(vaultDir)) {
    mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
  }
  if (process.platform !== 'win32') {
    try {
      chmodSync(vaultDir, 0o700);
    } catch {
      // Ignore permission adjustment failures on restricted filesystems.
    }
  }
}

function loadOrCreateMasterKey(vaultDir: string, createIfMissing: boolean): Buffer | null {
  const keyFile = join(vaultDir, 'vault.key');
  if (shouldUseMacKeychain(vaultDir)) {
    const fromKeychain = readMacKeychainKey();
    if (fromKeychain) return fromKeychain;
  }
  if (existsSync(keyFile)) {
    const raw = readFileSync(keyFile, 'utf8').trim();
    const key = Buffer.from(raw, 'hex');
    if (key.length !== 32) {
      throw new Error('Corrupted Mearl vault master key file.');
    }
    return key;
  }
  if (!createIfMissing) return null;
  ensureVaultDir(vaultDir);
  const key = randomBytes(32);
  if (shouldUseMacKeychain(vaultDir) && writeMacKeychainKey(key)) {
    return key;
  }
  writeFileSync(keyFile, `${key.toString('hex')}\n`, { encoding: 'utf8', mode: 0o600 });
  if (process.platform !== 'win32') {
    try {
      chmodSync(keyFile, 0o600);
    } catch {
      // Ignore chmod errors on non-POSIX filesystems.
    }
  }
  return key;
}

function readStore(vaultDir: string): StoredVaultData {
  const file = join(vaultDir, 'vault.enc');
  if (!existsSync(file)) {
    return { version: VAULT_FILE_VERSION, entries: {} };
  }
  const key = loadOrCreateMasterKey(vaultDir, false);
  if (!key) {
    throw new Error('Mearl vault file exists, but its master key could not be loaded.');
  }
  let parsed: EncryptedVaultPayload;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8')) as EncryptedVaultPayload;
  } catch {
    throw new Error('Mearl vault file is corrupted.');
  }
  if (
    parsed.version !== VAULT_FILE_VERSION ||
    typeof parsed.iv !== 'string' ||
    typeof parsed.tag !== 'string' ||
    typeof parsed.ciphertext !== 'string'
  ) {
    throw new Error('Unsupported Mearl vault file format.');
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(parsed.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    const data = JSON.parse(plaintext) as StoredVaultData;
    if (!data || typeof data.entries !== 'object' || data.entries === null) {
      throw new Error('Invalid vault contents.');
    }
    return data;
  } catch {
    throw new Error('Failed to decrypt Mearl vault. Check vault key integrity.');
  }
}

function writeStore(vaultDir: string, data: StoredVaultData): void {
  ensureVaultDir(vaultDir);
  const key = loadOrCreateMasterKey(vaultDir, true)!;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  const payload: EncryptedVaultPayload = {
    version: VAULT_FILE_VERSION,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
  const file = join(vaultDir, 'vault.enc');
  writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  if (process.platform !== 'win32') {
    try {
      chmodSync(file, 0o600);
    } catch {
      // Ignore chmod errors on non-POSIX filesystems.
    }
  }
}

function stripSecret(entry: VaultEntry): VaultEntryMetadata {
  const { value: _secret, ...metadata } = entry;
  return metadata;
}

export function setVaultSecret(
  rawName: string,
  value: string,
  options: SetVaultSecretOptions = {},
): VaultEntryMetadata {
  const name = validateVaultKeyName(rawName);
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('Vault secret value must be a non-empty string.');
  }
  const origins = options.origins?.length
    ? [...new Set(options.origins.map(normalizeVaultOrigin))]
    : undefined;
  const apps = options.apps?.length
    ? [...new Set(options.apps.map(app => app.trim()).filter(Boolean))]
    : undefined;
  const description = options.description?.trim() || undefined;
  const vaultDir = resolveVaultDir(options.vaultDir);
  const store = readStore(vaultDir);
  const now = new Date().toISOString();
  const previous = store.entries[name];
  const entry: VaultEntry = {
    name,
    value,
    ...(origins ? { origins } : {}),
    ...(apps ? { apps } : {}),
    ...(options.allowNonPassword ? { allowNonPassword: true } : {}),
    ...(description ? { description } : {}),
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  };
  store.entries[name] = entry;
  writeStore(vaultDir, store);
  return stripSecret(entry);
}

export function listVaultSecrets(vaultDir?: string): VaultEntryMetadata[] {
  const store = readStore(resolveVaultDir(vaultDir));
  return Object.values(store.entries)
    .map(stripSecret)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getVaultSecretMetadata(
  rawName: string,
  vaultDir?: string,
): VaultEntryMetadata | undefined {
  const name = validateVaultKeyName(rawName);
  const entry = readStore(resolveVaultDir(vaultDir)).entries[name];
  return entry ? stripSecret(entry) : undefined;
}

export function getVaultSecret(
  rawName: string,
  vaultDir?: string,
): { metadata: VaultEntryMetadata; value: string } {
  const name = validateVaultKeyName(rawName);
  const entry = readStore(resolveVaultDir(vaultDir)).entries[name];
  if (!entry) {
    throw new Error(`Vault secret "${name}" not found. Add it with \`mearl vault set ${name}\`.`);
  }
  return { metadata: stripSecret(entry), value: entry.value };
}

export function removeVaultSecret(rawName: string, vaultDir?: string): boolean {
  const name = validateVaultKeyName(rawName);
  const resolved = resolveVaultDir(vaultDir);
  const store = readStore(resolved);
  if (!(name in store.entries)) return false;
  delete store.entries[name];
  writeStore(resolved, store);
  return true;
}

export function assertVaultTargetAllowed(
  metadata: VaultEntryMetadata,
  target: VaultTargetContext,
): void {
  const hasUrl = typeof target.url === 'string' && target.url.trim().length > 0;
  const hasApp = typeof target.appId === 'string' && target.appId.trim().length > 0;
  const hasOrigins = Boolean(metadata.origins?.length);
  const hasApps = Boolean(metadata.apps?.length);

  if (hasUrl) {
    let parsed: URL;
    try {
      parsed = new URL(target.url!);
    } catch {
      throw new Error(`Vault secret "${metadata.name}" refused: target tab URL is invalid.`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(
        `Vault secret "${metadata.name}" refused on non-HTTP(S) URL (${parsed.protocol}).`,
      );
    }
    if (hasOrigins) {
      const ok = metadata.origins!.some(origin => matchesVaultOrigin(target.url!, origin));
      if (!ok) {
        throw new Error(
          `Vault secret "${metadata.name}" is not allowed on origin "${parsed.origin}". Allowed origins: ${metadata.origins!.join(', ')}.`,
        );
      }
      return;
    }
    if (hasApps) {
      throw new Error(
        `Vault secret "${metadata.name}" is restricted to desktop apps (${metadata.apps!.join(', ')}) and cannot be typed into a web page.`,
      );
    }
    return;
  }

  if (hasApp) {
    if (hasApps) {
      const appId = target.appId!.trim().toLowerCase();
      const title = target.title?.trim().toLowerCase();
      const ok = metadata.apps!.some(allowed => {
        const candidate = allowed.toLowerCase();
        return candidate === appId || (title !== undefined && candidate === title);
      });
      if (!ok) {
        throw new Error(
          `Vault secret "${metadata.name}" is not allowed in desktop app "${target.appId}". Allowed apps: ${metadata.apps!.join(', ')}.`,
        );
      }
      return;
    }
    if (hasOrigins) {
      throw new Error(
        `Vault secret "${metadata.name}" is restricted to web origins (${metadata.origins!.join(', ')}) and cannot be typed into desktop app "${target.appId}".`,
      );
    }
    return;
  }

  if (hasOrigins || hasApps) {
    throw new Error(
      `Vault secret "${metadata.name}" requires target origin/app verification, but the target tab reported neither a URL nor an appId.`,
    );
  }
}

export function redactSecretString(text: string, secret: string, label: string): string {
  if (!text || !secret) return text;
  const placeholder = `<vault:${label}>`;
  let output = text.split(secret).join(placeholder);
  if (secret.length >= 3) {
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) {
      output = output.split(encoded).join(placeholder);
    }
  }
  return output;
}

export function redactSecretFromValue<T>(value: T, secret: string, label: string): T {
  if (!secret || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return redactSecretString(value, secret, label) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map(item => redactSecretFromValue(item, secret, label)) as unknown as T;
  }
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      result[k] = redactSecretFromValue(v, secret, label);
    }
    return result as T;
  }
  return value;
}
