import { act, fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ToolNavigationBar, type ToolNavigationItem } from '../ToolNavigationBar';

const baseItems: ToolNavigationItem[] = [
  {
    id: 'a',
    icon: 'blocks',
    label: 'A',
    title: 'A',
    isActive: true,
    hasUnreadDot: false,
    draggable: true,
  },
  {
    id: 'b',
    icon: 'blocks',
    label: 'B',
    title: 'B',
    isActive: false,
    hasUnreadDot: false,
    draggable: true,
  },
  {
    id: 'c',
    icon: 'blocks',
    label: 'C',
    title: 'C',
    isActive: false,
    hasUnreadDot: false,
    draggable: true,
  },
  {
    id: 'toolbox',
    icon: 'blocks',
    label: 'Toolbox',
    title: 'Toolbox',
    isActive: false,
    hasUnreadDot: false,
    draggable: false,
  },
];

const dataTransfer = () => ({ effectAllowed: '', dropEffect: '', setData: vi.fn() });

function dragOver(element: Element, transfer: ReturnType<typeof dataTransfer>, clientX: number) {
  const event = new Event('dragover', { bubbles: true, cancelable: true });
  Object.assign(event, { dataTransfer: transfer, clientX });
  fireEvent(element, event);
}

function setup(items = baseItems, pinnedCount = 3) {
  const onSelect = vi.fn();
  const onReorderPinned = vi.fn();
  const { container } = render(
    <ToolNavigationBar
      items={items}
      pinnedCount={pinnedCount}
      onSelect={onSelect}
      onReorderPinned={onReorderPinned}
    />,
  );
  const button = (id: string) => container.querySelector(`[data-nav-tool-id="${id}"]`)!;
  items.forEach(({ id }, index) => {
    vi.spyOn(button(id), 'getBoundingClientRect').mockReturnValue({
      left: index * 30,
      width: 24,
    } as DOMRect);
  });
  return { container, button, onSelect, onReorderPinned };
}

