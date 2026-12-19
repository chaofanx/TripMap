import type { AmapConfig, FlightInfo, TrainStopInfo } from '../types/trip';
import {
  ensureStationSuffix,
  extractTrainNoFromText,
  findTrainStationByName,
  findTrainStationsByCity,
  getTrainSpeedProfile,
  getTrainTypeLabel,
  stripStationSuffix,
} from '../data/trainStations';
import { calcStraightDistanceMeters } from '../utils/geo';
import {
  calcFlightDurationMinutes,
  type FlightLookupOutcome,
} from './flightService';
import { api } from './http';
import { isLlmConfigured } from './llmService';

/** Estimate realistic Chinese railway travel time (minutes) between two stations */
export function estimateTrainDurationMinutes(
  trainNo: string,
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number
): number {
  const straightMeters = calcStraightDistanceMeters(lng1, lat1, lng2, lat2);
  if (straightMeters < 15000) return 20;
  const { speedKmh, bufferMin } = getTrainSpeedProfile(trainNo);
  const trackKm = (straightMeters / 1000) * 1.22;
  return Math.max(20, Math.round((trackKm / speedKmh) * 60 + bufferMin));
}

function stationMatchesCityOrName(
  stationName: string,
  cityOrName: string
): boolean {
  const sCore = stripStationSuffix(stationName);
  const target = stripStationSuffix(cityOrName).replace(/市$/, '');
  if (!sCore || !target) return false;
  if (sCore === target || sCore.includes(target) || target.includes(sCore)) {
    return true;
  }
  const cityStations = findTrainStationsByCity(target);
  return cityStations.some((st) => stripStationSuffix(st.name) === sCore);
}

/** Pick the most appropriate boarding & alighting stop indices along a train's stop list */
export function matchTrainStopPair(
  stops: TrainStopInfo[],
  depCity: string,
  arrCity: string,
  preferredDepStation?: string,
  preferredArrStation?: string
): { depIdx: number; arrIdx: number; matchedBoth: boolean } {
  if (stops.length < 2) return { depIdx: 0, arrIdx: 0, matchedBoth: false };

  let depIdx = -1;
  if (preferredDepStation) {
    depIdx = stops.findIndex(
      (s, i) => i < stops.length - 1 && stationMatchesCityOrName(s.stationName, preferredDepStation)
    );
  }
  if (depIdx === -1 && depCity) {
    depIdx = stops.findIndex(
      (s, i) => i < stops.length - 1 && stationMatchesCityOrName(s.stationName, depCity)
    );
  }

  let arrIdx = -1;
  const searchStart = depIdx >= 0 ? depIdx + 1 : 1;
  if (preferredArrStation) {
    arrIdx = stops.findIndex(
      (s, i) => i >= searchStart && stationMatchesCityOrName(s.stationName, preferredArrStation)
    );
  }
  if (arrIdx === -1 && arrCity) {
    arrIdx = stops.findIndex(
      (s, i) => i >= searchStart && stationMatchesCityOrName(s.stationName, arrCity)
    );
  }

  const matchedBoth = depIdx >= 0 && arrIdx > depIdx;
  const finalDep = depIdx >= 0 ? depIdx : 0;
  const finalArr = arrIdx > finalDep ? arrIdx : stops.length - 1;
  return { depIdx: finalDep, arrIdx: finalArr, matchedBoth };
}

