import { Button, Input, Surface } from '@heroui/react';
import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  User,
  UserPlus,
} from 'lucide-react';
import {
  acceptInviteAsCurrentUser,
  acceptInviteWithPassword,
  acceptRecoveryInvite,
  fetchInviteInfo,
  getOAuthStartUrl,
  loginWithPassword,
  setupInitialAdmin,
  type AuthUser,
  type InviteInfo,
  type OAuthProvider,
} from '../services/authService';
import {
  getPasskeyCapabilities,
  joinInviteWithPasskey,
  loginWithPasskeyButton,
  registerNewPasskey,
  startConditionalPasskeyLogin,
  type PasskeyCapabilities,
} from '../services/passkeyClient';

interface AccessGateModalProps {
  misconfigured?: boolean;
  needsSetup?: boolean;
  setupRequiresAccessCode?: boolean;
  legacyTripCount?: number;
  oauthProviders?: OAuthProvider[];
  inviteCode?: string | null;
  currentUser?: AuthUser | null;
  initialError?: string;
  onUnlocked: (user: AuthUser, redirectTripId?: string) => void;
  onExitInvite?: () => void;
}

function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
    </svg>
  );
}

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M21.805 12.23c0-.68-.06-1.36-.185-2.02H12v3.83h5.505a4.71 4.71 0 0 1-2.04 3.09v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.46Z"
      />
      <path
        fill="#34A853"
        d="M12 22c2.76 0 5.08-.91 6.77-2.47l-3.3-2.56c-.92.62-2.09.98-3.47.98-2.67 0-4.93-1.8-5.74-4.22H2.85v2.64A10.22 10.22 0 0 0 12 22Z"
      />
      <path
        fill="#FBBC05"
        d="M6.26 13.73A6.15 6.15 0 0 1 5.94 12c0-.6.11-1.18.32-1.73V7.63H2.85A10.2 10.2 0 0 0 1.78 12c0 1.65.4 3.21 1.07 4.37l3.41-2.64Z"
      />
      <path
        fill="#EA4335"
        d="M12 6.05c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.07 2.99 14.76 2 12 2A10.22 10.22 0 0 0 2.85 7.63l3.41 2.64c.81-2.42 3.07-4.22 5.74-4.22Z"
      />
    </svg>
  );
}

