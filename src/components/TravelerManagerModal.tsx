import { Button, Input } from '@heroui/react';
import { Modal } from '@/components/ui/Modal';
import { Option, TripSelect } from '@/components/ui/Select';
import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  Link2,
  Loader2,
  LogOut,
  Plus,
  Shield,
  Trash2,
  Unlink,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { TripPlan, TripRole, TripTraveler } from '@/types/trip';
import {
  createDefaultTravelers,
  pickTravelerColor,
  TRAVELER_PALETTE,
} from '@/utils/expenseSplit';
import {
  bindTripTraveler,
  createTripInvite,
  fetchSiteMembers,
  fetchTripCollaboration,
  revokeTripInvite,
  unbindTripTraveler,
  updateTripMemberRole,
  type SiteMemberItem,
  type TripInviteItem,
  type TripMemberItem,
} from '@/services/tripCollabService';

export interface TravelerManagerModalProps {
  isOpen: boolean;
  trip: TripPlan;
  tripRole?: TripRole;
  currentUser?: { id: string; displayName: string; role?: 'admin' | 'member' } | null;
  onClose: () => void;
  onSave: (travelers: TripTraveler[], travelersCount: number) => void;
  onFlushTravelers: (travelers: TripTraveler[], travelersCount: number) => Promise<boolean>;
  onRemoteTripUpdated: (trip: TripPlan, version: number) => void;
  onLeaveTrip?: () => Promise<void>;
}

