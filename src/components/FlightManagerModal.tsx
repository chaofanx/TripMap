import { Button } from '@/components/glass/button';
import { Modal } from '@/components/glass/dialog';
import type React from 'react';
import { useEffect, useId, useState } from 'react';
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  MapPin,
  PlaneLanding,
  PlaneTakeoff,
  Search,
  Sparkles,
  TrainFront,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AmapConfig,
  BigTransportKind,
  FlightInfo,
  TripPlan,
} from '../types/trip';
import { isTrainTransport } from '../types/trip';
import {
  findAirportsByCity,
  getAirlineNameByFlightNo,
  POPULAR_DEPARTURE_CITIES,
} from '../data/airports';
import {
  ensureStationSuffix,
  findTrainStationsByCity,
  getTrainTypeLabel,
  isUnambiguousTrainNo,
  stripStationSuffix,
} from '../data/trainStations';
import {
  addMinutesWithDayDiff,
  calcFlightDurationMinutes,
  lookupFlightSchedule,
} from '../services/flightService';
import {
  applyTrainStopSelection,
  lookupTrainSchedule,
} from '../services/trainService';
import { formatDuration, getTripCities } from '../utils/geo';

interface FlightManagerModalProps {
  isOpen: boolean;
  trip: TripPlan;
  config: AmapConfig;
  onClose: () => void;
  onSaveTripFlightData: (patch: {
    departureCity: string;
    outboundFlight: FlightInfo | null;
    returnFlight: FlightInfo | null;
  }) => void;
  onSyncAirportToItinerary: (
    direction: 'outbound' | 'return',
    flight: FlightInfo
  ) => void;
  onOpenApiKeySettings: (initialTab: 'amap' | 'flight') => void;
}

interface SingleFlightEditorProps {
  direction: 'outbound' | 'return';
  defaultDepCity: string;
  defaultArrCity: string;
  defaultDate: string;
  flight: FlightInfo | null;
  config: AmapConfig;
  onChange: (next: FlightInfo | null) => void;
  onSyncAirport: (flight: FlightInfo) => void;
  onOpenFlightKeyModal: () => void;
}

function calc12306SaleDate(travelIsoDate: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(travelIsoDate)) return null;
  const targetMs = Date.parse(`${travelIsoDate}T00:00:00Z`);
  if (Number.isNaN(targetMs)) return null;
  const nowUtc8 = Date.now() + 8 * 3600 * 1000;
  const todayStart = Date.parse(`${new Date(nowUtc8).toISOString().slice(0, 10)}T00:00:00Z`);
  const diffDays = Math.round((targetMs - todayStart) / 86400000);
  if (diffDays <= 14) return null;
  // 12306 pre-sale opens 14 days prior (15 days inclusive)
  const saleDate = new Date(targetMs - 14 * 86400000).toISOString().slice(0, 10);
  return saleDate;
}

function detectInputKindHint(
  raw: string,
  currentKind: BigTransportKind
): BigTransportKind {
  const trimmed = raw.trim();
  if (!trimmed) return currentKind;
  if (isUnambiguousTrainNo(trimmed.replace(/次$/, ''))) return 'train';
  if (
    /12306|铁路|高铁|动车|检票口|二等座|一等座|商务座|硬卧|软卧|车厢|[GCDZTSKY]\d{1,4}次/i.test(
      trimmed
    )
  ) {
    return 'train';
  }
  const compact = trimmed.toUpperCase().replace(/\s+/g, '');
  if (/^[A-Z0-9]{2}\d{3,4}[A-Z]?$/.test(compact) && getAirlineNameByFlightNo(compact)) {
    return 'flight';
  }
  if (/航站楼|航班|国际机场|航旅纵横|起飞/.test(trimmed)) {
    return 'flight';
  }
  return currentKind;
}

