'use client';

import { Button, Chip, Input, Spinner, ToggleButton } from '@heroui/react';
import { PersonAvatar } from '@/components/ui/PersonAvatar';
import { Segments } from '@/components/ui/ChoiceGroup';
import { Option, TripSelect } from '@/components/ui/Select';
import { ConfirmAction } from '@/components/ui/ConfirmAction';
import { Modal } from '@/components/ui/Modal';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import type { AmapConfig } from '@/types/trip';
import { copyTextToClipboard } from '@/utils/clipboard';
import type React from 'react';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Link2,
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

const ServiceConfigPanel = lazy(() => import('./ServiceConfigPanel'));

interface AccountModalProps {
  user: AuthUser;
  oauthProviders: OAuthProvider[];
  initialTab?: 'profile' | 'admin';
  onClose: () => void;
  onUserUpdated: (user: AuthUser) => void;
  hasUnsavedChanges: () => Promise<boolean>;
  onLogout: () => Promise<void>;
  serviceConfig?: {
    config: AmapConfig;
    onSave: (config: AmapConfig) => Promise<void>;
  };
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
  serviceConfig,
}) => {
  const [confirmLogout, setConfirmLogout] = useState(false);
  const isAdmin = user.role === 'admin';
  const [tab, setTab] = useState<'profile' | 'admin'>(initialTab);
  // Keep the draft when switching tabs, but discard it on cancel or after a successful save.
  const [servicePage, setServicePage] = useState<'closed' | 'active' | 'hidden'>('closed');
  const inServices = isAdmin && serviceConfig && servicePage === 'active';
  const backToAccount = () => setServicePage('closed');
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
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
    } else {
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
      label: `${target.displayName} 密码重置`,
      expiresHours: 24,
    });
    if (res.ok && res.invite) {
      setLatestCreatedUrl({
        url: res.invite.inviteUrl,
        label: `${target.displayName} 的一次性密码重置链接（24小时有效）`,
        isRecovery: true,
      });
      void copyText(res.invite.inviteUrl, `recovery_${target.id}`);
      void loadAdminData();
    } else {
      setNotice({ ok: false, text: res.message || '生成密码重置链接失败' });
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
      onDismiss={inServices ? backToAccount : onClose}
      closeOnBackdrop={!inServices}
      className={`w-full max-w-2xl ${isAdmin ? 'h-[42rem]' : ''}`}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-separator shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <PersonAvatar name={user.displayName} src={user.avatarUrl} className="size-10 rounded-2xl text-sm shadow-sm" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-foreground truncate">
                {user.displayName}
              </h2>
              <Chip size="sm"
                className={`h-auto leading-normal inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                  isAdmin
                    ? 'bg-amber-500/15 text-warning-soft-foreground border border-amber-500/25'
                    : 'bg-accent/12 text-accent-soft-foreground border border-accent/20'
                }`}
              >
                {isAdmin && <Crown className="w-3 h-3" />}
                {isAdmin ? '管理员' : '受邀成员'}
              </Chip>
            </div>
            <p className="text-xs text-muted truncate">@{user.username}</p>
          </div>
        </div>

        <Button variant="secondary" size="sm"
          type="button"
          onPress={onClose}
          aria-label="关闭账号设置"
          className="hover:text-foreground"
        >
          <X className="w-4 h-4" />
        </Button>
      </div>

      {/* Tabs */}
      {isAdmin && (
        <div className="px-4 sm:px-6 py-3 border-b border-separator shrink-0">
          <Segments<'profile' | 'admin' | 'services'>
            label="账号设置"
            value={inServices ? 'services' : tab}
            className={`grid w-full gap-1 ${serviceConfig ? 'grid-cols-3' : 'grid-cols-2'}`}
            onChange={next => {
              if (next === 'services') {
                setServicePage('active');
                return;
              }
              if (inServices) setServicePage('hidden');
              setTab(next);
              if (next === 'admin') void loadAdminData();
            }}
          >
            <ToggleButton id="profile" className="w-full h-8 px-2 text-xs">
              <ShieldCheck className="size-3.5 shrink-0" />
              <span>个人账号<span className="max-sm:sr-only">与通行密钥</span></span>
            </ToggleButton>
            <ToggleButton id="admin" className="w-full h-8 px-2 text-xs">
              <Users className="size-3.5 shrink-0" />
              <span><span className="max-sm:sr-only">邀请熟人与</span>成员管理<span className="max-sm:sr-only"> ({adminUsers.length || '…'})</span></span>
            </ToggleButton>
            {serviceConfig && (
              <ToggleButton id="services" className="w-full h-8 px-2 text-xs">
                <SlidersHorizontal className="size-3.5 shrink-0" />
                服务配置
              </ToggleButton>
            )}
          </Segments>
        </div>
      )}

      {isAdmin && serviceConfig && servicePage !== 'closed' && (
        <div className={inServices ? 'contents' : 'hidden'}>
          <Suspense fallback={<Spinner aria-label="加载服务配置" className="my-8 self-center" />}>
            <ServiceConfigPanel {...serviceConfig} onClose={backToAccount} />
          </Suspense>
        </div>
      )}
      <div className={inServices ? 'hidden' : 'contents'}>
        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {notice && (
            <div
              className={`rounded-2xl px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
                notice.ok
                  ? 'bg-success-soft text-success-soft-foreground'
                  : 'bg-danger-soft text-danger-soft-foreground'
              }`}
            >
              <span>{notice.text}</span>
              <Button variant="ghost" size="sm"
                type="button"
                onPress={() => setNotice(null)}
                className="text-muted hover:text-foreground"
              >
                <X className="w-3.5 h-3.5" />
              </Button>
            </div>
          )}

          {tab === 'profile' ? (
            <>
              {/* Appearance Theme */}
              <section className="rounded-2xl bg-surface-secondary p-4 space-y-2.5">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">外观主题</h3>
                  <p className="text-[11px] text-muted mt-0.5">
                    默认跟随系统设置，可手动切换为浅色或深色模式。
                  </p>
                </div>
                <ThemeToggle variant="segmented" />
              </section>

              {/* Passkeys Management */}
              <section className="rounded-2xl bg-surface-secondary p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                      <Fingerprint className="w-4 h-4 text-accent" />
                      通行密钥（Passkey）
                    </h3>
                    <p className="text-[11px] text-muted mt-0.5">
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
                        <Spinner aria-label="加载中" className="w-3.5 h-3.5" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      添加通行密钥
                    </Button>
                  )}
                </div>

                {loadingPasskeys ? (
                  <div className="py-4 text-center text-xs text-muted flex items-center justify-center gap-2">
                    <Spinner aria-label="加载中" className="w-4 h-4" />
                    加载通行密钥列表...
                  </div>
                ) : passkeys.length === 0 ? (
                  <div className="rounded-xl bg-surface border border-dashed border-separator px-4 py-3 text-xs text-muted">
                    {caps.platformAuthenticator
                      ? '还没有绑定通行密钥，点击右上角「添加通行密钥」即可开启刷脸/指纹登录。'
                      : '当前浏览器或访问地址暂不支持本机通行密钥（请使用 HTTPS 域名或支持 Passkey 的现代浏览器）。'}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {passkeys.map((pk) => (
                      <div
                        key={pk.id}
                        className="rounded-xl tm-inset px-3.5 py-2.5 flex items-center justify-between gap-3"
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
                                className="px-2.5 py-1 bg-foreground text-background text-[11px] font-semibold min-w-0"
                              >
                                保存
                              </Button>
                              <Button variant="ghost" size="sm"
                                type="button"
                                onPress={() => setRenamingCredId(null)}
                                className="px-2 py-1 bg-surface-tertiary text-muted text-[11px] min-w-0"
                              >
                                取消
                              </Button>
                            </form>
                          ) : (
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-foreground truncate">
                                {pk.name}
                              </span>
                              {pk.backedUp && (
                                <Chip size="sm" className="h-auto leading-normal px-1.5 py-0.5 rounded bg-success-soft text-success-soft-foreground text-[10px] font-semibold">云端同步</Chip>
                              )}
                            </div>
                          )}
                          <div className="text-[11px] text-muted mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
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
                              className="p-1.5 text-muted hover:text-foreground hover:bg-surface-secondary min-w-0"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </Button>
                            <Button variant="danger-soft" isIconOnly size="sm"
                              type="button"
                              onPress={() => void handleDeletePasskey(pk.id)}
                              aria-label="删除通行密钥"
                              className="p-1.5 text-subtle hover:text-danger hover:bg-danger-soft min-w-0"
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
                    <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                      <Link2 className="w-4 h-4 text-accent" />
                      第三方账号绑定
                    </h3>
                    <p className="text-[11px] text-muted mt-0.5">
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
                            className="rounded-xl tm-inset px-3.5 py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-foreground">{label}</div>
                              <div className="text-[11px] text-muted truncate">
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
                <h3 className="text-sm font-semibold text-foreground">基本资料</h3>
                <form onSubmit={handleSaveProfile} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="acct-display-name"
                      className="block text-[11px] font-semibold text-muted"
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
                      className="block text-[11px] font-semibold text-muted"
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
                      {savingProfile && <Spinner aria-label="加载中" className="w-3.5 h-3.5" />}
                      保存资料
                    </Button>
                  </div>
                </form>
              </section>

              {/* Password Management */}
              <section className="rounded-2xl bg-surface-secondary p-4 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                    <KeyRound className="w-4 h-4 text-muted" />
                    {user.hasPassword ? '修改登录密码' : '设置兜底密码（可选）'}
                  </h3>
                  <p className="text-[11px] text-muted mt-0.5">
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
                        className="block text-[11px] font-semibold text-muted"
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
                      className="block text-[11px] font-semibold text-muted"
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
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-subtle hover:text-ink-secondary min-w-0"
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
                      {savingPassword && <Spinner aria-label="加载中" className="w-3.5 h-3.5" />}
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
              <section className="@container rounded-2xl bg-surface-secondary p-4 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                    <UserPlus className="w-4 h-4 text-accent" />
                    邀请熟人加入
                  </h3>
                  <p className="text-[11px] text-muted mt-0.5">
                    生成一次性专属链接发给微信好友，对方点开可直接刷脸/指纹、第三方或密码加入，各自拥有独立行程空间并共享你配置的地图与 AI 服务。
                  </p>
                </div>

                <form
                  onSubmit={handleCreateInvite}
                  className="grid grid-cols-1 items-center gap-2.5 @xl:grid-cols-[minmax(0,1fr)_7rem_8rem_auto]"
                >
                  <Input
                    type="text"
                    value={inviteLabel}
                    onChange={(e) => setInviteLabel(e.target.value)}
                    placeholder="备注昵称（如：给小明，可选）"
                    className="w-full min-w-0 px-3 text-xs"
                  />
                  <TripSelect aria-label="邀请角色"
                    value={inviteRole}
                    onValueChange={(nextValue) => setInviteRole(nextValue as UserRole)}
                    className="w-full text-xs"
                  >
                    <Option value="member">普通成员</Option>
                    <Option value="admin">管理员</Option>
                  </TripSelect>
                  <TripSelect aria-label="邀请有效时间"
                    value={inviteHours}
                    onValueChange={(nextValue) => setInviteHours(Number(nextValue))}
                    className="w-full text-xs"
                  >
                    <Option value={24}>24小时有效</Option>
                    <Option value={24 * 7}>7天有效</Option>
                    <Option value={24 * 30}>30天有效</Option>
                  </TripSelect>
                  <Button variant="primary" size="sm"
                    type="submit"
                    isDisabled={creatingInvite}
                    className="w-full min-w-0 text-xs flex gap-1.5"
                  >
                    {creatingInvite ? (
                      <Spinner aria-label="加载中" className="size-3.5 m-0" />
                    ) : (
                      <Plus className="size-3.5" />
                    )}
                    生成邀请链接
                  </Button>
                </form>

                {latestCreatedUrl && (
                  <div className="rounded-xl tm-inset p-3 space-y-2">
                    <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      已生成：{latestCreatedUrl.label}
                    </div>
                    {latestCreatedUrl.isRecovery && (
                      <p className="text-xs text-muted">仅发给本人。对方设置新密码后，所有旧会话都会退出。</p>
                    )}
                    <div className="flex items-center gap-2">
                      <code className="flex-1 text-[11px] bg-surface-secondary rounded-lg px-2.5 py-1.5 text-ink-secondary truncate select-all">
                        {latestCreatedUrl.url}
                      </code>
                      <Button variant="primary" size="sm"
                        type="button"
                        onPress={() => void copyText(latestCreatedUrl.url, 'latest_url')}
                        className="px-3 py-1.5 bg-foreground text-background text-xs font-semibold inline-flex items-center gap-1 shrink-0 min-w-0"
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
                    <h3 className="text-xs font-semibold text-ink-secondary">
                      待使用的链接 ({activeInvites.length})
                    </h3>
                  </div>
                  <div className="space-y-2">
                    {activeInvites.map((inv) => (
                      <div
                        key={inv.id}
                        className="rounded-xl tm-inset px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-foreground truncate">
                              {inv.kind === 'recovery' ? '密码重置链接' : inv.label || (inv.kind === 'trip' ? inv.tripName || '行程邀请' : '新成员邀请')}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-surface-tertiary text-muted text-[10px]">
                              {inv.kind === 'recovery'
                                ? '重置密码'
                                : inv.kind === 'trip'
                                ? inv.travelerId
                                  ? '认领同行人'
                                  : `行程邀请${inv.maxUses === null ? ` · 已用 ${inv.useCount ?? 0} 次` : ''}`
                                : inv.role === 'admin'
                                ? '管理员'
                                : '成员'}
                            </span>
                          </div>
                          <div className="text-[11px] text-muted">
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
                  <h3 className="text-sm font-semibold text-foreground">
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
                  <div className="py-6 text-center text-xs text-muted">加载中...</div>
                ) : (
                  <div className="space-y-2">
                    {adminUsers.map((m) => {
                      const isSelf = m.id === user.id;
                      return (
                        <div
                          key={m.id}
                          className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 ${
                            m.disabled
                              ? 'bg-slate-100/70 border-hairline opacity-70'
                              : 'bg-surface border-hairline'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-semibold text-foreground">
                                {m.displayName}
                              </span>
                              <span className="text-[11px] text-muted">@{m.username}</span>
                              {m.role === 'admin' && (
                                <Chip size="sm" className="h-auto leading-normal px-1.5 py-0.5 rounded bg-amber-500/15 text-warning-soft-foreground text-[10px] font-semibold">管理员</Chip>
                              )}
                              {isSelf && (
                                <Chip size="sm" className="h-auto leading-normal px-1.5 py-0.5 rounded bg-accent/12 text-accent-soft-foreground text-[10px] font-semibold">我</Chip>
                              )}
                              {m.disabled && (
                                <Chip size="sm" className="h-auto leading-normal px-1.5 py-0.5 rounded bg-rose-500/15 text-danger-soft-foreground text-[10px] font-semibold">已停用</Chip>
                              )}
                            </div>
                            <div className="text-[11px] text-muted mt-0.5 flex flex-wrap gap-x-2.5 gap-y-0.5">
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
                                aria-label="生成 24 小时有效的一次性密码重置链接"
                                className="text-[11px] text-accent-soft-foreground"
                              >
                                {copiedKey === `recovery_${m.id}` ? '已复制链接' : '生成重置链接'}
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
                                      : 'text-subtle hover:text-rose-600 hover:bg-rose-50'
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
        <div className="px-6 py-3.5 max-md:pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] border-t border-separator flex items-center justify-between shrink-0">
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
      </div>
    </Modal>
  );
};
