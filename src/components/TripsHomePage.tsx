import { Button, Card, Input, Surface } from '@heroui/react';
import { tripPhase } from '../utils/tripPhase';
import type React from 'react';
import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Copy,
  Crown,
  Download,
  FolderOpen,
  KeyRound,
  LogOut,
  MapPin,
  Pencil,
  PlaneTakeoff,
  Plus,
  Search,
  Sparkles,
  TrainFront,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  isTrainTransport,
  type AmapConfig,
  type TripPlan,
  type TripRole,
} from '../types/trip';
import type { AuthUser } from '../services/authService';
import { formatTripCitiesLabel, getTripCities } from '../utils/geo';
import {
  downloadAllTripsJson,
  downloadTripJson,
  readTripFile,
} from '../utils/tripFiles';
import { isLlmConfigured } from '../services/llmService';

interface TripsHomePageProps {
  trips: TripPlan[];
  tripRoles?: Record<string, TripRole>;
  activeTripId: string;
  config: AmapConfig;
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
  onOpenKeySettings: () => void;
  onOpenAccountSettings: (tab?: 'profile' | 'admin') => void;
}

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

export const TripsHomePage: React.FC<TripsHomePageProps> = ({
  trips,
  tripRoles = {},
  activeTripId,
  config,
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
  onOpenKeySettings,
  onOpenAccountSettings,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [searchText, setSearchText] = useState('');
  const [importNotice, setImportNotice] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const hasAmapKey = Boolean(
    config.amapWebServiceConfigured || config.amapWebServiceKey || config.amapJsKey
  );
  const hasLlm = isLlmConfigured(config);
  const isAdmin = currentUser?.role === 'admin';

  const filteredTrips = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return trips;
    return trips.filter((t) => {
      const cities = getTripCities(t).join(' ');
      return (
        t.name.toLowerCase().includes(q) ||
        cities.toLowerCase().includes(q) ||
        (t.departureCity || '').toLowerCase().includes(q)
      );
    });
  }, [trips, searchText]);

  const totalStats = useMemo(() => {
    let totalDays = 0;
    let totalPlaces = 0;
    trips.forEach((t) => {
      totalDays += t.days.length;
      totalPlaces += t.places.length;
    });
    return { totalDays, totalPlaces };
  }, [trips]);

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
            ? `已成功导入行程「${imported[0].name}」并同步到数据库`
            : `已成功导入 ${imported.length} 个行程并同步到数据库`,
      });
    } catch (err) {
      setImportNotice({
        ok: false,
        text: err instanceof Error ? err.message : '导入 JSON 文件失败',
      });
    }
  };

  return (
    <div className="min-h-svh w-full tripmap-ambient-bg flex flex-col pb-[env(safe-area-inset-bottom,0px)]">
      {/* Hidden shared JSON file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleImportFile}
        className="hidden"
      />

      {/* Top Navigation Bar */}
      <div className="sticky top-0 z-20 px-3 sm:px-6 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-1 shrink-0">
        <Surface
          className="shadow-surface max-w-6xl mx-auto rounded-2xl px-3 sm:px-5 min-h-14 py-2 flex-wrap sm:h-16 flex items-center justify-between gap-3 sm:gap-4"
        >
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <img src="/tripmap.svg" alt="" className="size-8 sm:size-9 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold tracking-tight text-sm sm:text-base text-slate-900 truncate">
                  TripMap
                </span>
                <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/45 border border-white/65 text-slate-600 text-[11px] font-medium">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  Prisma Postgres
                </span>
                {savingDb && (
                  <span className="text-[11px] text-slate-500 font-medium">
                    同步中...
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 hidden sm:block">
                行程规划、地图连线与便携路书管理
              </p>
            </div>
          </div>

            <div className="flex flex-wrap items-center gap-1 sm:gap-2">
              <Button variant="secondary" size="sm"
                type="button"
                aria-label="导入 JSON" onPress={() => fileInputRef.current?.click()}
                className="text-xs gap-1.5"
              >
                <Upload className="w-3.5 h-3.5 text-[#4A6FA5]" />
                <span className="hidden sm:inline">导入 JSON</span>
              </Button>

              {trips.length > 0 && (
                <Button variant="secondary" size="sm"
                  type="button"
                  onPress={() => downloadAllTripsJson(trips, activeTripId)}
                  className="hidden md:inline-flex text-xs gap-1.5"
                  aria-label="将当前全部行程打包下载为一份 JSON 备份"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  全部备份
                </Button>
              )}

              <Button variant="secondary" size="sm"
                type="button"
                aria-label="API 配置" onPress={onOpenKeySettings}
                className="text-xs gap-1.5"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    hasAmapKey ? 'bg-emerald-500' : 'bg-[#B8925A]'
                  }`}
                />
                <KeyRound className="w-3.5 h-3.5 text-slate-500" />
                <span className="hidden sm:inline">
                  {hasAmapKey ? (isAdmin ? '高德已连接' : '共享服务') : 'API 配置'}
                </span>
              </Button>

              {isAdmin && (
                <Button variant="secondary" size="sm"
                  type="button"
                  onPress={() => onOpenAccountSettings('admin')}
                  aria-label="生成邀请链接、管理熟人成员"
                  className="hidden sm:inline-flex text-xs gap-1.5"
                >
                  <UserPlus className="w-3.5 h-3.5 text-[#4A6FA5]" />
                  邀请熟人
                </Button>
              )}

              <Button variant="primary" size="sm"
                type="button"
                onPress={onCreateNewTrip}
                className="text-xs gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                新建行程
              </Button>

              {currentUser && (
                <Button variant="secondary" size="sm"
                  type="button"
                  onPress={() => onOpenAccountSettings('profile')}
                  aria-label={`${currentUser.displayName} (@${currentUser.username}) · 账号与通行密钥设置`}
                  className="pl-1.5 pr-3 text-xs gap-1.5"
                >
                  {currentUser.avatarUrl ? (
                    <img
                      src={currentUser.avatarUrl}
                      alt={currentUser.displayName}
                      className="w-6 h-6 rounded-full object-cover border border-white/80"
                    />
                  ) : (
                    <span className="w-6 h-6 rounded-full bg-[#4A6FA5] text-white text-[11px] font-bold flex items-center justify-center">
                      {currentUser.displayName.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="hidden md:inline max-w-[88px] truncate text-slate-800">
                    {currentUser.displayName}
                  </span>
                  {isAdmin && <Crown className="w-3 h-3 text-amber-600 hidden lg:inline" />}
                </Button>
              )}
            </div>
        </Surface>
      </div>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-5">
        {saveNotice}

        {/* Import Feedback Banner */}
        {importNotice && (
          <Surface
            className={`rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-xs ${
              importNotice.ok
                ? 'bg-success-soft text-emerald-950'
                : 'bg-danger-soft text-rose-950'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {importNotice.ok ? (
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span>{importNotice.text}</span>
            </div>
            <Button variant="ghost" size="sm"
              type="button"
              onPress={() => setImportNotice(null)}
              className="text-slate-600 hover:text-slate-900 font-bold"
            >
              关闭
            </Button>
          </Surface>
        )}

        {trips.length === 0 ? (
          /* Empty Database Onboarding */
          <Surface
            className="shadow-surface rounded-3xl p-8 sm:p-12 text-center space-y-5 max-w-2xl mx-auto mt-6"
          >
            <img src="/tripmap.svg" alt="" className="size-14 mx-auto drop-shadow-sm" />
            <div className="space-y-2">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                欢迎来到 TripMap
              </h1>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                当前还没有行程。你可以导入 JSON 行程文件，或新建一份旅行规划。
              </p>
            </div>

            <>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                <Button
                  type="button"
                  onPress={onCreateNewTrip}
                  className="text-sm"
                >
                  <Plus className="w-4 h-4" />
                  新建空白行程
                </Button>

                <Button
                  type="button"
                  variant="secondary"
                  onPress={() => fileInputRef.current?.click()}
                  className="text-sm"
                >
                  <Upload className="w-4 h-4 text-slate-600" />
                  导入 JSON 行程
                </Button>

                <Button
                  type="button"
                  variant="secondary"
                  onPress={onLoadDemoTrip}
                  className="text-sm"
                >
                  <Sparkles className="w-4 h-4 text-slate-500" />
                  加载泉州示例
                </Button>
              </div>

              <div className="text-xs text-slate-500 pt-2">
                支持导入单行程文件（<code className="bg-white/55 px-1.5 py-0.5 rounded border border-white/70">*_tripmap.json</code>）与工作区备份（<code className="bg-white/55 px-1.5 py-0.5 rounded border border-white/70">trips.json</code>）
              </div>
            </>
          </Surface>
        ) : (
          <>
            {/* Summary + Search Filter Bar */}
            <Surface
              className="shadow-surface flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-3.5"
            >
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
                <span>
                  共 <strong className="text-slate-900 text-sm">{trips.length}</strong> 个行程
                </span>
                <span className="text-slate-300">|</span>
                <span>
                  累计 <strong className="text-slate-900">{totalStats.totalDays}</strong> 天行程 ·{' '}
                  <strong className="text-slate-900">{totalStats.totalPlaces}</strong> 个收藏地点
                </span>
                <span className="text-slate-300 hidden md:inline">|</span>
                <span className="hidden md:inline text-slate-500">
                  AI 模型：{hasLlm ? config.llmModel : '未配置'}
                </span>
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="筛选行程名称或城市..."
                  className="w-full pl-8 pr-3 text-base sm:text-xs"
                />
              </div>
            </Surface>

            {/* Trip Cards Grid */}
            {filteredTrips.length === 0 ? (
              <Surface
                className="shadow-surface rounded-2xl p-10 text-center text-sm text-slate-600"
              >
                没有匹配「{searchText}」的行程
              </Surface>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                {filteredTrips.map((trip) => {
                  const cities = getTripCities(trip);
                  const citiesLabel = formatTripCitiesLabel(cities);
                  const isActive = trip.id === activeTripId;
                  const scheduledStops = trip.days.reduce(
                    (sum, d) => sum + d.stops.length,
                    0
                  );
                  const hotelCount = trip.places.filter(
                    (p) => p.category === 'hotel'
                  ).length;
                  const role = tripRoles[trip.id] ?? 'owner';
                  const isShared = role !== 'owner';

                  return (
                    <Card
                      key={trip.id}
                      className={`gap-0 p-0 transition-all duration-200 flex flex-col overflow-hidden hover:-translate-y-0.5 ${
                        isActive
                          ? 'ring-1 ring-slate-900/18'
                          : ''
                      }`}
                    >
                      <div className="p-5 flex-1 flex flex-col gap-3">
                        {/* City + Updated Time */}
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/55 border border-white/70 text-slate-800 text-[11px] font-semibold truncate max-w-[200px]">
                            <MapPin className="w-3 h-3 text-slate-500 shrink-0" />
                            {citiesLabel}
                          </span>
                          <span className="text-[11px] text-slate-500 shrink-0">
                            {formatUpdatedAt(trip.updatedAt)}
                          </span>
                        </div>

                        {/* Title (or Inline Rename) */}
                        {renamingId === trip.id ? (
                          <form data-trip-draft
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
                              className="flex-1 min-w-0 px-2.5 text-sm font-bold"
                            />
                            <Button variant="primary" size="sm"
                              type="submit"
                              className="px-2.5 py-1 bg-slate-900 text-white text-xs font-semibold min-w-0"
                            >
                              保存
                            </Button>
                            <Button variant="ghost" size="sm"
                              type="button"
                              onPress={() => setRenamingId(null)}
                              className="px-2 py-1 bg-white/60 text-slate-600 text-xs min-w-0"
                            >
                              取消
                            </Button>
                          </form>
                        ) : (
                          <div className="flex items-start justify-between gap-2">
                            <h2
                              onClick={() => onOpenTrip(trip.id)}
                              className="text-base font-bold tracking-tight text-slate-900 leading-snug cursor-pointer hover:text-slate-600 line-clamp-2 transition-colors"
                            >
                              {trip.name}
                            </h2>
                            <Button variant="ghost" isIconOnly size="sm"
                              type="button"
                              onPress={() => {
                                setRenamingId(trip.id);
                                setRenameDraft(trip.name);
                              }}
                              aria-label="重命名行程"
                              className="p-1 text-slate-400 hover:text-slate-800 hover:bg-white/55 shrink-0 min-w-0"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        )}

                        {/* Key Meta Tags */}
                        <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                          <span className="rounded-lg bg-sky-100 text-sky-900 font-semibold px-2 py-1">{tripPhase(trip.days, today).label}</span>
                          {isShared && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#4A6FA5]/12 text-[#2E4D7B] font-semibold">
                              <Users className="w-3 h-3" />
                              {role === 'admin' ? '协作 · 管理员' : '协作行程'}
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/45 border border-white/65 font-medium">
                            <Calendar className="w-3 h-3 text-slate-400" />
                            {trip.days[0]?.date || '日期待定'} · {trip.days.length}天
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/45 border border-white/65 font-medium">
                            <Users className="w-3 h-3 text-slate-400" />
                            {trip.travelersCount || 2}人
                          </span>
                          {trip.departureCity && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/45 border border-white/65 font-medium text-slate-700">
                              {isTrainTransport(
                                trip.outboundFlight || trip.returnFlight
                              ) ? (
                                <TrainFront className="w-3 h-3 text-slate-500" />
                              ) : (
                                <PlaneTakeoff className="w-3 h-3 text-slate-500" />
                              )}
                              {trip.departureCity}出发
                              {trip.outboundFlight?.flightNo
                                ? ` ${trip.outboundFlight.flightNo}`
                                : ''}
                            </span>
                          )}
                        </div>

                        {/* Day Preview List */}
                        <div className="bg-white/35 border border-white/55 rounded-xl p-2.5 space-y-1 text-[11px] flex-1">
                          <div className="flex items-center justify-between text-slate-500 font-medium pb-1 border-b border-slate-900/[0.06]">
                            <span>收藏 {trip.places.length} 处 · 已排 {scheduledStops} 站</span>
                            <span>{hotelCount} 家住宿</span>
                          </div>
                          {trip.days.slice(0, 4).map((d) => (
                            <div
                              key={d.id}
                              className="flex items-center gap-1.5 text-slate-700"
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: d.color }}
                              />
                              <span className="font-semibold text-slate-800 shrink-0">
                                D{d.dayNumber}
                              </span>
                              <span className="truncate flex-1">
                                {d.title || '未命名'}
                              </span>
                              <span className="text-[10px] text-slate-500 shrink-0">
                                {d.stops.length}站
                              </span>
                            </div>
                          ))}
                          {trip.days.length > 4 && (
                            <div className="text-[10px] text-slate-500 text-right">
                              + 还有 {trip.days.length - 4} 天
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Card Footer Actions */}
                      <div className="px-5 py-3 bg-white/22 border-t border-slate-900/[0.06] flex items-center justify-between gap-2">
                        <Button variant="primary" size="sm"
                          type="button"
                          onPress={() => onOpenTrip(trip.id)}
                          className="flex-1 text-xs gap-1.5"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          打开行程
                        </Button>

                        <>
                          <Button variant="secondary" size="sm"
                            type="button"
                            onPress={() => downloadTripJson(trip)}
                            aria-label="导出此行程的 JSON 文件"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </Button>

                          <Button variant="secondary" size="sm"
                            type="button"
                            onPress={() => onDuplicateTrip(trip)}
                            aria-label="复制一份行程方案"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </Button>

                          {isShared ? (
                            confirmDeleteId === trip.id ? (
                              <Button variant="danger-soft" size="sm"
                                type="button"
                                onPress={() => {
                                  setConfirmDeleteId(null);
                                  void onLeaveTrip?.(trip.id);
                                }}
                                onBlur={() => setConfirmDeleteId(null)}
                                className="px-2.5 py-1.5 bg-rose-500/15 text-rose-700 text-[11px] font-semibold min-w-0"
                              >
                                确认退出
                              </Button>
                            ) : (
                              <Button variant="secondary" size="sm"
                                type="button"
                                onPress={() => setConfirmDeleteId(trip.id)}
                                aria-label="退出协作行程"
                                className="hover:text-rose-600"
                              >
                                <LogOut className="w-3.5 h-3.5" />
                              </Button>
                            )
                          ) : confirmDeleteId === trip.id ? (
                            <Button variant="danger-soft" size="sm"
                              type="button"
                              onPress={() => {
                                onDeleteTrip(trip.id);
                                setConfirmDeleteId(null);
                              }}
                              onBlur={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1.5 bg-rose-500/15 text-rose-700 text-[11px] font-semibold min-w-0"
                            >
                              确认删
                            </Button>
                          ) : (
                            <Button variant="secondary" size="sm"
                              type="button"
                              onPress={() => setConfirmDeleteId(trip.id)}
                              aria-label="删除行程"
                              className="hover:text-rose-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          )}
                        </>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
};
