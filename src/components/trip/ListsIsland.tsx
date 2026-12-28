'use client';

import { ListsView } from '@/components/ListsView';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';

export function ListsIsland() {
  const ws = useTripWorkspace();
  const { trip } = ws;

  return (
    <ListsView
      trip={trip}
      currentUserId={ws.currentUser.id}
      onToggleChecklistItem={(groupId, itemId, done) => void ws.applyMicroChange({
        kind: 'checklist_toggle', tripId: trip.id, groupId, itemId, done,
      })}
      onSaveChecklists={checklists => ws.updateTrip(prev => ({ ...prev, checklists }))}
      onAskAssistant={(prompt) => ws.openAssistant({ text: prompt, images: [], send: true })}
    />
  );
}
