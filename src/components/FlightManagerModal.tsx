import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  MapPin,
  PlaneLanding,
  PlaneTakeoff,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { AmapConfig, FlightInfo, TripPlan } from '../types/trip';
import {
  findAirportsByCity,
  POPULAR_DEPARTURE_CITIES,
} from '../data/airports';
import {
  addMinutesToHHmm,
  calcFlightDurationMinutes,
  lookupFlightSchedule,
} from '../services/flightService';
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
  title: string;
  defaultDepCity: string;
  defaultArrCity: string;
  defaultDate: string;
  flight: FlightInfo | null;
  config: AmapConfig;
  onChange: (next: FlightInfo | null) => void;
  onSyncAirport: (flight: FlightInfo) => void;
  onOpenFlightKeyModal: () => void;
}

const SingleFlightEditor: React.FC<SingleFlightEditorProps> = ({
  direction,
  title,
  defaultDepCity,
  defaultArrCity,
  defaultDate,
  flight,
  config,
  onChange,
  onSyncAirport,
  onOpenFlightKeyModal,
}) => {
  const [queryInput, setQueryInput] = useState(flight?.flightNo || '');
  const [lookingUp, setLookingUp] = useState(false);
  const [feedback, setFeedback] = useState<{
    text: string;
    isExact: boolean;
    needsKey: boolean;
  } | null>(null);
  const [syncedTip, setSyncedTip] = useState(false);

  useEffect(() => {
    if (flight?.flightNo && !queryInput) {
      setQueryInput(flight.flightNo);
    }
  }, [flight?.flightNo]);

  const depAirportChoices = findAirportsByCity(flight?.depCity || defaultDepCity);
  const arrAirportChoices = findAirportsByCity(flight?.arrCity || defaultArrCity);

  const handleLookup = async () => {
    if (!queryInput.trim()) return;
    setLookingUp(true);
    setFeedback(null);
    try {
      const outcome = await lookupFlightSchedule(
        queryInput,
        flight?.date || defaultDate,
        defaultDepCity,
        defaultArrCity,
        config
      );
      if (outcome) {
        // Preserve user's previously typed ticket cost if lookup didn't extract one
        const merged: FlightInfo = {
          ...outcome.flight,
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
      flightNo: queryInput.trim().toUpperCase(),
      airline: '',
      date: defaultDate,
      depCity: defaultDepCity,
      depAirport: depAirportChoices[0]?.name || `${defaultDepCity}机场`,
      depIata: depAirportChoices[0]?.iata || '',
      depTerminal: '',
      depTime: '',
      arrCity: defaultArrCity,
      arrAirport: arrAirportChoices[0]?.name || `${defaultArrCity}机场`,
      arrIata: arrAirportChoices[0]?.iata || '',
      arrTerminal: '',
      arrTime: '',
      durationMinutes: 120,
      source: 'manual',
    };
    const next: FlightInfo = { ...base, ...patch };

    // Auto-calc arrival time when user edits departure time and arrival is empty
    if (patch.depTime && !patch.arrTime && !next.arrTime && next.durationMinutes > 0) {
      next.arrTime = addMinutesToHHmm(patch.depTime, next.durationMinutes);
    }
    // Recompute exact duration whenever both times exist
    if (next.depTime && next.arrTime) {
      const mins = calcFlightDurationMinutes(next.depTime, next.arrTime);
      if (mins > 0) next.durationMinutes = mins;
    }

    onChange(next);
  };

  const samplePaste =
    direction === 'outbound'
      ? `东方航空MU5655 ${defaultDate || '2027-01-01'} 08:15 ${
          depAirportChoices[0]?.name || defaultDepCity + '机场'
        }T2 - 10:05 ${arrAirportChoices[0]?.name || defaultArrCity + '机场'}`
      : `东方航空MU5656 ${defaultDate || '2027-01-03'} 19:10 ${
          depAirportChoices[0]?.name || defaultDepCity + '机场'
        } - 21:00 ${arrAirportChoices[0]?.name || defaultArrCity + '机场'}T2`;

  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
      {/* Header */}
      <div
        className={`px-4 py-2.5 flex items-center justify-between ${
          direction === 'outbound'
            ? 'bg-sky-50 border-b border-sky-100'
            : 'bg-indigo-50 border-b border-indigo-100'
        }`}
      >
        <div className="flex items-center gap-2">
          {direction === 'outbound' ? (
            <PlaneTakeoff className="w-4 h-4 text-sky-600" />
          ) : (
            <PlaneLanding className="w-4 h-4 text-indigo-600" />
          )}
          <span className="text-sm font-extrabold text-slate-900">{title}</span>
          <span className="text-xs text-slate-500 font-medium">
            ({defaultDepCity} → {defaultArrCity})
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setQueryInput(samplePaste);
            }}
            className="text-[11px] text-sky-700 hover:underline cursor-pointer"
          >
            试试粘贴机票文案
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
              title="清空此程航班"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="p-4 space-y-3.5">
        {/* Flight No or Pasted Booking Text Search Bar */}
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
            placeholder="输入航班号（如 MU5655 / HO1111）或直接粘贴携程/航旅纵横机票短信..."
            className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500"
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
            识别起降时间
          </button>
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

            {feedback.needsKey && (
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
                    百度查看 {flight.flightNo} 时刻 <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}
          </div>
        )}

        {/* Boarding-Pass Editable Details */}
        {flight && (
          <div className="bg-slate-50 rounded-xl border border-slate-200 p-3.5 space-y-3">
            {/* Top Meta Row: Airline, FlightNo, Date, Price */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">
                  航班号
                </label>
                <input
                  type="text"
                  value={flight.flightNo}
                  onChange={(e) =>
                    updateField({ flightNo: e.target.value.toUpperCase() })
                  }
                  className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg font-mono font-bold text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">
                  航空公司
                </label>
                <input
                  type="text"
                  value={flight.airline}
                  onChange={(e) => updateField({ airline: e.target.value })}
                  className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-slate-800"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">
                  飞行日期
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
                  单人机票 (¥/人)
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
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-slate-400">
                    起飞时间
                  </span>
                  <input
                    type="text"
                    value={flight.depTerminal || ''}
                    onChange={(e) =>
                      updateField({ depTerminal: e.target.value.toUpperCase() })
                    }
                    placeholder="航站楼 T2"
                    className="w-16 text-right text-[10px] px-1.5 py-0.5 bg-slate-100 rounded border-0 focus:ring-1 focus:ring-sky-500"
                  />
                </div>
                <input
                  type="time"
                  value={flight.depTime}
                  onChange={(e) => updateField({ depTime: e.target.value })}
                  className="w-full text-lg font-black text-slate-900 bg-slate-50 px-2 py-1 rounded-lg border border-slate-200"
                />
                {depAirportChoices.length > 1 ? (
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
                <span className="text-[11px] font-bold text-sky-700">
                  {flight.durationMinutes > 0
                    ? formatDuration(flight.durationMinutes)
                    : '约 2h'}
                </span>
                <div className="flex items-center gap-1 w-full justify-center my-0.5 text-slate-300">
                  <div className="h-[1px] flex-1 bg-slate-300" />
                  <ArrowRight className="w-4 h-4 text-sky-500 shrink-0" />
                  <div className="h-[1px] flex-1 bg-slate-300" />
                </div>
                <span className="text-[10px] text-slate-400">
                  {flight.depIata && flight.arrIata
                    ? `${flight.depIata} → ${flight.arrIata}`
                    : '直飞'}
                </span>
              </div>

              {/* Arrival */}
              <div className="sm:col-span-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-slate-400">
                    到达时间
                  </span>
                  <input
                    type="text"
                    value={flight.arrTerminal || ''}
                    onChange={(e) =>
                      updateField({ arrTerminal: e.target.value.toUpperCase() })
                    }
                    placeholder="航站楼 T2"
                    className="w-16 text-right text-[10px] px-1.5 py-0.5 bg-slate-100 rounded border-0 focus:ring-1 focus:ring-sky-500"
                  />
                </div>
                <input
                  type="time"
                  value={flight.arrTime}
                  onChange={(e) => updateField({ arrTime: e.target.value })}
                  className="w-full text-lg font-black text-slate-900 bg-slate-50 px-2 py-1 rounded-lg border border-slate-200"
                />
                {arrAirportChoices.length > 1 ? (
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

            {/* One-Click Sync Airport to Map & Day Schedule */}
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-slate-500">
                {direction === 'outbound'
                  ? '一键将落地机场加到地图并排为 Day 1 第一站（自动填到达时刻）'
                  : '一键将返程机场加到地图并排为最后一天终点（自动填起飞时刻）'}
              </span>
              <button
                type="button"
                onClick={() => {
                  onSyncAirport(flight);
                  setSyncedTip(true);
                  setTimeout(() => setSyncedTip(false), 2000);
                }}
                className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shrink-0 inline-flex items-center gap-1 cursor-pointer"
              >
                <MapPin className="w-3.5 h-3.5" />
                {syncedTip
                  ? '已同步到行程！'
                  : direction === 'outbound'
                  ? '同步为 Day 1 落地首站'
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
    config.airlabsApiKey || config.aviationstackKey
  );

  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4">
      <div className="bg-slate-50 rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden border border-slate-200 flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-gradient-to-r from-sky-600 to-indigo-600 text-white shrink-0">
          <div className="flex items-center gap-2.5">
            <PlaneTakeoff className="w-5 h-5" />
            <div>
              <h2 className="text-base font-bold">
                出发城市与往返航班时刻识别
              </h2>
              <p className="text-xs text-white/85">
                {depCity || '出发地'} ⇄ {tripCities.join(' · ')} · 支持航班号联网查询或粘贴机票短信秒识别
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenApiKeySettings('flight')}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer ${
                hasFlightApiKey
                  ? 'bg-emerald-500/25 text-white border border-emerald-300/50'
                  : 'bg-white/15 hover:bg-white/25 text-white'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              {hasFlightApiKey ? '航班API已连' : '配免费航班Key'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/20 cursor-pointer"
            >
              <X className="w-5 h-5" />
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

          {/* Outbound Flight Card */}
          <SingleFlightEditor
            direction="outbound"
            title="去程航班"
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

          {/* Return Flight Card */}
          <SingleFlightEditor
            direction="return"
            title="返程航班"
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
        <div className="flex items-center justify-between px-6 py-4 bg-white border-t border-slate-200 shrink-0">
          <span className="text-xs text-slate-500">
            往返航班起降时间与机票费用将自动同步到「开销账本」与「导出行程单」
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleSaveAndClose}
              className="px-5 py-2 text-sm font-bold bg-sky-600 hover:bg-sky-700 text-white rounded-xl shadow-xs cursor-pointer"
            >
              保存大交通安排
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
