'use client';

import { Button, Input, SearchField, Surface, ToggleButton } from '@heroui/react';
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  LogOut,
  MapPin,
  Pencil,
  PlaneTakeoff,
  Plus,
  Sparkles,
  TrainFront,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createTripAction,
  deleteTripAction,
  duplicateTripAction,
  exportTripsAction,
  importTripsAction,
  leaveTripAction,
  renameTripAction,
} from '@/actions/trips';
import { saveServiceConfigAction } from '@/actions/account';
import { Segments } from '@/components/ui/ChoiceGroup';
import { CityCover } from '@/components/ui/CityCover';
import { ConfirmAction } from '@/components/ui/ConfirmAction';
import { PersonAvatar } from '@/components/ui/PersonAvatar';
import { RatioMeter } from '@/components/ui/RatioMeter';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { toast } from '@heroui/react';
import type { TripSummaryDTO } from '@server/storage.ts';
import type { AuthUser, OAuthProvider } from '@/services/authService';
import { logoutSession } from '@/services/authService';
import type { AmapConfig, TripPlan } from '@/types/trip';
import { formatTripDateRange } from '@/utils/dayFormat';
import { downloadAllTripsJson, downloadTripJson, readTripFile } from '@/utils/tripFiles';
import { createSampleQuanzhouTrip } from '@/data/sampleTrip';
import { consumeHomeNeedsRefresh } from '@/utils/homeRefresh';
import { generateTripId } from '@/utils/tripId';

const NewTripModal = dynamic(
  () => import('@/components/NewTripModal').then((m) => ({ default: m.NewTripModal })),
  { ssr: false }
);
const AccountModal = dynamic(
  () => import('@/components/AccountModal').then((m) => ({ default: m.AccountModal })),
  { ssr: false }
);

type PhaseFilter = 'all' | 'plan' | 'road' | 'review';

function dateRange(trip: TripSummaryDTO) {
  return formatTripDateRange([{ date: trip.startDate }, { date: trip.endDate }]);
}

