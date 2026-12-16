import { callHost } from './mearl';

export type ToastType = 'success' | 'error' | 'info';

export function showToast(message: string, type: ToastType = 'info', duration = 3000): void {
  void callHost('host.toast', { message, type, duration }).catch(() => {});
}