/** Recompute dep/arr times & duration when user switches boarding/alighting stop on a 12306 stop list */
export function applyTrainStopSelection(
  train: FlightInfo,
  depStationRaw: string,
  arrStationRaw: string
): FlightInfo {
  const stops = train.stops;
  if (!stops || stops.length < 2) {
    return {
      ...train,
      depAirport: depStationRaw,
      arrAirport: arrStationRaw,
    };
  }
  const depIdx = stops.findIndex(
    (s) =>
      stripStationSuffix(s.stationName) === stripStationSuffix(depStationRaw)
  );
  const arrIdx = stops.findIndex(
    (s, i) =>
      i > depIdx &&
      stripStationSuffix(s.stationName) === stripStationSuffix(arrStationRaw)
  );
  if (depIdx === -1 || arrIdx === -1 || arrIdx <= depIdx) {
    return {
      ...train,
      depAirport: depStationRaw,
      arrAirport: arrStationRaw,
    };
  }
  const depStop = stops[depIdx];
  const arrStop = stops[arrIdx];
  const depTime =
    depStop.startTime && depStop.startTime !== '----'
      ? depStop.startTime
      : depStop.arriveTime !== '----'
      ? depStop.arriveTime
      : train.depTime;
  const arrTime =
    arrStop.arriveTime && arrStop.arriveTime !== '----'
      ? arrStop.arriveTime
      : arrStop.startTime !== '----'
      ? arrStop.startTime
      : train.arrTime;
  const arriveDayDiff = Math.max(
    0,
    (arrStop.arriveDayDiff || 0) - (depStop.arriveDayDiff || 0)
  );
  const durationMinutes =
    depTime && arrTime
      ? calcFlightDurationMinutes(depTime, arrTime, arriveDayDiff)
      : train.durationMinutes;

  const depKnown = findTrainStationByName(depStop.stationName);
  const arrKnown = findTrainStationByName(arrStop.stationName);

  return {
    ...train,
    depCity: depKnown?.city || stripStationSuffix(depStop.stationName),
    depAirport: ensureStationSuffix(depStop.stationName),
    depTime,
    arrCity: arrKnown?.city || stripStationSuffix(arrStop.stationName),
    arrAirport: ensureStationSuffix(arrStop.stationName),
    arrTime,
    arriveDayDiff,
    durationMinutes,
  };
}

function normalizeTimeTokens(text: string): string {
  // Normalize "8点15分" / "08时15分" / "8：15" to "08:15"
  return text
    .replace(/(\d{1,2})\s*[点时]\s*(\d{1,2})\s*分?/g, (_, h: string, m: string) => {
      return `${h.padStart(2, '0')}:${m.padStart(2, '0')}`;
    })
    .replace(/(\d{1,2})：(\d{2})/g, (_, h: string, m: string) => {
      return `${h.padStart(2, '0')}:${m}`;
    });
}

function extractDateFromText(text: string, defaultDate: string): string {
  const isoDate = text.match(/(202\d)[-/.年](\d{1,2})[-/.月](\d{1,2})日?/);
  if (isoDate) {
    return `${isoDate[1]}-${isoDate[2].padStart(2, '0')}-${isoDate[3].padStart(2, '0')}`;
  }
  const mdDate = text.match(/(\d{1,2})月(\d{1,2})日/);
  if (mdDate) {
    const year =
      defaultDate.match(/^(202\d)/)?.[1] || String(new Date().getFullYear());
    return `${year}-${mdDate[1].padStart(2, '0')}-${mdDate[2].padStart(2, '0')}`;
  }
  return defaultDate;
}

function stripDateAndTrainTokens(s: string): string {
  return s
    .replace(/202\d[-/.年]\d{1,2}[-/.月]\d{1,2}日?/g, ' ')
    .replace(/\d{1,2}月\d{1,2}日/g, ' ')
    .replace(/[GCDZTSKY]\d{1,4}次?/gi, ' ')
    .replace(/\d{4}次/g, ' ');
}

function cleanExtractedStation(raw: string): string {
  const cleaned = raw.trim().replace(/^(?:次|车次|列车|从|由|至|开往)+/, '');
  const known = findTrainStationByName(cleaned);
  if (known && cleaned.includes(stripStationSuffix(known.name))) {
    return known.name;
  }
  return ensureStationSuffix(cleaned || raw.trim());
}

