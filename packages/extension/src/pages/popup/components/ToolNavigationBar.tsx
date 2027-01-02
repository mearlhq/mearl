import { useEffect, useRef, useState, type DragEvent } from 'react';
import { Bot } from 'lucide-react';
import { clsx } from 'clsx';
import { ToolboxIcon, type ToolboxIconSource } from '../../../shared/toolboxIcons';
import type { ToolboxDragItem } from '../toolboxOrder';

export interface ToolNavigationItem {
  id: string;
  icon: ToolboxIconSource;
  label: string;
  title: string;
  isActive: boolean;
  hasUnreadDot: boolean;
  draggable: boolean;
}

interface ToolNavigationBarProps {
  items: ToolNavigationItem[];
  pinnedCount: number;
  onSelect: (id: string) => void;
  onReorderPinned: (id: string, targetIndex: number) => void;
  canUnpin?: boolean;
  activeDrag?: ToolboxDragItem | null;
  onDragStateChange?: (item: ToolboxDragItem | null) => void;
  onPinTool?: (id: string, targetIndex: number) => void;
}

export function ToolNavigationBar({
  items,
  pinnedCount,
  onSelect,
  onReorderPinned,
  canUnpin = false,
  activeDrag = null,
  onDragStateChange,
  onPinTool,
}: ToolNavigationBarProps) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  // 原生拖放事件可能连续触发，提交位置使用同步引用，渲染状态只负责提示。
  const dragRef = useRef<{ id: string | null; index: number | null }>({ id: null, index: null });
  const canReorder = pinnedCount > 1;
  const canDragPinned = canReorder || canUnpin;
  const isIncomingToolboxDrag = activeDrag?.source === 'toolbox';
  const effectiveDraggedId = draggedId ?? (activeDrag?.source === 'header' ? activeDrag.id : null);

  useEffect(() => {
    if (activeDrag) return;
    dragRef.current = { id: null, index: null };
    setDraggedId(null);
    setDropIndex(null);
  }, [activeDrag]);

  const clearDrag = () => {
    dragRef.current = { id: null, index: null };
    setDraggedId(null);
    setDropIndex(null);
    onDragStateChange?.(null);
  };

  const startDrag = (event: DragEvent, item: ToolNavigationItem) => {
    dragRef.current = { id: item.id, index: null };
    setDraggedId(item.id);
    setDropIndex(null);
    onDragStateChange?.({ id: item.id, source: 'header' });
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', item.id);
  };

  const dragOver = (event: DragEvent, index: number) => {
    if (!dragRef.current.id && !isIncomingToolboxDrag) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    dragRef.current.index = index;
    setDropIndex(index);
  };

  const isDropTarget = (index: number) => {
    if (dropIndex !== index) return false;
    if (isIncomingToolboxDrag) return true;
    if (!effectiveDraggedId) return false;
    const from = items.slice(0, pinnedCount).findIndex(item => item.id === effectiveDraggedId);
    return from >= 0 && index !== from && index !== from + 1;
  };

  const dropMarker = (index: number, edge: 'left' | 'right' = 'left') =>
    isDropTarget(index) ? (
      <span
        data-nav-drop-indicator
        aria-hidden="true"
        className={clsx(
          'pointer-events-none absolute inset-y-0.5 z-10 w-0.5 rounded-full bg-accent-blue',
          edge === 'right' ? '-right-px' : index === 0 ? '-left-px' : '-left-[3px]',
        )}
      />
    ) : null;

  return (
    <div
      data-testid="popup-tool-nav"
      data-drop-ready={isIncomingToolboxDrag ? 'true' : undefined}
      data-drop-active={isIncomingToolboxDrag && dropIndex !== null ? 'true' : undefined}
      onDragOver={event => {
        if (isIncomingToolboxDrag) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          if (dragRef.current.index === null) {
            dragRef.current.index = pinnedCount;
            setDropIndex(pinnedCount);
          }
          return;
        }
        if (!dragRef.current.id || dragRef.current.index === null) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      }}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          dragRef.current.index = null;
          setDropIndex(null);
        }
      }}
      onDrop={event => {
        if (isIncomingToolboxDrag && activeDrag) {
          event.preventDefault();
          const targetIndex = dragRef.current.index ?? pinnedCount;
          onPinTool?.(activeDrag.id, targetIndex);
          clearDrag();
          return;
        }
        if (!dragRef.current.id) return;
        event.preventDefault();
        const { id, index } = dragRef.current;
        if (id && index !== null) {
          const from = items.slice(0, pinnedCount).findIndex(item => item.id === id);
          if (from >= 0 && index !== from && index !== from + 1) {
            onReorderPinned(id, index - (from < index ? 1 : 0));
          }
        }
        clearDrag();
      }}
      onDragEnd={clearDrag}
      className={clsx(
        'flex h-6 min-w-0 items-center gap-0.5 overflow-x-auto rounded-lg p-px transition-all',
        isIncomingToolboxDrag
          ? dropIndex !== null
            ? 'bg-accent-blue/15 ring-2 ring-accent-blue'
            : 'bg-accent-blue/10 ring-1 ring-accent-blue/75'
          : 'bg-bg-secondary',
      )}
    >
      {items.map((item, index) => {
        const isPinned = index < pinnedCount;
        const isDraggable = canDragPinned && item.draggable && isPinned;
        return (
          <button
            key={item.id}
            type="button"
            data-nav-tool-id={item.id}
            draggable={isDraggable}
            onClick={() => onSelect(item.id)}
            onDragStart={isDraggable ? event => startDrag(event, item) : undefined}
            onDragOver={event => {
              if (!dragRef.current.id && !isIncomingToolboxDrag) return;
              if (isPinned) {
                const rect = event.currentTarget.getBoundingClientRect();
                dragOver(event, index + (event.clientX >= rect.left + rect.width / 2 ? 1 : 0));
              } else {
                dragOver(event, pinnedCount);
              }
            }}
            className={clsx(
              'relative flex h-5 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md border transition-colors',
              item.isActive
                ? 'border-border bg-bg-primary text-text-primary'
                : 'border-transparent text-text-secondary hover:bg-bg-hover hover:text-text-primary',
              effectiveDraggedId === item.id && 'opacity-40',
            )}
            title={item.title}
            aria-label={item.label}
            aria-pressed={item.isActive}
          >
            {dropMarker(index)}
            {items.length === pinnedCount && index === pinnedCount - 1
              ? dropMarker(pinnedCount, 'right')
              : null}
            <ToolboxIcon
              icon={item.icon}
              className={item.icon === Bot ? 'h-4 w-4' : 'h-3.5 w-3.5'}
            />
            {item.hasUnreadDot ? (
              <span
                data-testid={item.id === 'toolbox' ? 'toolbox-unread-dot' : undefined}
                className="pointer-events-none absolute right-[2px] bottom-[2px] h-1 w-1 rounded-full bg-blue-500 ring-1 ring-bg-primary"
                aria-hidden="true"
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
