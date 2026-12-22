import { Button, Input } from '@heroui/react';
import { Option, TripSelect } from '@/components/ui/Select';
import { ConfirmAction } from '@/components/ui/ConfirmAction';
import { Modal } from '@/components/ui/Modal';
import type React from 'react';
import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react';
import {
  createAdminInvite,
  deleteUserPasskey,
  fetchAdminOverview,
  fetchUserPasskeys,
  getOAuthStartUrl,
  renameUserPasskey,
  revokeAdminInvite,
  unbindOAuthAccount,
  updateAccountPassword,
  updateAccountProfile,
  updateAdminUser,
  type AdminInviteItem,
  type AdminUserItem,
  type AuthUser,
  type OAuthProvider,
  type PasskeyCredentialItem,
  type UserRole,
} from '../services/authService';
import {
  getPasskeyCapabilities,
  registerNewPasskey,
  syncAcceptedPasskeys,
  syncCurrentUserPasskeyDetails,
  type PasskeyCapabilities,
} from '../services/passkeyClient';

interface AccountModalProps {
  user: AuthUser;
  oauthProviders: OAuthProvider[];
  initialTab?: 'profile' | 'admin';
  onClose: () => void;
  onUserUpdated: (user: AuthUser) => void;
  hasUnsavedChanges: () => Promise<boolean>;
  onLogout: () => Promise<void>;
  onOpenServiceConfig?: () => void;
}

