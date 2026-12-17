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
} from '../types/trip';
import type { AuthUser } from '../services/authService';
import { formatTripCitiesLabel, getTripCities } from '../utils/geo';
import {
  downloadAllTripsJson,
  downloadTripJson,
  parseImportedTripsJson,
} from '../utils/tripImport';
import { isLlmConfigured } from '../services/llmService';
import { Glass } from '@/components/glass/glass';
import { Button } from '@/components/glass/button';

interface TripsHomePageProps {
  trips: TripPlan[];
  activeTripId: string;
  config: AmapConfig;
  currentUser: AuthUser | null;
  savingDb: boolean;
  dbError: string | null;
  readOnly?: boolean;
  onRetrySaveDb: () => void;
  onOpenTrip: (tripId: string) => void;
  onCreateNewTrip: () => void;
  onImportTrips: (imported: TripPlan[]) => void;
  onDuplicateTrip: (trip: TripPlan) => void;
  onRenameTrip: (tripId: string, newName: string) => void;
  onDeleteTrip: (tripId: string) => void;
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
  activeTripId,
  config,
  currentUser,
  savingDb,
  dbError,
  readOnly = false,
  onRetrySaveDb,
  onOpenTrip,
  onCreateNewTrip,
  onImportTrips,
  onDuplicateTrip,
  onRenameTrip,
  onDeleteTrip,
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

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const existingIds = new Set(trips.map((t) => t.id));
        const imported = parseImportedTripsJson(
          String(reader.result || ''),
          existingIds
        );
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
    reader.onerror = () => {
      setImportNotice({ ok: false, text: '读取本地文件失败，请重试' });
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  return (
    <div className="h-dvh w-screen tripmap-ambient-bg flex flex-col overflow-y-auto safe-pb">
      {/* Hidden shared JSON file input */}
      {!readOnly && (
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleImportFile}
          className="hidden"
        />
      )}

      {/* Top Floating Liquid Glass Navigation Bar */}
      <div className="sticky top-0 z-20 px-3 sm:px-6 pt-3 pb-1 shrink-0 safe-pt">
        <Glass
          variant="liquid"
          className="max-w-6xl mx-auto rounded-2xl px-4 sm:px-5 h-14 sm:h-16 flex items-center justify-between gap-3 sm:gap-4"
        >
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl glass-btn-primary flex items-center justify-center font-bold text-sm sm:text-base shrink-0">
              图
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold tracking-tight text-sm sm:text-base text-slate-900 truncate">
                  {readOnly ? 'TripMap · 随身路书' : 'TripMap'}
                </span>
                {!readOnly && (
                  <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/45 border border-white/65 text-slate-600 text-[11px] font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    Prisma Postgres
                  </span>
                )}
                {!readOnly && savingDb && (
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

          {readOnly ? (
            <div className="flex items-center gap-2 shrink-0">
              <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-white/50 border border-white/65 text-slate-700 text-[11px] font-semibold">
                只读浏览
              </span>
              {currentUser && (
                <button
                  type="button"
                  onClick={() => onOpenAccountSettings('profile')}
                  title="账号与登录设置"
                  className="pl-1 pr-2.5 py-1 rounded-full glass-btn text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {currentUser.avatarUrl ? (
                    <img
                      src={currentUser.avatarUrl}
                      alt={currentUser.displayName}
                      className="w-5 h-5 rounded-full object-cover"
                    />
                  ) : (
                    <span className="w-5 h-5 rounded-full bg-[#4A6FA5] text-white text-[10px] font-bold flex items-center justify-center">
                      {currentUser.displayName.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="max-w-[72px] truncate">{currentUser.displayName}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3.5 py-1.5 rounded-full glass-btn text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-[#4A6FA5]" />
                导入 JSON
              </button>

              {trips.length > 0 && (
                <button
                  type="button"
                  onClick={() => downloadAllTripsJson(trips, activeTripId)}
                  className="hidden md:inline-flex px-3 py-1.5 rounded-full glass-btn text-xs font-medium items-center gap-1.5 cursor-pointer"
                  title="将当前全部行程打包下载为一份 JSON 备份"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  全部备份
                </button>
              )}

              <button
                type="button"
                onClick={onOpenKeySettings}
                className="px-3 py-1.5 rounded-full glass-btn text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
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
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => onOpenAccountSettings('admin')}
                  title="生成邀请链接、管理熟人成员"
                  className="hidden sm:inline-flex px-3 py-1.5 rounded-full glass-btn text-xs font-semibold items-center gap-1.5 cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5 text-[#4A6FA5]" />
                  邀请熟人
                </button>
              )}

              <button
                type="button"
                onClick={onCreateNewTrip}
                className="px-3.5 py-1.5 rounded-full glass-btn-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                新建行程
              </button>

              {currentUser && (
                <button
                  type="button"
                  onClick={() => onOpenAccountSettings('profile')}
                  title={`${currentUser.displayName} (@${currentUser.username}) · 账号与通行密钥设置`}
                  className="pl-1.5 pr-3 py-1 rounded-full glass-btn text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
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
                </button>
              )}
            </div>
          )}
        </Glass>
      </div>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-5">
        {/* Database Sync Error Banner */}
        {!readOnly && dbError && (
          <Glass
            intensity="regular"
            tint="destructive"
            className="rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-950"
          >
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>数据库写入失败：{dbError}</span>
            </div>
            <Button
              type="button"
              size="xs"
              shape="rounded"
              onClick={onRetrySaveDb}
              className="bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
            >
              重试保存
            </Button>
          </Glass>
        )}

        {/* Import Feedback Banner */}
        {importNotice && (
          <Glass
            intensity="regular"
            className={`rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-xs ${
              importNotice.ok
                ? '[--glass-bg:rgba(236,253,245,0.75)] text-emerald-950'
                : '[--glass-bg:rgba(255,241,242,0.78)] text-rose-950'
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
            <button
              type="button"
              onClick={() => setImportNotice(null)}
              className="text-slate-600 hover:text-slate-900 font-bold cursor-pointer"
            >
              关闭
            </button>
          </Glass>
        )}

        {trips.length === 0 ? (
          /* Empty Database Onboarding */
          <Glass
            intensity="default"
            className="rounded-3xl p-8 sm:p-12 text-center space-y-5 max-w-2xl mx-auto mt-6"
          >
            <div className="w-14 h-14 rounded-2xl bg-slate-900/90 text-white flex items-center justify-center font-bold text-xl mx-auto shadow-sm">
              图
            </div>
            <div className="space-y-2">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                欢迎来到 TripMap
              </h1>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                {readOnly
                  ? '当前云端还没有保存的行程。请在电脑端创建或导入行程后，回到手机端随时查看路线与导航。'
                  : '当前云端数据库中还没有行程。你可以导入本地 JSON 行程文件，或直接新建一份多城市旅行规划。'}
              </p>
            </div>

            {!readOnly && (
              <>
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                  <Button
                    type="button"
                    shape="rounded"
                    onClick={onCreateNewTrip}
                    className="bg-slate-900/90 hover:bg-slate-900 text-white text-sm font-semibold shadow-xs cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    新建空白行程
                  </Button>

                  <Button
                    type="button"
                    variant="secondary"
                    shape="rounded"
                    onClick={() => fileInputRef.current?.click()}
                    className="bg-white/55 hover:bg-white/85 border border-white/75 text-slate-800 text-sm font-semibold cursor-pointer"
                  >
                    <Upload className="w-4 h-4 text-slate-600" />
                    导入 JSON 行程
                  </Button>

                  <Button
                    type="button"
                    variant="secondary"
                    shape="rounded"
                    onClick={onLoadDemoTrip}
                    className="bg-white/45 hover:bg-white/75 border border-white/65 text-slate-700 text-sm font-medium cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4 text-slate-500" />
                    加载泉州示例
                  </Button>
                </div>

                <div className="text-xs text-slate-500 pt-2">
                  支持导入单行程文件（<code className="bg-white/55 px-1.5 py-0.5 rounded border border-white/70">*_tripmap.json</code>）与工作区备份（<code className="bg-white/55 px-1.5 py-0.5 rounded border border-white/70">trips.json</code>）
                </div>
              </>
            )}
          </Glass>
        ) : (
          <>
            {/* Summary + Search Filter Bar */}
            <Glass
              intensity="default"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-3.5"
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
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="筛选行程名称或城市..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl tripmap-glass-input text-base sm:text-xs text-slate-800"
                />
              </div>
            </Glass>

            {/* Trip Cards Grid */}
            {filteredTrips.length === 0 ? (
              <Glass
                intensity="default"
                className="rounded-2xl p-10 text-center text-sm text-slate-600"
              >
                没有匹配「{searchText}」的行程
              </Glass>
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

                  return (
                    <Glass
                      key={trip.id}
                      intensity="default"
                      className={`rounded-2xl transition-all duration-200 flex flex-col overflow-hidden hover:-translate-y-0.5 ${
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
                        {!readOnly && renamingId === trip.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              const trimmed = renameDraft.trim();
                              if (trimmed) onRenameTrip(trip.id, trimmed);
                              setRenamingId(null);
                            }}
                            className="flex items-center gap-1.5"
                          >
                            <input
                              type="text"
                              autoFocus
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              className="flex-1 px-2.5 py-1 rounded-lg tripmap-glass-input text-sm font-bold text-slate-900"
                            />
                            <button
                              type="submit"
                              className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
                            >
                              保存
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenamingId(null)}
                              className="px-2 py-1 rounded-lg bg-white/60 text-slate-600 text-xs cursor-pointer"
                            >
                              取消
                            </button>
                          </form>
                        ) : (
                          <div className="flex items-start justify-between gap-2">
                            <h2
                              onClick={() => onOpenTrip(trip.id)}
                              className="text-base font-bold tracking-tight text-slate-900 leading-snug cursor-pointer hover:text-slate-600 line-clamp-2 transition-colors"
                            >
                              {trip.name}
                            </h2>
                            {!readOnly && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingId(trip.id);
                                  setRenameDraft(trip.name);
                                }}
                                title="重命名行程"
                                className="p-1 text-slate-400 hover:text-slate-800 hover:bg-white/55 rounded-lg cursor-pointer shrink-0 transition"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}

                        {/* Key Meta Tags */}
                        <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/45 border border-white/65 font-medium">
                            <Calendar className="w-3 h-3 text-slate-400" />
                            {trip.startDate || '日期待定'} · {trip.days.length}天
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
                        <button
                          type="button"
                          onClick={() => onOpenTrip(trip.id)}
                          className="flex-1 py-2 px-3 rounded-full glass-btn-active hover:!bg-[#4A6FA5]/20 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          {readOnly ? '打开随身路书' : '进入地图规划'}
                        </button>

                        {!readOnly && (
                          <>
                            <button
                              type="button"
                              onClick={() => downloadTripJson(trip)}
                              title="导出此行程的 JSON 文件"
                              className="p-2 rounded-full glass-btn text-slate-600 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => onDuplicateTrip(trip)}
                              title="复制一份行程方案"
                              className="p-2 rounded-full glass-btn text-slate-600 cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>

                            {confirmDeleteId === trip.id ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteTrip(trip.id);
                                  setConfirmDeleteId(null);
                                }}
                                onBlur={() => setConfirmDeleteId(null)}
                                className="px-2.5 py-1.5 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-700 text-[11px] font-semibold cursor-pointer"
                              >
                                确认删
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(trip.id)}
                                title="删除行程"
                                className="p-2 rounded-full glass-btn text-slate-500 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </Glass>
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
