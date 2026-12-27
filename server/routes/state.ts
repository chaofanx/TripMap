import { getPrisma } from '../prismaClient.js';
import { saveExpenseChange } from '../expenseChange.js';
import { saveMicroChange } from '../microChange.js';
import { expenseChangeSchema, microChangeSchema, stateSchema } from '../schemas.js';
import {
  loadSavedTrips,
  loadStoredConfig,
  loadUserPlanPrefs,
  saveTripsState,
} from '../storage.js';
import { enforceRateLimit, parseOr400, readJsonBody, sanitizeConfigForClient, sendJson } from '../routeUtils.js';
import type { RouteDefinition } from './types.js';

export const stateRoutes: RouteDefinition[] = [
  {
    method: 'GET',
    path: '/api/state',
    handle: async ({ res, currentUser, isAdmin }) => {
      const [savedTrips, config, userPlanPrefs] = await Promise.all([
        loadSavedTrips(currentUser.id),
        loadStoredConfig(),
        loadUserPlanPrefs(currentUser.id),
      ]);
      sendJson(res, 200, {
        workspaceId: currentUser.id,
        savedTrips,
        config: sanitizeConfigForClient(config, isAdmin, userPlanPrefs),
      });
    },
  },
  {
    method: 'POST',
    path: '/api/state',
    handle: async ({ req, res, currentUser }) => {
      if (!await enforceRateLimit(req, res, 'state-save', 240, 60_000)) return;
      const rawBody = await readJsonBody(req);
      const body = parseOr400(res, stateSchema, rawBody);
      if (!body) return;
      const versions = await saveTripsState(currentUser.id, body);
      if (versions) sendJson(res, 200, { ok: true, versions });
      else sendJson(res, 409, { error: '行程或账本已变化，未保存本机修改。' });
    },
  },
  {
    method: 'POST',
    path: '/api/trips/micro-change',
    handle: async ({ req, res, currentUser }) => {
      if (!await enforceRateLimit(req, res, 'micro-change', 240, 60_000)) return;
      const change = parseOr400(res, microChangeSchema, await readJsonBody(req));
      if (!change) return;
      const result = await saveMicroChange(getPrisma().tripRecord, currentUser.id, change);
      if (result) sendJson(res, 200, { ok: true, ...result });
      else sendJson(res, 409, { error: '行程已变化，请刷新后重试。' });
    },
  },
  {
    method: 'POST',
    path: '/api/expense',
    handle: async ({ req, res, currentUser }) => {
      if (!await enforceRateLimit(req, res, 'expense-save', 120, 60_000)) return;
      const change = parseOr400(res, expenseChangeSchema, await readJsonBody(req));
      if (!change) return;
      const result = await saveExpenseChange(getPrisma().tripRecord, currentUser.id, change);
      if (result) sendJson(res, 200, { ok: true, ...result });
      else sendJson(res, 409, { error: '账本已变化或已达上限，请刷新行程后核对。' });
    },
  },
];