function formatDateTime(ts: number | string | null | undefined): string {
  if (!ts) return '尚未使用';
  try {
    return new Date(ts).toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const AccountModal: React.FC<AccountModalProps> = ({
  user,
  oauthProviders,
  initialTab = 'profile',
  onClose,
  onUserUpdated,
  hasUnsavedChanges,
  onLogout,
  onOpenServiceConfig,
}) => {
  const [confirmLogout, setConfirmLogout] = useState(false);
  const isAdmin = user.role === 'admin';
  const [tab, setTab] = useState<'profile' | 'admin'>(initialTab);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // Profile state
  const [displayName, setDisplayName] = useState(user.displayName);
  const [username, setUsername] = useState(user.username);
  const [savingProfile, setSavingProfile] = useState(false);

  // Password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  // Passkeys state
  const [caps, setCaps] = useState<PasskeyCapabilities>({
    supported: false,
    platformAuthenticator: false,
    conditionalGet: false,
  });
  const [passkeys, setPasskeys] = useState<PasskeyCredentialItem[]>([]);
  const [loadingPasskeys, setLoadingPasskeys] = useState(false);
  const [addingPasskey, setAddingPasskey] = useState(false);
  const [renamingCredId, setRenamingCredId] = useState<string | null>(null);
  const [renameCredDraft, setRenameCredDraft] = useState('');

  // Admin state
  const [adminUsers, setAdminUsers] = useState<AdminUserItem[]>([]);
  const [adminInvites, setAdminInvites] = useState<AdminInviteItem[]>([]);
  const [loadingAdmin, setLoadingAdmin] = useState(false);
  const [inviteLabel, setInviteLabel] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('member');
  const [inviteHours, setInviteHours] = useState(24 * 7);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [latestCreatedUrl, setLatestCreatedUrl] = useState<{
    url: string;
    label: string;
    isRecovery?: boolean;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadPasskeys = useCallback(async () => {
    setLoadingPasskeys(true);
    const res = await fetchUserPasskeys();
    setLoadingPasskeys(false);
    if (res.ok) {
      setPasskeys(res.credentials);
      // Sync accepted passkeys with browser/OS password manager on management load
      void syncAcceptedPasskeys(res.rpId, res.userId, res.credentials);
    }
  }, []);

  const loadAdminData = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingAdmin(true);
    const res = await fetchAdminOverview();
    setLoadingAdmin(false);
    if (res.ok) {
      setAdminUsers(res.users);
      setAdminInvites(res.invites);
    } else if (res.message) {
      setNotice({ ok: false, text: res.message });
    }
  }, [isAdmin]);

  useEffect(() => {
    setTab(isAdmin ? initialTab : 'profile');
    setDisplayName(user.displayName);
    setUsername(user.username);
    setCurrentPassword('');
    setNewPassword('');
    setNotice(null);
    setLatestCreatedUrl(null);

    void getPasskeyCapabilities().then(setCaps);
    void loadPasskeys();
    if (isAdmin) {
      void loadAdminData();
    }
  }, [initialTab, isAdmin, user.displayName, user.username, loadPasskeys, loadAdminData]);

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
    } catch {
      setNotice({ ok: false, text: '复制失败，请手动选中链接复制' });
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setNotice(null);
    const res = await updateAccountProfile({
      displayName: displayName.trim(),
      username: username.trim(),
    });
    setSavingProfile(false);
    if (res.ok && res.user) {
      onUserUpdated(res.user);
      setNotice({ ok: true, text: '账号资料已更新' });
      if (res.rpId && res.userId) {
        void syncCurrentUserPasskeyDetails(
          res.rpId,
          res.userId,
          res.user.username,
          res.user.displayName
        );
      }
    } else {
      setNotice({ ok: false, text: res.message || '更新资料失败' });
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6) {
      setNotice({ ok: false, text: '新密码至少需要 6 位' });
      return;
    }
    setSavingPassword(true);
    setNotice(null);
    const res = await updateAccountPassword({
      currentPassword: user.hasPassword ? currentPassword : '',
      newPassword,
    });
    setSavingPassword(false);
    if (res.ok && res.user) {
      onUserUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setNotice({ ok: true, text: user.hasPassword ? '密码已修改' : '登录密码已设置' });
    } else {
      setNotice({ ok: false, text: res.message || '保存密码失败' });
    }
  };

  const handleAddPasskey = async () => {
    setAddingPasskey(true);
    setNotice(null);
    const res = await registerNewPasskey();
    setAddingPasskey(false);
    if (res.ok) {
      if (res.credentials) setPasskeys(res.credentials);
      if (res.user) onUserUpdated(res.user);
      setNotice({ ok: true, text: `已添加通行密钥「${res.passkey?.name || '新设备'}」` });
    } else if (!res.cancelled && res.message) {
      setNotice({ ok: false, text: res.message });
    }
  };

  const handleRenamePasskey = async (credId: string) => {
    const trimmed = renameCredDraft.trim();
    if (!trimmed) return;
    const res = await renameUserPasskey(credId, trimmed);
    if (res.ok && res.credentials) {
      setPasskeys(res.credentials);
      setRenamingCredId(null);
      setNotice({ ok: true, text: '通行密钥名称已更新' });
    } else {
      setNotice({ ok: false, text: res.message || '重命名失败' });
    }
  };

  const handleDeletePasskey = async (credId: string) => {
    setNotice(null);
    const res = await deleteUserPasskey(credId);
    if (res.ok) {
      const nextList = res.credentials || [];
      setPasskeys(nextList);
      if (res.user) onUserUpdated(res.user);
      if (res.rpId && res.userId) {
        void syncAcceptedPasskeys(res.rpId, res.userId, nextList);
      }
      setNotice({ ok: true, text: '已删除该通行密钥' });
    } else {
      setNotice({ ok: false, text: res.message || '删除失败' });
    }
  };

  const handleUnbindOAuth = async (provider: OAuthProvider) => {
    setNotice(null);
    const res = await unbindOAuthAccount(provider);
    if (res.ok && res.user) {
      onUserUpdated(res.user);
      setNotice({
        ok: true,
        text: `已解绑 ${provider === 'github' ? 'GitHub' : 'Google'} 账号`,
      });
    } else {
      setNotice({ ok: false, text: res.message || '解绑失败' });
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingInvite(true);
    setNotice(null);
    const res = await createAdminInvite({
      kind: 'invite',
      label: inviteLabel.trim(),
      role: inviteRole,
      expiresHours: inviteHours,
    });
    setCreatingInvite(false);
    if (res.ok && res.invite) {
      setLatestCreatedUrl({
        url: res.invite.inviteUrl,
        label: res.invite.label || '新成员邀请',
      });
      setInviteLabel('');
      void loadAdminData();
    } else {
      setNotice({ ok: false, text: res.message || '生成邀请链接失败' });
    }
  };

  const handleCreateRecoveryLink = async (target: AdminUserItem) => {
    setNotice(null);
    const res = await createAdminInvite({
      kind: 'recovery',
      targetUserId: target.id,
      label: `${target.displayName} 快捷登录`,
      expiresHours: 24,
    });
    if (res.ok && res.invite) {
      setLatestCreatedUrl({
        url: res.invite.inviteUrl,
        label: `${target.displayName} 的一次性快捷登录链接（24小时有效）`,
        isRecovery: true,
      });
      void copyText(res.invite.inviteUrl, `recovery_${target.id}`);
      void loadAdminData();
    } else {
      setNotice({ ok: false, text: res.message || '生成快捷登录链接失败' });
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    const res = await revokeAdminInvite(inviteId);
    if (res.ok) {
      void loadAdminData();
    } else {
      setNotice({ ok: false, text: res.message || '撤销失败' });
    }
  };

  const handleToggleUserPatch = async (
    target: AdminUserItem,
    patch: { role?: UserRole; disabled?: boolean }
  ) => {
    setNotice(null);
    const res = await updateAdminUser(target.id, patch);
    if (res.ok) {
      setNotice({ ok: true, text: `已更新「${target.displayName}」的账号状态` });
      void loadAdminData();
    } else {
      setNotice({ ok: false, text: res.message || '操作失败' });
    }
  };

  const boundProviders = new Set(user.oauthAccounts.map((a) => a.provider));
  const showOAuthSection = oauthProviders.length > 0 || user.oauthAccounts.length > 0;
  const activeInvites = adminInvites.filter((i) => i.status === 'active');

  return (
    <Modal
      title="账户管理"
      onDismiss={onClose} closeOnBackdrop
      className="rounded-3xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]"
    >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-900/[0.08] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.displayName}
                className="w-10 h-10 rounded-2xl object-cover border border-[#eceef2] shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-2xl bg-accent text-accent-foreground shadow-sm flex items-center justify-center font-semibold text-sm shrink-0">
                {user.displayName.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-[#16181d] truncate">
                  {user.displayName}
                </h2>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                    isAdmin
                      ? 'bg-amber-500/15 text-amber-800 border border-amber-500/25'
                      : 'bg-accent/12 text-accent-soft-foreground border border-accent/20'
                  }`}
                >
                  {isAdmin && <Crown className="w-3 h-3" />}
                  {isAdmin ? '管理员' : '受邀成员'}
                </span>
              </div>
              <p className="text-xs text-[#5f6672] truncate">@{user.username}</p>
            </div>
          </div>

          <Button variant="secondary" size="sm"
            type="button"
            onPress={onClose}
            aria-label="关闭账号设置"
            className="hover:text-[#16181d]"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

        {/* Tabs */}
        {isAdmin && (
          <div className="px-6 pt-3 pb-2 border-b border-slate-900/[0.06] flex items-center gap-2 shrink-0">
            <Button
              type="button"
              onPress={() => setTab('profile')}
              variant={tab === 'profile' ? 'primary' : 'secondary'} size="sm" className="text-xs flex gap-1.5"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              个人账号与通行密钥
            </Button>
            <Button
              type="button"
              onPress={() => {
                setTab('admin');
                void loadAdminData();
              }}
              variant={tab === 'admin' ? 'primary' : 'secondary'} size="sm" className="text-xs flex gap-1.5"
            >
              <Users className="w-3.5 h-3.5" />
              邀请熟人与成员管理 ({adminUsers.length || '…'})
            </Button>
            {onOpenServiceConfig && (
              <Button
                type="button"
                onPress={onOpenServiceConfig}
                variant="secondary" size="sm" className="text-xs flex gap-1.5"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                服务配置
              </Button>
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {notice && (
            <div
              className={`rounded-2xl px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
                notice.ok
                  ? 'bg-emerald-500/8 text-emerald-900'
                  : 'bg-rose-500/8 text-rose-800'
              }`}
            >
              <span>{notice.text}</span>
              <Button variant="ghost" size="sm"
                type="button"
                onPress={() => setNotice(null)}
                className="text-[#5f6672] hover:text-[#16181d]"
              >
                <X className="w-3.5 h-3.5" />
              </Button>
            </div>
          )}

          {tab === 'profile' ? (
            <>
              {/* Passkeys Management */}
              <section className="rounded-2xl bg-surface-secondary p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#16181d] flex items-center gap-1.5">
                      <Fingerprint className="w-4 h-4 text-accent" />
                      通行密钥（Passkey）
                    </h3>
                    <p className="text-[11px] text-[#5f6672] mt-0.5">
                      使用本机面容 ID、指纹或密码管理器一键免密登录，国内直连无需等待验证码。
                    </p>
                  </div>
                  {caps.platformAuthenticator && (
                    <Button variant="primary" size="sm"
                      type="button"
                      isDisabled={addingPasskey}
                      onPress={handleAddPasskey}
                      className="text-xs gap-1.5 shrink-0"
                    >
                      {addingPasskey ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      添加通行密钥
                    </Button>
                  )}
                </div>

                {loadingPasskeys ? (
                  <div className="py-4 text-center text-xs text-[#5f6672] flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    加载通行密钥列表...
                  </div>
                ) : passkeys.length === 0 ? (
                  <div className="rounded-xl bg-white border border-dashed border-[#dde1e8] px-4 py-3 text-xs text-[#5f6672]">
                    {caps.platformAuthenticator
                      ? '还没有绑定通行密钥，点击右上角「添加通行密钥」即可开启刷脸/指纹登录。'
                      : '当前浏览器或访问地址暂不支持本机通行密钥（请使用 HTTPS 域名或支持 Passkey 的现代浏览器）。'}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {passkeys.map((pk) => (
                      <div
                        key={pk.id}
                        className="rounded-xl bg-white border border-[#eceef2] px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          {renamingCredId === pk.id ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                void handleRenamePasskey(pk.id);
                              }}
                              className="flex items-center gap-1.5"
                            >
                              <Input
                                type="text"
                                autoFocus
                                value={renameCredDraft}
                                onChange={(e) => setRenameCredDraft(e.target.value)}
                                className="flex-1 px-2.5 text-xs"
                              />
                              <Button variant="primary" size="sm"
                                type="submit"
                                className="px-2.5 py-1 bg-[#16181d] text-white text-[11px] font-semibold min-w-0"
                              >
                                保存
                              </Button>
                              <Button variant="ghost" size="sm"
                                type="button"
                                onPress={() => setRenamingCredId(null)}
                                className="px-2 py-1 bg-[#f1f3f6] text-[#5f6672] text-[11px] min-w-0"
                              >
                                取消
                              </Button>
                            </form>
                          ) : (
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-[#16181d] truncate">
                                {pk.name}
                              </span>
                              {pk.backedUp && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-700 text-[10px] font-semibold">
                                  云端同步
                                </span>
                              )}
                            </div>
                          )}
                          <div className="text-[11px] text-[#5f6672] mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                            <span>创建于 {formatDateTime(pk.registeredAt)}</span>
                            <span>最近使用：{formatDateTime(pk.lastUsedAt)}</span>
                          </div>
                        </div>

                        {renamingCredId !== pk.id && (
                          <div className="flex items-center gap-1 shrink-0">
                            <Button variant="ghost" isIconOnly size="sm"
                              type="button"
                              onPress={() => {
                                setRenamingCredId(pk.id);
                                setRenameCredDraft(pk.name);
                              }}
                              aria-label="重命名通行密钥"
                              className="p-1.5 text-[#5f6672] hover:text-[#16181d] hover:bg-surface-secondary min-w-0"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </Button>
                            <Button variant="danger-soft" isIconOnly size="sm"
                              type="button"
                              onPress={() => void handleDeletePasskey(pk.id)}
                              aria-label="删除通行密钥"
                              className="p-1.5 text-[#9aa1ad] hover:text-rose-600 hover:bg-rose-50 min-w-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Third-party OAuth Binding */}
              {showOAuthSection && (
                <section className="rounded-2xl bg-surface-secondary p-4 space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#16181d] flex items-center gap-1.5">
                      <Link2 className="w-4 h-4 text-accent" />
                      第三方账号绑定
                    </h3>
                    <p className="text-[11px] text-[#5f6672] mt-0.5">
                      绑定后可直接点击第三方按钮一键登录你的行程空间。
                    </p>
                  </div>
                  <div className="space-y-2">
                    {(['github', 'google'] as OAuthProvider[])
                      .filter((p) => oauthProviders.includes(p) || boundProviders.has(p))
                      .map((provider) => {
                        const account = user.oauthAccounts.find((a) => a.provider === provider);
                        const label = provider === 'github' ? 'GitHub' : 'Google';
                        return (
                          <div
                            key={provider}
                            className="rounded-xl bg-white border border-[#eceef2] px-3.5 py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[#16181d]">{label}</div>
                              <div className="text-[11px] text-[#5f6672] truncate">
                                {account
                                  ? '已绑定'
                                  : '尚未绑定'}
                              </div>
                            </div>
                            {account ? (
                              <Button variant="secondary" size="sm"
                                type="button"
                                onPress={() => void handleUnbindOAuth(provider)}
                                className="text-xs text-rose-600 shrink-0"
                              >
                                解绑
                              </Button>
                            ) : (
                              <a
                                href={getOAuthStartUrl(provider, 'link')}
                                className="px-3 py-1 rounded-full bg-accent/16 text-accent text-xs font-semibold shrink-0"
                              >
                                绑定 {label}
                              </a>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </section>
              )}

              {/* Profile Rename */}
              <section className="rounded-2xl bg-surface-secondary p-4 space-y-3">
                <h3 className="text-sm font-semibold text-[#16181d]">基本资料</h3>
                <form onSubmit={handleSaveProfile} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="acct-display-name"
                      className="block text-[11px] font-semibold text-[#5f6672]"
                    >
                      显示昵称
                    </label>
                    <Input
                      id="acct-display-name"
                      type="text"
                      autoComplete="name"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full px-3 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="acct-username"
                      className="block text-[11px] font-semibold text-[#5f6672]"
                    >
                      登录名
                    </label>
                    <Input
                      id="acct-username"
                      type="text"
                      autoComplete="username"
                      spellCheck={false}
                      autoCapitalize="none"
                      autoCorrect="off"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="w-full px-3 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2 flex justify-end">
                    <Button variant="primary" size="sm"
                      type="submit"
                      isDisabled={savingProfile}
                      className="text-xs gap-1.5"
                    >
                      {savingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      保存资料
                    </Button>
                  </div>
                </form>
              </section>

              {/* Password Management */}
              <section className="rounded-2xl bg-surface-secondary p-4 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#16181d] flex items-center gap-1.5">
                    <KeyRound className="w-4 h-4 text-[#5f6672]" />
                    {user.hasPassword ? '修改登录密码' : '设置兜底密码（可选）'}
                  </h3>
                  <p className="text-[11px] text-[#5f6672] mt-0.5">
                    {user.hasPassword
                      ? '用于不支持通行密钥的设备上登录。'
                      : '你当前是免密账号，也可以设置一个兜底密码方便在公用设备登录。'}
                  </p>
                </div>
                <form onSubmit={handleSavePassword} className="space-y-2.5">
                  {user.hasPassword && (
                    <div className="space-y-1">
                      <label
                        htmlFor="acct-cur-pwd"
                        className="block text-[11px] font-semibold text-[#5f6672]"
                      >
                        当前密码
                      </label>
                      <Input
                        id="acct-cur-pwd"
                        type={showPwd ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        className="w-full px-3 text-xs"
                      />
                    </div>
                  )}
                  <div className="space-y-1">
                    <label
                      htmlFor="acct-new-pwd"
                      className="block text-[11px] font-semibold text-[#5f6672]"
                    >
                      新密码（至少 6 位）
                    </label>
                    <div className="relative">
                      <Input
                        id="acct-new-pwd"
                        type={showPwd ? 'text' : 'password'}
                        autoComplete="new-password"
                        minLength={6}
                        required
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="输入新密码..."
                        className="w-full pl-3 pr-9 text-xs"
                      />
                      <Button variant="ghost" size="sm"
                        type="button"
                        onPress={() => setShowPwd((v) => !v)}
                        aria-label={showPwd ? '隐藏密码' : '显示密码'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#9aa1ad] hover:text-[#363b45] min-w-0"
                      >
                        {showPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </Button>
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <Button variant="secondary" size="sm"
                      type="submit"
                      isDisabled={savingPassword}
                      className="text-xs gap-1.5"
                    >
                      {savingPassword && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      {user.hasPassword ? '更新密码' : '保存密码'}
                    </Button>
                  </div>
                </form>
              </section>
            </>
          ) : (
            /* Admin Tab: Invites & Members */
            <>
              {/* Create New Invite */}
              <section className="rounded-2xl bg-surface-secondary p-4 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#16181d] flex items-center gap-1.5">
                    <UserPlus className="w-4 h-4 text-accent" />
                    邀请熟人加入
                  </h3>
                  <p className="text-[11px] text-[#5f6672] mt-0.5">
                    生成一次性专属链接发给微信好友，对方点开可直接刷脸/指纹、第三方或密码加入，各自拥有独立行程空间并共享你配置的地图与 AI 服务。
                  </p>
                </div>

                <form onSubmit={handleCreateInvite} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <Input
                    type="text"
                    value={inviteLabel}
                    onChange={(e) => setInviteLabel(e.target.value)}
                    placeholder="备注昵称（如：给小明，可选）"
                    className="sm:col-span-5 px-3 text-xs"
                  />
                  <TripSelect aria-label="邀请角色"
                    value={inviteRole}
                    onValueChange={(nextValue) => setInviteRole(nextValue as UserRole)}
                    className="sm:col-span-2 px-2.5 text-xs"
                  >
                    <Option value="member">普通成员</Option>
                    <Option value="admin">管理员</Option>
                  </TripSelect>
                  <TripSelect aria-label="邀请有效时间"
                    value={inviteHours}
                    onValueChange={(nextValue) => setInviteHours(Number(nextValue))}
                    className="sm:col-span-2 px-2.5 text-xs"
                  >
                    <Option value={24}>24小时有效</Option>
                    <Option value={24 * 7}>7天有效</Option>
                    <Option value={24 * 30}>30天有效</Option>
                  </TripSelect>
                  <Button variant="primary" size="sm"
                    type="submit"
                    isDisabled={creatingInvite}
                    className="w-full min-w-0 sm:col-span-3 text-xs flex gap-1.5"
                  >
                    {creatingInvite ? (
                      <Loader2 className="size-3.5 m-0 animate-spin" />
                    ) : (
                      <Plus className="size-3.5 m-0" />
                    )}
                    生成邀请链接
                  </Button>
                </form>

                {latestCreatedUrl && (
                  <div className="rounded-xl bg-white border border-[#eceef2] p-3 space-y-2">
                    <div className="text-xs font-semibold text-[#16181d] flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      已生成：{latestCreatedUrl.label}
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 text-[11px] bg-surface-secondary rounded-lg px-2.5 py-1.5 text-[#363b45] truncate select-all">
                        {latestCreatedUrl.url}
                      </code>
                      <Button variant="primary" size="sm"
                        type="button"
                        onPress={() => void copyText(latestCreatedUrl.url, 'latest_url')}
                        className="px-3 py-1.5 bg-[#16181d] text-white text-xs font-semibold inline-flex items-center gap-1 shrink-0 min-w-0"
                      >
                        {copiedKey === 'latest_url' ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedKey === 'latest_url' ? '已复制' : '复制链接'}
                      </Button>
                      {!latestCreatedUrl.isRecovery && (
                        <Button variant="primary" size="sm"
                          type="button"
                          onPress={() =>
                            void copyText(
                              `邀请你加入我的 TripMap 旅行路书，点开即可开始规划行程：${latestCreatedUrl.url}`,
                              'latest_msg'
                            )
                          }
                          className="px-3 py-1.5 text-xs font-semibold shrink-0 min-w-0"
                        >
                          {copiedKey === 'latest_msg' ? '已复制文案' : '复制微信文案'}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </section>

              {/* Active Invites */}
              {activeInvites.length > 0 && (
                <section className="rounded-2xl bg-surface-secondary p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[#363b45]">
                      待使用的链接 ({activeInvites.length})
                    </h3>
                  </div>
                  <div className="space-y-2">
                    {activeInvites.map((inv) => (
                      <div
                        key={inv.id}
                        className="rounded-xl bg-white border border-[#eceef2] px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-[#16181d] truncate">
                              {inv.label || (inv.kind === 'recovery' ? '快捷登录链接' : inv.kind === 'trip' ? inv.tripName || '行程邀请' : '新成员邀请')}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[#f1f3f6] text-[#5f6672] text-[10px]">
                              {inv.kind === 'recovery'
                                ? '找回登录'
                                : inv.kind === 'trip'
                                ? inv.travelerId
                                  ? '认领同行人'
                                  : `行程邀请${inv.maxUses === null ? ` · 已用 ${inv.useCount ?? 0} 次` : ''}`
                                : inv.role === 'admin'
                                ? '管理员'
                                : '成员'}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#5f6672]">
                            到期：{formatDateTime(inv.expiresAt)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button variant="secondary" size="sm"
                            type="button"
                            onPress={() => void copyText(inv.inviteUrl, `inv_${inv.id}`)}
                            className="text-[11px] gap-1"
                          >
                            {copiedKey === `inv_${inv.id}` ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            {copiedKey === `inv_${inv.id}` ? '已复制' : '复制'}
                          </Button>
                          <Button variant="danger-soft" size="sm"
                            type="button"
                            onPress={() => void handleRevokeInvite(inv.id)}
                            className="px-2 py-1 text-rose-600 hover:bg-rose-50 text-[11px] font-semibold min-w-0"
                          >
                            撤销
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Members List */}
              <section className="rounded-2xl bg-surface-secondary p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#16181d]">
                    已加入成员 ({adminUsers.length})
                  </h3>
                  <Button variant="secondary" size="sm"
                    type="button"
                    onPress={() => void loadAdminData()}
                    aria-label="刷新成员列表"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingAdmin ? 'animate-spin' : ''}`} />
                  </Button>
                </div>

                {loadingAdmin && adminUsers.length === 0 ? (
                  <div className="py-6 text-center text-xs text-[#5f6672]">加载中...</div>
                ) : (
                  <div className="space-y-2">
                    {adminUsers.map((m) => {
                      const isSelf = m.id === user.id;
                      return (
                        <div
                          key={m.id}
                          className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 ${
                            m.disabled
                              ? 'bg-slate-100/70 border-[#eceef2] opacity-70'
                              : 'bg-white border-[#eceef2]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-semibold text-[#16181d]">
                                {m.displayName}
                              </span>
                              <span className="text-[11px] text-[#5f6672]">@{m.username}</span>
                              {m.role === 'admin' && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 text-[10px] font-semibold">
                                  管理员
                                </span>
                              )}
                              {isSelf && (
                                <span className="px-1.5 py-0.5 rounded bg-accent/12 text-accent-soft-foreground text-[10px] font-semibold">
                                  我
                                </span>
                              )}
                              {m.disabled && (
                                <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 text-[10px] font-semibold">
                                  已停用
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#5f6672] mt-0.5 flex flex-wrap gap-x-2.5 gap-y-0.5">
                              <span>{m.tripCount} 个行程</span>
                              {m.passkeyCount > 0 && <span>通行密钥 ×{m.passkeyCount}</span>}
                              {m.oauthProviders.map((p) => (
                                <span key={p}>{p === 'github' ? 'GitHub' : 'Google'}</span>
                              ))}
                              {m.hasPassword && <span>密码</span>}
                              <span>最近活跃：{formatDateTime(m.lastSeenAt)}</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {!m.disabled && (
                              <Button variant="secondary" size="sm"
                                type="button"
                                onPress={() => void handleCreateRecoveryLink(m)}
                                aria-label="生成 24 小时有效的一次性免密登录链接（忘记密码或换设备时发给 TA）"
                                className="text-[11px] text-accent-soft-foreground"
                              >
                                {copiedKey === `recovery_${m.id}` ? '已复制链接' : '发登录链接'}
                              </Button>
                            )}
                            {!isSelf && (
                              <>
                                <Button variant="secondary" size="sm"
                                  type="button"
                                  onPress={() =>
                                    void handleToggleUserPatch(m, {
                                      role: m.role === 'admin' ? 'member' : 'admin',
                                    })
                                  }
                                  className="text-[11px]"
                                >
                                  {m.role === 'admin' ? '降为成员' : '设为管理员'}
                                </Button>
                                <Button variant="danger-soft" size="sm"
                                  type="button"
                                  onPress={() =>
                                    void handleToggleUserPatch(m, { disabled: !m.disabled })
                                  }
                                  aria-label={m.disabled ? '重新启用账号' : '停用账号并踢出登录态'}
                                  className={`p-1.5 rounded-lg cursor-pointer ${
                                    m.disabled
                                      ? 'text-emerald-600 hover:bg-emerald-50'
                                      : 'text-[#9aa1ad] hover:text-rose-600 hover:bg-rose-50'
                                  }`}
                                >
                                  {m.disabled ? (
                                    <UserCheck className="w-3.5 h-3.5" />
                                  ) : (
                                    <UserX className="w-3.5 h-3.5" />
                                  )}
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>

        <ConfirmAction
          open={confirmLogout}
          onOpenChange={setConfirmLogout}
          title="退出登录"
          description="还有未保存的行程修改，退出会丢失这些修改。确定退出？"
          action="仍然退出"
          onConfirm={() => void onLogout()}
        />

        {/* Footer */}
        <div className="px-6 py-3.5 max-sm:pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] border-t border-slate-900/[0.08] flex items-center justify-between shrink-0">
          <Button variant="secondary" size="sm"
            type="button"
            onPress={async () => {
              if (await hasUnsavedChanges()) setConfirmLogout(true);
              else await onLogout();
            }}
            className="text-xs text-rose-600 gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            退出当前账号
          </Button>
          <Button variant="secondary" size="sm"
            type="button"
            onPress={onClose}
            className="text-xs"
          >
            完成
          </Button>
        </div>
    </Modal>
  );
};
