/**
 * Browser-level CDP control release.
 *
 * Closes Mearl's browser/page WebSocket sessions while keeping Chrome and all
 * targets alive. A later browser action may create a fresh CdpSession.
 */

import type { CdpSession } from './cdp-session.js';
import { clearCdpRuleState } from './rule-handlers.js';

export interface CdpReleaseResult {
  released: boolean;
  hadActiveControl: boolean;
  affectedTabIds: number[];
}

export async function releaseCdpControl(session: CdpSession): Promise<CdpReleaseResult> {
  const pageSessions = session.listOpenPageSessions();
  const targetIds = new Set(pageSessions.map(pageSession => pageSession.targetId));
  const affectedTabIds = session.listRegisteredTabIds(targetIds).sort((a, b) => a - b);
  const hadActiveControl = session.hasActiveConnections();

  await session.releasePages();
  clearCdpRuleState(session);
  session.close();

  return {
    released: true,
    hadActiveControl,
    affectedTabIds,
  };
}
