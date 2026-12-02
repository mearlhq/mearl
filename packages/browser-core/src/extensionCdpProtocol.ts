export interface ExtensionCdpCommand {
  id: number;
  method: string;
  params?: Record<string, unknown>;
  sessionId?: string;
}

export interface BrowserCdpAccess {
  httpUrl: string;
  webSocketUrl: string;
  sensitive: true;
}

export function parseBrowserCdpOperation(data: unknown): 'open' | 'close' {
  if (
    !data ||
    typeof data !== 'object' ||
    !('operation' in data) ||
    (data.operation !== 'open' && data.operation !== 'close') ||
    Object.keys(data).length !== 1
  )
    throw new Error('browser_cdp expects operation "open" or "close"');
  return data.operation;
}

export type ExtensionCdpMessage =
  | { id: number; result: unknown; sessionId?: string }
  | { id: number; error: { code: number; message: string; data?: unknown }; sessionId?: string }
  | { method: string; params?: Record<string, unknown>; sessionId?: string };

export interface ExtensionCdpVersion {
  product: string;
  protocolVersion: string;
  userAgent: string;
  revision: string;
  jsVersion: string;
}

export interface ExtensionCdpTarget {
  targetId: string;
  type: 'page';
  title: string;
  url: string;
  attached: boolean;
  canAccessOpener: boolean;
  openerId?: string;
}

export type ExtensionCdpRequest =
  | { operation: 'version' | 'targets' }
  | { operation: 'connect'; connectionId: string; targetId?: string }
  | { operation: 'disconnect'; connectionId: string }
  | { operation: 'command'; connectionId: string; command: ExtensionCdpCommand };

export type ExtensionCdpEvent =
  | {
      type: 'cdp_bridge_frame';
      connectionId: string;
      chunk: string;
      final: boolean;
      reply?: Pick<ExtensionCdpCommand, 'id' | 'sessionId'>;
    }
  | { type: 'cdp_bridge_closed'; connectionId: string }
  | { type: 'cdp_bridge_revoked' };

// Chrome limits each extension-to-host Native Messaging message to 1 MiB.
// Even with six JSON escape bytes per code unit, a frame fits under that limit.
export const EXTENSION_CDP_CHUNK_LENGTH = 128 * 1024;
export const EXTENSION_CDP_MESSAGE_LIMIT = 32 * 1024 * 1024;