describe('ToolNavigationBar', () => {
  it('commits a fast horizontal drop before the drop indicator renders', () => {
    const { button, onReorderPinned } = setup();
    const transfer = dataTransfer();
    act(() => {
      fireEvent.dragStart(button('a'), { dataTransfer: transfer });
      dragOver(button('c'), transfer, 80);
      fireEvent.drop(button('c'), { dataTransfer: transfer });
      fireEvent.dragEnd(button('a'));
    });
    expect(onReorderPinned).toHaveBeenCalledExactlyOnceWith('a', 2);
  });

  it.each([
    ['a', 'c', 62, 1],
    ['a', 'c', 80, 2],
    ['c', 'a', 4, 0],
    ['a', 'toolbox', 95, 2],
  ])('previews and drops %s onto %s at target index %d', (from, to, clientX, expectedIndex) => {
    const { container, button, onReorderPinned } = setup();
    const transfer = dataTransfer();
    fireEvent.dragStart(button(from), { dataTransfer: transfer });
    dragOver(button(to), transfer, clientX);
    expect(container.querySelector('[data-nav-drop-indicator]')).toBeInTheDocument();
    fireEvent.drop(button(to), { dataTransfer: transfer });
    expect(onReorderPinned).toHaveBeenCalledExactlyOnceWith(from, expectedIndex);
    expect(container.querySelector('[data-nav-drop-indicator]')).toBeNull();
  });

  it('ignores external drags, adjacent no-op drops, cancelled drags, and non-draggable items', () => {
    const { container, button, onReorderPinned, onSelect } = setup();
    const transfer = dataTransfer();

    expect(button('a')).toHaveAttribute('draggable', 'true');
    expect(button('toolbox')).toHaveAttribute('draggable', 'false');

    // External drag
    dragOver(button('c'), transfer, 80);
    expect(container.querySelector('[data-nav-drop-indicator]')).toBeNull();

    // Adjacent no-op drop
    fireEvent.dragStart(button('a'), { dataTransfer: transfer });
    dragOver(button('b'), transfer, 32);
    expect(container.querySelector('[data-nav-drop-indicator]')).toBeNull();
    fireEvent.drop(button('b'), { dataTransfer: transfer });
    expect(onReorderPinned).not.toHaveBeenCalled();

    // Cancelled drag
    fireEvent.dragStart(button('a'), { dataTransfer: transfer });
    dragOver(button('c'), transfer, 80);
    fireEvent.dragEnd(button('a'));
    expect(container.querySelector('[data-nav-drop-indicator]')).toBeNull();
    expect(onReorderPinned).not.toHaveBeenCalled();

    // Click still selects
    fireEvent.click(button('b'));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('b');
  });

  it('allows dropping in the gap between buttons and clears preview on drag leave', () => {
    const { container, button, onReorderPinned } = setup();
    const nav = container.querySelector('[data-testid="popup-tool-nav"]')!;
    const transfer = dataTransfer();

    fireEvent.dragStart(button('a'), { dataTransfer: transfer });
    dragOver(button('c'), transfer, 80);
    expect(container.querySelector('[data-nav-drop-indicator]')).toBeInTheDocument();

    // Dragging over the container gap preserves dropEffect and allows dropping
    const gapOver = new Event('dragover', { bubbles: true, cancelable: true });
    Object.assign(gapOver, { dataTransfer: transfer });
    fireEvent(nav, gapOver);
    expect(gapOver.defaultPrevented).toBe(true);
    expect(transfer.dropEffect).toBe('move');

    // Leaving the bar clears the drop indicator
    fireEvent.dragLeave(nav, { relatedTarget: document.body });
    expect(container.querySelector('[data-nav-drop-indicator]')).toBeNull();

    // Re-entering and dropping on the container commits the move
    dragOver(button('c'), transfer, 80);
    fireEvent.drop(nav, { dataTransfer: transfer });
    expect(onReorderPinned).toHaveBeenCalledExactlyOnceWith('a', 2);
  });

  it('disables dragging when fewer than two tools are pinned unless unpinning is enabled', () => {
    const { button } = setup([baseItems[0], baseItems[3]], 1);
    expect(button('a')).toHaveAttribute('draggable', 'false');
    expect(button('toolbox')).toHaveAttribute('draggable', 'false');

    const onDragStateChange = vi.fn();
    const { container } = render(
      <ToolNavigationBar
        items={[baseItems[0], baseItems[3]]}
        pinnedCount={1}
        canUnpin
        onSelect={vi.fn()}
        onReorderPinned={vi.fn()}
        onDragStateChange={onDragStateChange}
      />,
    );
    const singlePinned = container.querySelector('[data-nav-tool-id="a"]')!;
    expect(singlePinned).toHaveAttribute('draggable', 'true');
    const transfer = dataTransfer();
    fireEvent.dragStart(singlePinned, { dataTransfer: transfer });
    expect(onDragStateChange).toHaveBeenCalledWith({ id: 'a', source: 'header' });
  });

  it('highlights and accepts incoming toolbox drags at the targeted slot including empty header', () => {
    const onPinTool = vi.fn();
    const onDragStateChange = vi.fn();
    const { container, rerender } = render(
      <ToolNavigationBar
        items={baseItems}
        pinnedCount={3}
        activeDrag={{ id: 'd', source: 'toolbox' }}
        onSelect={vi.fn()}
        onReorderPinned={vi.fn()}
        onPinTool={onPinTool}
        onDragStateChange={onDragStateChange}
      />,
    );
    const nav = container.querySelector('[data-testid="popup-tool-nav"]')!;
    const button = (id: string) => container.querySelector(`[data-nav-tool-id="${id}"]`)!;
    baseItems.forEach(({ id }, index) => {
      vi.spyOn(button(id), 'getBoundingClientRect').mockReturnValue({
        left: index * 30,
        width: 24,
      } as DOMRect);
    });

    expect(nav).toHaveAttribute('data-drop-ready', 'true');
    const transfer = dataTransfer();
    dragOver(button('b'), transfer, 34);
    expect(nav).toHaveAttribute('data-drop-active', 'true');
    expect(container.querySelector('[data-nav-drop-indicator]')).toBeInTheDocument();
    fireEvent.drop(button('b'), { dataTransfer: transfer });
    expect(onPinTool).toHaveBeenCalledExactlyOnceWith('d', 1);
    expect(onDragStateChange).toHaveBeenCalledWith(null);

    // Clearing activeDrag externally (e.g. Escape during drag over nav) resets stale drop indicator
    rerender(
      <ToolNavigationBar
        items={baseItems}
        pinnedCount={3}
        activeDrag={{ id: 'd', source: 'toolbox' }}
        onSelect={vi.fn()}
        onReorderPinned={vi.fn()}
        onPinTool={onPinTool}
        onDragStateChange={onDragStateChange}
      />,
    );
    dragOver(button('b'), transfer, 34);
    expect(container.querySelector('[data-nav-drop-indicator]')).toBeInTheDocument();
    rerender(
      <ToolNavigationBar
        items={baseItems}
        pinnedCount={3}
        activeDrag={null}
        onSelect={vi.fn()}
        onReorderPinned={vi.fn()}
        onPinTool={onPinTool}
        onDragStateChange={onDragStateChange}
      />,
    );
    rerender(
      <ToolNavigationBar
        items={baseItems}
        pinnedCount={3}
        activeDrag={{ id: 'd', source: 'toolbox' }}
        onSelect={vi.fn()}
        onReorderPinned={vi.fn()}
        onPinTool={onPinTool}
        onDragStateChange={onDragStateChange}
      />,
    );
    expect(nav).not.toHaveAttribute('data-drop-active');
    expect(container.querySelector('[data-nav-drop-indicator]')).toBeNull();

    // Dropping onto an empty header (pinnedCount = 0) pins at index 0
    onPinTool.mockClear();
    rerender(
      <ToolNavigationBar
        items={[baseItems[3]]}
        pinnedCount={0}
        activeDrag={{ id: 'd', source: 'toolbox' }}
        onSelect={vi.fn()}
        onReorderPinned={vi.fn()}
        onPinTool={onPinTool}
        onDragStateChange={onDragStateChange}
      />,
    );
    dragOver(button('toolbox'), transfer, 10);
    expect(container.querySelector('[data-nav-drop-indicator]')).toBeInTheDocument();
    fireEvent.drop(button('toolbox'), { dataTransfer: transfer });
    expect(onPinTool).toHaveBeenCalledExactlyOnceWith('d', 0);
  });
});
