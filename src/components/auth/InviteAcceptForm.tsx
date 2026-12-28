'use client';

import { Button, Input, Surface, ToggleButton } from '@heroui/react';
import { AlertCircle, Fingerprint, KeyRound, Lock, User, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type React from 'react';
import { useEffect, useState } from 'react';
import { acceptInviteAction } from '@/actions/auth';
import { Segments } from '@/components/ui/ChoiceGroup';
import {
  getPasskeyCapabilities,
  joinInviteWithPasskey,
  type PasskeyCapabilities,
} from '@/services/passkeyClient';

export interface ServerInviteView {
  valid: boolean;
  message?: string;
  kind?: 'invite' | 'recovery' | 'trip';
  label?: string;
  role?: 'admin' | 'member';
  inviterName?: string;
  targetDisplayName?: string;
  targetUsername?: string;
  tripId?: string | null;
  tripName?: string;
  travelerName?: string;
  allowSignup?: boolean;
  alreadyMember?: boolean;
}

export function InviteAcceptForm({
  code,
  invite,
  currentUserName,
}: {
  code: string;
  invite: ServerInviteView;
  currentUserName?: string | null;
}) {
  const router = useRouter();
  const [caps, setCaps] = useState<PasskeyCapabilities>({
    supported: false,
    platformAuthenticator: false,
    conditionalGet: false,
  });
  const [method, setMethod] = useState<'password' | 'passkey'>('password');
  const [displayName, setDisplayName] = useState(invite.travelerName || '');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void getPasskeyCapabilities().then(setCaps);
  }, []);

  if (!invite.valid) {
    return (
      <Surface className="shadow-surface max-w-md w-full rounded-3xl p-7 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-danger-soft text-danger flex items-center justify-center mx-auto">
          <AlertCircle className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-lg font-extrabold text-foreground">邀请链接无效</h1>
          <p className="text-xs text-muted">{invite.message || '链接已过期、被撤销或已达到使用上限'}</p>
        </div>
        <Link
          href="/login"
          className="inline-flex items-center justify-center w-full rounded-2xl bg-foreground text-background py-2.5 text-sm font-semibold hover:opacity-90"
        >
          前往登录
        </Link>
      </Surface>
    );
  }

  const goAfterAccept = (tripId?: string) => {
    router.replace(tripId ? `/trip/${encodeURIComponent(tripId)}/plan` : '/');
    router.refresh();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (!currentUserName && invite.kind !== 'recovery' && method === 'passkey') {
        const res = await joinInviteWithPasskey({
          inviteCode: code,
          displayName,
          username,
        });
        if (!res.ok) {
          if (res.message) setError(res.message);
          else if (!res.cancelled) setError('通行密钥加入失败，请重试');
          return;
        }
        goAfterAccept(res.tripId);
        return;
      }
      const res = await acceptInviteAction(code, {
        displayName,
        username,
        password,
      });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      goAfterAccept(res.tripId);
    } finally {
      setSubmitting(false);
    }
  };

  const isRecovery = invite.kind === 'recovery';
  const isLoggedInTripJoin = Boolean(currentUserName) && invite.kind === 'trip';

  return (
    <Surface className="shadow-surface max-w-md w-full rounded-3xl p-7 space-y-5">
      <div className="space-y-1.5 text-center">
        <div className="w-11 h-11 rounded-2xl bg-accent-soft text-accent flex items-center justify-center mx-auto">
          {isRecovery ? <KeyRound className="w-5 h-5" /> : <UserPlus className="w-5 h-5" />}
        </div>
        <h1 className="text-xl font-extrabold text-foreground">
          {isRecovery
            ? '重置账号密码'
            : invite.kind === 'trip'
              ? `加入行程「${invite.tripName || '协作行程'}」`
              : '受邀加入 TripMap'}
        </h1>
        <p className="text-xs text-muted">
          {isRecovery
            ? `为账号 ${invite.targetDisplayName || ''}（${invite.targetUsername || ''}）设置新密码。保存后，所有旧会话都会退出。`
            : `${invite.inviterName || '好友'} 邀请你协作规划${invite.travelerName ? `（绑定同行人：${invite.travelerName}）` : ''}`}
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-2xl bg-danger-soft border border-danger/25 px-3.5 py-2.5 text-xs text-danger-soft-foreground">
          {error}
        </div>
      )}

      {isLoggedInTripJoin ? (
        <form onSubmit={handleSubmit} className="space-y-3">
          <p className="rounded-2xl bg-surface-secondary px-3.5 py-2.5 text-xs text-ink-secondary text-center">
            当前已登录为 <strong>{currentUserName}</strong>
            {invite.alreadyMember ? '，你已在该行程中。' : '，确认即可加入。'}
          </p>
          {invite.alreadyMember && invite.tripId ? (
            <Link
              href={`/trip/${encodeURIComponent(invite.tripId)}/plan`}
              className="inline-flex items-center justify-center w-full rounded-2xl bg-accent text-accent-foreground py-2.5 text-sm font-semibold"
            >
              打开行程
            </Link>
          ) : (
            <Button
              type="submit"
              isDisabled={submitting}
              className="w-full rounded-2xl bg-accent text-accent-foreground font-semibold py-2.5"
            >
              {submitting ? '正在加入…' : '确认加入行程'}
            </Button>
          )}
        </form>
      ) : !isRecovery && invite.allowSignup === false ? (
        <div className="space-y-3 text-center">
          <p className="text-xs text-muted">此行程邀请链接仅限已注册成员使用，请先登录。</p>
          <Link
            href={`/login?next=${encodeURIComponent(`/invite/${code}`)}`}
            className="inline-flex items-center justify-center w-full rounded-2xl bg-accent text-accent-foreground py-2.5 text-sm font-semibold"
          >
            前往登录并加入
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3.5">
          {invite.kind === 'trip' && (
            <Link href={`/login?next=${encodeURIComponent(`/invite/${code}`)}`}
              className="block text-center text-sm font-semibold text-accent">
              已有账号？登录并加入行程
            </Link>
          )}
          {!isRecovery && caps.supported && (
            <Segments
              label="注册方式"
              value={method}
              onChange={(v) => setMethod(v)}
            >
              <ToggleButton id="password" className="flex-1">密码注册</ToggleButton>
              <ToggleButton id="passkey" className="flex-1">通行密钥</ToggleButton>
            </Segments>
          )}

          {!isRecovery && (
            <>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-ink-secondary">显示昵称</span>
                <div className="relative">
                  <User className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="朋友看到的昵称"
                    required
                    className="w-full pl-9"
                  />
                </div>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-ink-secondary">登录名</span>
                <div className="relative">
                  <User className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="2~40 位字母、数字或中文"
                    required
                    className="w-full pl-9"
                  />
                </div>
              </label>
            </>
          )}

          {(isRecovery || method === 'password') && (
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-ink-secondary">
                {isRecovery ? '新密码' : '设置密码'}
              </span>
              <div className="relative">
                <Lock className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  type="password"
                  placeholder="至少 6 位密码"
                  autoComplete="new-password"
                  required
                  className="w-full pl-9"
                />
              </div>
            </label>
          )}

          <Button
            type="submit"
            isDisabled={submitting}
            className="w-full rounded-2xl bg-accent text-accent-foreground font-semibold py-2.5 flex items-center justify-center gap-2"
          >
            {method === 'passkey' && !isRecovery && <Fingerprint className="w-4 h-4" />}
            {submitting ? '正在提交…' : isRecovery ? '保存新密码并登录' : method === 'passkey' ? '绑定通行密钥并加入' : '创建账号并加入'}
          </Button>
        </form>
      )}
    </Surface>
  );
}
