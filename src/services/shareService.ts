import type { TripPlan } from '../types/trip';
import { api, failure } from './http';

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

interface TripShareResponse {
  ok?: boolean;
  canManage?: boolean;
  share?: TripShareMeta | null;
  message?: string;
}

interface PublicShareResponse {
  ok?: boolean;
  share?: PublicShareMeta;
  trip?: TripPlan;
  message?: string;
}

interface CloneShareResponse {
  ok?: boolean;
  tripId?: string;
  trip?: TripPlan;
  message?: string;
}

export async function fetchTripShare(tripId: string): Promise<{
  ok: boolean;
  canManage: boolean;
  share: TripShareMeta | null;
  message?: string;
}> {
  const result = await api.get<TripShareResponse>(
    `/api/trips/${encodeURIComponent(tripId)}/share`,
    { cache: 'no-store' }
  );
  if (result.ok && result.data.ok) {
    return {
      ok: true,
      canManage: Boolean(result.data.canManage),
      share: result.data.share ?? null,
    };
  }
  return {
    canManage: false,
    share: null,
    ...failure(result, '读取公开分享状态失败'),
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
  const result = await api.post<TripShareResponse>(
    `/api/trips/${encodeURIComponent(tripId)}/share`,
    payload
  );
  if (result.ok && result.data.ok && result.data.share) {
    return { ok: true, share: result.data.share };
  }
  return failure(result, '更新公开分享失败');
}

export async function deleteTripShare(
  tripId: string
): Promise<{ ok: boolean; message?: string }> {
  const result = await api.delete<{ ok?: boolean; message?: string }>(
    `/api/trips/${encodeURIComponent(tripId)}/share`
  );
  if (result.ok && result.data.ok) return { ok: true };
  return failure(result, '关闭公开分享失败');
}

export async function fetchPublicShare(token: string): Promise<{
  ok: boolean;
  notFound?: boolean;
  share?: PublicShareMeta;
  trip?: TripPlan;
  message?: string;
}> {
  const result = await api.get<PublicShareResponse>(
    `/api/public/shares/${encodeURIComponent(token)}`,
    { cache: 'no-store' }
  );
  if (result.ok && result.data.ok && result.data.trip && result.data.share) {
    return {
      ok: true,
      share: result.data.share,
      trip: result.data.trip,
    };
  }
  return {
    ...failure(result, '分享链接不存在或已关闭'),
    notFound: result.status === 404,
  };
}

export async function clonePublicShare(token: string): Promise<{
  ok: boolean;
  tripId?: string;
  trip?: TripPlan;
  message?: string;
}> {
  const result = await api.post<CloneShareResponse>(
    `/api/shares/${encodeURIComponent(token)}/clone`,
    {}
  );
  if (result.ok && result.data.ok && result.data.tripId) {
    return {
      ok: true,
      tripId: result.data.tripId,
      trip: result.data.trip,
    };
  }
  return failure(result, '复制为我的行程失败');
}
