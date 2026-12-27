import { configSchema } from '../schemas.js';
import {
  clearNegativeCityCoverCache,
  loadStoredConfig,
  loadUserPlanPrefs,
  saveStoredConfig,
  saveUserPlanPrefs,
  type StoredConfig,
} from '../storage.js';
import {
  enforceRateLimit,
  normalizeBaseUrl,
  parseOr400,
  readJsonBody,
  sanitizeConfigForClient,
  sendJson,
} from '../routeUtils.js';
import type { RouteDefinition } from './types.js';

export const configRoutes: RouteDefinition[] = [
  {
    // Admins edit shared keys; members may only save personal planPrefs.
    method: 'POST',
    path: '/api/config',
    handle: async ({ req, res, currentUser, isAdmin }) => {
      if (!await enforceRateLimit(req, res, 'config-save', 60, 60_000)) return;
      const rawBody = await readJsonBody(req);
      const body = parseOr400(res, configSchema, rawBody);
      if (!body) return;

      const touchesSharedKeys =
        body.amapWebServiceKey !== undefined ||
        body.amapJsKey !== undefined ||
        body.amapSecurityCode !== undefined ||
        body.airlabsApiKey !== undefined ||
        body.aviationstackKey !== undefined ||
        body.llmBaseUrl !== undefined ||
        body.llmModel !== undefined ||
        body.llmApiKey !== undefined ||
        body.clearLlmApiKey !== undefined ||
        body.unsplashAccessKey !== undefined;

      if (!isAdmin) {
        if (touchesSharedKeys && !body.planPrefs) {
          sendJson(res, 403, {
            ok: false,
            error: '仅管理员可修改站点共享 API 密钥配置',
            message: '仅管理员可修改站点共享 API 密钥配置',
          });
          return;
        }
        if (body.planPrefs) {
          await saveUserPlanPrefs(currentUser.id, body.planPrefs);
        }
        const [savedCfg, userPrefs] = await Promise.all([
          loadStoredConfig(),
          loadUserPlanPrefs(currentUser.id),
        ]);
        sendJson(res, 200, {
          ok: true,
          config: sanitizeConfigForClient(savedCfg, false, userPrefs),
        });
        return;
      }

      const prev = await loadStoredConfig();
      const nextConfig: StoredConfig = {
        ...prev,
        amapWebServiceKey: String(body.amapWebServiceKey ?? prev.amapWebServiceKey ?? '').trim(),
        amapJsKey: String(body.amapJsKey ?? prev.amapJsKey ?? '').trim(),
        amapSecurityCode: String(body.amapSecurityCode ?? prev.amapSecurityCode ?? '').trim(),
        airlabsApiKey: String(body.airlabsApiKey ?? prev.airlabsApiKey ?? '').trim(),
        aviationstackKey: String(body.aviationstackKey ?? prev.aviationstackKey ?? '').trim(),
        llmBaseUrl: normalizeBaseUrl(body.llmBaseUrl ?? prev.llmBaseUrl ?? ''),
        llmModel: String(body.llmModel ?? prev.llmModel ?? '').trim(),
        unsplashAccessKey: String(body.unsplashAccessKey ?? prev.unsplashAccessKey ?? '').trim(),
      };
      if (body.planPrefs) {
        await saveUserPlanPrefs(currentUser.id, body.planPrefs);
      }
      if (body.clearLlmApiKey) {
        nextConfig.llmApiKey = '';
      } else if (body.llmApiKey && body.llmApiKey.trim()) {
        nextConfig.llmApiKey = body.llmApiKey.trim();
      }
      await saveStoredConfig(nextConfig);
      if (
        nextConfig.unsplashAccessKey !== prev.unsplashAccessKey ||
        nextConfig.amapWebServiceKey !== prev.amapWebServiceKey
      ) {
        await clearNegativeCityCoverCache();
      }
      const userPrefs = await loadUserPlanPrefs(currentUser.id);
      sendJson(res, 200, {
        ok: true,
        config: sanitizeConfigForClient(nextConfig, true, userPrefs),
      });
    },
  },
];