function extractStationNamesFromText(
  text: string,
  firstHalf: string,
  secondHalf: string
): { depStation?: string; arrStation?: string } {
  const cleanAll = stripDateAndTrainTokens(text);
  const cleanFirst = stripDateAndTrainTokens(firstHalf);
  const cleanSecond = stripDateAndTrainTokens(secondHalf);

  // 1. Explicit "XXX站(08:15开)—YYY站(14:20到达)" or "XXX站 → YYY站"
  const pairMatch = cleanAll.match(
    /([\u4e00-\u9fa5]{2,8}站)\s*(?:\([^)]*\)|（[^）]*）)?\s*(?:开|出发|发)?\s*(?:—+|–+|-+|→|->|至|到|开往)\s*([\u4e00-\u9fa5]{2,8}站)/
  );
  if (pairMatch) {
    return {
      depStation: cleanExtractedStation(pairMatch[1]),
      arrStation: cleanExtractedStation(pairMatch[2]),
    };
  }

  // 2. Separate station tokens with "站" in firstHalf / secondHalf (exclude words like "进站/出站/车站/停站")
  const invalidPrefix = /(?:进|出|到|发|车|停|始发|终点|下一|上一|本|全|该|此|中转|换乘)$/;
  const pickStationToken = (part: string): string | undefined => {
    const matches = Array.from(part.matchAll(/([\u4e00-\u9fa5]{2,8})站/g));
    for (const m of matches) {
      const candidate = m[1];
      if (!invalidPrefix.test(candidate)) {
        return cleanExtractedStation(candidate);
      }
    }
    return undefined;
  };

  const depBySuffix = pickStationToken(cleanFirst);
  const arrBySuffix = pickStationToken(cleanSecond);
  if (depBySuffix || arrBySuffix) {
    return { depStation: depBySuffix, arrStation: arrBySuffix };
  }

  // 3. Built-in station dictionary match in each half
  const depKnown = findTrainStationByName(cleanFirst);
  const arrKnown = findTrainStationByName(cleanSecond);
  return {
    depStation: depKnown?.name,
    arrStation: arrKnown?.name,
  };
}

/**
 * Parse train ticket info directly from pasted 12306 SMS / 12306 App / 携程 / 飞猪 text.
 * Examples:
 * - "【铁路12306】您已成功购买2027年01月01日G1654次上海虹桥站(08:15开)—泉州站(14:20到达)车票，05车12F号（二等座）¥388"
 * - "G1654 2027-01-01 08:15 上海虹桥站 → 14:20 泉州站 二等座 388元"
 * - "D3135 07:50-14:15 上海虹桥 泉州"
 */
