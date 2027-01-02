import { createRoot } from 'react-dom/client';
import { initAnalytics } from '../../shared/analytics';
import '../../global.css';
import '../../shared/fontSize';
import {
  Popup,
  initialPopupView,
  initialToolboxPluginId,
  preloadAgentChat,
  preloadRulesEditor,
} from './Popup';
import { getConfig } from '../panel/utils/config';
import { loadJsonInput } from './hooks/useJsonInput';
import { initI18n } from '../panel/utils/i18n';
import { readCachedToolboxTool } from '../../shared/toolboxPageBundle';
import { readInstalledHostedTools, toHostedOpenResult } from '../../shared/hostedToolbox';
import { preloadToolboxUiRuntime } from '../../shared/toolboxUiRuntime';
import { preloadSandboxToolPage } from './components/Toolbox';

export async function mountPopup(): Promise<void> {
  initAnalytics('popup');
  const container = document.getElementById('root');
  if (!container) return;
  const root = createRoot(container);
  const isJsonPageEmbed = new URLSearchParams(window.location.search).get('mode') === 'json-page';
  const view = isJsonPageEmbed ? 'formatter' : initialPopupView(false);
  const initialPluginId = isJsonPageEmbed ? null : initialToolboxPluginId(false);
  if (initialPluginId) preloadToolboxUiRuntime();
  const [config, input, cachedToolboxTool] = await Promise.all([
    getConfig().catch(error => {
      console.warn('[Popup] Failed to load bootstrap config:', error);
      return undefined;
    }),
    view === 'formatter' && !isJsonPageEmbed
      ? loadJsonInput().catch(error => {
          console.warn('[Popup] Failed to load initial input:', error);
          return { isStandalonePage: false };
        })
      : undefined,
    initialPluginId
      ? readCachedToolboxTool(initialPluginId)
          .then(async cached => {
            if (cached) return cached;
            const hostedTools = await readInstalledHostedTools();
            const hosted = hostedTools.find(item => item.id === initialPluginId);
            return hosted ? { tool: toHostedOpenResult(hosted), html: '' } : null;
          })
          .catch(() => null)
      : undefined,
    initialPluginId ? preloadSandboxToolPage().catch(() => undefined) : undefined,
    view === 'rules' ? preloadRulesEditor().catch(() => undefined) : undefined,
    view === 'chat' ? preloadAgentChat().catch(() => undefined) : undefined,
  ]);
  await initI18n(config?.language).catch(error => {
    console.warn('[Popup] Failed to load translations:', error);
  });
  root.render(
    <Popup
      bootstrapConfig={config}
      bootstrapInput={input}
      bootstrapToolboxTool={
        initialPluginId && cachedToolboxTool
          ? { id: initialPluginId, cached: cachedToolboxTool }
          : undefined
      }
    />,
  );
}
