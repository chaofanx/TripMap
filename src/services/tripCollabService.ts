import {
  bindTravelerAction,
  createTripInviteAction,
  getTripCollaborationAction,
  listWorkspaceMembersAction,
  removeTripMemberAction,
  revokeTripInviteAction,
  unbindTravelerAction,
  updateTripMemberRoleAction,
} from '@/actions/collaboration';
import { leaveTripAction } from '@/actions/trips';
import type { TripRole } from '../types/trip';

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

export async function fetchSiteMembers(): Promise<{
  ok: boolean;
  members: SiteMemberItem[];
  message?: string;
}> {
  const result = await listWorkspaceMembersAction();
  if (!result.ok) return { ok: false, members: [], message: result.message };
  return {
    ok: true,
    members: result.users.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
    })),
  };
}

export async function fetchTripCollaboration(tripId: string): Promise<TripCollaborationInfo> {
  const result = await getTripCollaborationAction(tripId);
  if (!result.ok) {
    return { ok: false, members: [], invites: [], message: result.message };
  }
  return {
    ok: true,
    myRole: result.role,
    canInviteNewUsers: result.role === 'owner' || result.role === 'admin',
    owner: result.owner,
    members: result.members.map((m) => ({
      userId: m.userId,
      role: m.role,
      username: m.user.username,
      displayName: m.user.displayName,
      avatarUrl: m.user.avatarUrl,
      joinedAt: m.joinedAt,
    })),
    invites: result.invites
      .filter((inv) => inv.status === 'active')
      .map((inv) => ({
        id: inv.id,
        code: inv.code,
        inviteUrl: inv.inviteUrl,
        label: inv.label,
        travelerId: inv.travelerId,
        tripRole: inv.tripRole,
        allowSignup: inv.allowSignup,
        maxUses: 1,
        useCount: 0,
        expiresAt: inv.expiresAt,
        createdAt: inv.createdAt,
      })),
  };
}

export async function createTripInvite(
  tripId: string,
  payload: { travelerId?: string; label?: string; tripRole?: 'admin' | 'member'; expiresHours?: number }
): Promise<{ ok: boolean; invite?: TripInviteItem; message?: string }> {
  const result = await createTripInviteAction(tripId, payload);
  if (!result.ok) return { ok: false, message: result.message };
  const inv = result.invite;
  return {
    ok: true,
    invite: {
      id: inv.id,
      code: inv.code,
      inviteUrl: inv.inviteUrl,
      label: inv.label,
      travelerId: inv.travelerId,
      tripRole: inv.tripRole,
      allowSignup: inv.allowSignup,
      maxUses: 1,
      useCount: 0,
      expiresAt: inv.expiresAt,
      createdAt: inv.createdAt,
    },
  };
}

export async function revokeTripInvite(tripId: string, inviteId: string): Promise<{ ok: boolean; message?: string }> {
  const result = await revokeTripInviteAction(tripId, inviteId);
  return result.ok ? { ok: true } : { ok: false, message: result.message };
}

export async function bindTripTraveler(
  tripId: string,
  payload: { travelerId?: string; userId: string; tripRole?: 'admin' | 'member' }
): Promise<{ ok: boolean; trip?: import('../types/trip').TripPlan; version?: number; message?: string }> {
  const result = await bindTravelerAction(tripId, payload);
  return result.ok
    ? { ok: true, trip: result.trip, version: result.version }
    : { ok: false, message: result.message };
}

export async function unbindTripTraveler(
  tripId: string,
  travelerId: string
): Promise<{ ok: boolean; trip?: import('../types/trip').TripPlan; version?: number; message?: string }> {
  const result = await unbindTravelerAction(tripId, travelerId);
  return result.ok
    ? { ok: true, trip: result.trip, version: result.version }
    : { ok: false, message: result.message };
}

export async function updateTripMemberRole(
  tripId: string,
  userId: string,
  role: 'admin' | 'member'
): Promise<{ ok: boolean; message?: string }> {
  const result = await updateTripMemberRoleAction(tripId, userId, role);
  return result.ok ? { ok: true } : { ok: false, message: result.message };
}

export async function removeTripMember(
  tripId: string,
  userId: string
): Promise<{ ok: boolean; message?: string }> {
  const result = await removeTripMemberAction(tripId, userId);
  return result.ok ? { ok: true } : { ok: false, message: result.message };
}

export async function leaveSharedTrip(tripId: string): Promise<{ ok: boolean; message?: string }> {
  const result = await leaveTripAction(tripId);
  return result.ok ? { ok: true } : { ok: false, message: result.message };
}
