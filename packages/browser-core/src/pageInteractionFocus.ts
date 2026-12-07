/** Input actions that benefit from activating a background page in a control session. */
export function needsPageInteractionFocus(action: string, data: Record<string, unknown>): boolean {
  switch (action) {
    case 'page_click':
      return data.clickMode !== 'dom';
    case 'page_drag':
      return data.dragMode !== 'dom';
    case 'page_press':
      return data.pressMode !== 'dom' && data.dialogId === undefined;
    case 'page_type':
    case 'page_hover':
    case 'page_scroll':
      return true;
    default:
      return false;
  }
}