export function parseTrainFromPastedText(
  rawText: string,
  defaultDate: string,
  defaultDepCity: string,
  defaultArrCity: string
): FlightInfo | null {
  const normalized = normalizeTimeTokens(rawText.trim());
  if (!normalized) return null;

  const times = Array.from(
    normalized.matchAll(/(?:^|[^\d])([01]?\d|2[0-3]):([0-5]\d)(?!\d)/g)
  ).map((m) => `${m[1].padStart(2, '0')}:${m[2]}`);

  if (times.length < 2) return null;

  const trainNo = extractTrainNoFromText(normalized);
  const depTime = times[0];
  const arrTime = times[1];
  const date = extractDateFromText(normalized, defaultDate);

  const secondTimeIdx = normalized.indexOf(arrTime, normalized.indexOf(depTime) + depTime.length);
  const splitIdx = secondTimeIdx > 0 ? secondTimeIdx : Math.floor(normalized.length / 2);
  const firstHalf = normalized.slice(0, splitIdx);
  const secondHalf = normalized.slice(splitIdx);

  const { depStation, arrStation } = extractStationNamesFromText(
    normalized,
    firstHalf,
    secondHalf
  );

  const depKnown =
    (depStation ? findTrainStationByName(depStation) : undefined) ||
    findTrainStationByName(firstHalf) ||
    findTrainStationsByCity(defaultDepCity)[0];
  const arrKnown =
    (arrStation ? findTrainStationByName(arrStation) : undefined) ||
    findTrainStationByName(secondHalf) ||
    findTrainStationsByCity(defaultArrCity)[0];

  // Gate / Waiting hall e.g. "检票口B12" / "A5检票口"
  const gateMatch =
    normalized.match(/检票口[:：\s]*([A-Z0-9\u4e00-\u9fa5]{1,8})/i) ||
    normalized.match(/([A-Z]\d{1,2}|\d{1,2}[A-Z]?)检票口/i);
  const depTerminal = gateMatch ? `${gateMatch[1]}检票口` : '';

  // Seat / Coach e.g. "05车12F" / "05车厢12号" / "二等座"
  const coachMatch = normalized.match(/(\d{1,2}车(?:厢)?\s*\d{1,3}[A-F号下中上]?)/i);
  const seatClassMatch = normalized.match(
    /(商务座|特等座|优选一等座|一等座|二等座|动卧|高级软卧|软卧|硬卧|软座|硬座|无座)/
  );
  const seatParts = [coachMatch?.[1]?.replace(/\s+/g, ''), seatClassMatch?.[1]].filter(
    Boolean
  );
  const seatInfo = seatParts.join(' ');

  // Overnight +1/+2 detection
  let arriveDayDiff = 0;
  const plusDayMatch = normalized.match(/\+\s*([1-3])\s*天?/);
  if (plusDayMatch) {
    arriveDayDiff = Number(plusDayMatch[1]);
  } else if (/次日|第二天/.test(normalized)) {
    arriveDayDiff = 1;
  } else if (/第三天/.test(normalized)) {
    arriveDayDiff = 2;
  } else {
    const [h1, m1] = depTime.split(':').map(Number);
    const [h2, m2] = arrTime.split(':').map(Number);
    if (h2 * 60 + m2 <= h1 * 60 + m1) {
      arriveDayDiff = 1;
    }
  }

  // Price e.g. ¥388 / ￥388.5 / 388元
  const priceMatch = normalized.match(
    /(?:¥|￥)\s*(\d{2,5}(?:\.\d{1,2})?)|(\d{2,5}(?:\.\d{1,2})?)\s*元/
  );
  const cost = priceMatch
    ? Math.round(Number(priceMatch[1] || priceMatch[2]))
    : undefined;

  const durationMinutes = calcFlightDurationMinutes(
    depTime,
    arrTime,
    arriveDayDiff
  );

  return {
    kind: 'train',
    flightNo: trainNo,
    airline: trainNo ? getTrainTypeLabel(trainNo) : '高铁/火车',
    date,
    depCity: depKnown?.city || defaultDepCity,
    depAirport:
      depStation || depKnown?.name || ensureStationSuffix(`${defaultDepCity}站`),
    depIata: '',
    depTerminal,
    depTime,
    arrCity: arrKnown?.city || defaultArrCity,
    arrAirport:
      arrStation || arrKnown?.name || ensureStationSuffix(`${defaultArrCity}站`),
    arrIata: '',
    arrTerminal: '',
    arrTime,
    arriveDayDiff,
    durationMinutes,
    cost,
    seatInfo: seatInfo || undefined,
    source: 'parsed_text',
  };
}

/**
 * Use configured LLM as fallback parser for messy/non-standard pasted train booking text.
 * Never fabricates times when user only typed a bare train number.
 */
