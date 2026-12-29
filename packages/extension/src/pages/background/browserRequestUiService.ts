import { BundleError, validateBrowserRequestDetail } from '@mearl/preset/bundles';
import { isExtensionUiSender } from './extensionMessageTrust';
import { browserRequestUiSelection, browserRequestUiState } from './browserRequestUiState';
import { updateBrowserServicePreferences, isExternalServiceEnabled } from './externalServices';
import { invokeBrowserCapability } from './browserCapabilities';
import { closeBrowserRequestLogin, openBrowserRequestLogin } from './browserRequestLogin';

export async function handleBrowserRequestUi(input: unknown, sender: chrome.runtime.MessageSender) {
  if (!isExtensionUiSender(sender, chrome.runtime.id))
    return { success: false, error: 'Extension UI required' };
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new Error('Expected a request UI operation');
    const value = input as Record<string, unknown>;
    if (value.operation === 'loginClose') {
      if (typeof value.id !== 'string' || !/^[a-f0-9-]{36}$/.test(value.id))
        throw new Error('Expected a login lease');
      await closeBrowserRequestLogin(value.id, sender);
      return { success: true };
    }
    const state = await browserRequestUiState();
    if (value.operation === 'state') return { success: true, data: state };
    if (!state.selected) throw new Error('CAPABILITY_NOT_INSTALLED');
    if (value.revision !== state.revision)
      throw new BundleError('BUNDLE_CONFLICT', 'The request UI provider changed');
    if (value.operation === 'save') {
      const caseSaver = state.selected.caseSaver;
      if (!caseSaver) throw new Error('The selected request save handler is unavailable');
      if (caseSaver.settingRef && !(await isExternalServiceEnabled(caseSaver.settingRef)))
        throw new Error(`${caseSaver.settingRef.replace(/Enabled$/, '').toUpperCase()}_DISABLED`);
      const payload =
        value.input && typeof value.input === 'object' && !Array.isArray(value.input)
          ? (value.input as Record<string, unknown>)
          : {};
      const hook = payload.operation === 'list' ? caseSaver.listHook : caseSaver.saveHook;
      const result = await invokeBrowserCapability(hook, value.input, {
        bundleId: caseSaver.bundleId,
        revision: caseSaver.revision,
      });
      if (!result.available)
        throw new BundleError('BUNDLE_INVALID', 'The selected request save handler is unavailable');
      return { success: true, data: result.value };
    }
    if (value.operation === 'loginOpen') {
      if (typeof value.id !== 'string') throw new Error('Expected a login lease');
      if (!state.login) throw new Error('The request UI login is unavailable');
      const id = await openBrowserRequestLogin(state.login.url, sender, value.id);
      return { success: true, data: { id, login: state.login } };
    }
    if (value.operation === 'preference') {
      if (typeof value.enabled !== 'boolean') throw new Error('Expected a service preference');
      const settingKey = state.settingKey;
      if (!settingKey) throw new Error('The request UI setting is unavailable');
      await updateBrowserServicePreferences({ [settingKey]: value.enabled }, async () => {
        const current = await browserRequestUiSelection();
        if (current.revision !== state.revision || current.settingKey !== settingKey)
          throw new BundleError('BUNDLE_CONFLICT', 'The request UI provider changed');
      });
      return { success: true };
    }
    if (
      value.operation !== 'details' ||
      typeof value.api !== 'string' ||
      !value.api.trim() ||
      (value.version !== undefined && typeof value.version !== 'string')
    )
      throw new Error('Expected an API and version');
    const detail = state.primaryDetail;
    if (!detail) throw new Error('CAPABILITY_NOT_INSTALLED');
    if (detail.settingRef && !(await isExternalServiceEnabled(detail.settingRef)))
      throw new Error(`${detail.settingRef.replace(/Enabled$/, '').toUpperCase()}_DISABLED`);
    const request = {
      api: value.api,
      version: typeof value.version === 'string' ? value.version : '1.0',
    };
    const result = await invokeBrowserCapability(detail.hook, request, {
      bundleId: detail.bundleId,
      revision: detail.revision,
    });
    if (!result.available)
      throw new BundleError('BUNDLE_INVALID', 'The selected request detail handler is unavailable');
    return {
      success: true,
      data: result.value === null ? null : validateBrowserRequestDetail(result.value),
    };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}
