import { Button, Checkbox, Surface, toast } from '@heroui/react';
import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  deleteTripShare,
  fetchTripShare,
  saveTripShare,
  type TripShareMeta,
} from '../services/shareService';

interface TripSharePanelProps {
  tripId: string;
  onShareActiveChange?: (tripId: string, active: boolean) => void;
}

export function TripSharePanel({
  tripId,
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
    try {
      await navigator.clipboard.writeText(share.shareUrl);
      setCopied(true);
      toast.success('已复制公开分享链接');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.danger('复制失败，请手动选中链接复制');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-[#5f6672] gap-2 text-sm">
        <Loader2 className="w-4 h-4 animate-spin text-accent" />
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
                  ? 'bg-emerald-500/15 text-emerald-700 border border-emerald-500/25'
                  : 'bg-accent/12 text-accent-soft-foreground border border-accent/20'
              }`}
            >
              <Globe className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-[#16181d]">
                  脱敏只读公开分享
                </h3>
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                    share
                      ? 'bg-emerald-500/15 text-emerald-800'
                      : 'bg-slate-200/80 text-[#5f6672]'
                  }`}
                >
                  {share ? '已开启 · 实时同步' : '未开启'}
                </span>
              </div>
              <p className="text-xs text-[#5f6672] leading-relaxed">
                生成无需登录即可浏览的互动地图与路书链接，方便发给朋友抄作业。实时映射当前行程改动，同站已登录用户可一键复制为自己的行程模板。
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl bg-accent/[0.07] border border-accent/18 px-4 py-3 text-xs text-[#363b45] space-y-1.5">
          <div className="font-semibold text-accent-soft-foreground flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4" />
            自动物理剥离的隐私数据（白名单脱敏）
          </div>
          <p className="text-[11.5px] text-[#5f6672] leading-relaxed">
            对外接口永不输出：<strong>账单与分账结算、酒店/门票预订确认号与凭证截图、航班/火车车次与座位、出发城市、同行人账号信息、行前清单</strong>。
          </p>
          {share && (
            <p className="text-[11px] text-amber-800 bg-amber-50/85 border border-amber-200/80 rounded-xl px-2.5 py-1.5">
              提示：因公开链接实时同步每日路线与备注，请勿在「每日备注 / 站点备注 / 行李备注」中填写门锁密码或个人手机号。
            </p>
          )}
        </div>

        {error && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        {share ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="tripmap-public-share-url"
                className="text-xs font-semibold text-[#363b45] block"
              >
                公开访问链接
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="tripmap-public-share-url"
                  type="text"
                  readOnly
                  value={share.shareUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 min-w-[220px] h-9 px-3 rounded-xl bg-white/80 border border-slate-300/80 text-xs font-mono text-[#16181d] focus:outline-none focus:border-accent"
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
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-white/75 hover:bg-white border border-white/85 shadow-xs text-xs font-semibold text-[#363b45] transition"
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
                    className="flex-1 rounded-2xl border border-slate-200/80 bg-white/55 px-3.5 py-2.5 text-xs text-[#363b45] cursor-pointer"
                  >
                    <Checkbox.Content>
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      <div>
                        <div className="font-semibold text-[#16181d]">显示具体出行日期</div>
                        <div className="text-[11px] text-[#5f6672]">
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
                    className="flex-1 rounded-2xl border border-slate-200/80 bg-white/55 px-3.5 py-2.5 text-xs text-[#363b45] cursor-pointer"
                  >
                    <Checkbox.Content>
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      <div>
                        <div className="font-semibold text-[#16181d]">包含地点攻略配图</div>
                        <div className="text-[11px] text-[#5f6672]">
                          仅开放地点卡片里的攻略/机位图，预订凭证图永不公开
                        </div>
                      </div>
                    </Checkbox.Content>
                  </Checkbox>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-900/[0.06]">
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    isDisabled={saving}
                    onPress={() => void handleEnableOrUpdate({ regenerate: true })}
                    className="text-xs flex items-center gap-1.5"
                  >
                    {saving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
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
                    className="text-xs text-rose-700 hover:bg-rose-50 flex items-center gap-1.5"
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
                className="flex-1 rounded-2xl border border-slate-200/80 bg-white/55 px-3.5 py-2.5 text-xs text-[#363b45] cursor-pointer"
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  <div>
                    <div className="font-semibold text-[#16181d]">显示具体出行日期</div>
                    <div className="text-[11px] text-[#5f6672]">
                      默认隐藏真实日期，仅显示 Day 1 / Day 2
                    </div>
                  </div>
                </Checkbox.Content>
              </Checkbox>

              <Checkbox
                isDisabled={saving}
                isSelected={draftIncludeImages}
                onChange={(selected) => setDraftIncludeImages(selected)}
                className="flex-1 rounded-2xl border border-slate-200/80 bg-white/55 px-3.5 py-2.5 text-xs text-[#363b45] cursor-pointer"
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  <div>
                    <div className="font-semibold text-[#16181d]">包含地点攻略配图</div>
                    <div className="text-[11px] text-[#5f6672]">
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
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Globe className="w-3.5 h-3.5" />
                )}
                开启公开只读分享
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-xs text-[#5f6672]">
            该行程尚未开启公开分享。仅行程创建者或管理员可开启与管理公开链接。
          </p>
        )}
      </Surface>
    </div>
  );
}
