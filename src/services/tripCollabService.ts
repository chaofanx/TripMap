import type { TripPlan, TripRole } from '../types/trip';
import { api, failure } from './http';

export interface SiteMemberItem {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
}

export interface TripMemberItem {
  userId: string;
  role: 'admin' | 'member';
  username: string;
  displayName: string;
  avatarUrl: string;
  joinedAt: string;
}

export interface TripInviteItem {
  id: string;
  code: string;
  inviteUrl: string;
  label: string;
  travelerId: string | null;
  tripRole: 'admin' | 'member';
  allowSignup: boolean;
  maxUses: number | null;
  useCount: number;
  createdByName?: string;
  expiresAt: string;
  createdAt: string;
}

export interface TripCollaborationInfo {
  ok: boolean;
  myRole?: TripRole;
  canInviteNewUsers?: boolean;
  owner?: SiteMemberItem | null;
  members: TripMemberItem[];
  invites: TripInviteItem[];
  message?: string;
}

interface SiteMembersResponse {
  ok?: boolean;
  members?: SiteMemberItem[];
}

interface TripCollabResponse {
  ok?: boolean;
  myRole?: TripRole;
  canInviteNewUsers?: boolean;
  owner?: SiteMemberItem | null;
  members?: TripMemberItem[];
  invites?: TripInviteItem[];
}

interface CreateTripInviteResponse {
  ok?: boolean;
  invite?: TripInviteItem;
}

interface TripMutationResponse {
  ok?: boolean;
  trip?: TripPlan;
  version?: number;
}

interface OkResponse {
  ok?: boolean;
}

export async function fetchSiteMembers(): Promise<{
  ok: boolean;
  members: SiteMemberItem[];
  message?: string;
}> {
  const result = await api.get<SiteMembersResponse>('/api/members');
  if (result.ok && result.data.ok) {
    return {
      ok: true,
      members: Array.isArray(result.data.members) ? result.data.members : [],
    };
  }
  return { members: [], ...failure(result, '读取熟人列表失败') };
}

export async function fetchTripCollaboration(tripId: string): Promise<TripCollaborationInfo> {
  const result = await api.get<TripCollabResponse>(
    `/api/trips/${encodeURIComponent(tripId)}/collaboration`,
    { cache: 'no-store' }
  );
  const data = result.data;
  if (result.ok && data.ok) {
    return {
      ok: true,
      myRole: data.myRole,
      canInviteNewUsers: Boolean(data.canInviteNewUsers),
      owner: data.owner ?? null,
      members: Array.isArray(data.members) ? data.members : [],
      invites: Array.isArray(data.invites) ? data.invites : [],
    };
  }
  return { members: [], invites: [], ...failure(result, '读取行程协作信息失败') };
}

export async function createTripInvite(
  tripId: string,
  payload: {
    travelerId?: string;
    label?: string;
    tripRole?: 'admin' | 'member';
    expiresHours?: number;
  }
): Promise<{ ok: boolean; invite?: TripInviteItem; message?: string }> {
  const result = await api.post<CreateTripInviteResponse>(
    `/api/trips/${encodeURIComponent(tripId)}/invites`,
    payload
  );
  if (result.ok && result.data.ok && result.data.invite) {
    return { ok: true, invite: result.data.invite };
  }
  return failure(result, '生成行程邀请链接失败');
}

export async function revokeTripInvite(
  tripId: string,
  inviteId: string
): Promise<{ ok: boolean; message?: string }> {
  const result = await api.delete<OkResponse>(
    `/api/trips/${encodeURIComponent(tripId)}/invites/${encodeURIComponent(inviteId)}`
  );
  return result.ok && result.data.ok ? { ok: true } : failure(result, '撤销邀请链接失败');
}

export async function bindTripTraveler(
  tripId: string,
  payload: {
    travelerId?: string;
    userId: string;
    tripRole?: 'admin' | 'member';
  }
): Promise<{ ok: boolean; trip?: TripPlan; version?: number; message?: string }> {
  const result = await api.post<TripMutationResponse>(
    `/api/trips/${encodeURIComponent(tripId)}/bind-traveler`,
    payload
  );
  if (result.ok && result.data.ok && result.data.trip && typeof result.data.version === 'number') {
    return { ok: true, trip: result.data.trip, version: result.data.version };
  }
  return failure(result, '绑定同行人账号失败');
}

export async function unbindTripTraveler(
  tripId: string,
  travelerId: string
): Promise<{ ok: boolean; trip?: TripPlan; version?: number; message?: string }> {
  const result = await api.post<TripMutationResponse>(
    `/api/trips/${encodeURIComponent(tripId)}/unbind-traveler`,
    { travelerId }
  );
  if (result.ok && result.data.ok && result.data.trip && typeof result.data.version === 'number') {
    return { ok: true, trip: result.data.trip, version: result.data.version };
  }
  return failure(result, '解绑同行人账号失败');
}

export async function updateTripMemberRole(
  tripId: string,
  userId: string,
  role: 'admin' | 'member'
): Promise<{ ok: boolean; message?: string }> {
  const result = await api.patch<OkResponse>(
    `/api/trips/${encodeURIComponent(tripId)}/members/${encodeURIComponent(userId)}`,
    { role }
  );
  return result.ok && result.data.ok ? { ok: true } : failure(result, '更新成员权限失败');
}

export async function leaveSharedTrip(
  tripId: string
): Promise<{ ok: boolean; message?: string }> {
  const result = await api.post<OkResponse>(
    `/api/trips/${encodeURIComponent(tripId)}/leave`,
    {}
  );
  return result.ok && result.data.ok ? { ok: true } : failure(result, '退出行程失败');
}
