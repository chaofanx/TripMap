import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Copy,
  Database,
  Download,
  FolderOpen,
  KeyRound,
  Lock,
  MapPin,
  Pencil,
  PlaneTakeoff,
  Plus,
  Search,
  Sparkles,
  TrainFront,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import {
  isTrainTransport,
  type AmapConfig,
  type TripPlan,
} from '../types/trip';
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
  authEnabled: boolean;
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
  onLockSession: () => void;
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
  authEnabled,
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
  onLockSession,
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

  const hasAmapKey = Boolean(config.amapWebServiceKey || config.amapJsKey);
  const hasLlm = isLlmConfigured(config);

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
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-gradient-to-br from-orange-500 to-rose-500 text-white flex items-center justify-center font-black text-sm sm:text-base shadow-sm shrink-0">
              图
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-sm sm:text-base text-slate-900 truncate">
                  {readOnly ? 'TripMap · 随身路书' : 'TripMap · 行程管理主页'}
                </span>
                {!readOnly && (
                  <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-500/25 text-emerald-800 text-[11px] font-semibold">
                    <Database className="w-3 h-3" />
                    Prisma Postgres
                  </span>
                )}
                {!readOnly && savingDb && (
                  <span className="text-[11px] text-amber-700 font-semibold">
                    正在同步数据库...
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 hidden sm:block">
                管理你的全部旅行路书，支持导入导出 JSON、地图连线规划与 A4 裁切打印
              </p>
            </div>
          </div>

          {readOnly ? (
            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-orange-500/12 border border-orange-500/25 text-orange-800 text-[11px] font-bold shrink-0">
              只读浏览
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                shape="rounded"
                onClick={() => fileInputRef.current?.click()}
                className="bg-white/65 hover:bg-white/90 text-slate-800 border border-white/80 text-xs font-bold shadow-2xs cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-orange-600" />
                导入 JSON
              </Button>

              {trips.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  shape="rounded"
                  onClick={() => downloadAllTripsJson(trips, activeTripId)}
                  className="hidden md:inline-flex bg-white/45 hover:bg-white/75 text-slate-700 border border-white/60 text-xs font-semibold cursor-pointer"
                  title="将当前全部行程打包下载为一份 JSON 备份"
                >
                  <Download className="w-3.5 h-3.5" />
                  导出全部备份
                </Button>
              )}

              <Button
                type="button"
                variant="secondary"
                size="sm"
                shape="rounded"
                onClick={onOpenKeySettings}
                className={`text-xs font-bold border cursor-pointer ${
                  hasAmapKey
                    ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-900 hover:bg-emerald-500/20'
                    : 'bg-amber-500/15 border-amber-500/30 text-amber-950 hover:bg-amber-500/25'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {hasAmapKey ? '高德已连接' : '配置高德 / AI Key'}
                </span>
              </Button>

              <Button
                type="button"
                variant="default"
                size="sm"
                shape="rounded"
                onClick={onCreateNewTrip}
                className="bg-gradient-to-r from-orange-500 to-rose-500 hover:brightness-105 text-white text-xs font-bold shadow-sm cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                新建行程
              </Button>

              {authEnabled && (
                <Button
                  type="button"
                  variant="secondary"
                  size="icon-sm"
                  shape="rounded"
                  onClick={onLockSession}
                  title="锁定退出当前口令会话"
                  className="bg-white/60 hover:bg-white/85 border border-white/75 text-slate-600 cursor-pointer"
                >
                  <Lock className="w-4 h-4" />
                </Button>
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
            intensity="regular"
            className="rounded-3xl p-8 sm:p-12 text-center space-y-5 max-w-2xl mx-auto mt-6"
          >
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-orange-500 to-rose-500 text-white flex items-center justify-center font-black text-2xl mx-auto shadow-md">
              图
            </div>
            <div className="space-y-2">
              <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900">
                欢迎来到 TripMap 云端旅行路书
              </h1>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                {readOnly
                  ? '当前云端还没有保存的行程。请在电脑端创建或导入行程后，回到手机端随时查看路线与导航。'
                  : '当前 Prisma Postgres 数据库中还没有行程。你可以导入本地导出的 JSON 行程文件，或直接新建一份多城市旅行规划。'}
              </p>
            </div>

            {!readOnly && (
              <>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  <Button
                    type="button"
                    shape="rounded"
                    onClick={() => fileInputRef.current?.click()}
                    className="bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold shadow-sm cursor-pointer"
                  >
                    <Upload className="w-4 h-4 text-orange-400" />
                    导入已有 JSON 行程
                  </Button>

                  <Button
                    type="button"
                    shape="rounded"
                    onClick={onCreateNewTrip}
                    className="bg-gradient-to-r from-orange-500 to-rose-500 hover:brightness-105 text-white text-sm font-bold shadow-sm cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    新建空白行程
                  </Button>

                  <Button
                    type="button"
                    variant="secondary"
                    shape="rounded"
                    onClick={onLoadDemoTrip}
                    className="bg-white/70 hover:bg-white/95 border border-white/80 text-slate-800 text-sm font-semibold cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4 text-violet-600" />
                    加载泉州示例行程
                  </Button>
                </div>

                <div className="text-xs text-slate-500 pt-2">
                  支持导入单个行程导出文件（<code className="bg-white/70 px-1.5 py-0.5 rounded border border-white/80">*_tripmap.json</code>）以及工作区备份文件（<code className="bg-white/70 px-1.5 py-0.5 rounded border border-white/80">trips.json</code>）
                </div>
              </>
            )}
          </Glass>
        ) : (
          <>
            {/* Summary + Search Filter Bar */}
            <Glass
              intensity="regular"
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
                  AI 模型：{hasLlm ? `✅ ${config.llmModel}` : '未配置（可在 API 配置中填写）'}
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
                intensity="regular"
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
                      intensity="regular"
                      className={`rounded-2xl transition-all duration-200 flex flex-col overflow-hidden hover:-translate-y-0.5 ${
                        isActive
                          ? 'ring-2 ring-orange-400/70'
                          : ''
                      }`}
                    >
                      {/* Top Color Strip */}
                      <div className="h-1.5 w-full flex opacity-90">
                        {trip.days.length > 0 ? (
                          trip.days.map((d) => (
                            <div
                              key={d.id}
                              className="flex-1 h-full"
                              style={{ backgroundColor: d.color || '#f97316' }}
                            />
                          ))
                        ) : (
                          <div className="flex-1 h-full bg-orange-500" />
                        )}
                      </div>

                      <div className="p-5 flex-1 flex flex-col gap-3">
                        {/* City + Active Badge */}
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-orange-500/12 border border-orange-500/25 text-orange-800 text-[11px] font-bold truncate max-w-[200px]">
                            <MapPin className="w-3 h-3 text-orange-600 shrink-0" />
                            {citiesLabel}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500 shrink-0">
                            更新于 {formatUpdatedAt(trip.updatedAt)}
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
                              className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
                            >
                              保存
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenamingId(null)}
                              className="px-2 py-1 rounded-lg bg-white/70 text-slate-600 text-xs cursor-pointer"
                            >
                              取消
                            </button>
                          </form>
                        ) : (
                          <div className="flex items-start justify-between gap-2">
                            <h2
                              onClick={() => onOpenTrip(trip.id)}
                              className="text-base font-extrabold text-slate-900 leading-snug cursor-pointer hover:text-orange-600 line-clamp-2 transition-colors"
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
                                className="p-1 text-slate-400 hover:text-slate-700 hover:bg-white/60 rounded-lg cursor-pointer shrink-0 transition"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}

                        {/* Key Meta Tags */}
                        <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-700">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/60 border border-white/80 font-semibold">
                            <Calendar className="w-3 h-3 text-slate-500" />
                            {trip.startDate || '日期待定'} · {trip.days.length}天
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/60 border border-white/80 font-semibold">
                            <Users className="w-3 h-3 text-slate-500" />
                            {trip.travelersCount || 2}人
                          </span>
                          {trip.departureCity && (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg font-semibold border ${
                                isTrainTransport(
                                  trip.outboundFlight || trip.returnFlight
                                )
                                  ? 'bg-violet-500/10 border-violet-400/25 text-violet-900'
                                  : 'bg-sky-500/10 border-sky-400/25 text-sky-900'
                              }`}
                            >
                              {isTrainTransport(
                                trip.outboundFlight || trip.returnFlight
                              ) ? (
                                <TrainFront className="w-3 h-3 text-violet-600" />
                              ) : (
                                <PlaneTakeoff className="w-3 h-3 text-sky-600" />
                              )}
                              {trip.departureCity}出发
                              {trip.outboundFlight?.flightNo
                                ? ` ${trip.outboundFlight.flightNo}`
                                : ''}
                            </span>
                          )}
                        </div>

                        {/* Day Preview List */}
                        <div className="bg-white/48 border border-white/75 rounded-xl p-2.5 space-y-1 text-[11px] flex-1">
                          <div className="flex items-center justify-between text-slate-600 font-semibold pb-1 border-b border-slate-900/6">
                            <span>📌 收藏 {trip.places.length} 处（已排 {scheduledStops} 站）</span>
                            <span>🏨 {hotelCount} 家住宿</span>
                          </div>
                          {trip.days.slice(0, 4).map((d) => (
                            <div
                              key={d.id}
                              className="flex items-center gap-1.5 text-slate-700"
                            >
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: d.color }}
                              />
                              <span className="font-bold shrink-0">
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
                              + 还有 {trip.days.length - 4} 天...
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Card Footer Actions */}
                      <div className="px-5 py-3 bg-white/35 border-t border-white/60 flex items-center justify-between gap-2">
                        <Button
                          type="button"
                          size="sm"
                          shape="rounded"
                          onClick={() => onOpenTrip(trip.id)}
                          className="flex-1 bg-slate-900/92 hover:bg-slate-900 text-white text-xs font-bold shadow-xs cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-orange-400" />
                          {readOnly ? '打开随身路书' : '进入地图规划'}
                        </Button>

                        {!readOnly && (
                          <>
                            <button
                              type="button"
                              onClick={() => downloadTripJson(trip)}
                              title="导出此行程的 JSON 文件"
                              className="p-2 rounded-xl border border-white/80 bg-white/65 hover:bg-white/95 text-slate-700 cursor-pointer transition"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => onDuplicateTrip(trip)}
                              title="复制一份行程方案"
                              className="p-2 rounded-xl border border-white/80 bg-white/65 hover:bg-white/95 text-slate-700 cursor-pointer transition"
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
                                className="px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                              >
                                确认删
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(trip.id)}
                                title="删除行程"
                                className="p-2 rounded-xl border border-white/80 bg-white/65 hover:bg-rose-50 hover:border-rose-200 text-slate-500 hover:text-rose-600 cursor-pointer transition"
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
