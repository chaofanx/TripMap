import { Button, Input, SearchField, Surface, ToggleButton } from '@heroui/react';
import { PersonAvatar } from '@/components/ui/PersonAvatar';
import { RatioMeter } from '@/components/ui/RatioMeter';
import { Segments } from '@/components/ui/ChoiceGroup';
import { tripPhase } from '../utils/tripPhase';
import type React from 'react';
import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Crown,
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
  UserPlus,
  Users,
} from 'lucide-react';
import {
  isTrainTransport,
  type TripPlan,
  type TripRole,
} from '../types/trip';
import type { AuthUser } from '../services/authService';
import { formatTripDateRange } from '../utils/dayFormat';
import { formatTripCitiesLabel, getTripCities } from '../utils/geo';
import {
  downloadAllTripsJson,
  downloadTripJson,
  readTripFile,
} from '../utils/tripFiles';
import { CityCover } from './ui/CityCover';
import { ConfirmAction } from './ui/ConfirmAction';
import { ThemeToggle } from './ui/ThemeToggle';

interface TripsHomePageProps {
  trips: TripPlan[];
  tripRoles?: Record<string, TripRole>;
  activeTripId: string;
  currentUser: AuthUser | null;
  savingDb: boolean;
  saveNotice: React.ReactNode;
  today: string;
  onOpenTrip: (tripId: string) => void;
  onCreateNewTrip: () => void;
  onImportTrips: (imported: TripPlan[]) => void;
  onDuplicateTrip: (trip: TripPlan) => void;
  onRenameTrip: (tripId: string, newName: string) => void;
  onDeleteTrip: (tripId: string) => void;
  onLeaveTrip?: (tripId: string) => Promise<void>;
  onLoadDemoTrip: () => void;
  onOpenAccountSettings: (tab?: 'profile' | 'admin') => void;
}

type PhaseFilter = 'all' | 'plan' | 'road' | 'review';

