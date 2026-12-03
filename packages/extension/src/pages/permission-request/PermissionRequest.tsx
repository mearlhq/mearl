import { DomainPermissionPrompt } from './DomainPermissionPrompt';
import { PresetPermissionPrompt } from './PresetPermissionPrompt';
import { SimulationSitePermissionPrompt } from './SimulationSitePermissionPrompt';
import {
  PERMISSION_REQUEST_DECISION,
  PRESET_PERMISSION_REVISION_PARAM,
  SIMULATION_PERMISSION_PARAM,
} from '../../shared/permissionRequest';

export function PermissionRequest() {
  const params = new URLSearchParams(window.location.search);
  if (params.has(SIMULATION_PERMISSION_PARAM)) return <SimulationSitePermissionPrompt />;
  const revision = params.get(PRESET_PERMISSION_REVISION_PARAM);
  const domain = params.get('domain') ?? '';
  const requestId = params.get('requestId') ?? '';
  if (!revision && (!requestId || !domain)) return null;
  const sendDecision = (granted: boolean, origin?: string) => {
    chrome.runtime.sendMessage(
      { type: PERMISSION_REQUEST_DECISION, requestId, granted, origin },
      () => {
        void chrome.runtime.lastError;
        window.close();
      },
    );
  };

  return (
    <div className="flex h-dvh items-center justify-center overflow-hidden bg-bg-primary px-2">
      {revision ? (
        <PresetPermissionPrompt revision={revision} />
      ) : (
        <DomainPermissionPrompt domain={domain} onDecision={sendDecision} />
      )}
    </div>
  );
}