async function parseTrainTextWithLlm(
  rawText: string,
  defaultDate: string,
  defaultDepCity: string,
  defaultArrCity: string
): Promise<FlightInfo | null> {
  try {
    const result = await api.post<{ ok?: boolean; text?: string }>('/api/llm/respond', {
      jsonMode: true,
      instructions:
        '你是中国火车票订单信息提取助手。仅从用户粘贴的文本中提取真实出现的字段，严格输出 JSON，不要编造文本中未出现的时间或价格。JSON 字段：{"trainNo":"","date":"YYYY-MM-DD","depStation":"","arrStation":"","depTime":"HH:mm","arrTime":"HH:mm","arriveDayDiff":0,"gate":"","seatInfo":"","cost":0}。未出现的字符串留空""，未出现的数字填0。',
      input: `默认日期：${defaultDate}\n默认出发城市：${defaultDepCity}\n默认到达城市：${defaultArrCity}\n\n粘贴文本：\n${rawText}`,
    });
    if (!result.ok) return null;
    const data = result.data;
    if (!data.ok || !data.text) return null;
    const cleaned = data.text
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '');
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    const depTime = String(parsed.depTime || '').trim();
    const arrTime = String(parsed.arrTime || '').trim();
    const trainNo = String(parsed.trainNo || '').toUpperCase().replace(/\s+/g, '');
    if (!depTime && !arrTime && !trainNo) return null;
    if (!depTime || !arrTime) return null;

    const depStationRaw = String(parsed.depStation || '').trim();
    const arrStationRaw = String(parsed.arrStation || '').trim();
    const depKnown =
      findTrainStationByName(depStationRaw) ||
      findTrainStationsByCity(defaultDepCity)[0];
    const arrKnown =
      findTrainStationByName(arrStationRaw) ||
      findTrainStationsByCity(defaultArrCity)[0];
    const arriveDayDiff = Math.max(0, Number(parsed.arriveDayDiff) || 0);
    const durationMinutes = calcFlightDurationMinutes(
      depTime,
      arrTime,
      arriveDayDiff
    );
    const costNum = Number(parsed.cost);

    return {
      kind: 'train',
      flightNo: trainNo,
      airline: trainNo ? getTrainTypeLabel(trainNo) : '高铁/火车',
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.date || ''))
        ? String(parsed.date)
        : defaultDate,
      depCity: depKnown?.city || defaultDepCity,
      depAirport: depStationRaw
        ? ensureStationSuffix(depStationRaw)
        : depKnown?.name || ensureStationSuffix(defaultDepCity),
      depIata: '',
      depTerminal: String(parsed.gate || '').trim(),
      depTime,
      arrCity: arrKnown?.city || defaultArrCity,
      arrAirport: arrStationRaw
        ? ensureStationSuffix(arrStationRaw)
        : arrKnown?.name || ensureStationSuffix(defaultArrCity),
      arrIata: '',
      arrTerminal: '',
      arrTime,
      arriveDayDiff,
      durationMinutes,
      cost: !Number.isNaN(costNum) && costNum > 0 ? Math.round(costNum) : undefined,
      seatInfo: String(parsed.seatInfo || '').trim() || undefined,
      source: 'llm_parsed',
    };
  } catch {
    return null;
  }
}

/**
 * Unified train lookup:
 * 1. Pasted ticket/SMS text containing dep+arr times -> instant local regex parse!
 * 2. Messy pasted Chinese booking text + configured LLM -> LLM JSON extraction!
 * 3. Train number -> backend /api/train/lookup (12306 stop list -> AMap v3 cross-city railway fallback).
 * 4. Offline/blocked fallback -> built-in station DB + speed-profile (or AMap hint) draft.
 */
interface TrainLookupResponse {
  ok?: boolean;
  source?: string;
  isReferenceSchedule?: boolean;
  reason?: string;
  train?: {
    trainNo?: string;
    trainClassName?: string;
    stops?: TrainStopInfo[];
    depStation?: string;
    arrStation?: string;
    depTime?: string;
    arrTime?: string;
    durationMinutes?: number;
    cost?: number;
  };
  amapHint?: {
    depStation?: string;
    arrStation?: string;
    durationMinutes?: number;
    cost?: number;
    sampleTrainNo?: string;
  } | null;
}

