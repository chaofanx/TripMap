'use client';

import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, pointerWithin, closestCenter,
  useDraggable, useDroppable, useSensor, useSensors,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import { createContext, type PointerEvent, type ReactNode, useContext, useId, useState } from 'react';

type Item = { type: 'pool_place'; placeId: string } | { type: 'day_stop'; fromDayId: string; stopId: string };
type Target = { dayId: string; index: number };
const stopKey = (id: string) => `stop:${id}`;

export function PlanDrag({ children, onMove }: {
  children: ReactNode;
  onMove: (item: Item, day: string, index: number) => void;
}) {
  const [label, setLabel] = useState('');
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  return (
    <DndContext id={useId()} sensors={sensors} collisionDetection={args =>
      args.pointerCoordinates ? pointerWithin(args) : closestCenter(args)}
      onDragStart={({ active }) => setLabel(active.data.current?.label)}
      onDragCancel={() => setLabel('')}
      onDragEnd={({ active, over }) => {
        setLabel('');
        const item: Item = active.data.current?.item;
        const target: Target | undefined = over?.data.current?.target;
        if (!item || !target || active.id === over?.id) return;
        // The existing move handler expects an insertion slot before source removal.
        const source: Target | undefined = active.data.current?.target;
        const down = source?.dayId === target.dayId && source.index < target.index && over?.data.current?.item;
        onMove(item, target.dayId, target.index + (down ? 1 : 0));
      }}>
      {children}
      <DragOverlay zIndex={2000} dropAnimation={null}>
        {label && <div className="tm-glass w-max rounded-xl p-3 text-sm">{label}</div>}
      </DragOverlay>
    </DndContext>
  );
}

const Handle = createContext<ReactNode>(null);
export function DragHandle() {
  return useContext(Handle);
}

function grip(label: string, drag: Pick<ReturnType<typeof useDraggable>, 'setActivatorNodeRef' | 'attributes' | 'listeners'>) {
  return <button type="button" ref={drag.setActivatorNodeRef} {...drag.attributes} {...drag.listeners}
    aria-label={`拖动${label}`} onClick={e => e.stopPropagation()}
    className="relative touch-none cursor-grab p-1 -m-1 text-subtle hover:text-ink-secondary active:cursor-grabbing">
    <GripVertical className="size-4" />
  </button>;
}

function startMouseDrag(e: PointerEvent, listeners: ReturnType<typeof useDraggable>['listeners']) {
  if (e.pointerType !== 'mouse' || !(e.target instanceof Element)) return;
  if (e.target.closest('button:not([data-card-select]), input, textarea, select, a, [contenteditable]')) return;
  listeners?.onPointerDown?.(e);
}

export function PoolCard({ id, label, children, className, onClick }: {
  id: string; label: string; children: ReactNode; className: string; onClick: () => void;
}) {
  const drag = useDraggable({ id: `place:${id}`, data: { label, item: { type: 'pool_place', placeId: id } } });
  return <div className={`relative ${className}`} ref={drag.setNodeRef} onPointerDown={e => startMouseDrag(e, drag.listeners)}>
    <button type="button" data-card-select aria-label={`在地图上查看${label}`} onClick={onClick}
      className="absolute inset-0 cursor-pointer rounded-[inherit]" />
    <Handle.Provider value={grip(label, drag)}>{children}</Handle.Provider>
  </div>;
}

export function StopRow({ id, dayId, index, label, children }: Target & { id: string; label: string; children: ReactNode }) {
  const drag = useSortable({ id: stopKey(id), data: {
    label, target: { dayId, index }, item: { type: 'day_stop', fromDayId: dayId, stopId: id },
  } });
  return <div ref={drag.setNodeRef} onPointerDown={e => startMouseDrag(e, drag.listeners)}
    style={{ transform: CSS.Translate.toString(drag.transform), transition: drag.transition }}
    className={drag.isDragging ? 'opacity-35' : drag.isOver ? 'border-t-2 border-accent' : ''}>
    <Handle.Provider value={grip(label, drag)}>{children}</Handle.Provider>
  </div>;
}

export function DayList({ dayId, stops, children }: { dayId: string; stops: { id: string }[]; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: `end:${dayId}`, data: { target: { dayId, index: stops.length } } });
  return <SortableContext items={stops.map(stop => stopKey(stop.id))} strategy={verticalListSortingStrategy}>
    <div className="px-3 pt-3 space-y-1 min-h-[84px]">
      {stops.length > 0 && children}
      <div ref={setNodeRef} className={isOver ? 'min-h-5 rounded-lg bg-accent/10 ring-1 ring-accent/40' : 'min-h-5'}>
        {!stops.length && children}
      </div>
    </div>
  </SortableContext>;
}
