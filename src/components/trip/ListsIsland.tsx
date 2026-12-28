'use client';

import { ListsView } from '@/components/ListsView';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';

export function ListsIsland() {
  const ws = useTripWorkspace();
  const { trip } = ws;

  const groups = trip.checklists ?? [];
  const total = groups.reduce((acc, g) => acc + g.items.length, 0);
  const done = groups.reduce((acc, g) => acc + g.items.filter((i) => i.done).length, 0);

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
        onToggleChecklistItem={(groupId, itemId, done) => void ws.applyMicroChange({
          kind: 'checklist_toggle', tripId: trip.id, groupId, itemId, done,
        })}
        onSaveChecklists={checklists => ws.updateTrip(prev => ({ ...prev, checklists }))}
        onAskAssistant={(prompt) => ws.openAssistant({ text: prompt, images: [], send: true })}
      />
    </div>
  );
}
