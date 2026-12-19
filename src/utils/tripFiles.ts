import type { TripPlan } from '../types/trip';

// Keep Zod and the full trip schema off the initial loading path.
export async function readTripFile(file: File, existingIds?: Set<string>): Promise<TripPlan[]> {
  const [{ parseImportedTripsJson }, text] = await Promise.all([
    import('./tripImport.ts'),
    file.text(),
  ]);
  return parseImportedTripsJson(text, existingIds);
}

export function downloadTripJson(trip: TripPlan): void {
  const safeName = (trip.name || '行程').replace(/[\\/:*?"<>|]/g, '_');
  const blob = new Blob([JSON.stringify(trip, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}_tripmap.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadAllTripsJson(
  trips: TripPlan[],
  activeTripId: string
): void {
  const blob = new Blob(
    [JSON.stringify({ trips, activeTripId }, null, 2)],
    { type: 'application/json' }
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const dateTag = new Date().toISOString().slice(0, 10);
  a.download = `tripmap_全部行程备份_${dateTag}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
