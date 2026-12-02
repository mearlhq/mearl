import {
  EXTENSION_CDP_CHUNK_LENGTH,
  EXTENSION_CDP_MESSAGE_LIMIT,
  type ExtensionCdpMessage,
  type ExtensionCdpEvent,
  type ExtensionCdpRequest,
} from '@mearl/browser-core';
import { getAgentAllowAllDomains } from '../../shared/proxyPermissions';
import { ExternalCdpSession, externalCdpTargets, externalCdpVersion } from './externalCdpSession';

export class ExternalCdpBridge {
  private active?: { id: string; session: ExternalCdpSession };
  private closing = Promise.resolve();
  private revision = 0;
  private exported = false;

  constructor(private readonly send: (event: ExtensionCdpEvent) => void) {}

  revoke(): void {
    this.revision++;
    if (this.exported) {
      this.exported = false;
      this.send({ type: 'cdp_bridge_revoked' });
    }
    void this.close();
  }

  async handle(request: ExtensionCdpRequest, signal: AbortSignal) {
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
    if (!(await getAgentAllowAllDomains())) {
      throw new Error('Enable Agent access for all domains in the Mearl extension to export CDP');
    }
    if (request.operation === 'connect') await this.closing;
    signal.throwIfAborted();
    if (revision !== this.revision) throw new Error('CDP authorization changed');

    if (request.operation === 'version') {
      const version = externalCdpVersion();
      if (Number(version.product.split('/')[1]?.split('.')[0]) < 125)
        throw new Error('The extension CDP relay requires Chromium 125 or later');
      this.exported = true;
      return version;
    }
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
