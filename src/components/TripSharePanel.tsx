'use client';

import { Button, Checkbox, Input, Spinner, Surface, toast } from '@heroui/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Globe,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { scanSharePrivacyWithJev } from '../services/jevService';
import {
  deleteTripShare,
  fetchTripShare,
  saveTripShare,
  type TripShareMeta,
} from '../services/shareService';
import type { TripPlan } from '../types/trip';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  collectPublicShareNotes,
  detectLocalPrivacyRisks,
  type PrivacyFinding,
} from '../utils/sharePrivacy';

interface TripSharePanelProps {
  tripId: string;
  trip?: TripPlan;
  jevConfigured?: boolean;
  onShareActiveChange?: (tripId: string, active: boolean) => void;
}

export function TripSharePanel({
  tripId,
  trip,
  jevConfigured = false,
  onShareActiveChange,
}: TripSharePanelProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [canManage, setCanManage] = useState(false);
  const [share, setShare] = useState<TripShareMeta | null>(null);
  const [draftShowDate, setDraftShowDate] = useState(false);
  const [draftIncludeImages, setDraftIncludeImages] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const snippets = useMemo(() => (trip ? collectPublicShareNotes(trip) : []), [trip]);
  const localFindings = useMemo(() => detectLocalPrivacyRisks(snippets), [snippets]);
  const [jevFindings, setJevFindings] = useState<PrivacyFinding[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanDone, setScanDone] = useState(false);
  const scanController = useRef<AbortController | null>(null);

  const runPrivacyScan = useCallback(async () => {
    if (!trip || !jevConfigured || !snippets.length) return;
    scanController.current?.abort();
    const controller = new AbortController();
    scanController.current = controller;
    setScanning(true);
    setScanDone(false);
    try {
      const res = await scanSharePrivacyWithJev(snippets, controller.signal);
      if (controller.signal.aborted) return;
      if (res) {
        setJevFindings(res);
        setScanDone(true);
      }
    } finally {
      if (!controller.signal.aborted) setScanning(false);
    }
  }, [trip, jevConfigured, snippets]);

  useEffect(() => {
    if (trip && jevConfigured && snippets.length > 0) {
      void runPrivacyScan();
    } else {
      setJevFindings([]);
      setScanDone(false);
    }
    return () => scanController.current?.abort();
  }, [trip, jevConfigured, snippets.length, runPrivacyScan]);

  const privacyFindings = useMemo(() => {
    const merged: PrivacyFinding[] = [];
    const seen = new Set<string>();
    for (const item of [...localFindings, ...jevFindings]) {
      const key = `${item.id}:${item.kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
    return merged;
  }, [localFindings, jevFindings]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    void fetchTripShare(tripId).then((res) => {
      if (cancelled) return;
      setLoading(false);
      if (!res.ok) {
        setError(res.message || '加载分享状态失败');
        return;
      }
      setCanManage(res.canManage);
      setShare(res.share);
      setDraftShowDate(res.share?.showDate ?? false);
      setDraftIncludeImages(res.share?.includeImages ?? false);
      onShareActiveChange?.(tripId, Boolean(res.share));
    });
    return () => {
      cancelled = true;
    };
  }, [tripId, onShareActiveChange]);

  const handleEnableOrUpdate = async (patch: {
    showDate?: boolean;
    includeImages?: boolean;
    regenerate?: boolean;
  }) => {
    setSaving(true);
    setError('');
    const res = await saveTripShare(tripId, patch);
    setSaving(false);
    if (!res.ok || !res.share) {
      const msg = res.message || '保存分享设置失败';
      setError(msg);
      toast.danger(msg);
      return;
    }
    setShare(res.share);
    setDraftShowDate(res.share.showDate);
    setDraftIncludeImages(res.share.includeImages);
    onShareActiveChange?.(tripId, true);
    if (patch.regenerate) {
      toast.success('已重置分享链接，旧链接立即失效');
    } else if (!share) {
      toast.success('已开启公开只读分享');
    }
  };

  const handleRevoke = async () => {
    setSaving(true);
    setError('');
    const res = await deleteTripShare(tripId);
    setSaving(false);
    if (!res.ok) {
      const msg = res.message || '关闭分享失败';
      setError(msg);
      toast.danger(msg);
      return;
    }
    setShare(null);
    onShareActiveChange?.(tripId, false);
    toast.success('已关闭公开分享，链接立即失效');
  };

  const handleCopyUrl = async () => {
    if (!share?.shareUrl) return;
    const ok = await copyTextToClipboard(share.shareUrl);
    if (ok) {
      setCopied(true);
      toast.success('已复制公开分享链接');
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.danger('复制失败，请手动选中链接复制');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-muted gap-2 text-sm">
        <Spinner aria-label="加载中" className="w-4 h-4 text-accent" />
        正在读取公开分享状态...
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto py-4 space-y-4">
      <Surface className="shadow-surface rounded-3xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                share
                  ? 'bg-emerald-500/15 text-success-soft-foreground border border-emerald-500/25'
                  : 'bg-accent/12 text-accent-soft-foreground border border-accent/20'
              }`}
            >
              <Globe className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold text-foreground">
                  脱敏只读公开分享
                </h3>
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                    share
                      ? 'bg-emerald-500/15 text-success-soft-foreground'
                      : 'bg-slate-200/80 text-muted'
                  }`}
                >
                  {share ? '已开启 · 实时同步' : '未开启'}
                </span>
              </div>
              <p className="text-xs text-muted leading-relaxed">
                生成无需登录即可浏览的互动地图与路书链接，方便发给朋友抄作业。实时映射当前行程改动，同站已登录用户可一键复制为自己的行程模板。
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-xl bg-surface-secondary px-4 py-3 text-xs text-ink-secondary space-y-1.5">
          <div className="font-semibold text-foreground flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-accent" />
            自动物理剥离的隐私数据（白名单脱敏）
          </div>
          <p className="text-[11.5px] text-muted leading-relaxed">
            公开页面永不展示：<strong>账单与分账结算、酒店/门票预订确认号与凭证截图、航班/火车车次与座位、出发城市、同行人账号信息、行前清单</strong>。
          </p>
          {share && (
            <p className="text-[11px] text-warning-soft-foreground bg-warning-soft rounded-xl px-2.5 py-1.5">
              提示：因公开链接实时同步每日路线与备注，请勿在「每日备注 / 站点备注 / 行李备注」中填写门锁密码或个人手机号。
            </p>
          )}
        </div>

        {trip && (privacyFindings.length > 0 || scanning || scanDone || jevConfigured) && (
          <div
            className={`rounded-xl px-4 py-3 text-xs space-y-2 ${
              privacyFindings.length > 0
                ? 'bg-warning-soft text-warning-soft-foreground'
                : scanDone
                  ? 'bg-emerald-500/10 text-success-soft-foreground'
                  : 'bg-surface-secondary text-muted'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold flex items-center gap-1.5">
                {scanning ? (
                  <>
                    <Spinner aria-label="自检中" className="w-3.5 h-3.5" />
                    正在检查备注中的隐私风险…
                  </>
                ) : privacyFindings.length > 0 ? (
                  <>
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    检测到 {privacyFindings.length} 处可能包含隐私信息
                  </>
                ) : scanDone ? (
                  <>
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    已完成隐私自检，未发现明显私密信息
                  </>
                ) : (
                  '可进行公开备注隐私自检'
                )}
              </div>
              {jevConfigured && snippets.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  isDisabled={scanning}
                  onPress={() => void runPrivacyScan()}
                  className="h-6 px-2 text-[11px]"
                >
                  重新自检
                </Button>
              )}
            </div>
            {jevConfigured && (
              <p className="text-[11px] opacity-80 leading-relaxed">
                开启 Jev 后，打开本页会自动将公开备注（地点备注、预约备注、每日备注等，最多 40 条）发送给管理员配置的 Jev 服务进行隐私自检，仅作提醒、不阻断分享。
              </p>
            )}
            {privacyFindings.length > 0 && (
              <ul className="space-y-1.5 pt-1">
                {privacyFindings.map((finding) => (
                  <li key={`${finding.id}:${finding.kind}`} className="rounded-lg bg-surface/70 px-2.5 py-1.5 text-[11.5px] leading-5">
                    <span className="font-semibold text-foreground">{finding.label}</span>
                    <span className="ml-1.5 rounded bg-warning-soft px-1.5 py-0.5 text-[10px]">
                      {finding.kind === 'secret' ? '疑似密码/凭据' : '疑似联系方式/隐私'}
                    </span>
                    <p className="text-muted break-words mt-0.5">{finding.snippet}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-danger-soft px-3 py-2 text-xs text-danger-soft-foreground">
            {error}
          </div>
        )}

        {share ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="tripmap-public-share-url"
                className="text-xs font-semibold text-ink-secondary block"
              >
                公开访问链接
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id="tripmap-public-share-url"
                  type="text"
                  readOnly
                  value={share.shareUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 min-w-[220px] h-9 px-3 rounded-xl bg-surface border border-separator text-xs font-mono text-foreground focus:outline-none focus:border-accent"
                />
                <Button
                  variant="primary"
                  size="sm"
                  type="button"
                  onPress={handleCopyUrl}
                  className="text-xs flex items-center gap-1.5"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? '已复制' : '复制链接'}
                </Button>
                <a
                  href={share.shareUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-surface hover:bg-surface-secondary border border-[#e2e5eb] text-xs font-semibold text-ink-secondary transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  预览
                </a>
              </div>
            </div>

            {canManage && (
              <>
                <div className="flex flex-col sm:flex-row gap-3 pt-1">
                  <Checkbox
                    isDisabled={saving}
                    isSelected={share.showDate}
                    onChange={(selected) =>
                      void handleEnableOrUpdate({ showDate: selected })
                    }
                    className="flex-1 rounded-xl bg-surface-secondary px-3.5 py-2.5 text-xs text-ink-secondary cursor-pointer"
                  >
                    <Checkbox.Content>
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      <div>
                        <div className="font-semibold text-foreground">显示具体出行日期</div>
                        <div className="text-[11px] text-muted">
                          默认隐藏日期仅展示 Day 1 / Day 2，保护个人出行时段
                        </div>
                      </div>
                    </Checkbox.Content>
                  </Checkbox>

                  <Checkbox
                    isDisabled={saving}
                    isSelected={share.includeImages}
                    onChange={(selected) =>
                      void handleEnableOrUpdate({ includeImages: selected })
                    }
                    className="flex-1 rounded-xl bg-surface-secondary px-3.5 py-2.5 text-xs text-ink-secondary cursor-pointer"
                  >
                    <Checkbox.Content>
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      <div>
                        <div className="font-semibold text-foreground">包含地点攻略配图</div>
                        <div className="text-[11px] text-muted">
                          仅开放地点卡片里的攻略/机位图，预订凭证图永不公开
                        </div>
                      </div>
                    </Checkbox.Content>
                  </Checkbox>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-separator">
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    isDisabled={saving}
                    onPress={() => void handleEnableOrUpdate({ regenerate: true })}
                    className="text-xs flex items-center gap-1.5"
                  >
                    {saving ? (
                      <Spinner aria-label="加载中" className="w-3.5 h-3.5" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    重置链接（旧链接失效）
                  </Button>

                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    isDisabled={saving}
                    onPress={() => void handleRevoke()}
                    className="text-xs text-danger-soft-foreground hover:bg-rose-50 flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    关闭公开分享
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : canManage ? (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row gap-3">
              <Checkbox
                isDisabled={saving}
                isSelected={draftShowDate}
                onChange={(selected) => setDraftShowDate(selected)}
                className="flex-1 rounded-xl bg-surface-secondary px-3.5 py-2.5 text-xs text-ink-secondary cursor-pointer"
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  <div>
                    <div className="font-semibold text-foreground">显示具体出行日期</div>
                    <div className="text-[11px] text-muted">
                      默认隐藏真实日期，仅显示 Day 1 / Day 2
                    </div>
                  </div>
                </Checkbox.Content>
              </Checkbox>

              <Checkbox
                isDisabled={saving}
                isSelected={draftIncludeImages}
                onChange={(selected) => setDraftIncludeImages(selected)}
                className="flex-1 rounded-xl bg-surface-secondary px-3.5 py-2.5 text-xs text-ink-secondary cursor-pointer"
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  <div>
                    <div className="font-semibold text-foreground">包含地点攻略配图</div>
                    <div className="text-[11px] text-muted">
                      仅开放地点卡片里的参考图，预订凭证永不公开
                    </div>
                  </div>
                </Checkbox.Content>
              </Checkbox>
            </div>

            <div className="flex justify-end">
              <Button
                variant="primary"
                size="sm"
                type="button"
                isDisabled={saving}
                onPress={() =>
                  void handleEnableOrUpdate({
                    showDate: draftShowDate,
                    includeImages: draftIncludeImages,
                  })
                }
                className="text-xs flex items-center gap-1.5"
              >
                {saving ? (
                  <Spinner aria-label="加载中" className="w-3.5 h-3.5" />
                ) : (
                  <Globe className="w-3.5 h-3.5" />
                )}
                开启公开只读分享
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted">
            该行程尚未开启公开分享。仅行程创建者或管理员可开启与管理公开链接。
          </p>
        )}
      </Surface>
    </div>
  );
}
