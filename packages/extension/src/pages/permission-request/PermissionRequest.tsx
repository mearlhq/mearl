import { DomainPermissionPrompt } from './DomainPermissionPrompt';
import { PluginPermissionPrompt } from './PluginPermissionPrompt';
import { PresetPermissionPrompt } from './PresetPermissionPrompt';
import { SimulationSitePermissionPrompt } from './SimulationSitePermissionPrompt';
import {
  PERMISSION_REQUEST_DECISION,
  PLUGIN_PERMISSION_PARAM,
  PRESET_PERMISSION_REVISION_PARAM,
  SIMULATION_PERMISSION_PARAM,
} from '../../shared/permissionRequest';

export function PermissionRequest() {
  const params = new URLSearchParams(window.location.search);
  if (params.has(SIMULATION_PERMISSION_PARAM)) return <SimulationSitePermissionPrompt />;
  const revision = params.get(PRESET_PERMISSION_REVISION_PARAM);
  const pluginPermission = params.get(PLUGIN_PERMISSION_PARAM) ?? '';
  const plugin = params.get('plugin') ?? '';
  const title = params.get('title') ?? '';
  const domain = params.get('domain') ?? '';
  const requestId = params.get('requestId') ?? '';
  if (!revision && (!requestId || (!domain && !(pluginPermission && plugin)))) return null;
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
      ) : pluginPermission ? (
        <PluginPermissionPrompt
          plugin={plugin}
          title={title}
          permission={pluginPermission}
          onDecision={granted => sendDecision(granted)}
        />
      ) : (
        <DomainPermissionPrompt domain={domain} onDecision={sendDecision} />
      )}
    </div>
  );
}
