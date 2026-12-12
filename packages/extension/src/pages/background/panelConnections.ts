import { sendTabMessageToFramesSafe } from './frameMessaging';
import { clearActiveElementPickerSession } from './elementPickerRuntime';
import { notifyDevicePreviewPanel } from './devicePreviewPanel';

// 存储 devtools panel 的连接端口（用于转发实时消息）
export const devtoolsPorts = new Map<number, chrome.runtime.Port>();
// 存储 devtools_page 的连接端口（用于 page_inspect 读取 Elements 当前选区）
export const devtoolsPagePorts = new Map<number, chrome.runtime.Port>();
export const elementPickerStartGenerations = new Map<number, number>();
export const sourceTraceOwners = new Map<
  number,
  { generation: number; previewPort?: chrome.runtime.Port }
>();

// ── Panel 实时采集通知 ────────────────────────────────────────────────────────

export function postToPanel(tabId: number, message: Record<string, unknown>): void {
  const port = devtoolsPorts.get(tabId);
  if (!port) return;
  try {
    port.postMessage(message);
  } catch {
    // panel 已关闭
  }
}

export function postToSourceTraceOwner(
  tabId: number,
  previewPort: chrome.runtime.Port | undefined,
  message: Record<string, unknown>,
): void {
  if (previewPort) notifyDevicePreviewPanel(tabId, message);
  else postToPanel(tabId, message);
}

export function nextElementPickerStartGeneration(tabId: number): number {
  sourceTraceOwners.delete(tabId);
  const generation = (elementPickerStartGenerations.get(tabId) ?? 0) + 1;
  elementPickerStartGenerations.set(tabId, generation);
  return generation;
}

export function stopTabElementPicker(tabId: number, cancelled = false) {
  nextElementPickerStartGeneration(tabId);
  clearActiveElementPickerSession(tabId);
  return sendTabMessageToFramesSafe(tabId, {
    action: 'stopElementPicker',
    ...(cancelled ? { cancelled: true } : {}),
  });
}