const SingleFlightEditor: React.FC<SingleFlightEditorProps> = ({
  direction,
  defaultDepCity,
  defaultArrCity,
  defaultDate,
  flight,
  config,
  onChange,
  onSyncAirport,
  onOpenFlightKeyModal,
}) => {
  const uid = useId();
  const [mode, setMode] = useState<BigTransportKind>(() =>
    isTrainTransport(flight) ? 'train' : 'flight'
  );
  const [queryInput, setQueryInput] = useState(flight?.flightNo || '');
  const [lookingUp, setLookingUp] = useState(false);
  const [feedback, setFeedback] = useState<{
    text: string;
    isExact: boolean;
    needsKey: boolean;
  } | null>(null);
  const [syncedTip, setSyncedTip] = useState(false);

  useEffect(() => {
    if (flight) {
      setMode(isTrainTransport(flight) ? 'train' : 'flight');
      if (flight.flightNo && !queryInput) {
        setQueryInput(flight.flightNo);
      }
    }
  }, [flight?.kind, flight?.flightNo]);

  const isTrain = mode === 'train';

  const depAirportChoices = findAirportsByCity(flight?.depCity || defaultDepCity);
  const arrAirportChoices = findAirportsByCity(flight?.arrCity || defaultArrCity);
  const depStationChoices = findTrainStationsByCity(flight?.depCity || defaultDepCity);
  const arrStationChoices = findTrainStationsByCity(flight?.arrCity || defaultArrCity);

  const handleSwitchMode = (nextKind: BigTransportKind) => {
    if (nextKind === mode) return;
    setMode(nextKind);
    setFeedback(null);
    if (flight) {
      const nextDepHub =
        nextKind === 'train'
          ? depStationChoices[0]?.name || ensureStationSuffix(defaultDepCity)
          : depAirportChoices[0]?.name || `${defaultDepCity}机场`;
      const nextArrHub =
        nextKind === 'train'
          ? arrStationChoices[0]?.name || ensureStationSuffix(defaultArrCity)
          : arrAirportChoices[0]?.name || `${defaultArrCity}机场`;
      onChange({
        ...flight,
        kind: nextKind,
        flightNo: '',
        airline: nextKind === 'train' ? '高铁/火车' : '',
        depAirport: nextDepHub,
        depIata: nextKind === 'train' ? '' : depAirportChoices[0]?.iata || '',
        depTerminal: '',
        arrAirport: nextArrHub,
        arrIata: nextKind === 'train' ? '' : arrAirportChoices[0]?.iata || '',
        arrTerminal: '',
        arriveDayDiff: 0,
        seatInfo: undefined,
        stops: undefined,
        isReferenceSchedule: false,
        source: 'manual',
      });
      setQueryInput('');
    }
  };

  const handleLookup = async () => {
    if (!queryInput.trim()) return;
    setLookingUp(true);
    setFeedback(null);
    try {
      const detectedKind = detectInputKindHint(queryInput, mode);
      if (detectedKind !== mode) {
        setMode(detectedKind);
      }

      const outcome =
        detectedKind === 'train'
          ? await lookupTrainSchedule(
              queryInput,
              flight?.date || defaultDate,
              defaultDepCity,
              defaultArrCity,
              config
            )
          : await lookupFlightSchedule(
              queryInput,
              flight?.date || defaultDate,
              defaultDepCity,
              defaultArrCity,
              config
            );

      if (outcome) {
        const merged: FlightInfo = {
          ...outcome.flight,
          kind: detectedKind,
          cost: outcome.flight.cost ?? flight?.cost,
        };
        onChange(merged);
        setFeedback({
          text: outcome.statusMessage,
          isExact: outcome.isLiveExact,
          needsKey: outcome.needsFlightApiKey,
        });
      }
    } finally {
      setLookingUp(false);
    }
  };

  const updateField = (patch: Partial<FlightInfo>) => {
    const base: FlightInfo = flight || {
      kind: mode,
      flightNo: queryInput.trim().toUpperCase(),
      airline: isTrain ? getTrainTypeLabel(queryInput) : '',
      date: defaultDate,
      depCity: defaultDepCity,
      depAirport: isTrain
        ? depStationChoices[0]?.name || ensureStationSuffix(defaultDepCity)
        : depAirportChoices[0]?.name || `${defaultDepCity}机场`,
      depIata: isTrain ? '' : depAirportChoices[0]?.iata || '',
      depTerminal: '',
      depTime: '',
      arrCity: defaultArrCity,
      arrAirport: isTrain
        ? arrStationChoices[0]?.name || ensureStationSuffix(defaultArrCity)
        : arrAirportChoices[0]?.name || `${defaultArrCity}机场`,
      arrIata: isTrain ? '' : arrAirportChoices[0]?.iata || '',
      arrTerminal: '',
      arrTime: '',
      arriveDayDiff: 0,
      durationMinutes: isTrain ? 180 : 120,
      source: 'manual',
    };
    const next: FlightInfo = { ...base, kind: mode, ...patch };

    // Auto-calc arrival time when user edits departure time and arrival is empty
    if (
      patch.depTime &&
      !patch.arrTime &&
      !next.arrTime &&
      next.durationMinutes > 0
    ) {
      const calc = addMinutesWithDayDiff(patch.depTime, next.durationMinutes);
      next.arrTime = calc.arrTime;
      if (calc.dayDiff > 0) next.arriveDayDiff = calc.dayDiff;
    }
    // Recompute exact duration whenever both times exist
    if (next.depTime && next.arrTime) {
      const mins = calcFlightDurationMinutes(
        next.depTime,
        next.arrTime,
        next.arriveDayDiff
      );
      if (mins > 0) next.durationMinutes = mins;
    }

    onChange(next);
  };

  const samplePaste = isTrain
    ? direction === 'outbound'
      ? `【铁路12306】您已成功购买${defaultDate || '2027-01-01'} G1654次 ${
          depStationChoices[0]?.name || ensureStationSuffix(defaultDepCity)
        }(08:15开)—${
          arrStationChoices[0]?.name || ensureStationSuffix(defaultArrCity)
        }(14:20到达)，05车12F（二等座）¥388`
      : `【铁路12306】您已成功购买${defaultDate || '2027-01-03'} G1656次 ${
          depStationChoices[0]?.name || ensureStationSuffix(defaultDepCity)
        }(15:10开)—${
          arrStationChoices[0]?.name || ensureStationSuffix(defaultArrCity)
        }(21:18到达)，03车08D（二等座）¥388`
    : direction === 'outbound'
    ? `东方航空MU5655 ${defaultDate || '2027-01-01'} 08:15 ${
        depAirportChoices[0]?.name || defaultDepCity + '机场'
      }T2 - 10:05 ${arrAirportChoices[0]?.name || defaultArrCity + '机场'}`
    : `东方航空MU5656 ${defaultDate || '2027-01-03'} 19:10 ${
        depAirportChoices[0]?.name || defaultDepCity + '机场'
      } - 21:00 ${arrAirportChoices[0]?.name || defaultArrCity + '机场'}T2`;

  const hasTrainStops = Boolean(
    isTrain && flight?.stops && flight.stops.length >= 2
  );
  const currentDepStopIdx = hasTrainStops
    ? Math.max(
        0,
        flight!.stops!.findIndex(
          (s) =>
            stripStationSuffix(s.stationName) ===
            stripStationSuffix(flight!.depAirport)
        )
      )
    : -1;
  const currentArrStopIdx = hasTrainStops
    ? flight!.stops!.findIndex(
        (s, i) =>
          i > currentDepStopIdx &&
          stripStationSuffix(s.stationName) ===
            stripStationSuffix(flight!.arrAirport)
      )
    : -1;
  const intermediateStopCount =
    hasTrainStops && currentArrStopIdx > currentDepStopIdx
      ? currentArrStopIdx - currentDepStopIdx
      : 0;

  const saleDateHint =
    isTrain && (flight?.date || defaultDate)
      ? calc12306SaleDate(flight?.date || defaultDate)
      : null;

  const headerBg = isTrain
    ? direction === 'outbound'
      ? 'bg-violet-50 border-b border-violet-100'
      : 'bg-purple-50 border-b border-purple-100'
    : direction === 'outbound'
    ? 'bg-sky-50 border-b border-sky-100'
    : 'bg-indigo-50 border-b border-indigo-100';

  const titleLabel =
    direction === 'outbound'
      ? isTrain
        ? '去程火车/高铁'
        : '去程航班'
      : isTrain
      ? '返程火车/高铁'
      : '返程航班';

  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
      {/* Header */}
      <div
        className={`px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 ${headerBg}`}
      >
        <div className="flex items-center gap-2">
          {isTrain ? (
            <TrainFront className="w-4 h-4 text-violet-600" />
          ) : direction === 'outbound' ? (
            <PlaneTakeoff className="w-4 h-4 text-sky-600" />
          ) : (
            <PlaneLanding className="w-4 h-4 text-indigo-600" />
          )}
          <span className="text-sm font-extrabold text-slate-900">
            {titleLabel}
          </span>
          <span className="text-xs text-slate-500 font-medium">
            ({defaultDepCity} → {defaultArrCity})
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* Per-leg Flight / Train Mode Switcher */}
          <div className="inline-flex rounded-lg bg-white/90 border border-slate-200 p-0.5 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => handleSwitchMode('flight')}
              className={`px-2 py-0.5 rounded-md transition inline-flex items-center gap-1 cursor-pointer ${
                !isTrain
                  ? 'bg-sky-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ✈️ 飞机
            </button>
            <button
              type="button"
              onClick={() => handleSwitchMode('train')}
              className={`px-2 py-0.5 rounded-md transition inline-flex items-center gap-1 cursor-pointer ${
                isTrain
                  ? 'bg-violet-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              🚄 火车/高铁
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setQueryInput(samplePaste);
            }}
            className={`text-[11px] hover:underline cursor-pointer ${
              isTrain ? 'text-violet-700' : 'text-sky-700'
            }`}
          >
            {isTrain ? '试试粘贴12306文案' : '试试粘贴机票文案'}
          </button>

          {flight && (
            <button
              type="button"
              onClick={() => {
                onChange(null);
                setQueryInput('');
                setFeedback(null);
              }}
              className="p-1 text-slate-400 hover:text-red-500 rounded cursor-pointer"
              title="清空此程大交通"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="p-4 space-y-3.5">
        {/* Code or Pasted Booking Text Search Bar */}
        <div className="flex gap-2">
          <input
            type="text"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleLookup();
              }
            }}
            placeholder={
              isTrain
                ? '输入车次号（如 G1654 / D3135）或直接粘贴 12306 / 携程火车票短信...'
                : '输入航班号（如 MU5655 / HO1111）或直接粘贴携程/航旅纵横机票短信...'
            }
            className={`flex-1 px-3 py-2 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 ${
              isTrain ? 'focus:ring-violet-500' : 'focus:ring-sky-500'
            }`}
          />
          <button
            type="button"
            disabled={lookingUp || !queryInput.trim()}
            onClick={() => void handleLookup()}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            {lookingUp ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5" />
            )}
            识别时刻
          </button>
          {!flight && (
            <button
              type="button"
              onClick={() => updateField({})}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold shrink-0 cursor-pointer"
            >
              手动填写
            </button>
          )}
        </div>

        {/* Status Feedback */}
        {feedback && (
          <div
            className={`p-2.5 rounded-xl text-xs leading-relaxed border flex flex-col gap-2 ${
              feedback.isExact
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <div className="flex items-start gap-1.5">
              {feedback.isExact ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              )}
              <span>{feedback.text}</span>
            </div>

            {!isTrain && feedback.needsKey && (
              <div className="flex flex-wrap items-center gap-2 pl-5">
                <button
                  type="button"
                  onClick={onOpenFlightKeyModal}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <KeyRound className="w-3 h-3" /> 配置免费航班 API Key (1000次/月)
                </button>
                {flight?.flightNo && (
                  <a
                    href={`https://www.baidu.com/s?wd=${encodeURIComponent(
                      `${flight.flightNo} 航班时刻表`
                    )}`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-amber-100"
                  >
                    百度查看 {flight.flightNo} 时刻{' '}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}

            {isTrain && !feedback.isExact && flight?.flightNo && (
              <div className="flex flex-wrap items-center gap-2 pl-5">
                <a
                  href={`https://www.baidu.com/s?wd=${encodeURIComponent(
                    `${flight.flightNo} 列车时刻表`
                  )}`}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-amber-100"
                >
                  百度查 {flight.flightNo} 时刻表{' '}
                  <ExternalLink className="w-3 h-3" />
                </a>
                <a
                  href="https://kyfw.12306.cn/otn/queryTrainInfo/init"
                  target="_blank"
                  rel="noreferrer"
                  className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-amber-100"
                >
                  12306 官网查询 <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
          </div>
        )}

        {/* 12306 15-day pre-sale reminder for future train trips */}
        {isTrain && saleDateHint && flight && (
          <div className="flex items-center gap-1.5 text-[11px] text-violet-800 bg-violet-50/80 border border-violet-200/80 rounded-xl px-3 py-1.5">
            <CalendarClock className="w-3.5 h-3.5 text-violet-600 shrink-0" />
            <span>
              铁路 12306 提前 15 天放票，本程预计开售日：
              <strong>{saleDateHint}</strong>（具体放票时间以车站起售点为准）
            </span>
          </div>
        )}

        {/* Boarding-Pass / Train-Ticket Editable Details */}
        {flight && (
          <div className="bg-slate-50 rounded-xl border border-slate-200 p-3.5 space-y-3">
            {/* Top Meta Row */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">
                  {isTrain ? '车次号' : '航班号'}
                </label>
                <input
                  type="text"
                  value={flight.flightNo}
                  onChange={(e) => {
                    const nextNo = e.target.value.toUpperCase();
                    updateField({
                      flightNo: nextNo,
                      ...(isTrain && !flight.airline
                        ? { airline: getTrainTypeLabel(nextNo) }
                        : {}),
                    });
                  }}
                  placeholder={isTrain ? '如 G1654' : '如 MU5655'}
                  className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg font-mono font-bold text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">
                  {isTrain ? '列车类型' : '航空公司'}
                </label>
                <input
                  type="text"
                  value={flight.airline}
                  onChange={(e) => updateField({ airline: e.target.value })}
                  placeholder={isTrain ? '高铁 / 动车 / 直达' : '航空公司'}
                  className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-slate-800"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">
                  {isTrain ? '乘车日期' : '飞行日期'}
                </label>
                <input
                  type="date"
                  value={flight.date}
                  onChange={(e) => updateField({ date: e.target.value })}
                  className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-slate-800"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">
                  {isTrain ? '单人车票 (¥/人)' : '单人机票 (¥/人)'}
                </label>
                <input
                  type="number"
                  min={0}
                  value={flight.cost || ''}
                  placeholder="计入开销"
                  onChange={(e) =>
                    updateField({
                      cost: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg font-semibold text-emerald-700"
                />
              </div>
            </div>

            {/* Departure -> Duration -> Arrival Visual Row */}
            <div className="grid grid-cols-1 sm:grid-cols-11 gap-2 items-center bg-white p-3 rounded-xl border border-slate-200">
              {/* Departure */}
              <div className="sm:col-span-4 space-y-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold text-slate-400">
                    {isTrain ? '发车时间' : '起飞时间'}
                  </span>
                  <input
                    type="text"
                    value={flight.depTerminal || ''}
                    onChange={(e) =>
                      updateField({
                        depTerminal: isTrain
                          ? e.target.value
                          : e.target.value.toUpperCase(),
                      })
                    }
                    placeholder={isTrain ? '检票口 B12' : '航站楼 T2'}
                    className="w-20 text-right text-[10px] px-1.5 py-0.5 bg-slate-100 rounded border-0 focus:ring-1 focus:ring-sky-500"
                  />
                </div>
                <input
                  type="time"
                  value={flight.depTime}
                  onChange={(e) => updateField({ depTime: e.target.value })}
                  className="w-full text-lg font-black text-slate-900 bg-slate-50 px-2 py-1 rounded-lg border border-slate-200"
                />
                {hasTrainStops ? (
                  <select
                    value={stripStationSuffix(flight.depAirport)}
                    onChange={(e) => {
                      const next = applyTrainStopSelection(
                        flight,
                        e.target.value,
                        flight.arrAirport
                      );
                      onChange(next);
                    }}
                    className="w-full text-xs font-semibold text-slate-700 bg-violet-50/60 border border-violet-200 rounded-lg px-2 py-1"
                  >
                    {flight.stops!.slice(0, -1).map((s, idx) => (
                      <option
                        key={`${s.stationName}_${idx}`}
                        value={stripStationSuffix(s.stationName)}
                      >
                        {ensureStationSuffix(s.stationName)} (
                        {s.startTime !== '----' ? `${s.startTime}开` : s.arriveTime}
                        )
                      </option>
                    ))}
                  </select>
                ) : isTrain ? (
                  <>
                    <input
                      type="text"
                      list={`${uid}_dep_stations`}
                      value={flight.depAirport}
                      onChange={(e) => {
                        const val = e.target.value;
                        const picked = depStationChoices.find(
                          (s) => s.name === val
                        );
                        updateField({
                          depAirport: val,
                          depCity: picked?.city || flight.depCity,
                        });
                      }}
                      placeholder="如 上海虹桥站"
                      className="w-full text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1"
                    />
                    <datalist id={`${uid}_dep_stations`}>
                      {depStationChoices.map((s) => (
                        <option key={s.name} value={s.name} />
                      ))}
                    </datalist>
                  </>
                ) : depAirportChoices.length > 1 ? (
                  <select
                    value={flight.depAirport}
                    onChange={(e) => {
                      const picked = depAirportChoices.find(
                        (a) => a.name === e.target.value
                      );
                      updateField({
                        depAirport: e.target.value,
                        depIata: picked?.iata || flight.depIata,
                        depCity: picked?.city || flight.depCity,
                      });
                    }}
                    className="w-full text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1"
                  >
                    {depAirportChoices.map((a) => (
                      <option key={a.iata} value={a.name}>
                        {a.name} ({a.iata})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={flight.depAirport}
                    onChange={(e) => updateField({ depAirport: e.target.value })}
                    className="w-full text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1"
                  />
                )}
              </div>

              {/* Middle Duration Arrow */}
              <div className="sm:col-span-3 flex flex-col items-center justify-center text-center py-1">
                <span
                  className={`text-[11px] font-bold ${
                    isTrain ? 'text-violet-700' : 'text-sky-700'
                  }`}
                >
                  {flight.durationMinutes > 0
                    ? formatDuration(flight.durationMinutes)
                    : isTrain
                    ? '约 3h'
                    : '约 2h'}
                </span>
                <div className="flex items-center gap-1 w-full justify-center my-0.5 text-slate-300">
                  <div className="h-[1px] flex-1 bg-slate-300" />
                  <ArrowRight
                    className={`w-4 h-4 shrink-0 ${
                      isTrain ? 'text-violet-500' : 'text-sky-500'
                    }`}
                  />
                  <div className="h-[1px] flex-1 bg-slate-300" />
                </div>
                <span className="text-[10px] text-slate-400">
                  {isTrain
                    ? intermediateStopCount > 0
                      ? `共 ${intermediateStopCount} 区间`
                      : flight.airline || '直达'
                    : flight.depIata && flight.arrIata
                    ? `${flight.depIata} → ${flight.arrIata}`
                    : '直飞'}
                </span>
              </div>

              {/* Arrival */}
              <div className="sm:col-span-4 space-y-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold text-slate-400">
                    {isTrain ? '到站时间' : '到达时间'}
                  </span>
                  {isTrain ? (
                    <select
                      value={flight.arriveDayDiff || 0}
                      onChange={(e) =>
                        updateField({ arriveDayDiff: Number(e.target.value) || 0 })
                      }
                      className="text-[10px] font-semibold px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded border-0 cursor-pointer"
                      title="跨夜/跨天到达"
                    >
                      <option value={0}>当日到达</option>
                      <option value={1}>次日 (+1天)</option>
                      <option value={2}>第三日 (+2天)</option>
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={flight.arrTerminal || ''}
                      onChange={(e) =>
                        updateField({
                          arrTerminal: e.target.value.toUpperCase(),
                        })
                      }
                      placeholder="航站楼 T2"
                      className="w-16 text-right text-[10px] px-1.5 py-0.5 bg-slate-100 rounded border-0 focus:ring-1 focus:ring-sky-500"
                    />
                  )}
                </div>
                <input
                  type="time"
                  value={flight.arrTime}
                  onChange={(e) => updateField({ arrTime: e.target.value })}
                  className="w-full text-lg font-black text-slate-900 bg-slate-50 px-2 py-1 rounded-lg border border-slate-200"
                />
                {hasTrainStops ? (
                  <select
                    value={stripStationSuffix(flight.arrAirport)}
                    onChange={(e) => {
                      const next = applyTrainStopSelection(
                        flight,
                        flight.depAirport,
                        e.target.value
                      );
                      onChange(next);
                    }}
                    className="w-full text-xs font-semibold text-slate-700 bg-violet-50/60 border border-violet-200 rounded-lg px-2 py-1"
                  >
                    {flight.stops!
                      .slice(Math.max(1, currentDepStopIdx + 1))
                      .map((s, idx) => (
                        <option
                          key={`${s.stationName}_${idx}`}
                          value={stripStationSuffix(s.stationName)}
                        >
                          {ensureStationSuffix(s.stationName)} (
                          {s.arriveTime !== '----'
                            ? `${s.arriveTime}到`
                            : s.startTime}
                          {s.arriveDayDiff > 0 ? ` +${s.arriveDayDiff}天` : ''})
                        </option>
                      ))}
                  </select>
                ) : isTrain ? (
                  <>
                    <input
                      type="text"
                      list={`${uid}_arr_stations`}
                      value={flight.arrAirport}
                      onChange={(e) => {
                        const val = e.target.value;
                        const picked = arrStationChoices.find(
                          (s) => s.name === val
                        );
                        updateField({
                          arrAirport: val,
                          arrCity: picked?.city || flight.arrCity,
                        });
                      }}
                      placeholder="如 泉州站"
                      className="w-full text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1"
                    />
                    <datalist id={`${uid}_arr_stations`}>
                      {arrStationChoices.map((s) => (
                        <option key={s.name} value={s.name} />
                      ))}
                    </datalist>
                  </>
                ) : arrAirportChoices.length > 1 ? (
                  <select
                    value={flight.arrAirport}
                    onChange={(e) => {
                      const picked = arrAirportChoices.find(
                        (a) => a.name === e.target.value
                      );
                      updateField({
                        arrAirport: e.target.value,
                        arrIata: picked?.iata || flight.arrIata,
                        arrCity: picked?.city || flight.arrCity,
                      });
                    }}
                    className="w-full text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1"
                  >
                    {arrAirportChoices.map((a) => (
                      <option key={a.iata} value={a.name}>
                        {a.name} ({a.iata})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={flight.arrAirport}
                    onChange={(e) => updateField({ arrAirport: e.target.value })}
                    className="w-full text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1"
                  />
                )}
              </div>
            </div>

            {/* Optional Seat / Coach info for Train */}
            {isTrain && (
              <div className="flex items-center gap-2 text-xs">
                <label className="text-[11px] font-semibold text-slate-500 shrink-0">
                  车厢席位 / 备注
                </label>
                <input
                  type="text"
                  value={flight.seatInfo || ''}
                  onChange={(e) => updateField({ seatInfo: e.target.value })}
                  placeholder="选填，如：05车12F 二等座 / 靠窗"
                  className="flex-1 px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-xs text-slate-800"
                />
              </div>
            )}

            {/* One-Click Sync Hub to Map & Day Schedule */}
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-slate-500">
                {direction === 'outbound'
                  ? isTrain
                    ? '一键将到达火车/高铁站加到地图并排为 Day 1 第一站（自动填到站时刻）'
                    : '一键将落地机场加到地图并排为 Day 1 第一站（自动填到达时刻）'
                  : isTrain
                  ? '一键将返程火车/高铁站加到地图并排为最后一天终点（自动填发车时刻）'
                  : '一键将返程机场加到地图并排为最后一天终点（自动填起飞时刻）'}
              </span>
              <button
                type="button"
                onClick={() => {
                  onSyncAirport(flight);
                  setSyncedTip(true);
                  setTimeout(() => setSyncedTip(false), 2000);
                }}
                className={`px-3 py-1.5 rounded-xl text-white text-xs font-bold shrink-0 inline-flex items-center gap-1 cursor-pointer ${
                  isTrain
                    ? 'bg-violet-600 hover:bg-violet-700'
                    : 'bg-sky-600 hover:bg-sky-700'
                }`}
              >
                <MapPin className="w-3.5 h-3.5" />
                {syncedTip
                  ? '已同步到行程！'
                  : direction === 'outbound'
                  ? isTrain
                    ? '同步为 Day 1 到站首站'
                    : '同步为 Day 1 落地首站'
                  : '同步为返程日终点'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const FlightManagerModal: React.FC<FlightManagerModalProps> = ({
  isOpen,
  trip,
  config,
  onClose,
  onSaveTripFlightData,
  onSyncAirportToItinerary,
  onOpenApiKeySettings,
}) => {
  const tripCities = getTripCities(trip);
  const firstDest = tripCities[0] || trip.city;
  const lastDest = tripCities[tripCities.length - 1] || trip.city;
  const lastDayDate =
    trip.days[trip.days.length - 1]?.date || trip.startDate || '';

  const [depCity, setDepCity] = useState(trip.departureCity || '上海');
  const [outbound, setOutbound] = useState<FlightInfo | null>(
    trip.outboundFlight || null
  );
  const [retFlight, setRetFlight] = useState<FlightInfo | null>(
    trip.returnFlight || null
  );

  useEffect(() => {
    if (isOpen) {
      setDepCity(trip.departureCity || '上海');
      setOutbound(trip.outboundFlight || null);
      setRetFlight(trip.returnFlight || null);
    }
  }, [isOpen, trip]);

  if (!isOpen) return null;

  const handleSaveAndClose = () => {
    onSaveTripFlightData({
      departureCity: depCity.trim() || '上海',
      outboundFlight: outbound,
      returnFlight: retFlight,
    });
    onClose();
  };

  const hasFlightApiKey = Boolean(
    config.flightApiConfigured || config.airlabsApiKey || config.aviationstackKey
  );

  return (
    <Modal
      title="大交通安排"
      onDismiss={onClose}
      overlayClassName="z-[2000] flex items-center justify-center bg-slate-900/22 p-4"
      className="rounded-3xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]"
    >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-white/35 border-b border-slate-900/[0.08] shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-white/65 border border-white/80 flex items-center justify-center text-slate-700">
              <PlaneTakeoff className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                出发城市与往返大交通
              </h2>
              <p className="text-xs text-slate-500">
                {depCity || '出发地'} ⇄ {tripCities.join(' · ')} · 支持飞机 / 高铁车次查询与短信识别
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenApiKeySettings('flight')}
              className="px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 bg-white/55 hover:bg-white/85 border border-white/75 text-slate-700 cursor-pointer transition"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  hasFlightApiKey ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              <KeyRound className="w-3.5 h-3.5 text-slate-500" />
              {hasFlightApiKey ? '航班API已连' : '配航班Key'}
            </button>
            <button
              type="button"
              aria-label="关闭"
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white/60 cursor-pointer transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* Departure City Selector */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-sky-600" />
                行程出发城市
              </label>
              <input
                type="text"
                value={depCity}
                onChange={(e) => setDepCity(e.target.value)}
                placeholder="输入任意出发城市，如：上海"
                className="w-44 px-3 py-1.5 text-xs font-bold border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {POPULAR_DEPARTURE_CITIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setDepCity(c)}
                  className={`px-2.5 py-1 rounded-lg text-xs border transition cursor-pointer ${
                    depCity === c
                      ? 'bg-sky-600 text-white border-sky-600 font-bold'
                      : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          {/* Outbound Big Transport Card */}
          <SingleFlightEditor
            direction="outbound"
            defaultDepCity={depCity || '上海'}
            defaultArrCity={firstDest}
            defaultDate={trip.startDate || trip.days[0]?.date || '2027-01-01'}
            flight={outbound}
            config={config}
            onChange={setOutbound}
            onSyncAirport={(f) => {
              onSaveTripFlightData({
                departureCity: depCity.trim() || '上海',
                outboundFlight: f,
                returnFlight: retFlight,
              });
              onSyncAirportToItinerary('outbound', f);
            }}
            onOpenFlightKeyModal={() => onOpenApiKeySettings('flight')}
          />

          {/* Return Big Transport Card */}
          <SingleFlightEditor
            direction="return"
            defaultDepCity={lastDest}
            defaultArrCity={depCity || '上海'}
            defaultDate={lastDayDate || '2027-01-03'}
            flight={retFlight}
            config={config}
            onChange={setRetFlight}
            onSyncAirport={(f) => {
              onSaveTripFlightData({
                departureCity: depCity.trim() || '上海',
                outboundFlight: outbound,
                returnFlight: f,
              });
              onSyncAirportToItinerary('return', f);
            }}
            onOpenFlightKeyModal={() => onOpenApiKeySettings('flight')}
          />
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 bg-white/50 border-t border-white/75 shrink-0">
          <span className="text-xs text-slate-600">
            往返大交通时刻与票价将自动同步到「开销账本」「AI 排程」与「导出行程单」
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm text-slate-700 hover:bg-white/70 rounded-xl cursor-pointer transition"
            >
              取消
            </button>
            <Button variant="default" size="custom"
              type="button"
              onClick={handleSaveAndClose}
              className="px-5 py-2 text-sm font-semibold cursor-pointer"
            >
              保存大交通安排
            </Button>
          </div>
        </div>
    </Modal>
  );
};