export async function lookupTrainSchedule(
  rawInput: string,
  date: string,
  defaultDepCity: string,
  defaultArrCity: string,
  config: AmapConfig
): Promise<FlightLookupOutcome | null> {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // 1. Instant local regex parse for pasted SMS / booking text
  const parsed = parseTrainFromPastedText(
    trimmed,
    date,
    defaultDepCity,
    defaultArrCity
  );
  if (parsed) {
    return {
      flight: parsed,
      statusMessage: `已从火车票文案精准提取：${parsed.flightNo || parsed.airline} ${parsed.depTime} ${parsed.depAirport} → ${parsed.arrTime}${
        parsed.arriveDayDiff ? ` (+${parsed.arriveDayDiff}天)` : ''
      } ${parsed.arrAirport}`,
      isLiveExact: true,
      needsFlightApiKey: false,
    };
  }

  // 2. If user pasted a longer Chinese text that regex didn't catch, try configured LLM
  const looksLikePastedText =
    trimmed.length >= 10 && /[\u4e00-\u9fa5]/.test(trimmed);
  if (looksLikePastedText && isLlmConfigured(config)) {
    const llmParsed = await parseTrainTextWithLlm(
      trimmed,
      date,
      defaultDepCity,
      defaultArrCity
    );
    if (llmParsed) {
      return {
        flight: llmParsed,
        statusMessage: `已通过 AI 提取火车票信息：${llmParsed.flightNo || llmParsed.airline} ${llmParsed.depTime} ${llmParsed.depAirport} → ${llmParsed.arrTime} ${llmParsed.arrAirport}`,
        isLiveExact: true,
        needsFlightApiKey: false,
      };
    }
  }

  // 3. Normalize train number & prepare station coordinates for AMap fallback
  const trainNo =
    extractTrainNoFromText(trimmed) ||
    trimmed.toUpperCase().replace(/\s+/g, '').replace(/次$/, '');
  const depStations = findTrainStationsByCity(defaultDepCity);
  const arrStations = findTrainStationsByCity(defaultArrCity);
  const depObj = depStations[0];
  const arrObj = arrStations[0];

  const qs = new URLSearchParams({
    trainNo,
    date: date || '',
    depCity: defaultDepCity || '',
    arrCity: defaultArrCity || '',
  });
  if (depObj) qs.set('depLoc', `${depObj.lng},${depObj.lat}`);
  if (arrObj) qs.set('arrLoc', `${arrObj.lng},${arrObj.lat}`);

  let amapHint: {
    depStation?: string;
    arrStation?: string;
    durationMinutes?: number;
    cost?: number;
    sampleTrainNo?: string;
  } | null = null;
  let unreachable12306 = false;

  try {
    const result = await api.get<TrainLookupResponse>(`/api/train/lookup?${qs.toString()}`);
    if (result.ok) {
      const data = result.data;
      if (data.ok && data.train) {
        if (data.source === '12306' && Array.isArray(data.train.stops)) {
          const stops: TrainStopInfo[] = data.train.stops;
          const { depIdx, arrIdx, matchedBoth } = matchTrainStopPair(
            stops,
            defaultDepCity,
            defaultArrCity
          );
          const depStop = stops[depIdx];
          const arrStop = stops[arrIdx];
          const depTime =
            depStop.startTime !== '----' ? depStop.startTime : depStop.arriveTime;
          const arrTime =
            arrStop.arriveTime !== '----' ? arrStop.arriveTime : arrStop.startTime;
          const arriveDayDiff = Math.max(
            0,
            (arrStop.arriveDayDiff || 0) - (depStop.arriveDayDiff || 0)
          );
          const durationMinutes =
            depTime && arrTime
              ? calcFlightDurationMinutes(depTime, arrTime, arriveDayDiff)
              : 120;
          const depKnown = findTrainStationByName(depStop.stationName);
          const arrKnown = findTrainStationByName(arrStop.stationName);
          const resolvedTrainNo = String(data.train.trainNo || trainNo).toUpperCase();

          const resolved: FlightInfo = {
            kind: 'train',
            flightNo: resolvedTrainNo,
            airline:
              data.train.trainClassName || getTrainTypeLabel(resolvedTrainNo),
            date,
            depCity: depKnown?.city || defaultDepCity,
            depAirport: ensureStationSuffix(depStop.stationName),
            depIata: '',
            depTerminal: '',
            depTime: depTime === '----' ? '' : depTime,
            arrCity: arrKnown?.city || defaultArrCity,
            arrAirport: ensureStationSuffix(arrStop.stationName),
            arrIata: '',
            arrTerminal: '',
            arrTime: arrTime === '----' ? '' : arrTime,
            arriveDayDiff,
            durationMinutes,
            stops,
            isReferenceSchedule: Boolean(data.isReferenceSchedule),
            source: '12306',
          };

          const refHint = data.isReferenceSchedule
            ? '（远期车次按近期图定参考，请提前15天留意12306放票）'
            : '';
          const stopHint = matchedBoth
            ? ''
            : '，可在下方经停站下拉框调整实际上下车站';

          return {
            flight: resolved,
            statusMessage: `已通过 12306 识别 ${resolved.flightNo}：${resolved.depTime} ${resolved.depAirport} → ${resolved.arrTime}${
              arriveDayDiff ? `(+${arriveDayDiff}天)` : ''
            } ${resolved.arrAirport}${refHint}${stopHint}`,
            isLiveExact: true,
            needsFlightApiKey: false,
          };
        }

        if (data.source === 'amap_rail') {
          const t = data.train;
          const depStation = ensureStationSuffix(
            t.depStation || depObj?.name || defaultDepCity
          );
          const arrStation = ensureStationSuffix(
            t.arrStation || arrObj?.name || defaultArrCity
          );
          const depTime = t.depTime || '';
          const arrTime = t.arrTime || '';
          const durationMinutes =
            t.durationMinutes ||
            (depTime && arrTime
              ? calcFlightDurationMinutes(depTime, arrTime)
              : 120);
          const arriveDayDiff =
            depTime && arrTime && arrTime <= depTime ? 1 : 0;

          const resolved: FlightInfo = {
            kind: 'train',
            flightNo: String(t.trainNo || trainNo).toUpperCase(),
            airline: t.trainClassName || getTrainTypeLabel(trainNo),
            date,
            depCity: findTrainStationByName(depStation)?.city || defaultDepCity,
            depAirport: depStation,
            depIata: '',
            depTerminal: '',
            depTime,
            arrCity: findTrainStationByName(arrStation)?.city || defaultArrCity,
            arrAirport: arrStation,
            arrIata: '',
            arrTerminal: '',
            arrTime,
            arriveDayDiff,
            durationMinutes,
            cost: t.cost || undefined,
            isReferenceSchedule: true,
            source: 'amap_rail',
          };
          return {
            flight: resolved,
            statusMessage: `已通过高德跨城铁路数据识别 ${resolved.flightNo}（${resolved.depTime || '--:--'} ${resolved.depAirport} → ${resolved.arrTime || '--:--'} ${resolved.arrAirport}）`,
            isLiveExact: true,
            needsFlightApiKey: false,
          };
        }
      } else {
        unreachable12306 = data.reason === '12306_unreachable';
        amapHint = data.amapHint || null;
      }
    }
  } catch {
    unreachable12306 = true;
  }

  // 4. Smart estimated draft (uses AMap rail hint if available, otherwise built-in stations + speed profile)
  const estMins =
    amapHint?.durationMinutes ||
    (depObj && arrObj
      ? estimateTrainDurationMinutes(
          trainNo,
          depObj.lng,
          depObj.lat,
          arrObj.lng,
          arrObj.lat
        )
      : 180);

  const depStationName = amapHint?.depStation
    ? ensureStationSuffix(amapHint.depStation)
    : depObj?.name || ensureStationSuffix(defaultDepCity);
  const arrStationName = amapHint?.arrStation
    ? ensureStationSuffix(amapHint.arrStation)
    : arrObj?.name || ensureStationSuffix(defaultArrCity);

  const draft: FlightInfo = {
    kind: 'train',
    flightNo: trainNo,
    airline: getTrainTypeLabel(trainNo),
    date,
    depCity: depObj?.city || defaultDepCity,
    depAirport: depStationName,
    depIata: '',
    depTerminal: '',
    depTime: '',
    arrCity: arrObj?.city || defaultArrCity,
    arrAirport: arrStationName,
    arrIata: '',
    arrTerminal: '',
    arrTime: '',
    arriveDayDiff: 0,
    durationMinutes: estMins,
    cost: amapHint?.cost,
    source: 'estimated',
  };

  const durStr = `${Math.floor(estMins / 60)}h${estMins % 60}m`;
  const statusMessage = unreachable12306
    ? `当前部署节点直连 12306 受限或超时，已为您匹配 ${depStationName} → ${arrStationName}（${
        amapHint ? '高德铁路参考耗时' : '按车型估算耗时'
      }约 ${durStr}）。直接粘贴 12306 / 携程购票短信即可一键精准提取时刻与席位，或填写发车时间自动推算到站时间。`
    : `暂未查到车次 ${trainNo} 的实时经停表，已填好参考车站与耗时（约 ${durStr}）。可直接粘贴 12306 / 携程购票短信一键解析，或手动填写发车时间自动推算到站时间。`;

  return {
    flight: draft,
    statusMessage,
    isLiveExact: false,
    needsFlightApiKey: false,
  };
}
