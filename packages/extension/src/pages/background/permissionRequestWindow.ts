import {
  PERMISSION_REQUEST_DECISION,
  PERMISSION_REQUEST_TIMEOUT_MS,
  type DomainPermissionDecision,
} from '../../shared/permissionRequest';

export async function openPermissionRequestWindow(
  url: string,
  width: number,
  height: number,
  focused = true,
) {
  const lastWindow = await chrome.windows
    .getLastFocused({ windowTypes: ['normal'] })
    .catch(() => undefined);
  const left =
    lastWindow?.left != null && lastWindow.width != null
      ? Math.round(lastWindow.left + (lastWindow.width - width) / 2)
      : undefined;
  const top =
    lastWindow?.top != null && lastWindow.height != null
      ? Math.round(lastWindow.top + (lastWindow.height - height) / 2)
      : undefined;

  return chrome.windows.create({
    url,
    type: 'popup',
    width,
    height,
    left,
    top,
    focused,
    state: 'normal',
  });
}

export async function requestPermissionInWindow(
  url: string,
  requestId: string,
  width: number,
  height: number,
  signal?: AbortSignal,
): Promise<DomainPermissionDecision> {
  signal?.throwIfAborted();
  const win = await openPermissionRequestWindow(url, width, height);
  if (win?.id === undefined) throw new Error('Failed to open permission request window');
  const windowId = win.id;
  return new Promise(resolve => {
    const closeWindow = () => {
      void chrome.windows.remove(windowId).catch(() => {});
      finish({ granted: false });
    };
    const timer = setTimeout(closeWindow, PERMISSION_REQUEST_TIMEOUT_MS);
    const messageListener = (
      message: { type?: string; requestId?: string; granted?: boolean; origin?: string },
      sender: chrome.runtime.MessageSender,
      sendResponse: (response: unknown) => void,
    ) => {
      if (
        message?.type !== PERMISSION_REQUEST_DECISION ||
        message.requestId !== requestId ||
        sender.id !== chrome.runtime.id ||
        sender.url !== url
      )
        return;
      sendResponse({});
      finish({ granted: message.granted === true, origin: message.origin });
    };
    const windowClosedListener = (closed: number) => {
      if (closed === windowId) finish({ granted: false });
    };
    function finish(decision: DomainPermissionDecision) {
      clearTimeout(timer);
      signal?.removeEventListener('abort', closeWindow);
      chrome.runtime.onMessage.removeListener(messageListener);
      chrome.windows.onRemoved.removeListener(windowClosedListener);
      resolve(decision);
    }
    chrome.runtime.onMessage.addListener(messageListener);
    chrome.windows.onRemoved.addListener(windowClosedListener);
    signal?.addEventListener('abort', closeWindow, { once: true });
    if (signal?.aborted) closeWindow();
  });
}
