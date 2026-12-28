import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, withAuthRoute } from '@server/routeUtils.ts';
import { flightLookupQuerySchema } from '@server/schemas.ts';
import { loadStoredConfig } from '@server/storage.ts';

export async function GET(req: Request) {
  return withAuthRoute(req, async ({ req: request, url }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'external-api', 240, 60_000);
    if (limited) return limited;

    const parsed = parseOrError(flightLookupQuerySchema, Object.fromEntries(url.searchParams));
    if (!parsed.ok) return parsed.response;
    const rawFlightNo = parsed.data.flightNo.toUpperCase().replace(/\s+/g, '');
    if (!rawFlightNo) {
      return jsonResponse(400, { ok: false, reason: 'empty_flight_no' });
    }

    const storedCfg = await loadStoredConfig();
    const airlabsKey = storedCfg.airlabsApiKey?.trim();
    const avStackKey = storedCfg.aviationstackKey?.trim();

    if (airlabsKey) {
      try {
        const schedResp = await fetch(
          `https://airlabs.co/api/v9/schedules?flight_iata=${encodeURIComponent(rawFlightNo)}&api_key=${encodeURIComponent(airlabsKey)}`,
          { signal: AbortSignal.timeout(9000) }
        );
        const schedData = (await schedResp.json()) as { response?: Array<Record<string, any>> };
        let item = Array.isArray(schedData.response) ? schedData.response[0] : null;
        if (!item) {
          const singleResp = await fetch(
            `https://airlabs.co/api/v9/flight?flight_iata=${encodeURIComponent(rawFlightNo)}&api_key=${encodeURIComponent(airlabsKey)}`,
            { signal: AbortSignal.timeout(9000) }
          );
          const singleData = (await singleResp.json()) as { response?: Record<string, any> };
          if (singleData.response?.dep_iata) item = singleData.response;
        }
        if (item && (item.dep_time || item.arr_time || item.dep_iata)) {
          const extractHHmm = (val: unknown) => String(val || '').match(/(\d{2}:\d{2})/)?.[1] || '';
          return jsonResponse(200, {
            ok: true,
            source: 'airlabs',
            flight: {
              flightNo: String(item.flight_iata || rawFlightNo).toUpperCase(),
              depIata: String(item.dep_iata || '').toUpperCase(),
              depTerminal: item.dep_terminal ? `T${String(item.dep_terminal).replace(/^T/i, '')}` : '',
              depTime: extractHHmm(item.dep_time),
              arrIata: String(item.arr_iata || '').toUpperCase(),
              arrTerminal: item.arr_terminal ? `T${String(item.arr_terminal).replace(/^T/i, '')}` : '',
              arrTime: extractHHmm(item.arr_time),
              durationMinutes: Number(item.duration) || 0,
              airlineName: String(item.airline_name || ''),
            },
          });
        }
      } catch {
        // fall through
      }
    }

    if (avStackKey) {
      try {
        const avResp = await fetch(
          `http://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(avStackKey)}&flight_iata=${encodeURIComponent(rawFlightNo)}&limit=3`,
          { signal: AbortSignal.timeout(9000) }
        );
        const avData = (await avResp.json()) as { data?: Array<Record<string, any>> };
        const item = Array.isArray(avData.data) ? avData.data[0] : null;
        if (item && (item.departure || item.arrival)) {
          const extractHHmm = (val: unknown) => String(val || '').match(/T(\d{2}:\d{2})/)?.[1] || '';
          return jsonResponse(200, {
            ok: true,
            source: 'aviationstack',
            flight: {
              flightNo: String(item.flight?.iata || rawFlightNo).toUpperCase(),
              depIata: String(item.departure?.iata || '').toUpperCase(),
              depTerminal: item.departure?.terminal ? `T${String(item.departure.terminal).replace(/^T/i, '')}` : '',
              depTime: extractHHmm(item.departure?.scheduled),
              arrIata: String(item.arrival?.iata || '').toUpperCase(),
              arrTerminal: item.arrival?.terminal ? `T${String(item.arrival.terminal).replace(/^T/i, '')}` : '',
              arrTime: extractHHmm(item.arrival?.scheduled),
              durationMinutes: 0,
              airlineName: String(item.airline?.name || ''),
            },
          });
        }
      } catch {
        // fall through
      }
    }

    return jsonResponse(200, {
      ok: false,
      reason: airlabsKey || avStackKey ? 'not_found' : 'no_flight_key',
    });
  });
}
