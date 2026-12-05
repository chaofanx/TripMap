import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const TRIPS_FILE = path.join(DATA_DIR, 'trips.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Never send the LLM api key back to the page: report only whether it is set + last 4 chars */
function sanitizeConfigForClient(cfg: Record<string, any>) {
  const { llmApiKey, ...rest } = cfg;
  const key = typeof llmApiKey === 'string' ? llmApiKey : '';
  return {
    ...rest,
    llmApiKeyConfigured: Boolean(key),
    llmApiKeyHint: key ? `••••${key.slice(-4)}` : '',
  };
}

function normalizeBaseUrl(raw: string): string {
  return String(raw || '').trim().replace(/\/+$/, '');
}

function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function pickModelIds(data: any): string[] {
  const list: any[] = Array.isArray(data)
    ? data
    : Array.isArray(data?.data)
    ? data.data
    : Array.isArray(data?.models)
    ? data.models
    : [];
  const ids = list
    .map((m) => (typeof m === 'string' ? m : m?.id || m?.name || m?.model))
    .filter((x) => typeof x === 'string' && x)
    .map((x: string) => x.replace(/^models\//, ''));
  return Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b));
}

/** Pull the assistant text out of an OpenAI Responses payload (with a chat-completions fallback) */
function extractResponsesText(data: any): string {
  if (typeof data?.output_text === 'string' && data.output_text) return data.output_text;
  const parts: string[] = [];
  if (Array.isArray(data?.output)) {
    for (const item of data.output) {
      if (item?.type === 'message' && Array.isArray(item.content)) {
        for (const c of item.content) {
          if ((c?.type === 'output_text' || c?.type === 'text') && typeof c.text === 'string') {
            parts.push(c.text);
          }
        }
      }
    }
  }
  if (parts.length) return parts.join('');
  const chat = data?.choices?.[0]?.message?.content;
  return typeof chat === 'string' ? chat : '';
}

function extractUpstreamError(data: any, fallback: string): string {
  const msg = data?.error?.message || data?.message || data?.error;
  return typeof msg === 'string' && msg ? msg : fallback;
}

function writeJsonFile(filePath: string, data: unknown) {
  ensureDirs();
  const nextRaw = JSON.stringify(data, null, 2);
  try {
    if (fs.existsSync(filePath)) {
      const existingRaw = fs.readFileSync(filePath, 'utf-8');
      if (existingRaw === nextRaw) return;
    }
  } catch {
    // proceed to write
  }
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, nextRaw, 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

function readBody(req: IncomingMessage, maxBytes = 15 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

// WGS-84 to GCJ-02 helper for OSM fallback
function wgs84ToGcj02Server(lng: number, lat: number): [number, number] {
  const PI = Math.PI;
  const AXIS = 6378245.0;
  const OFFSET = 0.00669342162296594323;
  if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) {
    return [lng, lat];
  }
  const transformLat = (x: number, y: number) => {
    let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
    ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
    ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
    return ret;
  };
  const transformLng = (x: number, y: number) => {
    let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
    ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
    ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
    return ret;
  };
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - OFFSET * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((AXIS * (1 - OFFSET)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((AXIS / sqrtMagic) * Math.cos(radLat) * PI);
  return [Number((lng + dLng).toFixed(6)), Number((lat + dLat).toFixed(6))];
}

function parseAmapPolyline(polyStr: string): [number, number][] {
  if (!polyStr) return [];
  const pts: [number, number][] = [];
  for (const pair of polyStr.split(';')) {
    const [lngS, latS] = pair.split(',');
    const lng = Number(lngS);
    const lat = Number(latS);
    if (!Number.isNaN(lng) && !Number.isNaN(lat)) {
      pts.push([lat, lng]);
    }
  }
  return pts;
}

function downsamplePolyline(pts: [number, number][], maxPoints = 180): [number, number][] {
  if (pts.length <= maxPoints) return pts;
  const step = (pts.length - 1) / (maxPoints - 1);
  const result: [number, number][] = [];
  for (let i = 0; i < maxPoints - 1; i++) {
    result.push(pts[Math.round(i * step)]);
  }
  result.push(pts[pts.length - 1]);
  return result;
}

export function tripMapApiPlugin(): Plugin {
  ensureDirs();

  return {
    name: 'tripmap-local-api',
    configureServer(server) {
      server.watcher.unwatch([
        DATA_DIR,
        path.join(DATA_DIR, '**'),
        DATA_DIR.replace(/\\/g, '/') + '/**',
      ]);

      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || '';

        // Serve uploaded screenshots from /uploads/*
        if (rawUrl.startsWith('/uploads/') && req.method === 'GET') {
          const safeName = path.basename(decodeURIComponent(rawUrl.split('?')[0]));
          const filePath = path.join(UPLOADS_DIR, safeName);
          if (fs.existsSync(filePath)) {
            const ext = path.extname(safeName).toLowerCase();
            const mime =
              ext === '.png'
                ? 'image/png'
                : ext === '.jpg' || ext === '.jpeg'
                ? 'image/jpeg'
                : ext === '.webp'
                ? 'image/webp'
                : ext === '.gif'
                ? 'image/gif'
                : 'application/octet-stream';
            res.statusCode = 200;
            res.setHeader('Content-Type', mime);
            res.setHeader('Cache-Control', 'public, max-age=86400');
            fs.createReadStream(filePath).pipe(res);
            return;
          }
          res.statusCode = 404;
          res.end('Not found');
          return;
        }

        if (!rawUrl.startsWith('/api/')) {
          return next();
        }

        const parsedUrl = new URL(rawUrl, 'http://127.0.0.1:5173');
        const pathname = parsedUrl.pathname;

        try {
          // 1. GET /api/state
          if (pathname === '/api/state' && req.method === 'GET') {
            const savedTrips = readJsonFile<{ trips: unknown[]; activeTripId: string } | null>(
              TRIPS_FILE,
              null
            );
            const config = readJsonFile<Record<string, any>>(CONFIG_FILE, {
              amapWebServiceKey: '',
              amapJsKey: '',
              amapSecurityCode: '',
              airlabsApiKey: '',
              aviationstackKey: '',
            });
            return sendJson(res, 200, {
              savedTrips,
              config: sanitizeConfigForClient(config),
            });
          }

          // 2. POST /api/state
          if (pathname === '/api/state' && req.method === 'POST') {
            const body = JSON.parse(await readBody(req));
            writeJsonFile(TRIPS_FILE, {
              trips: body.trips || [],
              activeTripId: body.activeTripId || '',
            });
            return sendJson(res, 200, { ok: true });
          }

          // 3. POST /api/config  (merge: a field the page omits keeps its stored value)
          if (pathname === '/api/config' && req.method === 'POST') {
            const body = JSON.parse(await readBody(req));
            const prev = readJsonFile<Record<string, any>>(CONFIG_FILE, {});
            const nextConfig: Record<string, any> = {
              ...prev,
              amapWebServiceKey: String(body.amapWebServiceKey ?? prev.amapWebServiceKey ?? '').trim(),
              amapJsKey: String(body.amapJsKey ?? prev.amapJsKey ?? '').trim(),
              amapSecurityCode: String(body.amapSecurityCode ?? prev.amapSecurityCode ?? '').trim(),
              airlabsApiKey: String(body.airlabsApiKey ?? prev.airlabsApiKey ?? '').trim(),
              aviationstackKey: String(body.aviationstackKey ?? prev.aviationstackKey ?? '').trim(),
              llmBaseUrl: normalizeBaseUrl(body.llmBaseUrl ?? prev.llmBaseUrl ?? ''),
              llmModel: String(body.llmModel ?? prev.llmModel ?? '').trim(),
            };
            if (body.planPrefs && typeof body.planPrefs === 'object') {
              nextConfig.planPrefs = body.planPrefs;
            }
            if (body.clearLlmApiKey) {
              nextConfig.llmApiKey = '';
            } else if (typeof body.llmApiKey === 'string' && body.llmApiKey.trim()) {
              nextConfig.llmApiKey = body.llmApiKey.trim();
            }
            writeJsonFile(CONFIG_FILE, nextConfig);
            return sendJson(res, 200, { ok: true, config: sanitizeConfigForClient(nextConfig) });
          }

          // 3.1 POST /api/llm/models  -> GET {base}/models
          if (pathname === '/api/llm/models' && req.method === 'POST') {
            const body = JSON.parse(await readBody(req));
            const saved = readJsonFile<Record<string, any>>(CONFIG_FILE, {});
            const baseUrl = normalizeBaseUrl(body.baseUrl || saved.llmBaseUrl);
            const apiKey = String(body.apiKey || saved.llmApiKey || '').trim();
            if (!baseUrl || !isHttpUrl(baseUrl)) {
              return sendJson(res, 200, { ok: false, message: '请先填写合法的 base_url（以 http:// 或 https:// 开头，通常以 /v1 结尾）' });
            }
            if (!apiKey) {
              return sendJson(res, 200, { ok: false, message: '请先填写 api_key' });
            }
            try {
              const resp = await fetch(`${baseUrl}/models`, {
                headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
                signal: AbortSignal.timeout(20000),
              });
              const text = await resp.text();
              let data: any = null;
              try {
                data = JSON.parse(text);
              } catch {
                // non-JSON body
              }
              if (!resp.ok) {
                const hint =
                  resp.status === 401 || resp.status === 403
                    ? 'api_key 无效或无权限'
                    : resp.status === 404
                    ? '找不到 /models，请检查 base_url 是否应带 /v1；也可以直接手填模型名'
                    : `服务端返回 ${resp.status}`;
                return sendJson(res, 200, {
                  ok: false,
                  message: `${hint}：${extractUpstreamError(data, text.slice(0, 160))}`,
                });
              }
              const models = pickModelIds(data);
              if (models.length === 0) {
                return sendJson(res, 200, {
                  ok: false,
                  message: '接口可访问但没有返回模型列表，请直接手填模型名',
                });
              }
              return sendJson(res, 200, { ok: true, models });
            } catch (e) {
              return sendJson(res, 200, {
                ok: false,
                message: `请求失败：${e instanceof Error ? e.message : '网络异常'}`,
              });
            }
          }

          // 3.2 POST /api/llm/respond  -> POST {base}/responses
          if (pathname === '/api/llm/respond' && req.method === 'POST') {
            const body = JSON.parse(await readBody(req));
            const saved = readJsonFile<Record<string, any>>(CONFIG_FILE, {});
            const baseUrl = normalizeBaseUrl(body.baseUrl || saved.llmBaseUrl);
            const apiKey = String(body.apiKey || saved.llmApiKey || '').trim();
            const model = String(body.model || saved.llmModel || '').trim();
            if (!baseUrl || !apiKey || !model) {
              return sendJson(res, 200, {
                ok: false,
                message: '尚未配置 LLM：请先在「API 数据源 → LLM 模型」里填写 base_url、api_key 并选择模型',
              });
            }
            if (!isHttpUrl(baseUrl)) {
              return sendJson(res, 200, { ok: false, message: 'base_url 格式不正确' });
            }

            const callOnce = async (jsonMode: boolean) => {
              const payload: Record<string, unknown> = {
                model,
                instructions: String(body.instructions || ''),
                input: String(body.input || ''),
              };
              if (jsonMode) payload.text = { format: { type: 'json_object' } };
              const resp = await fetch(`${baseUrl}/responses`, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${apiKey}`,
                  'Content-Type': 'application/json',
                  Accept: 'application/json',
                },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(240000),
              });
              const raw = await resp.text();
              let data: any = null;
              try {
                data = JSON.parse(raw);
              } catch {
                // non-JSON body
              }
              return { resp, raw, data };
            };

            try {
              let attempt = await callOnce(Boolean(body.jsonMode));
              // Some compatible gateways reject text.format; retry once without it
              if (!attempt.resp.ok && body.jsonMode && attempt.resp.status === 400) {
                attempt = await callOnce(false);
              }
              const { resp, raw, data } = attempt;
              if (!resp.ok) {
                const hint =
                  resp.status === 401 || resp.status === 403
                    ? 'api_key 无效或无权限'
                    : resp.status === 404
                    ? '找不到 /responses 接口，请确认服务支持 OpenAI Responses API 且 base_url 正确'
                    : resp.status === 429
                    ? '触发限流或额度不足'
                    : `服务端返回 ${resp.status}`;
                return sendJson(res, 200, {
                  ok: false,
                  message: `${hint}：${extractUpstreamError(data, raw.slice(0, 200))}`,
                });
              }
              if (data?.status === 'failed' || data?.error) {
                return sendJson(res, 200, {
                  ok: false,
                  message: `模型调用失败：${extractUpstreamError(data, '未知错误')}`,
                });
              }
              const text = extractResponsesText(data);
              if (!text) {
                return sendJson(res, 200, {
                  ok: false,
                  message:
                    data?.status === 'incomplete'
                      ? '模型输出被截断（incomplete），可换一个输出上限更大的模型或减少规划天数后重试'
                      : '模型没有返回文本内容',
                });
              }
              return sendJson(res, 200, { ok: true, text, model: data?.model || model });
            } catch (e) {
              return sendJson(res, 200, {
                ok: false,
                message: `请求失败：${e instanceof Error ? e.message : '网络异常'}`,
              });
            }
          }

          // 4. POST /api/upload (base64 dataUrl image)
          if (pathname === '/api/upload' && req.method === 'POST') {
            const body = JSON.parse(await readBody(req));
            const dataUrl = String(body.dataUrl || '');
            const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i);
            if (!match) {
              return sendJson(res, 400, { ok: false, error: '仅支持 PNG/JPG/WebP/GIF 图片' });
            }
            const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
            const buf = Buffer.from(match[2], 'base64');
            const filename = `guide_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
            ensureDirs();
            fs.writeFileSync(path.join(UPLOADS_DIR, filename), buf);
            return sendJson(res, 200, { ok: true, url: `/uploads/${filename}` });
          }

          // Helper to get active API keys
          const storedCfg = readJsonFile(CONFIG_FILE, {
            amapWebServiceKey: '',
            amapJsKey: '',
            amapSecurityCode: '',
            airlabsApiKey: '',
            aviationstackKey: '',
          });

          // 4.5 GET /api/flight/test
          if (pathname === '/api/flight/test' && req.method === 'GET') {
            const provider = parsedUrl.searchParams.get('provider') || 'airlabs';
            const testKey = (parsedUrl.searchParams.get('key') || '').trim();
            if (!testKey) {
              return sendJson(res, 400, { ok: false, message: '请先填入航班 API Key' });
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
                  return sendJson(res, 200, {
                    ok: false,
                    message: `AirLabs 验证失败：${data.error.message || 'Key 无效'}`,
                  });
                }
                return sendJson(res, 200, {
                  ok: true,
                  message: 'AirLabs 航班时刻 API 连接成功！现在输入航班号即可自动获取起降时间与航站楼',
                });
              } else {
                const resp = await fetch(
                  `http://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(
                    testKey
                  )}&flight_iata=MU5101&limit=1`,
                  { signal: AbortSignal.timeout(9000) }
                );
                const data = (await resp.json()) as { error?: { message?: string }; data?: unknown[] };
                if (data.error) {
                  return sendJson(res, 200, {
                    ok: false,
                    message: `Aviationstack 验证失败：${data.error.message || 'Key 无效'}`,
                  });
                }
                return sendJson(res, 200, {
                  ok: true,
                  message: 'Aviationstack 航班时刻 API 连接成功！',
                });
              }
            } catch (e) {
              return sendJson(res, 200, {
                ok: false,
                message: `请求航班接口超时或网络异常：${e instanceof Error ? e.message : '未知错误'}`,
              });
            }
          }

          // 4.6 GET /api/flight/lookup?flightNo=MU5655&date=2027-01-01
          if (pathname === '/api/flight/lookup' && req.method === 'GET') {
            const rawFlightNo = (parsedUrl.searchParams.get('flightNo') || '')
              .trim()
              .toUpperCase()
              .replace(/\s+/g, '');
            if (!rawFlightNo) {
              return sendJson(res, 400, { ok: false, reason: 'empty_flight_no' });
            }

            const airlabsKey = storedCfg.airlabsApiKey?.trim();
            const avStackKey = storedCfg.aviationstackKey?.trim();

            // 1) Try AirLabs official schedules API (returns local dep_time/arr_time & terminals)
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
                let item = Array.isArray(schedData.response)
                  ? schedData.response[0]
                  : null;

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
                  return sendJson(res, 200, {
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
                // fall through to aviationstack or fallback
              }
            }

            // 2) Try Aviationstack official API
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
                  return sendJson(res, 200, {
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
                }
              } catch {
                // fall through
              }
            }

            return sendJson(res, 200, {
              ok: false,
              reason: airlabsKey || avStackKey ? 'not_found' : 'no_flight_key',
            });
          }
          const queryKey = parsedUrl.searchParams.get('key')?.trim();
          const wsKey = queryKey || storedCfg.amapWebServiceKey;

          // 5. GET /api/amap/test
          if (pathname === '/api/amap/test' && req.method === 'GET') {
            if (!wsKey) {
              return sendJson(res, 400, { ok: false, error: '请先输入高德 Web服务 Key' });
            }
            const url = `https://restapi.amap.com/v3/config/district?keywords=${encodeURIComponent(
              '泉州'
            )}&subdistrict=0&key=${encodeURIComponent(wsKey)}`;
            const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
            const data = (await resp.json()) as Record<string, unknown>;
            if (data.status === '1') {
              return sendJson(res, 200, { ok: true, message: '高德 Web服务 Key 连接成功！可精确搜索全国小众店与规划路线' });
            }
            const infocode = String(data.infocode || '');
            let hint = `高德返回错误：${data.info || '未知错误'} (${infocode})`;
            if (infocode === '10009' || String(data.info).includes('PLAT_NOMATCH')) {
              hint =
                '检测到该 Key 是「Web端 (JS API)」平台类型！你有两个选择：① 在高德后台新建一个选择「Web服务」平台的 Key（最推荐，只需填上面一栏）；② 将此 Key 填入下方「Web端 JS API Key + 安全密钥」栏。';
            } else if (infocode === '10001') {
              hint = 'Key 无效或尚未生效，请检查是否复制完整（前后不要有多余空格）。';
            }
            return sendJson(res, 200, { ok: false, infocode, info: data.info, hint });
          }

          // 6. GET /api/amap/search
          if (pathname === '/api/amap/search' && req.method === 'GET') {
            const keywords = (parsedUrl.searchParams.get('keywords') || '').trim();
            const city = (parsedUrl.searchParams.get('city') || '').trim();
            const citylimit = parsedUrl.searchParams.get('citylimit') === 'true';
            if (!keywords) return sendJson(res, 200, { ok: true, items: [] });

            if (wsKey) {
              const amapUrl = new URL('https://restapi.amap.com/v3/place/text');
              amapUrl.searchParams.set('key', wsKey);
              amapUrl.searchParams.set('keywords', keywords);
              if (city) amapUrl.searchParams.set('city', city);
              amapUrl.searchParams.set('citylimit', citylimit ? 'true' : 'false');
              amapUrl.searchParams.set('offset', '15');
              amapUrl.searchParams.set('page', '1');
              amapUrl.searchParams.set('extensions', 'all');

              const resp = await fetch(amapUrl.toString(), { signal: AbortSignal.timeout(9000) });
              const data = (await resp.json()) as {
                status?: string;
                info?: string;
                infocode?: string;
                pois?: Array<Record<string, unknown>>;
              };

              if (data.status === '1' && Array.isArray(data.pois)) {
                const items = data.pois
                  .map((poi) => {
                    const loc = String(poi.location || '');
                    const [lngS, latS] = loc.split(',');
                    const lng = Number(lngS);
                    const lat = Number(latS);
                    if (Number.isNaN(lng) || Number.isNaN(lat)) return null;
                    const bizExt = (poi.biz_ext || {}) as Record<string, unknown>;
                    const rawCost = Number(bizExt.cost);
                    return {
                      id: String(poi.id || `${lng}_${lat}`),
                      name: String(poi.name || keywords),
                      address: typeof poi.address === 'string' ? poi.address : String(poi.adname || ''),
                      district: `${poi.cityname || ''}${poi.adname || ''}`,
                      city: String(poi.cityname || city),
                      lng,
                      lat,
                      rawType: String(poi.type || ''),
                      typecode: String(poi.typecode || ''),
                      cost: !Number.isNaN(rawCost) && rawCost > 0 ? Math.round(rawCost) : undefined,
                      source: 'amap',
                    };
                  })
                  .filter(Boolean);
                return sendJson(res, 200, { ok: true, source: 'amap', items });
              }
            }

            // Zero-key fallback: OpenStreetMap Nominatim (China) -> GCJ-02
            try {
              const q = city && !keywords.includes(city) ? `${city} ${keywords}` : keywords;
              const osmUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=cn&limit=10&accept-language=zh-CN&q=${encodeURIComponent(
                q
              )}`;
              const osmResp = await fetch(osmUrl, {
                headers: {
                  'User-Agent': 'TripMap-Local-Itinerary-Planner/1.0',
                },
                signal: AbortSignal.timeout(8000),
              });
              const osmData = (await osmResp.json()) as Array<Record<string, unknown>>;
              if (Array.isArray(osmData)) {
                const items = osmData
                  .map((item) => {
                    const wgsLng = Number(item.lon);
                    const wgsLat = Number(item.lat);
                    if (Number.isNaN(wgsLng) || Number.isNaN(wgsLat)) return null;
                    const [lng, lat] = wgs84ToGcj02Server(wgsLng, wgsLat);
                    const display = String(item.display_name || '');
                    const shortName = String(item.name || display.split(',')[0] || keywords);
                    return {
                      id: `osm_${item.place_id}`,
                      name: shortName,
                      address: display.split(',').slice(0, 3).join(' · '),
                      district: city,
                      city,
                      lng,
                      lat,
                      rawType: `${item.category || ''} ${item.type || ''}`,
                      typecode: '',
                      source: 'osm',
                    };
                  })
                  .filter(Boolean);
                return sendJson(res, 200, { ok: true, source: 'osm', items });
              }
            } catch {
              // Ignore OSM network timeout if offline/blocked
            }

            return sendJson(res, 200, {
              ok: true,
              source: 'none',
              items: [],
              notice: '未配置高德 Key 且开源搜索暂不可达，建议右上角配置免费高德 Key 或使用地图直接点击打点',
            });
          }

          // 7. GET /api/amap/regeo
          if (pathname === '/api/amap/regeo' && req.method === 'GET') {
            const lng = Number(parsedUrl.searchParams.get('lng'));
            const lat = Number(parsedUrl.searchParams.get('lat'));
            if (Number.isNaN(lng) || Number.isNaN(lat)) {
              return sendJson(res, 400, { ok: false });
            }
            if (wsKey) {
              const url = `https://restapi.amap.com/v3/geocode/regeo?key=${encodeURIComponent(
                wsKey
              )}&location=${lng.toFixed(6)},${lat.toFixed(6)}&extensions=base`;
              const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
              const data = (await resp.json()) as {
                status?: string;
                regeocode?: {
                  formatted_address?: string;
                  addressComponent?: { city?: string | unknown[]; province?: string; district?: string };
                };
              };
              if (data.status === '1' && data.regeocode) {
                const addr = String(data.regeocode.formatted_address || '');
                const comp = data.regeocode.addressComponent || {};
                const district = `${typeof comp.city === 'string' ? comp.city : comp.province || ''}${
                  comp.district || ''
                }`;
                return sendJson(res, 200, {
                  ok: true,
                  address: addr,
                  district,
                });
              }
            }
            return sendJson(res, 200, {
              ok: true,
              address: `地图选点 (${lng.toFixed(4)}, ${lat.toFixed(4)})`,
              district: '',
            });
          }

          // 8. GET /api/amap/route
          if (pathname === '/api/amap/route' && req.method === 'GET') {
            const mode = parsedUrl.searchParams.get('mode') || 'taxi';
            const origin = parsedUrl.searchParams.get('origin') || '';
            const destination = parsedUrl.searchParams.get('destination') || '';
            const city = parsedUrl.searchParams.get('city') || '北京';

            if (!wsKey || !origin || !destination) {
              return sendJson(res, 200, { ok: false, reason: 'no_key' });
            }

            if (mode === 'taxi') {
              const url = `https://restapi.amap.com/v3/direction/driving?key=${encodeURIComponent(
                wsKey
              )}&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(
                destination
              )}&extensions=all&strategy=0`;
              const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
              const data = (await resp.json()) as {
                status?: string;
                route?: {
                  taxi_cost?: string;
                  paths?: Array<{
                    distance?: string;
                    duration?: string;
                    steps?: Array<{ polyline?: string }>;
                  }>;
                };
              };
              const firstPath = data.route?.paths?.[0];
              if (data.status === '1' && firstPath) {
                const poly: [number, number][] = [];
                for (const step of firstPath.steps || []) {
                  poly.push(...parseAmapPolyline(step.polyline || ''));
                }
                const distanceMeters = Number(firstPath.distance) || 0;
                const durationMinutes = Math.max(1, Math.round((Number(firstPath.duration) || 60) / 60));
                const taxiCost = Math.round(Number(data.route?.taxi_cost) || 0);
                return sendJson(res, 200, {
                  ok: true,
                  distanceMeters,
                  durationMinutes,
                  estimatedTaxiCost: taxiCost > 0 ? taxiCost : undefined,
                  autoSummary: taxiCost > 0 ? `高德驾车路线 · 预估打车约 ¥${taxiCost}` : '高德驾车实时路线',
                  polyline: downsamplePolyline(poly),
                });
              }
            } else if (mode === 'walk') {
              const url = `https://restapi.amap.com/v3/direction/walking?key=${encodeURIComponent(
                wsKey
              )}&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}`;
              const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
              const data = (await resp.json()) as {
                status?: string;
                route?: {
                  paths?: Array<{
                    distance?: string;
                    duration?: string;
                    steps?: Array<{ polyline?: string }>;
                  }>;
                };
              };
              const firstPath = data.route?.paths?.[0];
              if (data.status === '1' && firstPath) {
                const poly: [number, number][] = [];
                for (const step of firstPath.steps || []) {
                  poly.push(...parseAmapPolyline(step.polyline || ''));
                }
                return sendJson(res, 200, {
                  ok: true,
                  distanceMeters: Number(firstPath.distance) || 0,
                  durationMinutes: Math.max(1, Math.round((Number(firstPath.duration) || 60) / 60)),
                  autoSummary: '高德步行导航路线',
                  polyline: downsamplePolyline(poly),
                });
              }
            } else if (mode === 'transit') {
              const url = `https://restapi.amap.com/v3/direction/transit/integrated?key=${encodeURIComponent(
                wsKey
              )}&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(
                destination
              )}&city=${encodeURIComponent(city)}&strategy=0`;
              const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
              const data = (await resp.json()) as {
                status?: string;
                route?: {
                  taxi_cost?: string;
                  transits?: Array<{
                    cost?: string;
                    duration?: string;
                    distance?: string;
                    walking_distance?: string;
                    segments?: Array<{
                      walking?: { steps?: Array<{ polyline?: string }> };
                      bus?: {
                        buslines?: Array<{
                          name?: string;
                          polyline?: string;
                          via_num?: string;
                        }>;
                      };
                      railway?: { name?: string };
                    }>;
                  }>;
                };
              };
              const firstTransit = data.route?.transits?.[0];
              if (data.status === '1' && firstTransit) {
                const poly: [number, number][] = [];
                const lineNames: string[] = [];
                for (const seg of firstTransit.segments || []) {
                  for (const wStep of seg.walking?.steps || []) {
                    poly.push(...parseAmapPolyline(wStep.polyline || ''));
                  }
                  const mainBus = seg.bus?.buslines?.[0];
                  if (mainBus) {
                    const cleanName = String(mainBus.name || '').replace(/\(.*?\)/g, '').trim();
                    if (cleanName) lineNames.push(cleanName);
                    poly.push(...parseAmapPolyline(mainBus.polyline || ''));
                  }
                  if (seg.railway?.name) {
                    lineNames.push(seg.railway.name);
                  }
                }
                const transitCost = Math.round(Number(firstTransit.cost) || 0);
                const walkM = Number(firstTransit.walking_distance) || 0;
                const summary =
                  lineNames.length > 0
                    ? `${lineNames.join(' → ')}${walkM > 0 ? `（含步行 ${walkM}m）` : ''}`
                    : '同城公共交通方案';
                return sendJson(res, 200, {
                  ok: true,
                  distanceMeters: Number(firstTransit.distance) || 0,
                  durationMinutes: Math.max(1, Math.round((Number(firstTransit.duration) || 60) / 60)),
                  cost: transitCost > 0 ? transitCost : undefined,
                  estimatedTaxiCost: Math.round(Number(data.route?.taxi_cost) || 0) || undefined,
                  autoSummary: summary,
                  polyline: downsamplePolyline(poly),
                });
              }
            }

            return sendJson(res, 200, { ok: false, reason: 'no_route' });
          }

          return sendJson(res, 404, { error: 'API route not found' });
        } catch (err) {
          return sendJson(res, 500, {
            ok: false,
            error: err instanceof Error ? err.message : 'Internal server error',
          });
        }
      });
    },
  };
}