function formatExpiry(iso: string): string {
  try {
    return new Date(iso).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const TravelerManagerModal: React.FC<TravelerManagerModalProps> = ({
  isOpen,
  trip,
  tripRole = 'owner',
  currentUser,
  onClose,
  onSave,
  onFlushTravelers,
  onRemoteTripUpdated,
  onLeaveTrip,
}) => {
  const [draft, setDraft] = useState<TripTraveler[]>([]);
  const [newName, setNewName] = useState('');
  const [newNote, setNewNote] = useState('');
  const [newColor, setNewColor] = useState(TRAVELER_PALETTE[0]);
  const [colorPickerId, setColorPickerId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  // Collaboration state
  const [collabLoading, setCollabLoading] = useState(false);
  const [collabBusy, setCollabBusy] = useState<string | null>(null);
  const [effectiveRole, setEffectiveRole] = useState<TripRole>(tripRole);
  const [canInviteNewUsers, setCanInviteNewUsers] = useState(currentUser?.role === 'admin');
  const [ownerInfo, setOwnerInfo] = useState<SiteMemberItem | null>(null);
  const [members, setMembers] = useState<TripMemberItem[]>([]);
  const [invites, setInvites] = useState<TripInviteItem[]>([]);
  const [siteMembers, setSiteMembers] = useState<SiteMemberItem[]>([]);
  const [bindingTravelerId, setBindingTravelerId] = useState<string | null>(null);
  const [selectedBindUserId, setSelectedBindUserId] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);

  const isTripAdmin = effectiveRole === 'owner' || effectiveRole === 'admin';

  const loadCollab = useCallback(async () => {
    setCollabLoading(true);
    const [collabRes, membersRes] = await Promise.all([
      fetchTripCollaboration(trip.id),
      fetchSiteMembers(),
    ]);
    setCollabLoading(false);
    if (collabRes.ok) {
      if (collabRes.myRole) setEffectiveRole(collabRes.myRole);
      setCanInviteNewUsers(Boolean(collabRes.canInviteNewUsers));
      setOwnerInfo(collabRes.owner ?? null);
      setMembers(collabRes.members);
      setInvites(collabRes.invites);
    } else if (collabRes.message) {
      setErrorMsg(collabRes.message);
    }
    if (membersRes.ok) {
      setSiteMembers(membersRes.members);
    }
  }, [trip.id]);

  useEffect(() => {
    if (!isOpen) return;
    const initial = trip.travelers ? trip.travelers.map((t) => ({ ...t })) : [];
    setDraft(initial);
    setNewName('');
    setNewNote('');
    setNewColor(pickTravelerColor(initial.length));
    setColorPickerId(null);
    setErrorMsg('');
    setNoticeMsg('');
    setBindingTravelerId(null);
    setSelectedBindUserId('');
    setConfirmLeave(false);
    setEffectiveRole(tripRole);
  }, [isOpen, trip.travelers, tripRole]);

  useEffect(() => {
    if (!isOpen) return;
    setOwnerInfo(null);
    setMembers([]);
    setInvites([]);
    void loadCollab();
  }, [isOpen, loadCollab]);

  const userLookup = useMemo(() => {
    const map = new Map<string, SiteMemberItem>();
    for (const u of siteMembers) map.set(u.id, u);
    if (ownerInfo) map.set(ownerInfo.id, ownerInfo);
    for (const m of members) {
      map.set(m.userId, {
        id: m.userId,
        username: m.username,
        displayName: m.displayName,
        avatarUrl: m.avatarUrl,
      });
    }
    return map;
  }, [siteMembers, ownerInfo, members]);

  const memberRoleMap = useMemo(() => {
    const map = new Map<string, TripRole>();
    if (effectiveRole === 'owner' && currentUser?.id) {
      map.set(currentUser.id, 'owner');
    }
    if (ownerInfo) map.set(ownerInfo.id, 'owner');
    for (const m of members) map.set(m.userId, m.role);
    return map;
  }, [effectiveRole, currentUser?.id, ownerInfo, members]);

  const boundUserIds = useMemo(
    () => new Set(draft.map((t) => t.userId).filter((id): id is string => Boolean(id))),
    [draft]
  );

  const availableSiteMembers = useMemo(
    () => siteMembers.filter((u) => !boundUserIds.has(u.id)),
    [siteMembers, boundUserIds]
  );

  const generalInvites = useMemo(
    () => invites.filter((inv) => !inv.travelerId),
    [invites]
  );

  const inviteByTravelerId = useMemo(() => {
    const map = new Map<string, TripInviteItem>();
    for (const inv of invites) {
      if (inv.travelerId && !map.has(inv.travelerId)) {
        map.set(inv.travelerId, inv);
      }
    }
    return map;
  }, [invites]);

  if (!isOpen) return null;

  const expenseCountByTraveler = new Map<string, number>();
  for (const exp of trip.expenses || []) {
    if (exp.paidBy) {
      expenseCountByTraveler.set(
        exp.paidBy,
        (expenseCountByTraveler.get(exp.paidBy) || 0) + 1
      );
    }
    for (const sp of exp.splits || []) {
      if (sp.travelerId && sp.travelerId !== exp.paidBy) {
        expenseCountByTraveler.set(
          sp.travelerId,
          (expenseCountByTraveler.get(sp.travelerId) || 0) + 1
        );
      }
    }
  }

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
    } catch {
      setErrorMsg('复制失败，请手动复制链接');
    }
  };

  const ensurePersisted = async (): Promise<boolean> => {
    const cleaned: TripTraveler[] = [];
    for (const t of draft) {
      const name = t.name.trim();
      if (!name) {
        setErrorMsg('请先为每位同行人填写昵称，或移除空行后再操作');
        return false;
      }
      cleaned.push({
        ...t,
        name: name.slice(0, 100),
        note: t.note?.trim().slice(0, 200) || undefined,
      });
    }
    const ok = await onFlushTravelers(
      cleaned,
      cleaned.length > 0 ? cleaned.length : Math.max(1, trip.travelersCount)
    );
    if (!ok) {
      setErrorMsg('行程尚未同步成功，请先解决保存冲突后重试');
    }
    return ok;
  };

  const handleAdd = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    if (draft.length >= 100) {
      setErrorMsg('最多支持添加 100 位同行人');
      return;
    }
    const next: TripTraveler = {
      id: `trv_${crypto.randomUUID()}`,
      name: trimmed.slice(0, 100),
      color: newColor,
      note: newNote.trim().slice(0, 200) || undefined,
    };
    const nextList = [...draft, next];
    setDraft(nextList);
    setNewName('');
    setNewNote('');
    setNewColor(pickTravelerColor(nextList.length));
    setErrorMsg('');
  };

  const handleAddCurrentUser = () => {
    if (!currentUser) return;
    if (draft.some((t) => t.userId === currentUser.id)) return;
    const nextList: TripTraveler[] = [
      ...draft,
      {
        id: `trv_${crypto.randomUUID()}`,
        name: currentUser.displayName.slice(0, 100),
        color: pickTravelerColor(draft.length),
        userId: currentUser.id,
      },
    ];
    setDraft(nextList);
    setNewColor(pickTravelerColor(nextList.length));
  };

  const handleQuickInit = () => {
    const initialized = createDefaultTravelers(trip.travelersCount, currentUser);
    setDraft(initialized);
    setNewColor(pickTravelerColor(initialized.length));
  };

  const handleUpdate = (id: string, patch: Partial<TripTraveler>) => {
    setDraft((prev) =>
      prev.map((t) => (t.id === id ? { ...t, ...patch } : t))
    );
    if (errorMsg) setErrorMsg('');
  };

  const handleRemove = (id: string) => {
    const target = draft.find((t) => t.id === id);
    if (target?.userId) {
      setErrorMsg('该同行人已绑定账号，请先点击「解绑」后再移除');
      return;
    }
    setDraft((prev) => prev.filter((t) => t.id !== id));
    if (colorPickerId === id) setColorPickerId(null);
  };

  const handleCreateGeneralInvite = async () => {
    setCollabBusy('general-invite');
    setErrorMsg('');
    setNoticeMsg('');
    const saved = await ensurePersisted();
    if (!saved) {
      setCollabBusy(null);
      return;
    }
    const res = await createTripInvite(trip.id, {
      label: trip.name.slice(0, 60),
      tripRole: 'member',
      expiresHours: 24 * 7,
    });
    setCollabBusy(null);
    if (res.ok && res.invite) {
      const created = res.invite;
      setInvites((prev) => [created, ...prev]);
      void copyText(created.inviteUrl, `inv_${created.id}`);
      setNoticeMsg('已生成行程通用邀请链接（多人可用）并复制到剪贴板');
    } else {
      setErrorMsg(res.message || '生成行程邀请链接失败');
    }
  };

  const handleCreateTravelerInvite = async (member: TripTraveler) => {
    setCollabBusy(`invite_${member.id}`);
    setErrorMsg('');
    setNoticeMsg('');
    const saved = await ensurePersisted();
    if (!saved) {
      setCollabBusy(null);
      return;
    }
    const res = await createTripInvite(trip.id, {
      travelerId: member.id,
      label: member.name.slice(0, 60),
      tripRole: 'member',
      expiresHours: 24 * 7,
    });
    setCollabBusy(null);
    if (res.ok && res.invite) {
      const created = res.invite;
      setInvites((prev) => [
        created,
        ...prev.filter((inv) => inv.travelerId !== member.id),
      ]);
      void copyText(created.inviteUrl, `inv_${created.id}`);
      setNoticeMsg(`已为「${member.name}」生成一次性认领链接并复制到剪贴板`);
    } else {
      setErrorMsg(res.message || '生成认领链接失败');
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    setCollabBusy(`revoke_${inviteId}`);
    setErrorMsg('');
    const res = await revokeTripInvite(trip.id, inviteId);
    setCollabBusy(null);
    if (res.ok) {
      setInvites((prev) => prev.filter((inv) => inv.id !== inviteId));
      setNoticeMsg('已撤销该邀请链接');
    } else {
      setErrorMsg(res.message || '撤销失败');
    }
  };

  const handleBindTraveler = async (travelerId: string | undefined, userId: string) => {
    if (!userId) return;
    setCollabBusy(`bind_${travelerId || userId}`);
    setErrorMsg('');
    setNoticeMsg('');
    const saved = await ensurePersisted();
    if (!saved) {
      setCollabBusy(null);
      return;
    }
    const res = await bindTripTraveler(trip.id, {
      ...(travelerId ? { travelerId } : {}),
      userId,
      tripRole: 'member',
    });
    setCollabBusy(null);
    if (res.ok && res.trip && typeof res.version === 'number') {
      onRemoteTripUpdated(res.trip, res.version);
      setDraft(res.trip.travelers ? res.trip.travelers.map((t) => ({ ...t })) : []);
      setBindingTravelerId(null);
      setSelectedBindUserId('');
      setNoticeMsg('已绑定熟人账号，对方进入 TripMap 即可查看并协作此行程');
      void loadCollab();
    } else {
      setErrorMsg(res.message || '绑定失败');
    }
  };

  const handleUnbindTraveler = async (member: TripTraveler) => {
    setCollabBusy(`unbind_${member.id}`);
    setErrorMsg('');
    setNoticeMsg('');
    const saved = await ensurePersisted();
    if (!saved) {
      setCollabBusy(null);
      return;
    }
    const res = await unbindTripTraveler(trip.id, member.id);
    setCollabBusy(null);
    if (res.ok && res.trip && typeof res.version === 'number') {
      onRemoteTripUpdated(res.trip, res.version);
      setDraft(res.trip.travelers ? res.trip.travelers.map((t) => ({ ...t })) : []);
      setNoticeMsg(`已解绑「${member.name}」的账号，原有账单与清单记录已保留`);
      void loadCollab();
    } else {
      setErrorMsg(res.message || '解绑失败');
    }
  };

  const handleToggleMemberRole = async (userId: string, nextRole: 'admin' | 'member') => {
    setCollabBusy(`role_${userId}`);
    setErrorMsg('');
    const res = await updateTripMemberRole(trip.id, userId, nextRole);
    setCollabBusy(null);
    if (res.ok) {
      setMembers((prev) =>
        prev.map((m) => (m.userId === userId ? { ...m, role: nextRole } : m))
      );
      setNoticeMsg(nextRole === 'admin' ? '已设为行程管理员' : '已调整为协作成员');
    } else {
      setErrorMsg(res.message || '调整角色失败');
    }
  };

  const handleCommit = () => {
    const cleaned: TripTraveler[] = [];
    for (const t of draft) {
      const name = t.name.trim();
      if (!name) {
        setErrorMsg('请为每位同行人填写昵称，或先移除空行');
        return;
      }
      cleaned.push({
        ...t,
        name: name.slice(0, 100),
        note: t.note?.trim().slice(0, 200) || undefined,
      });
    }
    onSave(
      cleaned,
      cleaned.length > 0 ? cleaned.length : Math.max(1, trip.travelersCount)
    );
    onClose();
  };

  return (
    <Modal
      title="同行人与协作"
      onDismiss={onClose}
      closeOnBackdrop
      className="w-full max-w-2xl rounded-3xl overflow-hidden flex flex-col max-h-[90dvh]"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-4 bg-white/35 border-b border-slate-900/[0.08] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-xl bg-accent/12 text-accent flex items-center justify-center shrink-0">
            <Users className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-bold text-slate-900 leading-tight">
                同行人与协作
              </h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent/12 text-accent-soft-foreground">
                {effectiveRole === 'owner'
                  ? '行程创建者'
                  : effectiveRole === 'admin'
                  ? '行程管理员'
                  : '协作成员'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              管理同行人昵称、绑定熟人账号或生成邀请链接，同步用于协作规划与智能分账
            </p>
          </div>
        </div>
        <Button variant="ghost" isIconOnly size="sm"
          type="button"
          onPress={onClose}
          aria-label="关闭同行人与协作"
          className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-white/60 min-w-0"
        >
          <X className="w-4 h-4" />
        </Button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
        {noticeMsg && (
          <div className="rounded-2xl bg-emerald-50/90 border border-emerald-200 px-3.5 py-2 text-xs font-medium text-emerald-900 flex items-center justify-between gap-2">
            <span>{noticeMsg}</span>
            <Button variant="ghost" isIconOnly size="sm" type="button" onPress={() => setNoticeMsg('')} className="min-w-0 p-0.5 text-emerald-700">
              <X className="w-3.5 h-3.5" />
            </Button>
          </div>
        )}

        {errorMsg && (
          <p role="alert" className="rounded-2xl bg-rose-50/90 border border-rose-200 px-3.5 py-2 text-xs font-medium text-rose-700">
            {errorMsg}
          </p>
        )}

        {/* Section 1: General Trip Invite (Trip Admin Only) */}
        {isTripAdmin && (
          <section className="rounded-2xl border border-accent/20 bg-accent/[0.05] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-accent" />
                  邀请熟人加入本行程
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {canInviteNewUsers
                    ? '多人可用链接：发到群里，新老熟人点开同意后均会自动加入为本行程同行人。'
                    : '多人可用链接：仅限站内已注册熟人登录后一键加入为本行程同行人。'}
                </p>
              </div>
              <Button
                variant="primary"
                size="sm"
                type="button"
                isDisabled={collabBusy === 'general-invite' || collabLoading}
                onPress={() => void handleCreateGeneralInvite()}
                className="text-xs gap-1 shrink-0"
              >
                {collabBusy === 'general-invite' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UserPlus className="w-3.5 h-3.5" />
                )}
                生成行程邀请链接
              </Button>
            </div>

            {generalInvites.length > 0 && (
              <div className="space-y-1.5">
                {generalInvites.map((inv) => (
                  <div
                    key={inv.id}
                    className="rounded-xl bg-white/75 border border-white/90 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-slate-800">
                          行程通用邀请
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-accent/12 text-accent-soft-foreground text-[10px] font-medium">
                          多人可用 · 已加入 {inv.useCount} 次
                        </span>
                        {!inv.allowSignup && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]">
                            仅限已有账号
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        到期：{formatExpiry(inv.expiresAt)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button variant="secondary" size="sm" type="button"
                        onPress={() => void copyText(inv.inviteUrl, `inv_${inv.id}`)}
                        className="text-[11px] gap-1"
                      >
                        {copiedKey === `inv_${inv.id}` ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedKey === `inv_${inv.id}` ? '已复制' : '复制链接'}
                      </Button>
                      <Button variant="secondary" size="sm" type="button"
                        onPress={() =>
                          void copyText(
                            `邀请你加入 TripMap 行程《${trip.name}》，点开即可一起规划和分账：${inv.inviteUrl}`,
                            `msg_${inv.id}`
                          )
                        }
                        className="text-[11px]"
                      >
                        {copiedKey === `msg_${inv.id}` ? '已复制文案' : '微信文案'}
                      </Button>
                      <Button variant="danger-soft" size="sm" type="button"
                        isDisabled={collabBusy === `revoke_${inv.id}`}
                        onPress={() => void handleRevokeInvite(inv.id)}
                        className="text-[11px] px-2 min-w-0"
                      >
                        撤销
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Section 2: Travelers List */}
        {draft.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300/80 bg-white/40 p-6 text-center space-y-3">
            <p className="text-xs text-slate-600">
              当前行程尚未配置具名同行人（默认按 {trip.travelersCount} 人计算人均）。
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button variant="primary" size="sm"
                type="button"
                onPress={handleQuickInit}
                className="text-xs gap-1.5"
              >
                <UserPlus className="w-3.5 h-3.5" />
                一键初始化 {Math.min(20, Math.max(1, trip.travelersCount))} 位同行人
              </Button>
              {currentUser && (
                <Button variant="secondary" size="sm"
                  type="button"
                  onPress={handleAddCurrentUser}
                  className="text-xs gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  先添加我 ({currentUser.displayName})
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {draft.map((member) => {
              const linkedCount = expenseCountByTraveler.get(member.id) || 0;
              const pickingColor = colorPickerId === member.id;
              const boundAccount = member.userId ? userLookup.get(member.userId) : undefined;
              const boundRole = member.userId ? memberRoleMap.get(member.userId) : undefined;
              const isOwnerTraveler = boundRole === 'owner';
              const isSelfTraveler = Boolean(member.userId && member.userId === currentUser?.id);
              const pendingInvite = inviteByTravelerId.get(member.id);
              const isSelectingBind = bindingTravelerId === member.id;

              return (
                <div
                  key={member.id}
                  className={`rounded-2xl border p-3 space-y-2 ${
                    isSelfTraveler
                      ? 'border-accent/35 bg-accent/[0.06]'
                      : 'border-white/75 bg-white/55'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Button variant="ghost" size="sm"
                      type="button"
                      onPress={() =>
                        setColorPickerId(pickingColor ? null : member.id)
                      }
                      aria-label="点击更换头像色标"
                      className="w-8 h-8 text-xs font-bold text-white shrink-0 flex items-center justify-center hover:scale-105 min-w-0"
                      style={{ backgroundColor: member.color }}
                    >
                      {Array.from(member.name.trim())[0] || '?'}
                    </Button>

                    <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Input
                        type="text"
                        maxLength={100}
                        value={member.name}
                        onChange={(e) =>
                          handleUpdate(member.id, { name: e.target.value })
                        }
                        placeholder="输入昵称（必填）"
                        aria-label="同行人昵称"
                        className="w-full px-3 text-xs font-semibold"
                      />
                      <Input
                        type="text"
                        maxLength={200}
                        value={member.note || ''}
                        onChange={(e) =>
                          handleUpdate(member.id, { note: e.target.value })
                        }
                        placeholder="备注（如：开车 / 管账 / 不吃辣）"
                        aria-label="同行人备注"
                        className="w-full px-3 text-xs"
                      />
                    </div>

                    <Button variant="danger-soft" isIconOnly size="sm"
                      type="button"
                      isDisabled={Boolean(member.userId)}
                      onPress={() => handleRemove(member.id)}
                      aria-label={
                        member.userId
                          ? `${member.name}已绑定账号，请先解绑再移除`
                          : `移除${member.name || '同行人'}`
                      }
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 shrink-0 min-w-0 disabled:opacity-35"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>

                  {pickingColor && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 pl-10">
                      {TRAVELER_PALETTE.map((hex) => {
                        const active = member.color === hex;
                        return (
                          <Button variant="ghost" size="sm"
                            key={hex}
                            type="button"
                            onPress={() => {
                              handleUpdate(member.id, { color: hex });
                              setColorPickerId(null);
                            }}
                            aria-label={`选择色标 ${hex}`}
                            className={`w-6 h-6 rounded-full cursor-pointer flex items-center justify-center transition ${
                              active
                                ? 'ring-2 ring-slate-900 ring-offset-1 scale-110'
                                : 'hover:scale-105'
                            }`}
                            style={{ backgroundColor: hex }}
                          >
                            {active && <Check className="w-3 h-3 text-white" />}
                          </Button>
                        );
                      })}
                    </div>
                  )}

                  {/* Account Binding & Invite Controls */}
                  <div className="pl-10 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5 text-slate-500">
                      {member.userId ? (
                        <>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-800 font-semibold">
                            {isOwnerTraveler && <Crown className="w-3 h-3 text-amber-600" />}
                            {boundRole === 'admin' && <Shield className="w-3 h-3 text-accent" />}
                            @{boundAccount?.username || '已绑定账号'}
                            {isSelfTraveler ? '（我）' : ''}
                          </span>
                          {boundRole === 'owner' && (
                            <span className="text-[10px] text-amber-700 font-medium">创建者</span>
                          )}
                          {boundRole === 'admin' && (
                            <span className="text-[10px] text-accent-soft-foreground font-medium">行程管理员</span>
                          )}
                        </>
                      ) : pendingInvite ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-800 font-medium">
                          待认领 · 有效期至 {formatExpiry(pendingInvite.expiresAt)}
                        </span>
                      ) : (
                        <span className="text-slate-400">未绑定账号（虚拟同行人）</span>
                      )}
                      {linkedCount > 0 && (
                        <span className="text-[10px] text-slate-400">
                          · 已参与 {linkedCount} 笔账单
                        </span>
                      )}
                    </div>

                    {isTripAdmin && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {member.userId ? (
                          !collabLoading && ownerInfo && !isOwnerTraveler && (
                            <>
                              {(boundRole === 'member' || boundRole === 'admin') && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  type="button"
                                  isDisabled={collabBusy === `role_${member.userId}`}
                                  onPress={() => {
                                    if (!member.userId) return;
                                    void handleToggleMemberRole(
                                      member.userId,
                                      boundRole === 'admin' ? 'member' : 'admin'
                                    );
                                  }}
                                  className="text-[11px] h-6 px-2"
                                >
                                  {boundRole === 'admin' ? '降为成员' : '设为管理员'}
                                </Button>
                              )}
                              <Button
                                variant="danger-soft"
                                size="sm"
                                type="button"
                                isDisabled={collabBusy === `unbind_${member.id}`}
                                onPress={() => void handleUnbindTraveler(member)}
                                className="text-[11px] h-6 px-2 gap-1"
                              >
                                <Unlink className="w-3 h-3" />
                                解绑
                              </Button>
                            </>
                          )
                        ) : (
                          <>
                            {availableSiteMembers.length > 0 && (
                              <Button
                                variant="secondary"
                                size="sm"
                                type="button"
                                onPress={() => {
                                  if (isSelectingBind) {
                                    setBindingTravelerId(null);
                                  } else {
                                    setBindingTravelerId(member.id);
                                    setSelectedBindUserId(availableSiteMembers[0]?.id || '');
                                  }
                                }}
                                className="text-[11px] h-6 px-2 gap-1"
                              >
                                <UserPlus className="w-3 h-3" />
                                绑定熟人
                              </Button>
                            )}
                            {pendingInvite ? (
                              <>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  type="button"
                                  onPress={() =>
                                    void copyText(pendingInvite.inviteUrl, `inv_${pendingInvite.id}`)
                                  }
                                  className="text-[11px] h-6 px-2 gap-1"
                                >
                                  {copiedKey === `inv_${pendingInvite.id}` ? (
                                    <Check className="w-3 h-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  {copiedKey === `inv_${pendingInvite.id}` ? '已复制' : '复制认领链接'}
                                </Button>
                                <Button
                                  variant="danger-soft"
                                  size="sm"
                                  type="button"
                                  isDisabled={collabBusy === `revoke_${pendingInvite.id}`}
                                  onPress={() => void handleRevokeInvite(pendingInvite.id)}
                                  className="text-[11px] h-6 px-2 min-w-0"
                                >
                                  撤销
                                </Button>
                              </>
                            ) : (
                              <Button
                                variant="secondary"
                                size="sm"
                                type="button"
                                isDisabled={collabBusy === `invite_${member.id}`}
                                onPress={() => void handleCreateTravelerInvite(member)}
                                className="text-[11px] h-6 px-2 gap-1 text-accent-soft-foreground"
                              >
                                {collabBusy === `invite_${member.id}` ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Link2 className="w-3 h-3" />
                                )}
                                生成认领链接
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Inline Bind Existing Site Member Picker */}
                  {isTripAdmin && isSelectingBind && availableSiteMembers.length > 0 && (
                    <div className="pl-10 pt-1 flex flex-wrap items-center gap-2">
                      <TripSelect
                        aria-label="选择要绑定的已注册熟人"
                        value={selectedBindUserId}
                        onValueChange={(nextValue) => setSelectedBindUserId(nextValue)}
                        className="flex-1 min-w-[160px] px-2.5 text-xs"
                      >
                        {availableSiteMembers.map((u) => (
                          <Option key={u.id} value={u.id}>
                            {u.displayName} (@{u.username})
                          </Option>
                        ))}
                      </TripSelect>
                      <Button
                        variant="primary"
                        size="sm"
                        type="button"
                        isDisabled={!selectedBindUserId || collabBusy === `bind_${member.id}`}
                        onPress={() => void handleBindTraveler(member.id, selectedBindUserId)}
                        className="text-xs h-7 px-3"
                      >
                        {collabBusy === `bind_${member.id}` ? '绑定中...' : '确认绑定'}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        type="button"
                        onPress={() => setBindingTravelerId(null)}
                        className="text-xs h-7 px-2"
                      >
                        取消
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Section 3: Add New Traveler Form (+ Quick Add Site Member) */}
        <form
          onSubmit={handleAdd}
          className="rounded-2xl border border-white/75 bg-white/45 p-3.5 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-800">
              添加新同行人
            </span>
            {currentUser && !draft.some((t) => t.userId === currentUser.id) && (
              <Button variant="ghost" size="sm"
                type="button"
                onPress={handleAddCurrentUser}
                className="text-[11px] font-semibold text-accent-soft-foreground hover:underline inline-flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" /> 引入当前账号 ({currentUser.displayName})
              </Button>
            )}
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <div className="flex items-center gap-1 shrink-0">
              {TRAVELER_PALETTE.slice(0, 5).map((hex) => (
                <Button variant="ghost" isIconOnly size="sm"
                  key={hex}
                  type="button"
                  onPress={() => setNewColor(hex)}
                  aria-label={`新成员色标 ${hex}`}
                  className={`w-5 h-5 rounded-full cursor-pointer transition ${
                    newColor === hex
                      ? 'ring-2 ring-slate-900 ring-offset-1 scale-110'
                      : 'opacity-75 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
            <Input
              type="text"
              maxLength={100}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="昵称（如：小明）"
              className="flex-1 min-w-[110px] px-3 text-xs"
            />
            <Input
              type="text"
              maxLength={200}
              value={newNote}
              onChange={(e) => setNewNote(e.target.value)}
              placeholder="备注（选填）"
              className="flex-1 min-w-[110px] px-3 text-xs"
            />
            <Button variant="primary" size="sm"
              type="submit"
              isDisabled={!newName.trim()}
              className="text-xs gap-1 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> 添加
            </Button>
          </div>

          {isTripAdmin && availableSiteMembers.length > 0 && (
            <div className="pt-2 border-t border-slate-900/[0.06] flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500">直接拉站内熟人：</span>
              {availableSiteMembers.map((u) => (
                <Button
                  key={u.id}
                  variant="secondary"
                  size="sm"
                  type="button"
                  isDisabled={collabBusy === `bind_${u.id}`}
                  onPress={() => void handleBindTraveler(undefined, u.id)}
                  className="text-[11px] h-6 px-2 gap-1"
                >
                  <Plus className="w-3 h-3" />
                  {u.displayName}
                  <span className="text-slate-400">@{u.username}</span>
                </Button>
              ))}
            </div>
          )}
        </form>
      </div>

      {/* Footer */}
      <div className="px-5 py-3.5 max-sm:pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] bg-white/35 border-t border-slate-900/[0.08] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-slate-500">
            共 {draft.length} 位具名成员
            {draft.length === 0 ? `（保留默认 ${trip.travelersCount} 人）` : ''}
          </span>
          {effectiveRole !== 'owner' && onLeaveTrip && (
            confirmLeave ? (
              <div className="flex items-center gap-1">
                <Button
                  variant="danger-soft"
                  size="sm"
                  type="button"
                  onPress={() => {
                    setConfirmLeave(false);
                    void onLeaveTrip().then(onClose);
                  }}
                  className="text-[11px] bg-rose-600 text-white hover:bg-rose-700"
                >
                  确认退出行程
                </Button>
                <Button variant="ghost" size="sm" type="button" onPress={() => setConfirmLeave(false)} className="text-[11px]">
                  取消
                </Button>
              </div>
            ) : (
              <Button
                variant="danger-soft"
                size="sm"
                type="button"
                onPress={() => setConfirmLeave(true)}
                className="text-[11px] gap-1"
              >
                <LogOut className="w-3 h-3" />
                退出此行程
              </Button>
            )
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm"
            type="button"
            onPress={onClose}
            className="text-xs"
          >
            取消
          </Button>
          <Button variant="primary" size="sm"
            type="button"
            onPress={handleCommit}
            className="text-xs gap-1"
          >
            <Check className="w-3.5 h-3.5" /> 保存同行人
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default TravelerManagerModal;