function formatUpdatedAt(ts?: number): string {
  if (!ts) return '刚刚';
  try {
    return new Date(ts).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function getGreeting(): string {
  const h = new Date().getHours();
  if (h < 6) return '夜深了';
  if (h < 12) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

export const TripsHomePage: React.FC<TripsHomePageProps> = ({
  trips,
  tripRoles = {},
  activeTripId,
  currentUser,
  savingDb,
  saveNotice,
  today,
  onOpenTrip,
  onCreateNewTrip,
  onImportTrips,
  onDuplicateTrip,
  onRenameTrip,
  onDeleteTrip,
  onLeaveTrip,
  onLoadDemoTrip,
  onOpenAccountSettings,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const heroSectionRef = useRef<HTMLElement | null>(null);
  const [previewTripId, setPreviewTripId] = useState<string | null>(null);
  const [syncedActiveTripId, setSyncedActiveTripId] = useState(activeTripId);
  if (syncedActiveTripId !== activeTripId) {
    setSyncedActiveTripId(activeTripId);
    setPreviewTripId(null);
  }
  const [searchText, setSearchText] = useState('');
  const [phaseFilter, setPhaseFilter] = useState<PhaseFilter>('all');
  const [importNotice, setImportNotice] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const isAdmin = currentUser?.role === 'admin';

  // Pick featured trip for the Hero section (previewed trip, active trip, or first active/upcoming trip)
  const heroTrip = useMemo(() => {
    if (trips.length === 0) return null;
    if (previewTripId) {
      const byPreview = trips.find((t) => t.id === previewTripId);
      if (byPreview) return byPreview;
    }
    const byActive = trips.find((t) => t.id === activeTripId);
    if (byActive) return byActive;
    const onRoad = trips.find((t) => tripPhase(t.days, today).kind === 'road');
    if (onRoad) return onRoad;
    const upcoming = trips.find((t) => tripPhase(t.days, today).kind === 'plan');
    return upcoming || trips[0];
  }, [trips, previewTripId, activeTripId, today]);

  const handlePreviewTrip = (tripId: string) => {
    setPreviewTripId(tripId);
    const heroEl = heroSectionRef.current;
    if (!heroEl) return;
    const rect = heroEl.getBoundingClientRect();
    // Smoothly scroll back only when the hero section is mostly/fully scrolled out of view.
    if (rect.bottom < 260) {
      const prefersReducedMotion = window.matchMedia?.(
        '(prefers-reduced-motion: reduce)'
      ).matches;
      heroEl.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'start',
      });
    }
  };

  const filteredTrips = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return trips.filter((t) => {
      if (phaseFilter !== 'all' && tripPhase(t.days, today).kind !== phaseFilter) {
        return false;
      }
      if (!q) return true;
      const cities = getTripCities(t).join(' ');
      return (
        t.name.toLowerCase().includes(q) ||
        cities.toLowerCase().includes(q) ||
        (t.departureCity || '').toLowerCase().includes(q)
      );
    });
  }, [trips, searchText, phaseFilter, today]);

  const phaseCounts = useMemo(() => {
    const counts = { all: trips.length, plan: 0, road: 0, review: 0 };
    for (const t of trips) {
      counts[tripPhase(t.days, today).kind] += 1;
    }
    return counts;
  }, [trips, today]);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const existingIds = new Set(trips.map((t) => t.id));
      const imported = await readTripFile(file, existingIds);
      onImportTrips(imported);
      setImportNotice({
        ok: true,
        text:
          imported.length === 1
            ? `已成功导入行程「${imported[0].name}」并同步到云端`
            : `已成功导入 ${imported.length} 个行程并同步到云端`,
      });
    } catch (err) {
      setImportNotice({
        ok: false,
        text: err instanceof Error ? err.message : '导入行程文件失败',
      });
    }
  };

  const heroCities = heroTrip ? getTripCities(heroTrip) : [];
  const heroPrimaryCity = heroCities[0] || heroTrip?.name || '';
  const heroPhase = heroTrip ? tripPhase(heroTrip.days, today) : null;
  const heroScheduledStops = heroTrip
    ? heroTrip.days.reduce((sum, d) => sum + d.stops.length, 0)
    : 0;
  const heroPlannedDays = heroTrip
    ? heroTrip.days.filter((d) => d.stops.length > 0).length
    : 0;
  const heroHotels = heroTrip
    ? heroTrip.places.filter((p) => p.category === 'hotel').length
    : 0;

  return (
    <div className="min-h-svh w-full tripmap-ambient-bg flex flex-col pb-[env(safe-area-inset-bottom,0px)] text-foreground">
      {/* Hidden shared JSON file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleImportFile}
        className="hidden"
      />

      {/* Fusion Frosted 60px Top Bar */}
      <header className="sticky top-0 z-20 tripmap-topbar pt-[env(safe-area-inset-top,0px)] shrink-0">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/tripmap.svg" alt="" className="size-8 shrink-0" />
            <span className="font-semibold tracking-tight text-[17px] text-foreground truncate">
              TripMap
            </span>
            <span className="hidden md:inline-flex items-center gap-1.5 ml-1 text-xs text-muted">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  savingDb ? 'bg-[#f59e0b] animate-pulse' : 'bg-[#12a150]'
                }`}
              />
              {savingDb ? '同步中...' : '云端已同步'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <Button
              variant="ghost"
              size="sm"
              type="button"
              aria-label="导入行程文件"
              onPress={() => fileInputRef.current?.click()}
              className="text-xs text-muted hover:text-foreground gap-1.5 rounded-full"
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">导入</span>
            </Button>

            {trips.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onPress={() => downloadAllTripsJson(trips, activeTripId)}
                className="hidden md:inline-flex text-xs text-muted hover:text-foreground gap-1.5 rounded-full"
                aria-label="将当前全部行程打包下载为一份备份文件"
              >
                <Download className="w-3.5 h-3.5" />
                备份
              </Button>
            )}

            {isAdmin && (
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onPress={() => onOpenAccountSettings('admin')}
                aria-label="生成邀请链接、管理熟人成员"
                className="hidden sm:inline-flex text-xs text-muted hover:text-foreground gap-1.5 rounded-full"
              >
                <UserPlus className="w-3.5 h-3.5" />
                邀请
              </Button>
            )}

            <ThemeToggle />

            <Button
              variant="primary"
              size="sm"
              type="button"
              onPress={onCreateNewTrip}
              className="tripmap-dark-pill text-xs sm:text-[13px] font-medium px-3.5 sm:px-4 h-9 gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              新建行程
            </Button>

            {currentUser && (
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onPress={() => onOpenAccountSettings('profile')}
                aria-label={`${currentUser.displayName} (@${currentUser.username}) · 账号与通行密钥设置`}
                className="pl-1 pr-2 sm:pr-2.5 h-9 rounded-full text-xs gap-1.5 min-w-0"
              >
                <PersonAvatar name={currentUser.displayName} src={currentUser.avatarUrl} className="size-7 rounded-full text-xs" />
                <span className="hidden md:inline max-w-[84px] truncate text-foreground font-medium">
                  {currentUser.displayName}
                </span>
                {isAdmin && (
                  <Crown className="w-3 h-3 text-warning hidden lg:inline" />
                )}
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-7 sm:pt-10 pb-12 space-y-8 sm:space-y-10">
        {saveNotice}

        {/* Import Feedback Banner */}
        {importNotice && (
          <Surface
            className={`rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-xs ${
              importNotice.ok
                ? 'bg-success-soft text-success-soft-foreground'
                : 'bg-danger-soft text-danger-soft-foreground'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {importNotice.ok ? (
                <Check className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{importNotice.text}</span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onPress={() => setImportNotice(null)}
              className="text-muted hover:text-foreground font-semibold"
            >
              关闭
            </Button>
          </Surface>
        )}

        {trips.length === 0 ? (
          /* Empty Database Onboarding */
          <div className="tripmap-card rounded-[28px] p-8 sm:p-14 text-center space-y-6 max-w-2xl mx-auto mt-6">
            <img src="/tripmap.svg" alt="" className="size-16 mx-auto" />
            <div className="space-y-2.5">
              <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight text-foreground">
                规划下一段旅程
              </h1>
              <p className="text-sm sm:text-base text-muted max-w-md mx-auto leading-relaxed">
                当前还没有行程。新建一份旅行规划、导入备份文件，或加载示例快速体验。
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Button
                type="button"
                variant="primary"
                onPress={onCreateNewTrip}
                className="rounded-full px-6 h-11 text-sm font-semibold gap-1.5"
              >
                <Plus className="w-4 h-4" />
                新建空白行程
              </Button>

              <Button
                type="button"
                variant="secondary"
                onPress={() => fileInputRef.current?.click()}
                className="rounded-full px-5 h-11 text-sm font-medium gap-1.5"
              >
                <Upload className="w-4 h-4 text-muted" />
                导入行程文件
              </Button>

              <Button
                type="button"
                variant="secondary"
                onPress={onLoadDemoTrip}
                className="rounded-full px-5 h-11 text-sm font-medium gap-1.5"
              >
                <Sparkles className="w-4 h-4 text-accent" />
                加载泉州示例
              </Button>
            </div>

            <div className="text-xs text-subtle pt-2">
              支持导入单行程文件（<code className="bg-surface-tertiary text-muted px-1.5 py-0.5 rounded">*_tripmap.json</code>）与工作区备份（<code className="bg-surface-tertiary text-muted px-1.5 py-0.5 rounded">trips.json</code>）
            </div>
          </div>
        ) : (
          <>
            {/* Editorial Greeting + Featured Hero Trip Card */}
            {heroTrip && heroPhase && (
              <section
                ref={heroSectionRef}
                className="space-y-5 sm:space-y-6 scroll-mt-20"
              >
                <div>
                  <p className="text-sm sm:text-[15px] text-muted">
                    {getGreeting()}
                    {currentUser?.displayName ? `，${currentUser.displayName}` : ''}
                  </p>
                  <h1 className="text-3xl sm:text-[44px] font-semibold tracking-tight leading-[1.12] text-foreground mt-1.5">
                    下一站，{heroPrimaryCity}
                    <span className="text-muted font-semibold">
                      {' '}
                      · {heroPhase.label}
                    </span>
                  </h1>
                </div>

                <div className="tripmap-card rounded-[28px] overflow-hidden grid grid-cols-1 lg:grid-cols-[1.45fr_1fr]">
                  {/* Scenic CityCover Visual */}
                  <button
                    type="button"
                    onClick={() => onOpenTrip(heroTrip.id)}
                    className="relative min-h-[240px] sm:min-h-[320px] w-full text-left overflow-hidden cursor-pointer group focus:outline-none"
                  >
                    <CityCover
                      seed={heroPrimaryCity || heroTrip.id}
                      city={heroCities[0]}
                      scrim
                      showCredit
                      className="w-full h-full block transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                    />
                    <div className="absolute inset-x-6 bottom-6 z-10 text-white">
                      <div className="flex flex-wrap gap-2">
                        <span className="tm-glass-media text-xs font-medium px-3 py-1 rounded-full">
                          {formatTripDateRange(heroTrip.days)}
                        </span>
                        <span className="tm-glass-media text-xs font-medium px-3 py-1 rounded-full">
                          {heroTrip.days.length} 天 · {heroTrip.travelersCount || 2} 人
                        </span>
                        {heroTrip.departureCity && (
                          <span className="tm-glass-media text-xs font-medium px-3 py-1 rounded-full inline-flex items-center gap-1">
                            {isTrainTransport(
                              heroTrip.outboundFlight || heroTrip.returnFlight
                            ) ? (
                              <TrainFront className="w-3 h-3" />
                            ) : (
                              <PlaneTakeoff className="w-3 h-3" />
                            )}
                            {heroTrip.departureCity}出发
                          </span>
                        )}
                      </div>
                      <div className="text-2xl sm:text-[30px] font-semibold tracking-tight mt-3 drop-shadow-xs">
                        {heroTrip.name}
                      </div>
                    </div>
                  </button>

                  {/* Right Stats + Daily Progress + Primary CTAs */}
                  <div className="p-6 sm:p-7 flex flex-col justify-between gap-6">
                    <div className="grid grid-cols-2 gap-x-5 gap-y-5">
                      <div>
                        <div className="text-2xl sm:text-[30px] font-semibold tracking-tight text-foreground tabular-nums">
                          {heroScheduledStops}
                        </div>
                        <div className="text-xs sm:text-[13px] text-muted mt-0.5">
                          已排站点数
                        </div>
                      </div>
                      <div>
                        <div className="text-2xl sm:text-[30px] font-semibold tracking-tight text-foreground tabular-nums">
                          {heroTrip.places.length}
                        </div>
                        <div className="text-xs sm:text-[13px] text-muted mt-0.5">
                          收藏地点
                        </div>
                      </div>
                      <div>
                        <div className="text-2xl sm:text-[30px] font-semibold tracking-tight text-foreground tabular-nums">
                          {heroPlannedDays}/{heroTrip.days.length}
                        </div>
                        <div className="text-xs sm:text-[13px] text-muted mt-0.5">
                          天已排程
                        </div>
                      </div>
                      <div>
                        <div className="text-2xl sm:text-[30px] font-semibold tracking-tight text-foreground tabular-nums">
                          {heroHotels}
                        </div>
                        <div className="text-xs sm:text-[13px] text-muted mt-0.5">
                          备选/已订住宿
                        </div>
                      </div>
                    </div>

                    {/* Day-colored Progress Bars */}
                    <div>
                      <div className="flex items-center justify-between text-xs text-muted mb-2">
                        <span>每日进度</span>
                        <span className="text-subtle">
                          {`更新于 ${formatUpdatedAt(heroTrip.updatedAt)}`}
                        </span>
                      </div>
                      <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
                        {heroTrip.days.slice(0, 5).map((d) => {
                          const fillPct =
                            d.stops.length === 0
                              ? 12
                              : Math.min(100, Math.round((d.stops.length / 5) * 100));
                          return (
                            <div key={d.id}>
                              <RatioMeter label={`第 ${d.dayNumber} 天`} valueText={`${d.stops.length} 站`}
                                percent={fillPct} color={d.color} background={`${d.color}22`} />
                              <div className="text-[11px] text-muted mt-1.5 font-medium tabular-nums truncate">
                                D{d.dayNumber}{' '}
                                <span className="text-subtle">{d.stops.length}站</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Hero CTAs */}
                    <div className="flex items-center gap-2.5 pt-1">
                      <Button
                        variant="primary"
                        type="button"
                        onPress={() => onOpenTrip(heroTrip.id)}
                        className="flex-1 rounded-full h-11 text-sm font-semibold gap-1.5"
                      >
                        继续规划
                        <ArrowRight className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="secondary"
                        type="button"
                        onPress={() => downloadTripJson(heroTrip)}
                        className="rounded-full h-11 px-4 text-sm font-medium gap-1.5"
                      >
                        <Download className="w-4 h-4 text-muted" />
                        备份文件
                      </Button>
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* All Trips Section Header + Segmented Phase Filter + Search */}
            <section className="space-y-5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex items-baseline gap-2.5">
                  <h2 className="text-2xl font-semibold tracking-tight text-foreground">
                    全部行程
                  </h2>
                  <span className="text-xs sm:text-sm text-muted tabular-nums">
                    共 {trips.length} 个
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {/* Segmented Phase Filter */}
                  <Segments label="行程阶段" value={phaseFilter} onChange={setPhaseFilter} className="gap-0.5">
                    {(
                      [
                        ['all', `全部 ${phaseCounts.all}`],
                        ['plan', `行前 ${phaseCounts.plan}`],
                        ['road', `行中 ${phaseCounts.road}`],
                        ['review', `已结束 ${phaseCounts.review}`],
                      ] as const
                    ).map(([key, label]) => (
                      <ToggleButton key={key} id={key} className="tabular-nums">{label}</ToggleButton>
                    ))}
                  </Segments>

                  {/* Sleek Search Input */}
                  <SearchField aria-label="筛选行程或城市" value={searchText} onChange={setSearchText} className="w-full sm:w-56">
                    <SearchField.Group className="h-9 rounded-xl bg-(--glass-bg-thick)">
                      <SearchField.SearchIcon className="size-3.5" />
                      <SearchField.Input placeholder="筛选行程或城市..." className="text-sm sm:text-xs" />
                      <SearchField.ClearButton aria-label="清空筛选" />
                    </SearchField.Group>
                  </SearchField>
                </div>
              </div>

              {/* Trip Cards Grid */}
              {filteredTrips.length === 0 ? (
                <div className="tripmap-card p-10 text-center text-sm text-muted">
                  {searchText.trim()
                    ? `没有匹配「${searchText}」的行程`
                    : '该分类下暂无行程'}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                  {filteredTrips.map((trip) => {
                    const cities = getTripCities(trip);
                    const citiesLabel = formatTripCitiesLabel(cities);
                    const isSelected = heroTrip?.id === trip.id;
                    const scheduledStops = trip.days.reduce(
                      (sum, d) => sum + d.stops.length,
                      0
                    );
                    const role = tripRoles[trip.id] ?? 'owner';
                    const isShared = role !== 'owner';
                    const phase = tripPhase(trip.days, today);

                    return (
                      <article
                        key={trip.id}
                        className={`tripmap-card tripmap-card-interactive p-2 flex flex-col ${
                          isSelected ? 'outline outline-accent/55' : ''
                        }`}
                      >
                        {/* Rounded Scenic CityCover */}
                        <div className="relative aspect-[16/10] rounded-[16px] overflow-hidden group">
                          <button
                            type="button"
                            onClick={() => handlePreviewTrip(trip.id)}
                            className="w-full h-full block cursor-pointer focus:outline-none"
                            aria-label={`预览行程 ${trip.name}`}
                            aria-pressed={isSelected}
                          >
                            <CityCover
                              seed={cities[0] || trip.id}
                              city={cities[0]}
                              className="w-full h-full block transition-transform duration-500 ease-out group-hover:scale-[1.04]"
                            />
                          </button>

                          {/* Frosted Status Badge */}
                          <span
                            className="pointer-events-none absolute left-2.5 top-2.5 px-2.5 py-1 rounded-full text-[11px] font-semibold tm-glass-media"
                          >
                            {phase.label}
                          </span>

                          {/* City Pill Bottom-Left */}
                          <span className="tm-glass-media pointer-events-none absolute left-2.5 bottom-2.5 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium max-w-[75%] truncate">
                            <MapPin className="w-3 h-3 shrink-0" />
                            {citiesLabel}
                          </span>

                          {isSelected && (
                            <span className="pointer-events-none absolute right-2.5 bottom-2.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-accent text-accent-foreground shadow-xs">
                              当前预览
                            </span>
                          )}

                          {isShared && (
                            <span className="pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold tm-glass-media">
                              <Users className="w-2.5 h-2.5" />
                              {role === 'admin' ? '协作管理员' : '协作'}
                            </span>
                          )}
                        </div>

                        {/* Card Body */}
                        <div className="px-2.5 pt-3.5 pb-2.5 flex-1 flex flex-col gap-3">
                          {renamingId === trip.id ? (
                            <form
                              data-trip-draft
                              onSubmit={(e) => {
                                e.preventDefault();
                                const trimmed = renameDraft.trim();
                                if (trimmed) onRenameTrip(trip.id, trimmed);
                                setRenamingId(null);
                              }}
                              className="flex items-center gap-1.5"
                            >
                              <Input
                                type="text"
                                autoFocus
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                className="flex-1 min-w-0 px-2.5 text-sm font-semibold"
                              />
                              <Button
                                variant="primary"
                                size="sm"
                                type="submit"
                                className="px-2.5 py-1 text-xs font-semibold min-w-0 rounded-full"
                              >
                                保存
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                type="button"
                                onPress={() => setRenamingId(null)}
                                className="px-2 py-1 text-muted text-xs min-w-0 rounded-full"
                              >
                                取消
                              </Button>
                            </form>
                          ) : (
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="text-[17px] font-semibold tracking-tight text-foreground leading-snug line-clamp-2 min-w-0">
                                <Button variant="ghost"
                                  type="button"
                                  onPress={() => handlePreviewTrip(trip.id)}
                                  className="h-auto px-0 text-[length:inherit] [font-weight:inherit] justify-start whitespace-normal text-left cursor-pointer hover:text-accent transition-colors"
                                >
                                  {trip.name}
                                </Button>
                              </h3>
                              <Button
                                variant="ghost"
                                isIconOnly
                                size="sm"
                                type="button"
                                onPress={() => {
                                  setRenamingId(trip.id);
                                  setRenameDraft(trip.name);
                                }}
                                aria-label="重命名行程"
                                className="p-1 text-subtle hover:text-accent shrink-0 min-w-0 rounded-full"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={() => handlePreviewTrip(trip.id)}
                            aria-label={`在顶部预览 ${trip.name}`}
                            className="flex-1 flex flex-col gap-3 text-left cursor-pointer focus:outline-none"
                          >
                            <p className="text-[13px] text-muted flex items-center flex-wrap gap-x-1.5 gap-y-0.5">
                              <span>{formatTripDateRange(trip.days)}</span>
                              <span className="text-subtle">·</span>
                              <span>{trip.days.length} 天</span>
                              <span className="text-subtle">·</span>
                              <span>{trip.travelersCount || 2} 人</span>
                              {trip.departureCity && (
                                <>
                                  <span className="text-subtle">·</span>
                                  <span>{trip.departureCity}出发</span>
                                </>
                              )}
                            </p>

                            {/* Day Color Progress Segments + Place Count */}
                            <div className="w-full flex items-center justify-between gap-3 pt-1 mt-auto">
                              <div
                                className="flex items-center gap-1"
                                title={`共 ${trip.days.length} 天`}
                              >
                                {trip.days.slice(0, 7).map((d) => (
                                  <span
                                    key={d.id}
                                    className="block h-1.5 w-4 rounded-full"
                                    style={{
                                      backgroundColor: d.color,
                                      opacity: d.stops.length > 0 ? 1 : 0.2,
                                    }}
                                  />
                                ))}
                                {trip.days.length > 7 && (
                                  <span className="text-[10px] text-subtle ml-0.5">
                                    +{trip.days.length - 7}
                                  </span>
                                )}
                              </div>

                              <span className="text-xs text-muted tabular-nums shrink-0">
                                {trip.places.length} 地点 · {scheduledStops} 站
                              </span>
                            </div>
                          </button>
                        </div>

                        {/* Card Footer */}
                        <div className="px-2.5 pt-2.5 pb-1.5 mt-1 border-t border-hairline flex items-center justify-between gap-1.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            type="button"
                            onPress={() => onOpenTrip(trip.id)}
                            className="text-xs font-semibold text-accent hover:bg-accent-soft rounded-full px-3 gap-1"
                          >
                            进入规划
                            <ArrowRight className="w-3.5 h-3.5" />
                          </Button>

                          <div className="flex items-center gap-1">
                            <Button
                              variant="ghost"
                              isIconOnly
                              size="sm"
                              type="button"
                              onPress={() => downloadTripJson(trip)}
                              aria-label="导出此行程的备份文件"
                              className="text-muted hover:text-foreground rounded-full min-w-0"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </Button>

                            <Button
                              variant="ghost"
                              isIconOnly
                              size="sm"
                              type="button"
                              onPress={() => onDuplicateTrip(trip)}
                              aria-label="复制一份行程方案"
                              className="text-muted hover:text-foreground rounded-full min-w-0"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </Button>

                            {isShared ? (
                              <ConfirmAction
                                title="退出协作行程"
                                description={`确定退出「${trip.name}」？退出后将不再显示在你的行程列表中，需要重新接受邀请才能加入。`}
                                action="确认退出"
                                onConfirm={() => void onLeaveTrip?.(trip.id)}
                              >
                                <Button
                                  variant="ghost"
                                  isIconOnly
                                  size="sm"
                                  type="button"
                                  aria-label="退出协作行程"
                                  className="text-muted hover:text-danger rounded-full min-w-0"
                                >
                                  <LogOut className="w-3.5 h-3.5" />
                                </Button>
                              </ConfirmAction>
                            ) : (
                              <ConfirmAction
                                title="删除行程"
                                description={`确定永久删除行程「${trip.name}」及其所有地点、排程与账单？此操作不可撤销。`}
                                action="确认删除"
                                onConfirm={() => onDeleteTrip(trip.id)}
                              >
                                <Button
                                  variant="ghost"
                                  isIconOnly
                                  size="sm"
                                  type="button"
                                  aria-label="删除行程"
                                  className="text-muted hover:text-danger rounded-full min-w-0"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              </ConfirmAction>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
};
