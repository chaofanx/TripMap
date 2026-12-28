import {
  clonePublicShareAction,
  deleteTripShareAction,
  getTripShareAction,
  upsertTripShareAction,
} from '@/actions/shares';
import type { TripPlan } from '../types/trip';

export interface TripShareMeta {
  token: string;
  shareUrl: string;
  showDate: boolean;
  includeImages: boolean;
  updatedAt: string;
}

export interface PublicShareMeta {
  token: string;
  showDate: boolean;
  includeImages: boolean;
  updatedAt: string;
}

export async function fetchTripShare(tripId: string): Promise<{
  ok: boolean;
  canManage: boolean;
  share: TripShareMeta | null;
  message?: string;
}> {
  const result = await getTripShareAction(tripId);
  if (result.ok) {
    return {
      ok: true,
      canManage: true,
      share: result.share,
    };
  }
  return {
    ok: false,
    canManage: false,
    share: null,
    message: result.message,
  };
}

export async function saveTripShare(
  tripId: string,
  payload: {
    showDate?: boolean;
    includeImages?: boolean;
    regenerate?: boolean;
  }
): Promise<{
  ok: boolean;
  share?: TripShareMeta;
  message?: string;
}> {
  const result = await upsertTripShareAction(tripId, payload);
  if (result.ok) return { ok: true, share: result.share };
  return { ok: false, message: result.message };
}

export async function deleteTripShare(
  tripId: string
): Promise<{ ok: boolean; message?: string }> {
  const result = await deleteTripShareAction(tripId);
  if (result.ok) return { ok: true };
  return { ok: false, message: result.message };
}

export async function clonePublicShare(token: string): Promise<{
  ok: boolean;
  tripId?: string;
  trip?: TripPlan;
  message?: string;
}> {
  const result = await clonePublicShareAction(token);
  if (result.ok) return { ok: true, tripId: result.tripId };
  return { ok: false, message: result.message };
}
