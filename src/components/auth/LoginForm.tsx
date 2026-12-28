'use client';

import { Button, Input, Surface } from '@heroui/react';
import { AlertTriangle, Eye, EyeOff, Fingerprint, KeyRound, Lock, ShieldCheck, User } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type React from 'react';
import { useEffect, useState } from 'react';
import { loginWithPasswordAction, setupAdminAction } from '@/actions/auth';
import type { OAuthProvider } from '@/services/authService';
import {
  getPasskeyCapabilities,
  loginWithPasskeyButton,
  type PasskeyCapabilities,
} from '@/services/passkeyClient';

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
      <path fill="#4285F4" d="M21.805 12.23c0-.68-.06-1.36-.185-2.02H12v3.83h5.505a4.71 4.71 0 0 1-2.04 3.09v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.46Z" />
      <path fill="#34A853" d="M12 22c2.76 0 5.08-.91 6.77-2.47l-3.3-2.56c-.92.62-2.09.98-3.47.98-2.67 0-4.93-1.8-5.74-4.22H2.85v2.64A10.22 10.22 0 0 0 12 22Z" />
      <path fill="#FBBC05" d="M6.26 13.73A6.15 6.15 0 0 1 5.94 12c0-.6.11-1.18.32-1.73V7.63H2.85A10.2 10.2 0 0 0 1.78 12c0 1.65.4 3.21 1.07 4.37l3.41-2.64Z" />
      <path fill="#EA4335" d="M12 6.05c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.07 2.99 14.76 2 12 2A10.22 10.22 0 0 0 2.85 7.63l3.41 2.64c.81-2.42 3.07-4.22 5.74-4.22Z" />
    </svg>
  );
}

interface LoginFormProps {
  misconfigured: boolean;
  needsSetup: boolean;
  setupRequiresAccessCode?: boolean;
  legacyTripCount?: number;
  oauthProviders: OAuthProvider[];
  nextPath: string;
  initialError?: string;
}

