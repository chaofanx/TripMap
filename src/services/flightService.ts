import type { AmapConfig, FlightInfo } from '../types/trip';
import {
  findAirportByIata,
  findAirportByNameKeyword,
  findAirportsByCity,
  getAirlineNameByFlightNo,
} from '../data/airports';
import { calcStraightDistanceMeters } from '../utils/geo';
import { api } from './http';

/** Compute duration in minutes between two HH:mm strings (supports +1/+2 overnight) */
export function calcFlightDurationMinutes(
  depTime: string,
  arrTime: string,
  arriveDayDiff?: number
): number {
  const m1 = depTime.match(/^(\d{1,2}):(\d{2})$/);
  const m2 = arrTime.match(/^(\d{1,2}):(\d{2})$/);
  if (!m1 || !m2) return 0;
  const t1 = Number(m1[1]) * 60 + Number(m1[2]);
  let t2 = Number(m2[1]) * 60 + Number(m2[2]);
  if (typeof arriveDayDiff === 'number' && arriveDayDiff > 0) {
    t2 += arriveDayDiff * 24 * 60;
  } else if (t2 <= t1) {
    t2 += 24 * 60;
  }
  return Math.max(0, t2 - t1);
}

/** Given HH:mm + durationMinutes, return arrival HH:mm and day offset */
export function addMinutesWithDayDiff(
  depTime: string,
  durationMinutes: number
): { arrTime: string; dayDiff: number } {
  const m1 = depTime.match(/^(\d{1,2}):(\d{2})$/);
  if (!m1 || durationMinutes <= 0) return { arrTime: '', dayDiff: 0 };
  const rawTotal = Number(m1[1]) * 60 + Number(m1[2]) + durationMinutes;
  const dayDiff = Math.floor(rawTotal / (24 * 60));
  const rem = rawTotal % (24 * 60);
  const hh = String(Math.floor(rem / 60)).padStart(2, '0');
  const mm = String(rem % 60).padStart(2, '0');
  return { arrTime: `${hh}:${mm}`, dayDiff };
}

/** Given HH:mm + durationMinutes, return arrival HH:mm */
export function addMinutesToHHmm(depTime: string, durationMinutes: number): string {
  return addMinutesWithDayDiff(depTime, durationMinutes).arrTime;
}

/** Estimate realistic Chinese domestic block time (minutes) between two airports */
export function estimateFlightBlockMinutes(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number
): number {
  const meters = calcStraightDistanceMeters(lng1, lat1, lng2, lat2);
  if (meters < 50000) return 60;
  // ~740 km/h average cruise + 35 min taxi/climb/approach buffer
  return Math.max(55, Math.round((meters / 1000 / 740) * 60 + 35));
}

/**
 * Parse flight info directly from pasted booking SMS / 携程 / 飞猪 / 航旅纵横 text.
 * Examples:
 * - "东方航空MU5655 08:15 上海虹桥T2 - 10:05 泉州晋江"
 * - "MU5655 2027-01-01 08:15起飞 10:05到达 虹桥T2 晋江"
 * - "HO1111 07:45-10:55"
 */
