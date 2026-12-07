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
    <div className="h-dvh w-screen bg-slate-100 flex flex-col overflow-y-auto safe-pb">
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

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-8 h-14 sm:h-16 flex items-center justify-between gap-3 sm:gap-4 shrink-0 safe-pt">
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
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-semibold">
                  <Database className="w-3 h-3" />
                  Prisma Postgres
                </span>
              )}
              {!readOnly && savingDb && (
                <span className="text-[11px] text-amber-600 font-semibold">
                  正在同步数据库...
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 hidden sm:block">
              管理你的全部旅行路书，支持导入导出 JSON、地图连线规划与 A4 裁切打印
            </p>
          </div>
        </div>

        {readOnly ? (
          <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-orange-50 border border-orange-200 text-orange-700 text-[11px] font-bold shrink-0">
            只读浏览
          </span>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-2xs"
            >
              <Upload className="w-3.5 h-3.5 text-orange-600" />
              导入 JSON
            </button>

            {trips.length > 0 && (
              <button
                type="button"
                onClick={() => downloadAllTripsJson(trips, activeTripId)}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold hidden md:flex items-center gap-1.5 cursor-pointer"
                title="将当前全部行程打包下载为一份 JSON 备份"
              >
                <Download className="w-3.5 h-3.5" />
                导出全部备份
              </button>
            )}

            <button
              type="button"
              onClick={onOpenKeySettings}
              className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                hasAmapKey
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                  : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {hasAmapKey ? '高德已连接' : '配置高德 / AI Key'}
              </span>
            </button>

            <button
              type="button"
              onClick={onCreateNewTrip}
              className="px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              新建行程
            </button>

            {authEnabled && (
              <button
                type="button"
                onClick={onLockSession}
                title="锁定退出当前口令会话"
                className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-8 py-4 sm:py-6 space-y-4 sm:space-y-5">
        {/* Database Sync Error Banner */}
        {!readOnly && dbError && (
          <div className="bg-rose-50 border border-rose-300 text-rose-900 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>数据库写入失败：{dbError}</span>
            </div>
            <button
              type="button"
              onClick={onRetrySaveDb}
              className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
            >
              重试保存
            </button>
          </div>
        )}

        {/* Import Feedback Banner */}
        {importNotice && (
          <div
            className={`rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-xs border ${
              importNotice.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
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
              className="text-slate-500 hover:text-slate-800 font-bold cursor-pointer"
            >
              关闭
            </button>
          </div>
        )}

        {trips.length === 0 ? (
          /* Empty Database Onboarding */
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-8 sm:p-12 text-center space-y-5 max-w-2xl mx-auto mt-6">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-orange-500 to-rose-500 text-white flex items-center justify-center font-black text-2xl mx-auto shadow-md">
              图
            </div>
            <div className="space-y-2">
              <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900">
                欢迎来到 TripMap 云端旅行路书
              </h1>
              <p className="text-sm text-slate-500 max-w-md mx-auto">
                {readOnly
                  ? '当前云端还没有保存的行程。请在电脑端创建或导入行程后，回到手机端随时查看路线与导航。'
                  : '当前 Prisma Postgres 数据库中还没有行程。你可以导入本地导出的 JSON 行程文件，或直接新建一份多城市旅行规划。'}
              </p>
            </div>

            {!readOnly && (
              <>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold flex items-center gap-2 shadow-sm cursor-pointer"
                  >
                    <Upload className="w-4 h-4 text-orange-400" />
                    导入已有 JSON 行程
                  </button>

                  <button
                    type="button"
                    onClick={onCreateNewTrip}
                    className="px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-bold flex items-center gap-2 shadow-sm cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    新建空白行程
                  </button>

                  <button
                    type="button"
                    onClick={onLoadDemoTrip}
                    className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold flex items-center gap-2 cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4 text-violet-600" />
                    加载泉州示例行程
                  </button>
                </div>

                <div className="text-xs text-slate-400 pt-2">
                  支持导入单个行程导出文件（<code className="bg-slate-100 px-1 rounded">*_tripmap.json</code>）以及工作区备份文件（<code className="bg-slate-100 px-1 rounded">trips.json</code>）
                </div>
              </>
            )}
          </div>
        ) : (
          <>
            {/* Summary + Search Filter Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-2xl border border-slate-200 px-5 py-3.5 shadow-2xs">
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
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-100 focus:bg-white border border-slate-200 text-base sm:text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
            </div>

            {/* Trip Cards Grid */}
            {filteredTrips.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">
                没有匹配「{searchText}」的行程
              </div>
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
                    <div
                      key={trip.id}
                      className={`bg-white rounded-2xl border transition-all flex flex-col overflow-hidden shadow-xs hover:shadow-md ${
                        isActive
                          ? 'border-orange-400 ring-2 ring-orange-100'
                          : 'border-slate-200'
                      }`}
                    >
                      {/* Top Color Strip */}
                      <div className="h-1.5 w-full flex">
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
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-orange-50 border border-orange-200 text-orange-800 text-[11px] font-bold truncate max-w-[200px]">
                            <MapPin className="w-3 h-3 text-orange-500 shrink-0" />
                            {citiesLabel}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-400 shrink-0">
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
                              className="flex-1 px-2.5 py-1 rounded-lg border border-orange-400 text-sm font-bold text-slate-900 focus:outline-none"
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
                              className="px-2 py-1 rounded-lg bg-slate-100 text-slate-600 text-xs cursor-pointer"
                            >
                              取消
                            </button>
                          </form>
                        ) : (
                          <div className="flex items-start justify-between gap-2">
                            <h2
                              onClick={() => onOpenTrip(trip.id)}
                              className="text-base font-extrabold text-slate-900 leading-snug cursor-pointer hover:text-orange-600 line-clamp-2"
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
                                className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer shrink-0"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}

                        {/* Key Meta Tags */}
                        <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 font-semibold">
                            <Calendar className="w-3 h-3 text-slate-500" />
                            {trip.startDate || '日期待定'} · {trip.days.length}天
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 font-semibold">
                            <Users className="w-3 h-3 text-slate-500" />
                            {trip.travelersCount || 2}人
                          </span>
                          {trip.departureCity && (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold ${
                                isTrainTransport(
                                  trip.outboundFlight || trip.returnFlight
                                )
                                  ? 'bg-violet-50 text-violet-800'
                                  : 'bg-sky-50 text-sky-800'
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
                        <div className="bg-slate-50 rounded-xl p-2.5 space-y-1 text-[11px] flex-1">
                          <div className="flex items-center justify-between text-slate-500 font-semibold pb-0.5 border-b border-slate-200/70">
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
                              <span className="text-[10px] text-slate-400 shrink-0">
                                {d.stops.length}站
                              </span>
                            </div>
                          ))}
                          {trip.days.length > 4 && (
                            <div className="text-[10px] text-slate-400 text-right">
                              + 还有 {trip.days.length - 4} 天...
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Card Footer Actions */}
                      <div className="px-5 py-3 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenTrip(trip.id)}
                          className="flex-1 py-2.5 sm:py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-orange-400" />
                          {readOnly ? '打开随身路书' : '进入地图规划'}
                        </button>

                        {!readOnly && (
                          <>
                            <button
                              type="button"
                              onClick={() => downloadTripJson(trip)}
                              title="导出此行程的 JSON 文件"
                              className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => onDuplicateTrip(trip)}
                              title="复制一份行程方案"
                              className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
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
                                className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-500 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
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
