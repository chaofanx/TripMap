import { flightLookupQuerySchema, flightTestQuerySchema } from '../schemas.js';
import { loadStoredConfig } from '../storage.js';
import { parseOr400, queryObject, sendJson } from '../routeUtils.js';
import type { RouteDefinition } from './types.js';

export const flightRoutes: RouteDefinition[] = [
  {
    // GET /api/flight/test (admin only)
    method: 'GET',
    path: '/api/flight/test',
    handle: async ({ res, parsedUrl, isAdmin }) => {
      if (!isAdmin) {
        sendJson(res, 403, { ok: false, message: '仅管理员可测试航班 API Key' });
        return;
      }
      const query = parseOr400(res, flightTestQuerySchema, queryObject(parsedUrl));
      if (!query) return;
      const provider = query.provider;
      const testKey = query.key;
      if (!testKey) {
        sendJson(res, 400, { ok: false, message: '请先填入航班 API Key' });
        return;
      }
      try {
        if (provider === 'airlabs') {
          const resp = await fetch(
            `https://airlabs.co/api/v9/schedules?flight_iata=MU5101&api_key=${encodeURIComponent(
              testKey
            )}`,
            { signal: AbortSignal.timeout(9000) }
          );
          const data = (await resp.json()) as { error?: { message?: string }; response?: unknown[] };
          if (data.error) {
            sendJson(res, 200, {
              ok: false,
              message: `AirLabs 验证失败：${data.error.message || 'Key 无效'}`,
            });
            return;
          }
          sendJson(res, 200, {
            ok: true,
            message: 'AirLabs 航班时刻 API 连接成功！现在输入航班号即可自动获取起降时间与航站楼',
          });
          return;
        } else {
          const resp = await fetch(
            `http://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(
              testKey
            )}&flight_iata=MU5101&limit=1`,
            { signal: AbortSignal.timeout(9000) }
          );
          const data = (await resp.json()) as { error?: { message?: string }; data?: unknown[] };
          if (data.error) {
            sendJson(res, 200, {
              ok: false,
              message: `Aviationstack 验证失败：${data.error.message || 'Key 无效'}`,
            });
            return;
          }
          sendJson(res, 200, {
            ok: true,
            message: 'Aviationstack 航班时刻 API 连接成功！',
          });
          return;
        }
      } catch (e) {
        sendJson(res, 200, {
          ok: false,
          message: `请求航班接口超时或网络异常：${e instanceof Error ? e.message : '未知错误'}`,
        });
      }
    },
  },
  {
    // GET /api/flight/lookup?flightNo=MU5655&date=2027-01-01
    method: 'GET',
    path: '/api/flight/lookup',
    handle: async ({ res, parsedUrl }) => {
      const query = parseOr400(res, flightLookupQuerySchema, queryObject(parsedUrl));
      if (!query) return;
      const rawFlightNo = query.flightNo.toUpperCase().replace(/\s+/g, '');
      if (!rawFlightNo) {
        sendJson(res, 400, { ok: false, reason: 'empty_flight_no' });
        return;
      }

      const storedCfg = await loadStoredConfig();
      const airlabsKey = storedCfg.airlabsApiKey?.trim();
      const avStackKey = storedCfg.aviationstackKey?.trim();

      if (airlabsKey) {
        try {
          const schedResp = await fetch(
            `https://airlabs.co/api/v9/schedules?flight_iata=${encodeURIComponent(
              rawFlightNo
            )}&api_key=${encodeURIComponent(airlabsKey)}`,
            { signal: AbortSignal.timeout(9000) }
          );
          const schedData = (await schedResp.json()) as {
            response?: Array<Record<string, any>>;
          };
          let item = Array.isArray(schedData.response) ? schedData.response[0] : null;

          if (!item) {
            const singleResp = await fetch(
              `https://airlabs.co/api/v9/flight?flight_iata=${encodeURIComponent(
                rawFlightNo
              )}&api_key=${encodeURIComponent(airlabsKey)}`,
              { signal: AbortSignal.timeout(9000) }
            );
            const singleData = (await singleResp.json()) as {
              response?: Record<string, any>;
            };
            if (singleData.response && singleData.response.dep_iata) {
              item = singleData.response;
            }
          }

          if (item && (item.dep_time || item.arr_time || item.dep_iata)) {
            const extractHHmm = (val: unknown) => {
              const s = String(val || '');
              const m = s.match(/(\d{2}:\d{2})/);
              return m ? m[1] : '';
            };
            sendJson(res, 200, {
              ok: true,
              source: 'airlabs',
              flight: {
                flightNo: String(item.flight_iata || rawFlightNo).toUpperCase(),
                depIata: String(item.dep_iata || '').toUpperCase(),
                depTerminal: item.dep_terminal
                  ? `T${String(item.dep_terminal).replace(/^T/i, '')}`
                  : '',
                depTime: extractHHmm(item.dep_time),
                arrIata: String(item.arr_iata || '').toUpperCase(),
                arrTerminal: item.arr_terminal
                  ? `T${String(item.arr_terminal).replace(/^T/i, '')}`
                  : '',
                arrTime: extractHHmm(item.arr_time),
                durationMinutes: Number(item.duration) || 0,
                airlineName: String(item.airline_name || ''),
              },
            });
            return;
          }
        } catch {
          // fall through
        }
      }

      if (avStackKey) {
        try {
          const avResp = await fetch(
            `http://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(
              avStackKey
            )}&flight_iata=${encodeURIComponent(rawFlightNo)}&limit=3`,
            { signal: AbortSignal.timeout(9000) }
          );
          const avData = (await avResp.json()) as {
            data?: Array<Record<string, any>>;
          };
          const item = Array.isArray(avData.data) ? avData.data[0] : null;
          if (item && (item.departure || item.arrival)) {
            const extractHHmm = (val: unknown) => {
              const s = String(val || '');
              const m = s.match(/T(\d{2}:\d{2})/);
              return m ? m[1] : '';
            };
            sendJson(res, 200, {
              ok: true,
              source: 'aviationstack',
              flight: {
                flightNo: String(item.flight?.iata || rawFlightNo).toUpperCase(),
                depIata: String(item.departure?.iata || '').toUpperCase(),
                depTerminal: item.departure?.terminal
                  ? `T${String(item.departure.terminal).replace(/^T/i, '')}`
                  : '',
                depTime: extractHHmm(item.departure?.scheduled),
                arrIata: String(item.arrival?.iata || '').toUpperCase(),
                arrTerminal: item.arrival?.terminal
                  ? `T${String(item.arrival.terminal).replace(/^T/i, '')}`
                  : '',
                arrTime: extractHHmm(item.arrival?.scheduled),
                durationMinutes: 0,
                airlineName: String(item.airline?.name || ''),
              },
            });
            return;
          }
        } catch {
          // fall through
        }
      }

      sendJson(res, 200, {
        ok: false,
        reason: airlabsKey || avStackKey ? 'not_found' : 'no_flight_key',
      });
    },
  },
];