export function parseFlightFromPastedText(
  rawText: string,
  defaultDate: string,
  defaultDepCity: string,
  defaultArrCity: string
): FlightInfo | null {
  const text = rawText.trim();
  if (!text) return null;

  // Match flight number e.g. MU5655, 9C8875, 3U8888, HO1111
  const flightMatch = text.match(/\b([A-Z0-9]{2}\d{3,4}[A-Z]?)\b/i);
  const times = Array.from(text.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g)).map(
    (m) => `${m[1].padStart(2, '0')}:${m[2]}`
  );

  // Only treat as rich pasted schedule text if at least 2 times (departure & arrival) are present
  if (times.length < 2) return null;

  const flightNo = flightMatch ? flightMatch[1].toUpperCase() : '';
  const airline = flightNo ? getAirlineNameByFlightNo(flightNo) : '';
  const depTime = times[0];
  const arrTime = times[1];

  // Extract date if present (2027-01-01 or 1月1日)
  let date = defaultDate;
  const isoDate = text.match(/\b(202\d[-/.]\d{1,2}[-/.]\d{1,2})\b/);
  if (isoDate) {
    const parts = isoDate[1].split(/[-/.]/);
    date = `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
  }

  // Try splitting around middle to find departure airport vs arrival airport
  const splitIdx = text.indexOf(arrTime);
  const firstHalf = splitIdx > 0 ? text.slice(0, splitIdx) : text;
  const secondHalf = splitIdx > 0 ? text.slice(splitIdx) : text;

  const depAirportObj =
    findAirportByNameKeyword(firstHalf) ||
    findAirportsByCity(defaultDepCity)[0];
  const arrAirportObj =
    findAirportByNameKeyword(secondHalf) ||
    findAirportsByCity(defaultArrCity)[0];

  // Terminals near firstHalf / secondHalf
  const depTermMatch = firstHalf.match(/T([1-4])/i);
  const arrTermMatch = secondHalf.match(/T([1-4])/i);

  // Price if present e.g. ¥680 or 680元
  const priceMatch = text.match(/(?:¥|￥)\s*(\d{2,5})|(\d{3,5})\s*元/);
  const cost = priceMatch ? Number(priceMatch[1] || priceMatch[2]) : undefined;

  const durationMinutes = calcFlightDurationMinutes(depTime, arrTime);

  return {
    flightNo,
    airline: airline || '航班',
    date,
    depCity: depAirportObj?.city || defaultDepCity,
    depAirport: depAirportObj?.name || `${defaultDepCity}机场`,
    depIata: depAirportObj?.iata || '',
    depTerminal: depTermMatch ? `T${depTermMatch[1]}` : '',
    depTime,
    arrCity: arrAirportObj?.city || defaultArrCity,
    arrAirport: arrAirportObj?.name || `${defaultArrCity}机场`,
    arrIata: arrAirportObj?.iata || '',
    arrTerminal: arrTermMatch ? `T${arrTermMatch[1]}` : '',
    arrTime,
    durationMinutes,
    cost,
    source: 'parsed_text',
  };
}

export interface FlightLookupOutcome {
  flight: FlightInfo;
  statusMessage: string;
  isLiveExact: boolean;
  needsFlightApiKey: boolean;
}

interface FlightLookupResponse {
  ok?: boolean;
  source?: string;
  reason?: string;
  flight?: {
    flightNo?: string;
    depIata?: string;
    depTerminal?: string;
    depTime?: string;
    arrIata?: string;
    arrTerminal?: string;
    arrTime?: string;
    durationMinutes?: number;
    airlineName?: string;
  };
}

export async function testFlightApiKey(
  provider: 'airlabs' | 'aviationstack',
  key: string
): Promise<{ ok: boolean; message: string }> {
  const result = await api.get<{ ok: boolean; message: string }>(
    `/api/flight/test?provider=${provider}&key=${encodeURIComponent(key.trim())}`
  );
  return result.offline ? { ok: false, message: '网络异常，请重试' } : result.data;
}

/**
 * Unified lookup:
 * 1. If user pasted a ticket/SMS text containing dep+arr times -> instant local parse!
 * 2. Else if flight API key (AirLabs / Aviationstack) is configured -> live exact schedule lookup!
 * 3. Else -> smart decode of airline + departure/arrival airports + geodesic flight duration estimate.
 */
export async function lookupFlightSchedule(
  rawInput: string,
  date: string,
  defaultDepCity: string,
  defaultArrCity: string,
  _config: AmapConfig
): Promise<FlightLookupOutcome | null> {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // 1. Check if pasted full ticket text with times
  const parsed = parseFlightFromPastedText(
    trimmed,
    date,
    defaultDepCity,
    defaultArrCity
  );
  if (parsed) {
    return {
      flight: parsed,
      statusMessage: `已从机票文案精准提取：${parsed.flightNo || parsed.airline} ${parsed.depTime} → ${parsed.arrTime}`,
      isLiveExact: true,
      needsFlightApiKey: false,
    };
  }

  // 2. Extract normalized flight number
  const flightMatch = trimmed.match(/([A-Z0-9]{2}\s*\d{3,4}[A-Z]?)/i);
  const flightNo = (flightMatch ? flightMatch[1] : trimmed)
    .toUpperCase()
    .replace(/\s+/g, '');

  const airline = getAirlineNameByFlightNo(flightNo);

  // 3. Call backend live schedule API (AirLabs / Aviationstack)
  try {
    const result = await api.get<FlightLookupResponse>(
      `/api/flight/lookup?flightNo=${encodeURIComponent(
        flightNo
      )}&date=${encodeURIComponent(date)}`
    );
    if (result.ok) {
      const data = result.data;
      if (data.ok && data.flight) {
        const f = data.flight;
        const depObj =
          (f.depIata ? findAirportByIata(f.depIata) : undefined) ||
          findAirportsByCity(defaultDepCity)[0];
        const arrObj =
          (f.arrIata ? findAirportByIata(f.arrIata) : undefined) ||
          findAirportsByCity(defaultArrCity)[0];
        const depTime = f.depTime || '';
        const arrTime = f.arrTime || '';
        const dur =
          f.durationMinutes ||
          (depTime && arrTime ? calcFlightDurationMinutes(depTime, arrTime) : 0) ||
          (depObj && arrObj
            ? estimateFlightBlockMinutes(depObj.lng, depObj.lat, arrObj.lng, arrObj.lat)
            : 120);

        const resolved: FlightInfo = {
          flightNo: f.flightNo || flightNo,
          airline: airline || f.airlineName || '航班',
          date,
          depCity: depObj?.city || defaultDepCity,
          depAirport: depObj?.name || (f.depIata ? `${f.depIata} 机场` : `${defaultDepCity}机场`),
          depIata: f.depIata || depObj?.iata || '',
          depTerminal: f.depTerminal || '',
          depTime,
          arrCity: arrObj?.city || defaultArrCity,
          arrAirport: arrObj?.name || (f.arrIata ? `${f.arrIata} 机场` : `${defaultArrCity}机场`),
          arrIata: f.arrIata || arrObj?.iata || '',
          arrTerminal: f.arrTerminal || '',
          arrTime,
          durationMinutes: dur,
          source: data.source === 'aviationstack' ? 'aviationstack' : 'airlabs',
        };
        return {
          flight: resolved,
          statusMessage: `已通过实时航班时刻接口识别 ${resolved.flightNo}（${resolved.depTime || '--:--'} → ${resolved.arrTime || '--:--'}）`,
          isLiveExact: true,
          needsFlightApiKey: false,
        };
      }

      // Not found or no key -> build smart estimated draft
      const depObj = findAirportsByCity(defaultDepCity)[0];
      const arrObj = findAirportsByCity(defaultArrCity)[0];
      const estMins =
        depObj && arrObj
          ? estimateFlightBlockMinutes(depObj.lng, depObj.lat, arrObj.lng, arrObj.lat)
          : 120;

      const draft: FlightInfo = {
        flightNo,
        airline: airline || '国内航班',
        date,
        depCity: depObj?.city || defaultDepCity,
        depAirport: depObj?.name || `${defaultDepCity}机场`,
        depIata: depObj?.iata || '',
        depTerminal: '',
        depTime: '',
        arrCity: arrObj?.city || defaultArrCity,
        arrAirport: arrObj?.name || `${defaultArrCity}机场`,
        arrIata: arrObj?.iata || '',
        arrTerminal: '',
        arrTime: '',
        durationMinutes: estMins,
        source: 'estimated',
      };

      const needsKey = data.reason === 'no_flight_key';
      return {
        flight: draft,
        statusMessage: needsKey
          ? `已识别为【${draft.airline} · ${flightNo}】并匹配${draft.depAirport} → ${draft.arrAirport}（参考飞时约 ${Math.floor(
              estMins / 60
            )}h${estMins % 60}m）。如需仅凭航班号联网直出精准起降时间，请配置免费 AirLabs 航班 Key，或直接粘贴机票短信一键解析！`
          : `实时接口暂未查到 ${flightNo} 的当日计划时刻（可能为远期元旦换季航班），已为您填好航司与参考机场/飞行时长，填写起飞时间将自动推算到达时间。`,
        isLiveExact: false,
        needsFlightApiKey: needsKey,
      };
    }
  } catch {
    // offline fallback
  }

  return null;
}
