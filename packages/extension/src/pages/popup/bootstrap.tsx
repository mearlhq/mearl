import { createRoot } from 'react-dom/client';
import { initAnalytics } from '../../shared/analytics';
import '../../global.css';
import '../../shared/fontSize';
import { Popup, initialPopupView, initialToolboxPluginId } from './Popup';
import { getConfig } from '../panel/utils/config';
import { loadJsonInput } from './hooks/useJsonInput';
import { initI18n } from '../panel/utils/i18n';
import { readCachedToolboxTool } from '../../shared/toolboxPageBundle';
import { preloadToolboxUiRuntime } from '../../shared/toolboxUiRuntime';
import { preloadSandboxToolPage } from './components/Toolbox';

export async function mountPopup(): Promise<void> {
  initAnalytics('popup');
  const container = document.getElementById('root');
  if (!container) return;
  const root = createRoot(container);
  const initialPluginId = initialToolboxPluginId(false);
  if (initialPluginId) preloadToolboxUiRuntime();
  const [config, input, cachedToolboxTool] = await Promise.all([
    getConfig().catch(error => {
      console.warn('[Popup] Failed to load bootstrap config:', error);
      return undefined;
    }),
    initialPopupView(false) === 'formatter'
      ? loadJsonInput().catch(error => {
          console.warn('[Popup] Failed to load initial input:', error);
          return { isStandalonePage: false };
        })
      : undefined,
    initialPluginId ? readCachedToolboxTool(initialPluginId).catch(() => null) : undefined,
    initialPluginId ? preloadSandboxToolPage().catch(() => undefined) : undefined,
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