function formatUpdatedAt(ts: number): string {
  try {
    return new Date(ts).toLocaleString('zh-CN', {
      timeZone: 'Asia/Shanghai',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function HomeClientIsland({
  summaries,
  currentUser: initialUser,
  oauthProviders,
  initialConfig,
  activeTripId,
  greeting,
  initialLinked,
}: {
  summaries: TripSummaryDTO[];
  currentUser: AuthUser;
  oauthProviders: OAuthProvider[];
  initialConfig: AmapConfig;
  activeTripId: string;
  greeting: string;
  initialLinked?: boolean;
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [user, setUser] = useState<AuthUser>(initialUser);
  const [config, setConfig] = useState<AmapConfig>(initialConfig);
  const [search, setSearch] = useState('');
  const [phaseFilter, setPhaseFilter] = useState<PhaseFilter>('all');
  const [showNewModal, setShowNewModal] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(Boolean(initialLinked));
  const [accountTab, setAccountTab] = useState<'profile' | 'admin'>('profile');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (consumeHomeNeedsRefresh()) {
      router.refresh();
    }
  }, [router]);

  const heroSection = useRef<HTMLElement>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const featured = summaries.find(t => t.id === previewId)
    ?? summaries.find(t => t.id === activeTripId)
    ?? summaries.find(t => t.phase.kind === 'road')
    ?? summaries.find(t => t.phase.kind === 'plan')
    ?? summaries[0];
  const counts = { plan: 0, road: 0, review: 0 };
  for (const trip of summaries) counts[trip.phase.kind]++;

  const preview = (id: string) => {
    setPreviewId(id);
    const el = heroSection.current;
    if (el && el.getBoundingClientRect().bottom < 260) {
      el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  };

  async function backup(id?: string) {
    try {
      const result = await exportTripsAction(id);
      if (!result.ok) return toast.danger(result.message);
      if (id) downloadTripJson(result.trips[0]);
      else downloadAllTripsJson(result.trips, result.activeTripId);
    } catch {
      toast.danger('备份下载失败，请重试');
    }
  }

  const isAdmin = user.role === 'admin';

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return summaries.filter((s) => {
      if (phaseFilter !== 'all' && s.phase.kind !== phaseFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.city.toLowerCase().includes(q) ||
        s.cities.some((c) => c.toLowerCase().includes(q)) ||
        s.departureCity.toLowerCase().includes(q)
      );
    });
  }, [summaries, search, phaseFilter]);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const imported = await readTripFile(file, new Set(summaries.map((s) => s.id)));
      const res = await importTripsAction(imported);
      if (!res.ok) {
        toast.danger(res.message);
        return;
      }
      toast.success(`已导入 ${res.tripIds.length} 个行程`);
      router.refresh();
      if (res.tripIds[0]) router.push(`/trip/${encodeURIComponent(res.tripIds[0])}/plan`);
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '导入行程文件失败');
    }
  };

  const handleCreateTrip = async (trip: TripPlan) => {
    const res = await createTripAction(trip);
    if (!res.ok) {
      toast.danger(res.message);
      return;
    }
    setShowNewModal(false);
    router.push(`/trip/${encodeURIComponent(res.tripId)}/plan`);
    router.refresh();
  };

  const handleLoadDemo = async () => {
    const id = generateTripId(new Set(summaries.map((s) => s.id)));
    const res = await createTripAction({ ...createSampleQuanzhouTrip(), id, updatedAt: Date.now() });
    if (!res.ok) {
      toast.danger(res.message);
      return;
    }
    toast.success('已创建示例行程');
    router.push(`/trip/${encodeURIComponent(res.tripId)}/plan`);
    router.refresh();
  };

  const handleCommitRename = async (tripId: string) => {
    const next = renameDraft.trim();
    if (!next) {
      setRenamingId(null);
      return;
    }
    setBusyId(tripId);
    try {
      const res = await renameTripAction(tripId, next);
      if (!res.ok) toast.danger(res.message);
      else router.refresh();
    } finally {
      setBusyId(null);
      setRenamingId(null);
    }
  };

  const handleDuplicate = async (tripId: string) => {
    setBusyId(tripId);
    try {
      const res = await duplicateTripAction(tripId);
      if (!res.ok) toast.danger(res.message);
      else {
        toast.success('已复制行程');
        router.refresh();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (tripId: string) => {
    setBusyId(tripId);
    try {
      const res = await deleteTripAction(tripId);
      if (!res.ok) toast.danger(res.message);
      else {
        toast.success('已删除行程');
        router.refresh();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleLeave = async (tripId: string) => {
    setBusyId(tripId);
    try {
      const res = await leaveTripAction(tripId);
      if (!res.ok) toast.danger(res.message);
      else {
        toast.success('已退出协作行程');
        router.refresh();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSignOut = async () => {
    await logoutSession();
    router.replace('/login');
    router.refresh();
  };

  const handleSaveConfig = async (nextCfg: AmapConfig) => {
    const res = await saveServiceConfigAction(nextCfg as unknown as Record<string, unknown>);
    if (!res.ok) throw new Error(res.message);
    setConfig(res.config as AmapConfig);
    return res.config as AmapConfig;
  };

  return (
    <div className="min-h-dvh tripmap-ambient-bg">
      <header className="sticky top-0 z-30 border-b border-hairline/70 bg-background/80 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/tripmap.svg" alt="TripMap" className="w-8 h-8 rounded-xl shrink-0" />
            <div className="min-w-0">
              <div className="text-base font-extrabold tracking-tight text-foreground leading-none">
                TripMap
              </div>
              <div className="text-[11px] text-muted truncate mt-0.5">
                {user.displayName} 的旅行空间
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle />
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleImportFile}
            />
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onPress={() => fileInputRef.current?.click()}
              aria-label="导入行程文件"
              className="rounded-xl text-xs font-semibold gap-1.5 max-sm:min-w-8 max-sm:px-1"
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">导入 JSON</span>
            </Button>
            {featured && (
              <Button variant="ghost" size="sm" aria-label="备份全部行程" onPress={() => void backup()}
                className="rounded-xl text-xs font-semibold gap-1.5 max-sm:min-w-8 max-sm:px-1">
                <Download className="size-4" /><span className="hidden sm:inline">全部备份</span>
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              type="button"
              onPress={() => setShowNewModal(true)}
              className="rounded-xl text-xs font-semibold gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              新建行程
            </Button>
            <button
              type="button"
              onClick={() => {
                setAccountTab('profile');
                setShowAccountModal(true);
              }}
              aria-label="账号设置"
              className="rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <PersonAvatar name={user.displayName} src={user.avatarUrl} className="w-8 h-8 text-xs" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {featured && (
          <section ref={heroSection} className="space-y-5 scroll-mt-20">
            <div>
              <p className="text-sm text-muted">{greeting}，{user.displayName}</p>
              <h1 className="mt-1.5 text-3xl sm:text-[44px] font-semibold tracking-tight leading-tight">
                下一站，{featured.cities[0] || featured.city || featured.name}
                <span className="text-muted"> · {featured.phase.label}</span>
              </h1>
            </div>
            <div className="tripmap-card rounded-[28px] overflow-hidden grid lg:grid-cols-[1.45fr_1fr]">
              <Link href={`/trip/${encodeURIComponent(featured.id)}/plan`}
                className="relative min-h-[240px] sm:min-h-[320px] overflow-hidden group">
                <CityCover key={featured.id} seed={featured.cities[0] || featured.city || featured.id}
                  city={featured.cities[0] || featured.city} scrim showCredit
                  className="absolute! inset-0 w-full h-full transition-transform duration-500 group-hover:scale-[1.03]" />
                <div className="absolute inset-x-6 bottom-6 text-white">
                  <div className="flex flex-wrap gap-2 text-xs font-medium">
                    <span className="tm-glass-media px-3 py-1 rounded-full">{dateRange(featured)}</span>
                    <span className="tm-glass-media px-3 py-1 rounded-full">{featured.dayCount} 天 · {featured.travelersCount} 人</span>
                    {featured.departureCity && (
                      <span className="tm-glass-media px-3 py-1 rounded-full">{featured.departureCity}出发</span>
                    )}
                  </div>
                  <div className="text-2xl sm:text-3xl font-semibold mt-3 drop-shadow-xs">{featured.name}</div>
                </div>
              </Link>
              <div className="p-6 sm:p-7 flex flex-col justify-between gap-6">
                <dl className="grid grid-cols-2 gap-5">
                  {[
                    ['已排站点数', featured.stopCount], ['收藏地点', featured.placeCount],
                    ['天已排程', `${featured.plannedDays}/${featured.dayCount}`], ['备选/已订住宿', featured.hotelCount],
                  ].map(([label, value]) => (
                    <div key={label} className="flex flex-col-reverse">
                      <dt className="mt-0.5 text-xs text-muted">{label}</dt>
                      <dd className="text-2xl sm:text-3xl font-semibold tabular-nums">{value}</dd>
                    </div>
                  ))}
                </dl>
                <div>
                  <div className="flex justify-between text-xs text-muted mb-2">
                    每日进度<span>更新于 {formatUpdatedAt(featured.updatedAt)}</span>
                  </div>
                  <div className="grid grid-cols-5 gap-2">
                    {featured.progress.map(day => (
                      <div key={day.dayNumber}>
                        <RatioMeter label={`第 ${day.dayNumber} 天`} valueText={`${day.stops} 站`}
                          percent={day.stops * 20} color={day.color} background={`${day.color}22`} />
                        <div className="mt-1.5 text-[11px] text-muted">D{day.dayNumber} · {day.stops}站</div>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2.5">
                  <Button variant="primary" className="flex-1 rounded-full h-11 gap-1.5"
                    onPress={() => router.push(`/trip/${encodeURIComponent(featured.id)}/plan`)}>
                    继续规划 <ArrowRight className="size-4" />
                  </Button>
                  <Button variant="secondary" className="rounded-full h-11 gap-1.5" onPress={() => void backup(featured.id)}>
                    <Download className="size-4" />备份文件
                  </Button>
                </div>
              </div>
            </div>
          </section>
        )}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-2xl font-extrabold tracking-tight text-foreground">全部行程</h2>
            <p className="text-xs text-muted">
              共 {summaries.length} 个行程 · 点击封面预览行程
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SearchField
              aria-label="搜索行程"
              value={search}
              onChange={setSearch}
              className="w-full sm:w-56"
            >
              <SearchField.Group className="rounded-2xl">
                <SearchField.SearchIcon />
                <SearchField.Input placeholder="搜索标题或城市…" />
                <SearchField.ClearButton />
              </SearchField.Group>
            </SearchField>
            <Segments
              label="行程阶段筛选"
              value={phaseFilter}
              onChange={setPhaseFilter}
            >
              <ToggleButton id="all">全部 {summaries.length}</ToggleButton>
              <ToggleButton id="plan">筹备 {counts.plan}</ToggleButton>
              <ToggleButton id="road">进行中 {counts.road}</ToggleButton>
              <ToggleButton id="review">回顾 {counts.review}</ToggleButton>
            </Segments>
          </div>
        </div>

        {filtered.length === 0 ? (
          <Surface className="shadow-surface rounded-3xl p-10 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-accent-soft text-accent flex items-center justify-center mx-auto">
              <MapPin className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-foreground">
                {summaries.length === 0 ? '还没有任何行程' : '没有匹配的行程'}
              </h2>
              <p className="text-xs text-muted">
                {summaries.length === 0
                  ? '创建一个新行程、导入 JSON 备份，或者体验示例行程。'
                  : '试试清除搜索词或切换阶段筛选。'}
              </p>
            </div>
            {summaries.length === 0 && (
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onPress={() => setShowNewModal(true)}
                  className="rounded-xl font-semibold gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  创建新行程
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onPress={handleLoadDemo}
                  className="rounded-xl font-semibold gap-1.5"
                >
                  <Sparkles className="w-4 h-4" />
                  载入示例行程
                </Button>
              </div>
            )}
          </Surface>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filtered.map((summary) => {
              const phase = summary.phase.kind;
              const phaseLabel =
                phase === 'road' ? '进行中' : phase === 'review' ? '已结束' : '筹备中';
              const cityLabel = summary.cities.length > 0
                ? summary.cities.join(' · ')
                : summary.city || '未指定城市';
              const checklistRatio = summary.totalChecklistCount > 0
                ? Math.round((summary.checkedCount / summary.totalChecklistCount) * 100)
                : 0;
              const tripHref = `/trip/${encodeURIComponent(summary.id)}/plan`;
              const isOwner = summary.role === 'owner';

              return (
                <article
                  key={summary.id}
                  data-selected={summary.id === featured?.id}
                  className="group data-[selected=true]:ring-2 ring-accent rounded-3xl bg-surface shadow-surface overflow-hidden flex flex-col border border-hairline/70 hover:border-accent/40 transition-colors"
                >
                  <button type="button" aria-label={`预览行程 ${summary.name}`} aria-pressed={summary.id === featured?.id}
                    onClick={() => preview(summary.id)}
                    className="relative h-36 text-left block overflow-hidden bg-media-bg cursor-pointer">
                    <CityCover
                      seed={summary.cities[0] || summary.city || summary.id}
                      city={summary.cities[0] || summary.city}
                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/15 to-transparent" />
                    <div className="absolute top-3 left-3 flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-black/45 text-white backdrop-blur-sm">
                        {phaseLabel}
                      </span>
                      {summary.isShared && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-accent/85 text-white backdrop-blur-sm">
                          已分享
                        </span>
                      )}
                      {!isOwner && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-white/85 text-foreground backdrop-blur-sm inline-flex items-center gap-1">
                          <Users className="w-3 h-3" />
                          协作
                        </span>
                      )}
                    </div>
                    <div className="absolute bottom-3 left-3 right-3 text-white">
                      <div className="text-xs font-medium opacity-90 truncate">{cityLabel}</div>
                      <div className="text-lg font-extrabold leading-tight truncate mt-0.5">
                        {summary.name}
                      </div>
                    </div>
                  </button>

                  <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                    {renamingId === summary.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleCommitRename(summary.id);
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <Input
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          autoFocus
                          className="flex-1 text-sm"
                        />
                        <Button
                          type="submit"
                          size="sm"
                          variant="primary"
                          isDisabled={busyId === summary.id}
                          isIconOnly
                          aria-label="确认重命名"
                        >
                          <Check className="w-4 h-4" />
                        </Button>
                      </form>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between text-xs text-muted">
                          <span className="truncate">
                            {dateRange(summary)}
                          </span>
                          <span className="shrink-0 font-semibold text-ink-secondary">
                            {summary.dayCount} 天 · {summary.stopCount} 站
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                          <span className="inline-flex items-center gap-1">
                            <Users className="w-3 h-3" />
                            {summary.travelersCount} 人
                          </span>
                          {summary.hasFlight && (
                            <span className="inline-flex items-center gap-1">
                              <PlaneTakeoff className="w-3 h-3" />
                              含航班
                            </span>
                          )}
                          {summary.hasTrain && (
                            <span className="inline-flex items-center gap-1">
                              <TrainFront className="w-3 h-3" />
                              含铁路
                            </span>
                          )}
                          <span className="ml-auto opacity-80">
                            更新于 {formatUpdatedAt(summary.updatedAt)}
                          </span>
                        </div>
                        {summary.totalChecklistCount > 0 && (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px] text-muted">
                              <span>行前清单</span>
                              <span>
                                {summary.checkedCount}/{summary.totalChecklistCount} ({checklistRatio}%)
                              </span>
                            </div>
                            <RatioMeter
                              label="行前清单完成度"
                              percent={checklistRatio}
                              color="var(--accent)"
                            />
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-2 border-t border-hairline">
                      <div className="flex items-center gap-1">
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingId(summary.id);
                              setRenameDraft(summary.name);
                            }}
                            aria-label="重命名"
                            className="p-1.5 rounded-lg text-muted hover:text-foreground hover:bg-surface-secondary"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDuplicate(summary.id)}
                          disabled={busyId === summary.id}
                          aria-label="复制行程"
                          className="p-1.5 rounded-lg text-muted hover:text-foreground hover:bg-surface-secondary"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" onClick={() => void backup(summary.id)} aria-label="备份行程"
                          className="p-1.5 rounded-lg text-muted hover:bg-surface-secondary">
                          <Download className="size-3.5" />
                        </button>
                        {isOwner ? (
                          <ConfirmAction
                            title="删除行程"
                            description={`确定要删除「${summary.name}」吗？此操作无法撤销。`}
                            action="删除"
                            onConfirm={() => void handleDelete(summary.id)}
                          >
                            <button
                              type="button"
                              aria-label="删除行程"
                              className="p-1.5 rounded-lg text-muted hover:text-danger hover:bg-danger-soft"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </ConfirmAction>
                        ) : (
                          <ConfirmAction
                            title="退出协作行程"
                            description={`确定退出「${summary.name}」吗？`}
                            action="退出"
                            onConfirm={() => void handleLeave(summary.id)}
                          >
                            <button
                              type="button"
                              aria-label="退出协作行程"
                              className="p-1.5 rounded-lg text-muted hover:text-danger hover:bg-danger-soft"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                            </button>
                          </ConfirmAction>
                        )}
                      </div>

                      <Link
                        href={tripHref}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:text-accent-hover"
                      >
                        打开行程
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {showNewModal && (
        <NewTripModal
          isOpen={showNewModal}
          config={config}
          onClose={() => setShowNewModal(false)}
          onCreateTrip={(trip) => void handleCreateTrip(trip)}
        />
      )}

      {showAccountModal && (
        <AccountModal
          user={user}
          oauthProviders={oauthProviders}
          initialTab={accountTab}
          onClose={() => setShowAccountModal(false)}
          onUserUpdated={setUser}
          hasUnsavedChanges={async () => false}
          onLogout={handleSignOut}
          serviceConfig={
            isAdmin
              ? {
                  config,
                  onSave: async (nextCfg) => {
                    await handleSaveConfig(nextCfg);
                  },
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
