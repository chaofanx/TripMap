import React, { useState } from 'react';
import { AlertTriangle, Database, Loader2, Lock, ShieldCheck } from 'lucide-react';
import { loginWithAccessCode } from '../services/authService';
import { Glass } from '@/components/glass/glass';

interface AccessGateModalProps {
  misconfigured?: boolean;
  onUnlocked: () => void;
}

export const AccessGateModal: React.FC<AccessGateModalProps> = ({
  misconfigured = false,
  onUnlocked,
}) => {
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) {
      setError('请输入访问口令');
      return;
    }
    setSubmitting(true);
    setError('');
    const res = await loginWithAccessCode(code.trim());
    setSubmitting(false);
    if (res.ok) {
      onUnlocked();
    } else {
      setError(res.message || '访问口令不正确');
    }
  };

  return (
    <div className="min-h-dvh w-screen flex items-center justify-center tripmap-ambient-bg p-4">
      <Glass intensity="thick" className="w-full max-w-md rounded-3xl overflow-hidden">
        <div className="bg-gradient-to-r from-slate-900/90 to-slate-800/88 text-white px-7 py-6 space-y-2 border-b border-white/20">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-orange-500 to-rose-500 text-white flex items-center justify-center font-black text-base shadow-sm">
                图
              </div>
              <div>
                <div className="font-extrabold text-base leading-tight">
                  TripMap 旅行路书
                </div>
                <div className="text-[11px] text-slate-300">
                  单人自部署 · 行程规划工作台
                </div>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/10 text-[10px] text-emerald-300 font-semibold">
              <Database className="w-3 h-3" />
              Prisma Postgres
            </span>
          </div>
        </div>

        {misconfigured ? (
          <div className="p-7 space-y-4">
            <div className="flex items-start gap-2.5 rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3.5 text-xs text-rose-900 leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <div className="font-bold text-rose-950">
                  尚未配置访问口令（APP_ACCESS_CODE）
                </div>
                <p>
                  为防止公开部署时行程数据与后端保存的高德 / 航班 / LLM 密钥被未授权访问，生产环境默认要求配置{' '}
                  <code className="px-1 py-0.5 rounded bg-rose-100 font-mono text-[11px]">
                    APP_ACCESS_CODE
                  </code>
                  。
                </p>
                <p className="text-rose-700">
                  请在部署平台的环境变量中添加{' '}
                  <code className="px-1 py-0.5 rounded bg-rose-100 font-mono text-[11px]">
                    APP_ACCESS_CODE
                  </code>{' '}
                  并重新部署后再访问（若确需公开免密演示，可设置{' '}
                  <code className="px-1 py-0.5 rounded bg-rose-100 font-mono text-[11px]">
                    ALLOW_UNAUTHENTICATED=true
                  </code>
                  ）。
                </p>
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-7 space-y-4">
            <div className="flex items-start gap-2.5 rounded-2xl bg-amber-50 border border-amber-200 px-3.5 py-3 text-xs text-amber-900">
              <ShieldCheck className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
              <div>
                为保护你的行程数据与后端保存的地图/AI 密钥，请输入部署时预设的{' '}
                <strong>访问口令</strong> 后继续。
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="tripmap-access-code"
                className="block text-xs font-bold text-slate-700"
              >
                访问口令
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="tripmap-access-code"
                  type="password"
                  autoFocus
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="请输入访问口令..."
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl tripmap-glass-input text-base sm:text-sm text-slate-900"
                />
              </div>
              {error && (
                <p className="text-xs font-semibold text-rose-600">{error}</p>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-orange-500 to-rose-500 hover:brightness-105 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-sm transition"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Lock className="w-4 h-4" />
              )}
              {submitting ? '正在验证...' : '解锁进入行程'}
            </button>
          </form>
        )}
      </Glass>
    </div>
  );
};
