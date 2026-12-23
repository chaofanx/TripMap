import { Button, Input } from '@heroui/react';
import { Option, StationComboBox, TripSelect } from '@/components/ui/Select';
import { Modal } from '@/components/ui/Modal';
import type React from 'react';
import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  Loader2,
  MapPin,
  PlaneLanding,
  PlaneTakeoff,
  Search,
  TrainFront,
  Trash2,
  X,
} from 'lucide-react';
import { TransportIcon } from '@/components/icons/TripIcons';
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
  /** Admin only: opens the service configuration page */
  onOpenServiceConfig?: () => void;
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
  onOpenServiceConfig?: () => void;
}

const FIELD_LABEL = 'mb-1 block text-[11px] font-medium text-[#9aa1ad]';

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
  onOpenServiceConfig,
}) => {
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

  const legLabel = direction === 'outbound' ? '去程' : '返程';
  const hubNoun = isTrain ? '车站' : '机场';
  const LegIcon = isTrain
    ? TrainFront
    : direction === 'outbound'
    ? PlaneTakeoff
    : PlaneLanding;

  const depHubPicker = hasTrainStops ? (
    <TripSelect
      aria-label="出发站"
      value={stripStationSuffix(flight!.depAirport)}
      onValueChange={(nextValue) =>
        onChange(applyTrainStopSelection(flight!, nextValue, flight!.arrAirport))
      }
      className="w-full text-xs"
    >
      {flight!.stops!.slice(0, -1).map((s, idx) => (
        <Option
          key={`${s.stationName}_${idx}`}
          value={stripStationSuffix(s.stationName)}
        >
          {ensureStationSuffix(s.stationName)} (
          {s.startTime !== '----' ? `${s.startTime}开` : s.arriveTime})
        </Option>
      ))}
    </TripSelect>
  ) : isTrain ? (
    <StationComboBox
      label="出发站"
      options={depStationChoices.map((station) => station.name)}
      value={flight?.depAirport || ''}
      onValueChange={(val) => {
        const picked = depStationChoices.find((s) => s.name === val);
        updateField({
          depAirport: val,
          depCity: picked?.city || flight?.depCity,
        });
      }}
      placeholder="如 上海虹桥站"
      className="w-full text-xs"
    />
  ) : depAirportChoices.length > 1 ? (
    <TripSelect
      aria-label="出发机场"
      value={flight?.depAirport || ''}
      onValueChange={(nextValue) => {
        const picked = depAirportChoices.find((a) => a.name === nextValue);
        updateField({
          depAirport: nextValue,
          depIata: picked?.iata || flight?.depIata,
          depCity: picked?.city || flight?.depCity,
        });
      }}
      className="w-full text-xs"
    >
      {depAirportChoices.map((a) => (
        <Option key={a.iata} value={a.name}>
          {a.name} ({a.iata})
        </Option>
      ))}
    </TripSelect>
  ) : (
    <Input
      aria-label="出发机场"
      variant="secondary"
      type="text"
      value={flight?.depAirport || ''}
      onChange={(e) => updateField({ depAirport: e.target.value })}
      className="w-full text-xs"
    />
  );

  const arrHubPicker = hasTrainStops ? (
    <TripSelect
      aria-label="到达站"
      value={stripStationSuffix(flight!.arrAirport)}
      onValueChange={(nextValue) =>
        onChange(applyTrainStopSelection(flight!, flight!.depAirport, nextValue))
      }
      className="w-full text-xs"
    >
      {flight!.stops!
        .slice(Math.max(1, currentDepStopIdx + 1))
        .map((s, idx) => (
          <Option
            key={`${s.stationName}_${idx}`}
            value={stripStationSuffix(s.stationName)}
          >
            {ensureStationSuffix(s.stationName)} (
            {s.arriveTime !== '----' ? `${s.arriveTime}到` : s.startTime}
            {s.arriveDayDiff > 0 ? ` +${s.arriveDayDiff}天` : ''})
          </Option>
        ))}
    </TripSelect>
  ) : isTrain ? (
    <StationComboBox
      label="到达站"
      options={arrStationChoices.map((station) => station.name)}
      value={flight?.arrAirport || ''}
      onValueChange={(val) => {
        const picked = arrStationChoices.find((s) => s.name === val);
        updateField({
          arrAirport: val,
          arrCity: picked?.city || flight?.arrCity,
        });
      }}
      placeholder="如 泉州站"
      className="w-full text-xs"
    />
  ) : arrAirportChoices.length > 1 ? (
    <TripSelect
      aria-label="到达机场"
      value={flight?.arrAirport || ''}
      onValueChange={(nextValue) => {
        const picked = arrAirportChoices.find((a) => a.name === nextValue);
        updateField({
          arrAirport: nextValue,
          arrIata: picked?.iata || flight?.arrIata,
          arrCity: picked?.city || flight?.arrCity,
        });
      }}
      className="w-full text-xs"
    >
      {arrAirportChoices.map((a) => (
        <Option key={a.iata} value={a.name}>
          {a.name} ({a.iata})
        </Option>
      ))}
    </TripSelect>
  ) : (
    <Input
      aria-label="到达机场"
      variant="secondary"
      type="text"
      value={flight?.arrAirport || ''}
      onChange={(e) => updateField({ arrAirport: e.target.value })}
      className="w-full text-xs"
    />
  );

  const externalLinkClass =
    'inline-flex items-center gap-1 text-[#363b45] hover:text-[#16181d] hover:underline';

  return (
    <section className="tripmap-card p-4 sm:p-5">
      {/* Leg header: direction + route on the left, mode switch on the right */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h3 className="flex min-w-0 items-center gap-2 text-[15px] font-semibold text-[#16181d]">
          <LegIcon className="size-4 shrink-0 text-[#5f6672]" />
          {legLabel}
          <span className="truncate text-[13px] font-normal text-[#5f6672]">
            {defaultDepCity} → {defaultArrCity}
          </span>
        </h3>

        <div className="flex items-center gap-1">
          <div
            role="group"
            aria-label={`${legLabel}交通方式`}
            className="tripmap-seg-track inline-flex text-xs"
          >
            {(['flight', 'train'] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={mode === kind}
                onClick={() => handleSwitchMode(kind)}
                className={`inline-flex h-7 items-center gap-1 rounded-[9px] px-2.5 transition cursor-pointer ${
                  mode === kind
                    ? 'tripmap-seg-active'
                    : 'text-[#5f6672] hover:text-[#16181d]'
                }`}
              >
                <TransportIcon mode={kind} className="size-3.5" />
                {kind === 'flight' ? '飞机' : '火车/高铁'}
              </button>
            ))}
          </div>
          {flight && (
            <Button
              variant="ghost"
              isIconOnly
              size="sm"
              type="button"
              aria-label={`清空${legLabel}`}
              onPress={() => {
                onChange(null);
                setQueryInput('');
                setFeedback(null);
              }}
              className="text-[#9aa1ad] hover:text-[#e11d48]"
            >
              <Trash2 className="size-4" />
            </Button>
          )}
        </div>
      </div>

      {/* Lookup: number or pasted booking text */}
      <div className="mt-4 flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 z-10 size-4 -translate-y-1/2 text-[#9aa1ad]" />
          <Input
            type="text"
            variant="secondary"
            aria-label={isTrain ? `${legLabel}车次或购票短信` : `${legLabel}航班号或机票短信`}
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
                ? '车次号，如 G1654；或粘贴购票短信'
                : '航班号，如 MU5655；或粘贴机票短信'
            }
            className="w-full pl-9 text-sm"
          />
        </div>
        <Button
          variant="secondary"
          type="button"
          isDisabled={lookingUp || !queryInput.trim()}
          onPress={() => void handleLookup()}
          className="shrink-0"
        >
          {lookingUp && <Loader2 className="size-4 animate-spin" />}
          识别
        </Button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#5f6672]">
        {!flight && (
          <button
            type="button"
            onClick={() => updateField({})}
            className="hover:text-[#16181d] hover:underline cursor-pointer"
          >
            手动填写
          </button>
        )}
        <button
          type="button"
          onClick={() => setQueryInput(samplePaste)}
          className="hover:text-[#16181d] hover:underline cursor-pointer"
        >
          填入示例短信
        </button>
      </div>

      {/* Lookup result: quiet on success, highlighted only when something needs attention */}
      {feedback &&
        (feedback.isExact ? (
          <p className="mt-3 flex items-start gap-1.5 text-xs text-[#5f6672]">
            <CheckCircle2 className="mt-px size-3.5 shrink-0 text-[#12a150]" />
            {feedback.text}
          </p>
        ) : (
          <div
            role="status"
            className="mt-3 space-y-1.5 rounded-xl bg-amber-500/8 px-3 py-2.5 text-xs leading-relaxed text-amber-900"
          >
            <p className="flex items-start gap-1.5">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
              {feedback.text}
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 pl-5 font-medium">
              {!isTrain && feedback.needsKey && onOpenServiceConfig && (
                <button
                  type="button"
                  onClick={onOpenServiceConfig}
                  className="text-[#1a6dff] hover:underline cursor-pointer"
                >
                  前往服务配置
                </button>
              )}
              {flight?.flightNo && (
                <a
                  href={`https://www.baidu.com/s?wd=${encodeURIComponent(
                    `${flight.flightNo} ${isTrain ? '列车' : '航班'}时刻表`
                  )}`}
                  target="_blank"
                  rel="noreferrer"
                  className={externalLinkClass}
                >
                  在百度查 {flight.flightNo} 时刻
                  <ExternalLink className="size-3" />
                </a>
              )}
              {isTrain && (
                <a
                  href="https://kyfw.12306.cn/otn/queryTrainInfo/init"
                  target="_blank"
                  rel="noreferrer"
                  className={externalLinkClass}
                >
                  12306 官网查询
                  <ExternalLink className="size-3" />
                </a>
              )}
            </div>
          </div>
        ))}

      {isTrain && saleDateHint && flight && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-[#5f6672]">
          <CalendarClock className="size-3.5 shrink-0" />
          12306 提前 15 天开售，本程预计 {saleDateHint} 开售
        </p>
      )}

      {flight && (
        <div className="mt-4 space-y-4 border-t border-[#eceef2] pt-4">
          {/* Ticket meta */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="block min-w-0">
              <span className={FIELD_LABEL}>{isTrain ? '车次' : '航班号'}</span>
              <Input
                type="text"
                variant="secondary"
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
                className="w-full font-mono font-semibold"
              />
            </label>
            <label className="block min-w-0">
              <span className={FIELD_LABEL}>{isTrain ? '列车类型' : '航空公司'}</span>
              <Input
                type="text"
                variant="secondary"
                value={flight.airline}
                onChange={(e) => updateField({ airline: e.target.value })}
                placeholder={isTrain ? '高铁 / 动车' : '航空公司'}
                className="w-full"
              />
            </label>
            <label className="block min-w-0">
              <span className={FIELD_LABEL}>{isTrain ? '乘车日期' : '飞行日期'}</span>
              <Input
                type="date"
                variant="secondary"
                value={flight.date}
                onChange={(e) => updateField({ date: e.target.value })}
                className="w-full"
              />
            </label>
            <label className="block min-w-0">
              <span className={FIELD_LABEL}>票价（每人）</span>
              <Input
                type="number"
                variant="secondary"
                min={0}
                value={flight.cost || ''}
                placeholder="¥ 计入开销"
                onChange={(e) =>
                  updateField({
                    cost: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="w-full tabular-nums"
              />
            </label>
          </div>

          {/* Departure → duration → arrival */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_minmax(0,1fr)] sm:gap-4">
            <div className="min-w-0 space-y-2">
              <span className={FIELD_LABEL}>{isTrain ? '发车' : '起飞'}</span>
              <Input
                type="time"
                variant="secondary"
                aria-label={isTrain ? '发车时间' : '起飞时间'}
                value={flight.depTime}
                onChange={(e) => updateField({ depTime: e.target.value })}
                className="w-full text-xl font-semibold tabular-nums"
              />
              {depHubPicker}
              <Input
                type="text"
                variant="secondary"
                aria-label={isTrain ? '检票口' : '出发航站楼'}
                value={flight.depTerminal || ''}
                onChange={(e) =>
                  updateField({
                    depTerminal: isTrain
                      ? e.target.value
                      : e.target.value.toUpperCase(),
                  })
                }
                placeholder={isTrain ? '检票口，如 B12' : '航站楼，如 T2'}
                className="w-full text-xs"
              />
            </div>

            <div className="flex flex-col items-center justify-center text-center sm:pt-6 sm:justify-start sm:mt-3">
              <span className="text-xs font-semibold text-[#16181d] tabular-nums">
                {flight.durationMinutes > 0
                  ? formatDuration(flight.durationMinutes)
                  : isTrain
                  ? '约 3h'
                  : '约 2h'}
              </span>
              <div className="my-1 flex w-full max-w-40 items-center gap-1 text-[#c4c9d4]">
                <span className="h-px flex-1 bg-[#e2e5eb]" />
                <ArrowRight className="size-3.5 shrink-0 max-sm:rotate-90" />
                <span className="h-px flex-1 bg-[#e2e5eb]" />
              </div>
              <span className="text-[11px] text-[#9aa1ad]">
                {isTrain
                  ? intermediateStopCount > 0
                    ? `共 ${intermediateStopCount} 区间`
                    : flight.airline || '直达'
                  : flight.depIata && flight.arrIata
                  ? `${flight.depIata} → ${flight.arrIata}`
                  : '直飞'}
              </span>
            </div>

            <div className="min-w-0 space-y-2">
              <span className={FIELD_LABEL}>{isTrain ? '到站' : '到达'}</span>
              <Input
                type="time"
                variant="secondary"
                aria-label={isTrain ? '到站时间' : '到达时间'}
                value={flight.arrTime}
                onChange={(e) => updateField({ arrTime: e.target.value })}
                className="w-full text-xl font-semibold tabular-nums"
              />
              {arrHubPicker}
              {isTrain ? (
                <TripSelect
                  aria-label="到达日期"
                  value={flight.arriveDayDiff || 0}
                  onValueChange={(nextValue) =>
                    updateField({ arriveDayDiff: Number(nextValue) || 0 })
                  }
                  className="w-full text-xs"
                >
                  <Option value={0}>当日到达</Option>
                  <Option value={1}>次日到达（+1 天）</Option>
                  <Option value={2}>第三日到达（+2 天）</Option>
                </TripSelect>
              ) : (
                <Input
                  type="text"
                  variant="secondary"
                  aria-label="到达航站楼"
                  value={flight.arrTerminal || ''}
                  onChange={(e) =>
                    updateField({ arrTerminal: e.target.value.toUpperCase() })
                  }
                  placeholder="航站楼，如 T2"
                  className="w-full text-xs"
                />
              )}
            </div>
          </div>

          {isTrain && (
            <label className="block">
              <span className={FIELD_LABEL}>车厢座位</span>
              <Input
                type="text"
                variant="secondary"
                value={flight.seatInfo || ''}
                onChange={(e) => updateField({ seatInfo: e.target.value })}
                placeholder="选填，如 05车12F 二等座"
                className="w-full text-xs"
              />
            </label>
          )}

          {/* Put the arrival / departure hub into the day schedule */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#eceef2] pt-3">
            <p className="min-w-0 text-xs text-[#5f6672]">
              {direction === 'outbound'
                ? `把${flight.arrAirport || `到达${hubNoun}`}设为 Day 1 第一站，并带上到达时间`
                : `把${flight.depAirport || `出发${hubNoun}`}设为最后一天终点，并带上出发时间`}
            </p>
            <Button
              variant="secondary"
              size="sm"
              type="button"
              onPress={() => {
                onSyncAirport(flight);
                setSyncedTip(true);
                setTimeout(() => setSyncedTip(false), 2000);
              }}
              className="shrink-0"
            >
              {syncedTip ? (
                <CheckCircle2 className="size-3.5 text-[#12a150]" />
              ) : (
                <MapPin className="size-3.5" />
              )}
              {syncedTip ? '已加入行程' : '加入行程'}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
};

export const FlightManagerModal: React.FC<FlightManagerModalProps> = ({
  isOpen,
  trip,
  config,
  onClose,
  onSaveTripFlightData,
  onSyncAirportToItinerary,
  onOpenServiceConfig,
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

  return (
    <Modal
      title="往返大交通"
      onDismiss={onClose}
      className="rounded-3xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]"
    >
      <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[#16181d]/[0.06] px-6 pb-4 pt-5">
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold tracking-tight text-[#16181d]">
            往返大交通
          </h2>
          <p className="mt-0.5 truncate text-xs text-[#5f6672]">
            {depCity || '出发地'} ⇄ {tripCities.join(' · ')}
          </p>
        </div>
        <Button
          variant="ghost"
          isIconOnly
          size="sm"
          type="button"
          aria-label="关闭"
          onPress={onClose}
          className="text-[#5f6672]"
        >
          <X className="size-4" />
        </Button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4 sm:p-5">
        <section className="tripmap-card p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-[15px] font-semibold text-[#16181d]">出发城市</h3>
              <p className="mt-0.5 text-xs text-[#5f6672]">
                去程从这里出发，返程回到这里
              </p>
            </div>
            <Input
              type="text"
              variant="secondary"
              aria-label="出发城市"
              value={depCity}
              onChange={(e) => setDepCity(e.target.value)}
              placeholder="输入城市"
              className="w-40 text-sm font-semibold"
            />
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {POPULAR_DEPARTURE_CITIES.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={depCity === c}
                onClick={() => setDepCity(c)}
                className={`h-7 rounded-full px-3 text-xs transition cursor-pointer ${
                  depCity === c
                    ? 'bg-[#16181d] font-semibold text-white'
                    : 'bg-surface-tertiary text-[#363b45] hover:bg-slate-900/12'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </section>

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
          onOpenServiceConfig={onOpenServiceConfig}
        />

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
          onOpenServiceConfig={onOpenServiceConfig}
        />
      </div>

      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[#16181d]/[0.06] px-6 py-4 max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
        <p className="hidden text-xs text-[#9aa1ad] sm:block">
          保存后，时刻和票价会同步到账本、AI 排程和行程单
        </p>
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" type="button" onPress={onClose}>
            取消
          </Button>
          <Button variant="primary" type="button" onPress={handleSaveAndClose}>
            保存
          </Button>
        </div>
      </div>
    </Modal>
  );
};