export function LoginForm({
  misconfigured,
  needsSetup,
  setupRequiresAccessCode = false,
  legacyTripCount = 0,
  oauthProviders,
  nextPath,
  initialError = '',
}: LoginFormProps) {
  const router = useRouter();
  const [caps, setCaps] = useState<PasskeyCapabilities>({
    supported: false,
    platformAuthenticator: false,
    conditionalGet: false,
  });
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [error, setError] = useState(initialError);

  useEffect(() => {
    void getPasskeyCapabilities().then(setCaps);
  }, []);

  const finishNavigation = () => {
    router.replace(nextPath);
    router.refresh();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = needsSetup
        ? await setupAdminAction({
            accessCode: setupRequiresAccessCode ? accessCode : '',
            username,
            displayName,
            password,
          })
        : await loginWithPasswordAction({ username, password });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      finishNavigation();
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasskeyLogin = async () => {
    setError('');
    setPasskeyBusy(true);
    try {
      const res = await loginWithPasskeyButton();
      if (!res.ok) {
        if (res.message) setError(res.message);
        return;
      }
      finishNavigation();
    } finally {
      setPasskeyBusy(false);
    }
  };

  if (misconfigured) {
    return (
      <Surface className="shadow-surface max-w-md w-full rounded-3xl p-7 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-danger-soft border border-danger/20 text-danger flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div className="space-y-2">
          <h1 className="text-lg font-extrabold text-foreground">站点尚未完成安全配置</h1>
          <p className="text-xs text-muted leading-relaxed">
            生产环境初始化前请在服务端环境变量中配置至少 32 位的{' '}
            <code className="px-1 py-0.5 rounded bg-surface-secondary">BETTER_AUTH_SECRET</code>、
            <code className="px-1 py-0.5 rounded bg-surface-secondary">APP_ORIGIN</code> 和{' '}
            <code className="px-1 py-0.5 rounded bg-surface-secondary">APP_ACCESS_CODE</code>。
          </p>
        </div>
      </Surface>
    );
  }

  return (
    <Surface className="shadow-surface max-w-md w-full rounded-3xl p-7 space-y-5">
      <div className="space-y-1.5 text-center">
        <div className="w-11 h-11 rounded-2xl bg-accent-soft text-accent flex items-center justify-center mx-auto">
          {needsSetup ? <ShieldCheck className="w-5 h-5" /> : <KeyRound className="w-5 h-5" />}
        </div>
        <h1 className="text-xl font-extrabold text-foreground tracking-tight">
          {needsSetup ? '初始化管理员账号' : '登录 TripMap'}
        </h1>
        <p className="text-xs text-muted">
          {needsSetup
            ? legacyTripCount > 0
              ? `检测到 ${legacyTripCount} 条待迁移历史行程，创建管理员后将自动归档至你的空间`
              : '创建站点第一个管理员账号以开始规划行程'
            : '仅限受邀成员访问'}
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-2xl bg-danger-soft border border-danger/25 px-3.5 py-2.5 text-xs text-danger-soft-foreground">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3.5">
        {needsSetup && setupRequiresAccessCode && (
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-ink-secondary">初始部署口令</span>
            <div className="relative">
              <Lock className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={accessCode}
                onChange={(e) => setAccessCode(e.target.value)}
                type="password"
                placeholder="输入 APP_ACCESS_CODE"
                autoComplete="off"
                required
                className="w-full pl-9"
              />
            </div>
          </label>
        )}

        {needsSetup && (
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-ink-secondary">显示昵称</span>
            <div className="relative">
              <User className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="例如：阿明"
                required
                className="w-full pl-9"
              />
            </div>
          </label>
        )}

        <label className="block space-y-1">
          <span className="text-xs font-semibold text-ink-secondary">登录名</span>
          <div className="relative">
            <User className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="输入登录名"
              autoComplete="username webauthn"
              required
              className="w-full pl-9"
            />
          </div>
        </label>

        <label className="block space-y-1">
          <span className="text-xs font-semibold text-ink-secondary">密码</span>
          <div className="relative">
            <Lock className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type={showPassword ? 'text' : 'password'}
              placeholder={needsSetup ? '设置至少 6 位密码' : '输入密码'}
              autoComplete={needsSetup ? 'new-password' : 'current-password'}
              required
              className="w-full pl-9 pr-9"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? '隐藏密码' : '显示密码'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-subtle hover:text-foreground"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </label>

        <Button
          type="submit"
          isDisabled={submitting || passkeyBusy}
          className="w-full bg-accent text-accent-foreground font-semibold rounded-2xl py-2.5"
        >
          {submitting ? '正在处理…' : needsSetup ? '创建管理员并进入' : '登录'}
        </Button>
      </form>

      {!needsSetup && (caps.supported || oauthProviders.length > 0) && (
        <div className="space-y-2.5 pt-2 border-t border-hairline">
          {caps.supported && (
            <Button
              type="button"
              variant="outline"
              isDisabled={submitting || passkeyBusy}
              onPress={handlePasskeyLogin}
              className="w-full rounded-2xl font-semibold flex items-center justify-center gap-2"
            >
              <Fingerprint className="w-4 h-4" />
              {passkeyBusy ? '正在验证通行密钥…' : '使用通行密钥登录'}
            </Button>
          )}
          {oauthProviders.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {oauthProviders.includes('github') && (
                <a
                  href={`/api/auth/oauth/github/start?mode=login&next=${encodeURIComponent(nextPath)}`}
                  className="inline-flex items-center justify-center gap-2 rounded-2xl border border-field-border bg-default px-3 py-2 text-xs font-semibold text-foreground hover:bg-default-hover transition-colors"
                >
                  <GitHubIcon className="w-4 h-4" />
                  GitHub 登录
                </a>
              )}
              {oauthProviders.includes('google') && (
                <a
                  href={`/api/auth/oauth/google/start?mode=login&next=${encodeURIComponent(nextPath)}`}
                  className="inline-flex items-center justify-center gap-2 rounded-2xl border border-field-border bg-default px-3 py-2 text-xs font-semibold text-foreground hover:bg-default-hover transition-colors"
                >
                  <GoogleIcon className="w-4 h-4" />
                  Google 登录
                </a>
              )}
            </div>
          )}
        </div>
      )}
    </Surface>
  );
}