export const AccessGateModal: React.FC<AccessGateModalProps> = ({
  misconfigured = false,
  needsSetup = false,
  setupRequiresAccessCode = false,
  legacyTripCount = 0,
  oauthProviders = [],
  inviteCode = null,
  currentUser = null,
  initialError = '',
  onUnlocked,
  onExitInvite,
}) => {
  const [caps, setCaps] = useState<PasskeyCapabilities>({
    supported: false,
    platformAuthenticator: false,
    conditionalGet: false,
  });
  const [error, setError] = useState(initialError);
  const [submitting, setSubmitting] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);

  // Login fields
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Setup & Invite fields
  const [accessCode, setAccessCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [inviteJoinMethod, setInviteJoinMethod] = useState<'passkey' | 'password'>('password');
  const [inviteAccountMode, setInviteAccountMode] = useState<'register' | 'login'>('register');

  // Invite loading state
  const [inviteLoading, setInviteLoading] = useState(Boolean(inviteCode));
  const [inviteInfo, setInviteInfo] = useState<InviteInfo | null>(null);

  // Post-signup Passkey promotion step
  const [promotedUser, setPromotedUser] = useState<AuthUser | null>(null);
  const [pendingRedirectTripId, setPendingRedirectTripId] = useState<string | undefined>(undefined);
  const [promotingPasskey, setPromotingPasskey] = useState(false);

  const conditionalAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setError(initialError);
  }, [initialError]);

  useEffect(() => {
    let active = true;
    void getPasskeyCapabilities().then((detected) => {
      if (!active) return;
      setCaps(detected);
      if (detected.platformAuthenticator && detected.conditionalGet) {
        setInviteJoinMethod('passkey');
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Load invite metadata if arriving at /invite/:code
  useEffect(() => {
    if (!inviteCode) {
      setInviteInfo(null);
      setInviteLoading(false);
      return;
    }
    let active = true;
    setInviteLoading(true);
    setError('');
    void fetchInviteInfo(inviteCode).then((info) => {
      if (!active) return;
      setInviteInfo(info);
      setInviteLoading(false);
      if (info.valid) {
        if (info.allowSignup === false) {
          setInviteAccountMode('login');
        } else {
          setInviteAccountMode('register');
        }
        const suggestedName = info.travelerName || (info.kind === 'invite' ? info.label : '');
        if (suggestedName && !displayName) {
          setDisplayName(suggestedName);
        }
      }
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inviteCode]);

  // Arm Conditional UI autofill on returning-user login screen
  const armConditionalLogin = useCallback(() => {
    if (misconfigured || needsSetup || inviteCode || promotedUser) return;
    conditionalAbortRef.current?.abort();
    const controller = new AbortController();
    conditionalAbortRef.current = controller;

    void startConditionalPasskeyLogin(controller.signal).then((res) => {
      if (controller.signal.aborted) return;
      if (res.ok) {
        onUnlocked(res.user);
      } else if (!res.silent && res.message) {
        setError(res.message);
      }
    });
  }, [misconfigured, needsSetup, inviteCode, promotedUser, onUnlocked]);

  useEffect(() => {
    if (!caps.conditionalGet || misconfigured || needsSetup || inviteCode || promotedUser) {
      return;
    }
    armConditionalLogin();
    return () => {
      conditionalAbortRef.current?.abort();
    };
  }, [caps.conditionalGet, misconfigured, needsSetup, inviteCode, promotedUser, armConditionalLogin]);

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError('请输入登录名和密码');
      return;
    }
    setSubmitting(true);
    setError('');
    const res = await loginWithPassword(username.trim(), password);
    setSubmitting(false);
    if (res.ok && res.user) {
      conditionalAbortRef.current?.abort();
      onUnlocked(res.user);
    } else {
      setError(res.message || '登录名或密码不正确');
    }
  };

  const handlePasskeyLogin = async () => {
    conditionalAbortRef.current?.abort();
    const controller = new AbortController();
    conditionalAbortRef.current = controller;

    setPasskeyBusy(true);
    setError('');
    const res = await loginWithPasskeyButton(controller.signal);
    setPasskeyBusy(false);

    if (res.ok && res.user) {
      onUnlocked(res.user);
      return;
    }
    if (!res.cancelled && res.message) {
      setError(res.message);
    }
    // Re-arm Conditional UI after cancel/failure
    if (caps.conditionalGet) {
      armConditionalLogin();
    }
  };

  const handleSetupAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (setupRequiresAccessCode && !accessCode.trim()) {
      setError('请输入部署时配置的 APP_ACCESS_CODE');
      return;
    }
    if (!displayName.trim() || !username.trim() || password.length < 6) {
      setError('请完整填写昵称、登录名与至少 6 位密码');
      return;
    }
    setSubmitting(true);
    setError('');
    const res = await setupInitialAdmin({
      accessCode: accessCode.trim(),
      displayName: displayName.trim(),
      username: username.trim(),
      password,
    });
    setSubmitting(false);
    if (res.ok && res.user) {
      if (caps.platformAuthenticator && caps.conditionalGet) {
        setPromotedUser(res.user);
      } else {
        onUnlocked(res.user);
      }
    } else {
      setError(res.message || '创建管理员失败');
    }
  };

  const handleAcceptInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteCode) return;

    if (!displayName.trim() || !username.trim()) {
      setError('请填写昵称和登录名');
      return;
    }

    if (inviteJoinMethod === 'passkey') {
      setPasskeyBusy(true);
      setError('');
      const res = await joinInviteWithPasskey({
        inviteCode,
        displayName: displayName.trim(),
        username: username.trim(),
      });
      setPasskeyBusy(false);
      if (res.ok && res.user) {
        onUnlocked(res.user, res.tripId || inviteInfo?.tripId || undefined);
      } else if (!res.cancelled && res.message) {
        setError(res.message);
      }
      return;
    }

    if (password.length < 6) {
      setError('请设置至少 6 位密码');
      return;
    }
    setSubmitting(true);
    setError('');
    const res = await acceptInviteWithPassword(inviteCode, {
      displayName: displayName.trim(),
      username: username.trim(),
      password,
    });
    setSubmitting(false);
    if (res.ok && res.user) {
      const targetTripId = res.tripId || inviteInfo?.tripId || undefined;
      if (caps.platformAuthenticator && caps.conditionalGet) {
        setPendingRedirectTripId(targetTripId);
        setPromotedUser(res.user);
      } else {
        onUnlocked(res.user, targetTripId);
      }
    } else {
      setError(res.message || '加入失败');
    }
  };

  const handleAcceptTripAsCurrentUser = async () => {
    if (!inviteCode || !currentUser) return;
    if (inviteInfo?.alreadyMember && inviteInfo.tripId) {
      onUnlocked(currentUser, inviteInfo.tripId);
      return;
    }
    setSubmitting(true);
    setError('');
    const res = await acceptInviteAsCurrentUser(inviteCode);
    setSubmitting(false);
    if (res.ok) {
      onUnlocked(res.user || currentUser, res.tripId || inviteInfo?.tripId || undefined);
    } else {
      setError(res.message || '加入行程失败');
    }
  };

  const handleExistingPasswordLoginAndJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteCode) return;
    if (!username.trim() || !password) {
      setError('请输入登录名和密码');
      return;
    }
    setSubmitting(true);
    setError('');
    const loginRes = await loginWithPassword(username.trim(), password);
    if (!loginRes.ok || !loginRes.user) {
      setSubmitting(false);
      setError(loginRes.message || '登录名或密码不正确');
      return;
    }
    const joinRes = await acceptInviteAsCurrentUser(inviteCode);
    setSubmitting(false);
    if (joinRes.ok) {
      onUnlocked(joinRes.user || loginRes.user, joinRes.tripId || inviteInfo?.tripId || undefined);
    } else {
      setError(joinRes.message || '登录成功，但加入行程失败');
    }
  };

  const handleExistingPasskeyLoginAndJoin = async () => {
    if (!inviteCode) return;
    setPasskeyBusy(true);
    setError('');
    const loginRes = await loginWithPasskeyButton();
    if (!loginRes.ok || !loginRes.user) {
      setPasskeyBusy(false);
      if (!loginRes.cancelled && loginRes.message) {
        setError(loginRes.message);
      }
      return;
    }
    const joinRes = await acceptInviteAsCurrentUser(inviteCode);
    setPasskeyBusy(false);
    if (joinRes.ok) {
      onUnlocked(joinRes.user || loginRes.user, joinRes.tripId || inviteInfo?.tripId || undefined);
    } else {
      setError(joinRes.message || '登录成功，但加入行程失败');
    }
  };

  const handleAcceptRecovery = async () => {
    if (!inviteCode) return;
    setSubmitting(true);
    setError('');
    const res = await acceptRecoveryInvite(inviteCode);
    setSubmitting(false);
    if (res.ok && res.user) {
      if (caps.platformAuthenticator && caps.conditionalGet) {
        setPromotedUser(res.user);
      } else {
        onUnlocked(res.user);
      }
    } else {
      setError(res.message || '快捷登录链接已失效');
    }
  };

  const handleBindPromotedPasskey = async () => {
    if (!promotedUser) return;
    setPromotingPasskey(true);
    setError('');
    const res = await registerNewPasskey();
    setPromotingPasskey(false);
    if (res.ok) {
      onUnlocked(res.user || promotedUser, pendingRedirectTripId);
      return;
    }
    if (!res.cancelled && res.message) {
      setError(res.message);
    }
  };

  const activeOAuthProviders = oauthProviders;
  const renderOAuthButtons = () => {
    if (!activeOAuthProviders.length) return null;
    const handleOAuthClick = (provider: OAuthProvider) => {
      window.location.href = getOAuthStartUrl(provider, 'login');
    };

    return (
      <div className="space-y-2">
        <div
          className={`grid gap-2 ${
            activeOAuthProviders.length > 1 ? 'grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {activeOAuthProviders.includes('github') && (
            <Button variant="secondary" size="sm"
              type="button"
              onPress={() => handleOAuthClick('github')}
              className="w-full min-w-0 text-xs flex gap-2"
            >
              <GitHubIcon className="size-4 m-0 text-slate-900 shrink-0" />
              <span>GitHub 登录</span>
            </Button>
          )}
          {activeOAuthProviders.includes('google') && (
            <Button variant="secondary" size="sm"
              type="button"
              onPress={() => handleOAuthClick('google')}
              className="w-full min-w-0 text-xs flex gap-2"
            >
              <GoogleIcon className="size-4 m-0 shrink-0" />
              <span>Google 登录</span>
            </Button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-dvh w-full flex items-center justify-center tripmap-ambient-bg p-4">
      <Surface className="shadow-surface w-full max-w-md rounded-3xl overflow-hidden">
        {/* Shared Brand Header */}
        <div className="bg-white/35 border-b border-slate-900/[0.08] px-7 py-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <img src="/tripmap.svg" alt="" className="size-9 shrink-0" />
              <div>
                <div className="font-bold text-base text-slate-900 leading-tight">
                  TripMap 旅行路书
                </div>
                <div className="text-[11px] text-slate-500">
                  熟人邀请制 · 个人专属行程工作台
                </div>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/55 border border-white/70 text-[10px] text-slate-600 font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              Postgres
            </span>
          </div>
        </div>

        {/* 1. Post-Signup Passkey Promotion */}
        {promotedUser ? (
          <div className="p-7 space-y-5 text-center">
            <div className="w-14 h-14 rounded-2xl bg-[#4A6FA5]/12 border border-[#4A6FA5]/25 text-[#2E4D7B] flex items-center justify-center mx-auto">
              <Fingerprint className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-bold text-slate-900">
                欢迎加入，{promotedUser.displayName}！
              </h1>
              <p className="text-xs text-slate-600 leading-relaxed">
                推荐现在为本机绑定 <strong>面容 / 指纹通行密钥</strong>，以后打开网页刷脸或按一下指纹即可秒进，不用再输密码。
              </p>
            </div>
            {error && (
              <p className="text-xs font-semibold text-rose-600 bg-rose-50/80 border border-rose-200 rounded-xl px-3 py-2">
                {error}
              </p>
            )}
            <div className="space-y-2.5">
              <Button variant="primary" size="sm"
                type="button"
                isDisabled={promotingPasskey}
                onPress={handleBindPromotedPasskey}
                className="w-full text-sm flex gap-2"
              >
                {promotingPasskey ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Fingerprint className="w-4 h-4" />
                )}
                {promotingPasskey ? '请在系统弹窗中验证...' : '开启面容 / 指纹免密登录'}
              </Button>
              <Button variant="secondary" size="sm"
                type="button"
                onPress={() => onUnlocked(promotedUser, pendingRedirectTripId)}
                className="w-full text-xs"
              >
                暂时跳过，直接进入行程
              </Button>
            </div>
          </div>
        ) : misconfigured ? (
          /* 2. Production Misconfigured Guard */
          <div className="p-7 space-y-4">
            <div className="flex items-start gap-2.5 rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3.5 text-xs text-rose-900 leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <div className="font-bold text-rose-950">
                  请先配置初始部署口令（APP_ACCESS_CODE）
                </div>
                <p>
                  当前生产环境尚未创建管理员账号。为防止陌生人抢先注册接管站点与密钥，请先在部署环境变量中设置{' '}
                  <code className="px-1 py-0.5 rounded bg-rose-100 font-mono text-[11px]">
                    APP_ACCESS_CODE
                  </code>{' '}
                  并重新部署，用于首次初始化管理员身份验证（完成后日常登录不再需要口令）。
                </p>
              </div>
            </div>
          </div>
        ) : inviteCode ? (
          /* 3. Invite / Recovery Acceptance Flow */
          <div className="p-7 space-y-4">
            {inviteLoading ? (
              <div className="py-10 flex flex-col items-center gap-2.5 text-slate-600">
                <Loader2 className="w-6 h-6 animate-spin text-[#4A6FA5]" />
                <span className="text-xs font-medium">正在验证邀请链接...</span>
              </div>
            ) : !inviteInfo?.valid ? (
              <div className="space-y-4 text-center py-3">
                <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-600 flex items-center justify-center mx-auto">
                  <AlertTriangle className="w-6 h-6" />
                </div>
                <div className="space-y-1">
                  <h1 className="text-base font-bold text-slate-900">邀请链接已失效</h1>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {inviteInfo?.message || '该邀请链接无效、已被使用或已过期，请联系管理员重新发一条。'}
                  </p>
                </div>
                {onExitInvite && (
                  <Button variant="secondary" size="sm"
                    type="button"
                    onPress={onExitInvite}
                    className="w-full text-xs"
                  >
                    返回登录页
                  </Button>
                )}
              </div>
            ) : inviteInfo.kind === 'recovery' ? (
              /* 3a. One-click Recovery Login */
              <div className="space-y-4">
                <div className="flex items-start gap-2.5 rounded-2xl bg-emerald-50/90 border border-emerald-200 px-3.5 py-3 text-xs text-emerald-950">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <strong>{inviteInfo.inviterName}</strong> 为你的账号{' '}
                    <strong>{inviteInfo.targetDisplayName}</strong>（@{inviteInfo.targetUsername}）
                    发送了一次性快捷登录链接。
                  </div>
                </div>
                {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}
                <Button variant="primary" size="sm"
                  type="button"
                  isDisabled={submitting}
                  onPress={handleAcceptRecovery}
                  className="w-full text-sm flex gap-2"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ArrowRight className="w-4 h-4" />
                  )}
                  {submitting ? '正在登录...' : `一键登录 ${inviteInfo.targetDisplayName}`}
                </Button>
              </div>
            ) : currentUser && inviteInfo.tripId ? (
              /* 3b. Logged-in User Accepting a Trip Invite */
              <div className="space-y-4">
                <div className="rounded-2xl bg-[#4A6FA5]/10 border border-[#4A6FA5]/20 p-4 space-y-2 text-xs text-slate-800">
                  <div className="flex items-start gap-2.5">
                    <UserPlus className="w-4 h-4 text-[#4A6FA5] shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p>
                        <strong>{inviteInfo.inviterName}</strong> 邀请你加入行程{' '}
                        <strong>《{inviteInfo.tripName}》</strong>
                        {inviteInfo.tripCities?.length ? `（${inviteInfo.tripCities.join(' · ')}）` : ''}
                      </p>
                      <p className="text-slate-600">
                        {inviteInfo.travelerName
                          ? `同意后，你的账号（${currentUser.displayName}）将自动绑定为同行人「${inviteInfo.travelerName}」。`
                          : `同意后，你的账号（${currentUser.displayName}）将自动加入为该行程的同行人。`}
                      </p>
                    </div>
                  </div>
                </div>

                {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}

                <div className="space-y-2">
                  <Button variant="primary" size="sm"
                    type="button"
                    isDisabled={submitting}
                    onPress={handleAcceptTripAsCurrentUser}
                    className="w-full text-sm flex gap-2"
                  >
                    {submitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ArrowRight className="w-4 h-4" />
                    )}
                    {inviteInfo.alreadyMember
                      ? '你已在此行程中，直接进入'
                      : submitting
                      ? '正在加入行程...'
                      : inviteInfo.travelerName
                      ? `同意并认领「${inviteInfo.travelerName}」`
                      : '同意并加入行程'}
                  </Button>
                  {onExitInvite && (
                    <Button variant="secondary" size="sm"
                      type="button"
                      onPress={onExitInvite}
                      className="w-full text-xs"
                    >
                      返回我的行程
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              /* 3c. Unauthenticated Member Invite Join (site invite OR trip invite) */
              <div className="space-y-4">
                <div className="flex items-start gap-2.5 rounded-2xl bg-[#4A6FA5]/10 border border-[#4A6FA5]/20 px-3.5 py-3 text-xs text-slate-800">
                  <UserPlus className="w-4 h-4 text-[#4A6FA5] shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    {inviteInfo.tripId ? (
                      <>
                        <p>
                          <strong>{inviteInfo.inviterName}</strong> 邀请你加入行程{' '}
                          <strong>《{inviteInfo.tripName}》</strong>
                          {inviteInfo.tripCities?.length ? `（${inviteInfo.tripCities.join(' · ')}）` : ''}
                        </p>
                        <p className="text-slate-600">
                          {inviteInfo.travelerName
                            ? `完成后你将自动绑定为同行人「${inviteInfo.travelerName}」。`
                            : '完成后你将自动成为该行程的同行人，一起规划与分账。'}
                        </p>
                      </>
                    ) : (
                      <p>
                        <strong>{inviteInfo.inviterName}</strong> 邀请你加入 TripMap，拥有自己独立的行程空间，并直接共享地图与 AI 规划服务。
                      </p>
                    )}
                  </div>
                </div>

                {inviteInfo.tripId && inviteInfo.allowSignup !== false && (
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white/45 border border-white/70">
                    <Button variant="ghost"
                      type="button"
                      onPress={() => {
                        setInviteAccountMode('register');
                        setError('');
                      }}
                      className={`w-full min-w-0 h-auto min-h-8 px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                        inviteAccountMode === 'register'
                          ? 'bg-white shadow-xs text-slate-900'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <UserPlus className="size-3.5 m-0 text-[#4A6FA5]" />
                      新用户注册加入
                    </Button>
                    <Button variant="ghost"
                      type="button"
                      onPress={() => {
                        setInviteAccountMode('login');
                        setError('');
                      }}
                      className={`w-full min-w-0 h-auto min-h-8 px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                        inviteAccountMode === 'login'
                          ? 'bg-white shadow-xs text-slate-900'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Lock className="size-3.5 m-0 text-slate-500" />
                      已有账号登录加入
                    </Button>
                  </div>
                )}

                {inviteInfo.tripId && (inviteInfo.allowSignup === false || inviteAccountMode === 'login') ? (
                  <div className="space-y-3">
                    {inviteInfo.allowSignup === false && (
                      <p className="text-[11px] text-slate-600 bg-white/55 border border-white/75 rounded-xl px-3 py-2">
                        此行程邀请链接仅限站内已注册熟人加入，请先登录你的账号。
                      </p>
                    )}

                    {caps.supported && (
                      <Button variant="primary" size="sm"
                        type="button"
                        isDisabled={passkeyBusy || submitting}
                        onPress={handleExistingPasskeyLoginAndJoin}
                        className="w-full text-sm flex gap-2"
                      >
                        {passkeyBusy ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Fingerprint className="w-4 h-4" />
                        )}
                        {passkeyBusy ? '正在验证并加入...' : '使用通行密钥登录并加入行程'}
                      </Button>
                    )}

                    <form onSubmit={handleExistingPasswordLoginAndJoin} className="space-y-3">
                      <div className="space-y-1">
                        <label
                          htmlFor="invite-login-username"
                          className="block text-xs font-bold text-slate-700"
                        >
                          登录名
                        </label>
                        <Input
                          id="invite-login-username"
                          name="username"
                          type="text"
                          autoComplete="username"
                          spellCheck={false}
                          autoCapitalize="none"
                          autoCorrect="off"
                          required
                          value={username}
                          onChange={(e) => {
                            setUsername(e.target.value);
                            if (error) setError('');
                          }}
                          placeholder="输入已有登录名..."
                          className="w-full px-3.5 text-base sm:text-sm"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="invite-login-password"
                          className="block text-xs font-bold text-slate-700"
                        >
                          密码
                        </label>
                        <div className="relative">
                          <Input
                            id="invite-login-password"
                            name="password"
                            type={showPassword ? 'text' : 'password'}
                            autoComplete="current-password"
                            required
                            value={password}
                            onChange={(e) => {
                              setPassword(e.target.value);
                              if (error) setError('');
                            }}
                            placeholder="输入密码..."
                            className="w-full pl-3.5 pr-10 text-base sm:text-sm"
                          />
                          <Button variant="ghost" size="sm"
                            type="button"
                            onPress={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? '隐藏密码' : '显示密码'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 min-w-0"
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </Button>
                        </div>
                      </div>

                      {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}

                      <Button
                        variant={caps.supported ? 'secondary' : 'primary'}
                        size="sm"
                        type="submit"
                        isDisabled={submitting || passkeyBusy}
                        className="w-full text-sm flex gap-2"
                      >
                        {submitting ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <ArrowRight className="w-4 h-4" />
                        )}
                        {submitting ? '正在登录并加入...' : '登录并加入行程'}
                      </Button>
                    </form>
                  </div>
                ) : (
                  <>
                    {caps.platformAuthenticator && caps.conditionalGet && (
                      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white/45 border border-white/70">
                        <Button variant="ghost"
                          type="button"
                          onPress={() => {
                            setInviteJoinMethod('passkey');
                            setError('');
                          }}
                          className={`w-full min-w-0 h-auto min-h-8 px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                            inviteJoinMethod === 'passkey'
                              ? 'bg-white shadow-xs text-slate-900'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Fingerprint className="size-3.5 m-0 text-[#4A6FA5]" />
                          面容/指纹免密
                        </Button>
                        <Button variant="ghost"
                          type="button"
                          onPress={() => {
                            setInviteJoinMethod('password');
                            setError('');
                          }}
                          className={`w-full min-w-0 h-auto min-h-8 px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                            inviteJoinMethod === 'password'
                              ? 'bg-white shadow-xs text-slate-900'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <KeyRound className="size-3.5 m-0 text-slate-500" />
                          设置密码加入
                        </Button>
                      </div>
                    )}

                    <form onSubmit={handleAcceptInviteSubmit} className="space-y-3">
                      <div className="space-y-1">
                        <label
                          htmlFor="invite-display-name"
                          className="block text-xs font-bold text-slate-700"
                        >
                          怎么称呼你（昵称）
                        </label>
                        <Input
                          id="invite-display-name"
                          name="fullname"
                          type="text"
                          autoComplete="name"
                          enterKeyHint="next"
                          required
                          value={displayName}
                          onChange={(e) => {
                            setDisplayName(e.target.value);
                            if (error) setError('');
                          }}
                          placeholder="例如：小明"
                          className="w-full px-3.5 text-base sm:text-sm"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="invite-username"
                          className="block text-xs font-bold text-slate-700"
                        >
                          登录账号（名字拼音、邮箱或常用 ID）
                        </label>
                        <Input
                          id="invite-username"
                          name="username"
                          type="text"
                          autoComplete="username"
                          spellCheck={false}
                          autoCapitalize="none"
                          autoCorrect="off"
                          enterKeyHint={inviteJoinMethod === 'passkey' ? 'done' : 'next'}
                          required
                          value={username}
                          onChange={(e) => {
                            setUsername(e.target.value);
                            if (error) setError('');
                          }}
                          placeholder="例如：xiaoming"
                          className="w-full px-3.5 text-base sm:text-sm"
                        />
                      </div>

                      {inviteJoinMethod === 'password' && (
                        <div className="space-y-1">
                          <label
                            htmlFor="invite-password"
                            className="block text-xs font-bold text-slate-700"
                          >
                            设置密码（至少 6 位，后续也可随时绑定刷脸登录）
                          </label>
                          <div className="relative">
                            <Input
                              id="invite-password"
                              name="new-password"
                              type={showPassword ? 'text' : 'password'}
                              autoComplete="new-password"
                              enterKeyHint="done"
                              minLength={6}
                              required
                              value={password}
                              onChange={(e) => {
                                setPassword(e.target.value);
                                if (error) setError('');
                              }}
                              placeholder="输入至少 6 位密码..."
                              className="w-full pl-3.5 pr-10 text-base sm:text-sm"
                            />
                            <Button variant="ghost" size="sm"
                              type="button"
                              onPress={() => setShowPassword((v) => !v)}
                              aria-label={showPassword ? '隐藏密码' : '显示密码'}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 min-w-0"
                            >
                              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </Button>
                          </div>
                        </div>
                      )}

                      {error && (
                        <p className="text-xs font-semibold text-rose-600">{error}</p>
                      )}

                      <Button variant="primary" size="sm"
                        type="submit"
                        isDisabled={submitting || passkeyBusy}
                        className="w-full text-sm flex gap-2"
                      >
                        {submitting || passkeyBusy ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : inviteJoinMethod === 'passkey' ? (
                          <Fingerprint className="w-4 h-4" />
                        ) : (
                          <UserPlus className="w-4 h-4" />
                        )}
                        {inviteJoinMethod === 'passkey'
                          ? passkeyBusy
                            ? '请在系统弹窗中确认...'
                            : '使用面容 / 指纹一键加入'
                          : submitting
                          ? '正在创建账号...'
                          : inviteInfo.tripId
                          ? '注册并加入行程'
                          : '接受邀请并进入'}
                      </Button>
                    </form>
                  </>
                )}
              </div>
            )}
          </div>
        ) : needsSetup ? (
          /* 4. First-time Admin Initialization & Legacy Migration */
          <div className="p-7 space-y-4">
            <div className="space-y-1">
              <h1 className="text-base font-bold text-slate-900 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-[#4A6FA5]" />
                初始化管理员账号
              </h1>
              <p className="text-xs text-slate-600 leading-relaxed">
                升级到账号体系后，你可以一键生成邀请链接拉熟人加入，每人独立管理行程并共享你配置的地图与 AI 服务。
              </p>
            </div>

            {legacyTripCount > 0 && (
              <div className="flex items-start gap-2 rounded-2xl bg-emerald-50/90 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-950">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  检测到原有工作区中有 <strong>{legacyTripCount}</strong> 个行程，创建管理员后将自动迁移归属到你的账号下。
                </span>
              </div>
            )}

            <form onSubmit={handleSetupAdmin} className="space-y-3">
              {setupRequiresAccessCode && (
                <div className="space-y-1">
                  <label
                    htmlFor="setup-access-code"
                    className="block text-xs font-bold text-slate-700"
                  >
                    初始部署口令（APP_ACCESS_CODE，仅首次校验用）
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <Input
                      id="setup-access-code"
                      name="access-code"
                      type="password"
                      autoComplete="off"
                      enterKeyHint="next"
                      required
                      value={accessCode}
                      onChange={(e) => {
                        setAccessCode(e.target.value);
                        if (error) setError('');
                      }}
                      placeholder="输入环境变量中的 APP_ACCESS_CODE..."
                      className="w-full pl-10 pr-3.5 text-base sm:text-sm"
                    />
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <label
                  htmlFor="setup-display-name"
                  className="block text-xs font-bold text-slate-700"
                >
                  管理员昵称
                </label>
                <Input
                  id="setup-display-name"
                  name="fullname"
                  type="text"
                  autoComplete="name"
                  enterKeyHint="next"
                  required
                  value={displayName}
                  onChange={(e) => {
                    setDisplayName(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="例如：超凡"
                  className="w-full px-3.5 text-base sm:text-sm"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="setup-username"
                  className="block text-xs font-bold text-slate-700"
                >
                  登录名
                </label>
                <Input
                  id="setup-username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  enterKeyHint="next"
                  required
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="例如：admin 或你的常用 ID"
                  className="w-full px-3.5 text-base sm:text-sm"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="setup-password"
                  className="block text-xs font-bold text-slate-700"
                >
                  登录密码（至少 6 位，完成后可立即开启刷脸/指纹登录）
                </label>
                <div className="relative">
                  <Input
                    id="setup-password"
                    name="new-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    enterKeyHint="done"
                    minLength={6}
                    required
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) setError('');
                    }}
                    placeholder="设置至少 6 位密码..."
                    className="w-full pl-3.5 pr-10 text-base sm:text-sm"
                  />
                  <Button variant="ghost" size="sm"
                    type="button"
                    onPress={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? '隐藏密码' : '显示密码'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 min-w-0"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </Button>
                </div>
              </div>

              {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}

              <Button variant="primary" size="sm"
                type="submit"
                isDisabled={submitting}
                className="w-full text-sm flex gap-2"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ShieldCheck className="w-4 h-4" />
                )}
                {submitting ? '正在创建管理员...' : '创建管理员账号并进入'}
              </Button>
            </form>
          </div>
        ) : (
          /* 5. Returning User Sign-In */
          <div className="p-7 space-y-4">
            <h1 id="tripmap-signin-heading" className="text-base font-bold text-slate-900">
              登录你的 TripMap 账号
            </h1>

            {error && (
              <div className="flex items-start gap-2 rounded-2xl bg-rose-50/90 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-800">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Primary passwordless entry: Passkey + OAuth */}
            {(caps.supported || activeOAuthProviders.length > 0) && (
              <div className="space-y-2.5">
                {caps.supported && (
                  <Button variant="primary" size="sm"
                    type="button"
                    isDisabled={passkeyBusy}
                    onPress={handlePasskeyLogin}
                    className="w-full text-sm flex gap-2"
                  >
                    {passkeyBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Fingerprint className="w-4 h-4" />
                    )}
                    {passkeyBusy ? '正在验证通行密钥...' : '使用面容 / 指纹通行密钥登录'}
                  </Button>
                )}

                {renderOAuthButtons()}

                <div className="flex items-center gap-3 text-[11px] text-slate-400 pt-1">
                  <div className="flex-1 h-px bg-slate-900/10" />
                  <span>或使用账号密码登录</span>
                  <div className="flex-1 h-px bg-slate-900/10" />
                </div>
              </div>
            )}

            <form onSubmit={handlePasswordLogin} className="space-y-3">
              <div className="space-y-1">
                <label
                  htmlFor="login-username"
                  className="block text-xs font-bold text-slate-700"
                >
                  登录名
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <Input
                    id="login-username"
                    name="username"
                    type="text"
                    autoFocus
                    aria-describedby="tripmap-signin-heading"
                    autoComplete="username webauthn"
                    spellCheck={false}
                    autoCapitalize="none"
                    autoCorrect="off"
                    enterKeyHint="next"
                    required
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      if (error) setError('');
                    }}
                    placeholder="输入你的登录名..."
                    className="w-full pl-10 pr-4 text-base sm:text-sm"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="login-password"
                  className="block text-xs font-bold text-slate-700"
                >
                  密码
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <Input
                    id="login-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    enterKeyHint="done"
                    required
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) setError('');
                    }}
                    placeholder="输入密码..."
                    className="w-full pl-10 pr-10 text-base sm:text-sm"
                  />
                  <Button variant="ghost" size="sm"
                    type="button"
                    onPress={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? '隐藏密码' : '显示密码'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 min-w-0"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </Button>
                </div>
              </div>

              <Button variant={caps.supported ? 'secondary' : 'primary'} type="submit" isDisabled={submitting} fullWidth>
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Lock className="w-4 h-4" />
                )}
                {submitting ? '正在登录...' : '登录'}
              </Button>
            </form>

            <p className="text-[11px] text-slate-500 text-center pt-1 leading-relaxed">
              本站为熟人邀请制，不开放公开注册；忘记密码或需要新账号请联系管理员发一条快捷链接。
            </p>
          </div>
        )}
      </Surface>
    </div>
  );
};
