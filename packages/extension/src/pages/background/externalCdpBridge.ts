import {
  EXTENSION_CDP_CHUNK_LENGTH,
  EXTENSION_CDP_MESSAGE_LIMIT,
  type ExtensionCdpMessage,
  type ExtensionCdpEvent,
  type ExtensionCdpRequest,
} from '@mearl/browser-core';
import {
  ALL_URLS_ORIGIN,
  getAgentAllowAllDomains,
  setAgentAllowAllDomains,
} from '../../shared/proxyPermissions';
import {
  CDP_PERMISSION_PARAM,
  PERMISSION_REQUEST_PAGE,
  PERMISSION_REQUEST_TIMEOUT_MS,
} from '../../shared/permissionRequest';
import { getChromiumMajorVersion } from '../../shared/chromiumVersion';
import { requestPermissionInWindow } from './permissionRequestWindow';
import { ExternalCdpSession, externalCdpTargets, externalCdpVersion } from './externalCdpSession';

export function supportsExternalCdp(): boolean {
  return getChromiumMajorVersion() >= 125;
}

async function hasCdpAgentPermission(): Promise<boolean> {
  return (
    (await getAgentAllowAllDomains()) && chrome.permissions.contains({ origins: [ALL_URLS_ORIGIN] })
  );
}

export class ExternalCdpBridge {
  private active?: { id: string; session: ExternalCdpSession };
  private closing = Promise.resolve();
  private revision = 0;
  private exported = false;
  private authorization?: { requestId?: string; controller: AbortController };

  constructor(private readonly send: (event: ExtensionCdpEvent) => void) {}

  revoke(): void {
    this.revision++;
    this.authorization?.controller.abort();
    if (this.exported) {
      this.exported = false;
      this.send({ type: 'cdp_bridge_revoked' });
    }
    void this.close();
  }

  async handle(request: ExtensionCdpRequest, signal: AbortSignal) {
    if (request.operation === 'version') return this.authorize(request, signal);
    if (request.operation === 'cancel_authorization') {
      if (this.authorization?.requestId === request.requestId)
        this.authorization.controller.abort();
      return;
    }
    if (request.operation === 'disconnect') {
      if (this.active?.id === request.connectionId) await this.close();
      return;
    }
    if (request.operation === 'command') {
      if (request.connectionId !== this.active?.id) throw new Error('CDP connection is closed');
      await this.active.session.command(request.command);
      return;
    }

    const revision = this.revision;
    if (!this.exported || !(await hasCdpAgentPermission()))
      throw new Error('CDP authorization is no longer available');
    if (request.operation === 'connect') await this.closing;
    signal.throwIfAborted();
    if (revision !== this.revision) throw new Error('CDP authorization changed');

    if (request.operation === 'targets') {
      const targets = await externalCdpTargets();
      if (JSON.stringify(targets).length > EXTENSION_CDP_CHUNK_LENGTH)
        throw new Error('The discovery response exceeds the limit; use Target.getTargets over CDP');
      return targets;
    }
    if (request.operation !== 'connect') throw new Error('Invalid extension CDP request');
    if (this.active) throw new Error('A CDP client is already connected');
    const session = new ExternalCdpSession(
      message => this.forward(request.connectionId, message),
      () => this.revoke(),
    );
    this.active = { id: request.connectionId, session };
    try {
      await session.connect(request.targetId);
    } catch (error) {
      if (this.active?.session === session) await this.close();
      throw error;
    }
  }

  private async authorize(
    { requestId, deadline }: Extract<ExtensionCdpRequest, { operation: 'version' }>,
    signal: AbortSignal,
  ) {
    if (!supportsExternalCdp())
      throw new Error('The extension CDP relay requires Chromium 125 or later');
    const remaining = deadline === undefined ? Infinity : deadline - Date.now();
    if (remaining <= 0) throw new Error('CDP authorization timed out');
    this.authorization?.controller.abort();
    const controller = new AbortController();
    const authorization = { requestId, controller };
    this.authorization = authorization;
    const signals = [signal, controller.signal];
    if (remaining < PERMISSION_REQUEST_TIMEOUT_MS) signals.push(AbortSignal.timeout(remaining));
    const requestSignal = AbortSignal.any(signals);
    try {
      const authorized = await hasCdpAgentPermission();
      requestSignal.throwIfAborted();
      if (!authorized) {
        if (typeof requestId !== 'string' || !requestId)
          throw new Error('Update the local Mearl service to request CDP authorization');
        const url = new URL(chrome.runtime.getURL(PERMISSION_REQUEST_PAGE));
        url.searchParams.set(CDP_PERMISSION_PARAM, '1');
        url.searchParams.set('requestId', requestId);
        const decision = await requestPermissionInWindow(
          url.href,
          requestId,
          420,
          300,
          requestSignal,
        );
        requestSignal.throwIfAborted();
        if (
          !decision.granted ||
          !(await chrome.permissions.contains({ origins: [ALL_URLS_ORIGIN] }))
        )
          throw new Error('CDP authorization was not granted');
        requestSignal.throwIfAborted();
        await setAgentAllowAllDomains(true);
      }
      requestSignal.throwIfAborted();
      this.exported = true;
      return externalCdpVersion();
    } finally {
      if (this.authorization === authorization) this.authorization = undefined;
    }
  }

  private close(): Promise<void> {
    const active = this.active;
    if (active) {
      this.active = undefined;
      this.closing = active.session.close();
    }
    return this.closing;
  }

  private forward(connectionId: string, message: ExtensionCdpMessage): void {
    let json = JSON.stringify(message);
    if (json.length > EXTENSION_CDP_MESSAGE_LIMIT) {
      if (!('id' in message)) return;
      json = JSON.stringify({
        id: message.id,
        sessionId: message.sessionId,
        error: { code: -32000, message: 'CDP response exceeds the relay message limit' },
      });
    }
    for (let offset = 0; offset < json.length; offset += EXTENSION_CDP_CHUNK_LENGTH) {
      const final = offset + EXTENSION_CDP_CHUNK_LENGTH >= json.length;
      this.send({
        type: 'cdp_bridge_frame',
        connectionId,
        chunk: json.slice(offset, offset + EXTENSION_CDP_CHUNK_LENGTH),
        final,
        ...(final && 'id' in message
          ? { reply: { id: message.id, sessionId: message.sessionId } }
          : {}),
      });
    }
    if ('method' in message && message.method === 'Inspector.detached' && !message.sessionId) {
      this.send({ type: 'cdp_bridge_closed', connectionId });
    }
  }
}
