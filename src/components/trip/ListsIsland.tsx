'use client';

import { toast } from '@heroui/react';
import { mutateChecklistAction } from '@/actions/workspace';
import { ListsView } from '@/components/ListsView';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';
import type { TripChecklistGroup } from '@/types/trip';

export function ListsIsland() {
  const ws = useTripWorkspace();
  const { trip } = ws;

  const groups = trip.checklists ?? [];
  const total = groups.reduce((acc, g) => acc + g.items.length, 0);
  const done = groups.reduce((acc, g) => acc + g.items.filter((i) => i.done).length, 0);

  const handleToggle = async (groupId: string, itemId: string, isDone: boolean) => {
    const nextChecklists = (trip.checklists ?? []).map((g) =>
      g.id === groupId
        ? { ...g, items: g.items.map((it) => (it.id === itemId ? { ...it, done: isDone } : it)) }
        : g
    );
    ws.setTripLocal({ ...trip, checklists: nextChecklists });
    await ws.applyMicroChange({
      kind: 'checklist_toggle',
      tripId: trip.id,
      groupId,
      itemId,
      done: isDone,
    });
  };

  const handleSave = async (nextGroups: TripChecklistGroup[]) => {
    ws.setTripLocal({ ...trip, checklists: nextGroups });
    const res = await mutateChecklistAction(trip.id, nextGroups);
    if (!res.ok) {
      toast.danger(res.message);
      return;
    }
    ws.setTripLocal({ ...trip, checklists: nextGroups }, res.version);
  };

  return (
    <div className="max-w-4xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-extrabold text-foreground">行前清单</h1>
        <p className="text-xs text-muted">
          已完成 {done}/{total} 项
        </p>
      </header>
      <ListsView
        trip={trip}
        currentUserId={ws.currentUser.id}
        onToggleChecklistItem={(g, i, isDone) => void handleToggle(g, i, isDone)}
        onSaveChecklists={(nextGroups) => void handleSave(nextGroups)}
        onAskAssistant={(prompt) => ws.openAssistant({ text: prompt, images: [], send: true })}
      />
    </div>
  );
}
