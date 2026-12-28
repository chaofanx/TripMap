'use client';

import { toast } from '@heroui/react';
import { useRouter } from 'next/navigation';
import { mutateChecklistAction } from '@/actions/workspace';
import { ListsView } from '@/components/ListsView';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';
import type { TripChecklistGroup } from '@/types/trip';

export function ListsIsland() {
  const ws = useTripWorkspace();
  const router = useRouter();
  const { trip } = ws;

  const handleToggle = async (groupId: string, itemId: string, done: boolean) => {
    // Optimistic local toggle
    const nextChecklists = (trip.checklists ?? []).map((g) =>
      g.id === groupId
        ? { ...g, items: g.items.map((it) => (it.id === itemId ? { ...it, done } : it)) }
        : g
    );
    ws.setTripLocal({ ...trip, checklists: nextChecklists });
    const ok = await ws.applyMicroChange({
      kind: 'checklist_toggle',
      tripId: trip.id,
      groupId,
      itemId,
      done,
    });
    if (ok) router.refresh();
  };

  const handleSave = async (groups: TripChecklistGroup[]) => {
    ws.setTripLocal({ ...trip, checklists: groups });
    const res = await mutateChecklistAction(trip.id, groups);
    if (!res.ok) {
      toast.danger(res.message);
      return;
    }
    ws.setTripLocal({ ...trip, checklists: groups }, res.version);
    router.refresh();
  };

  return (
    <ListsView
      trip={trip}
      currentUserId={ws.currentUser.id}
      onToggleChecklistItem={(g, i, done) => void handleToggle(g, i, done)}
      onSaveChecklists={(groups) => void handleSave(groups)}
      onAskAssistant={(prompt) => ws.openAssistant({ text: prompt, images: [], send: true })}
    />
  );
}
