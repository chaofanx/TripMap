import type { PlaceCategory, SearchPoiResult } from '../types/trip.ts';
import type { ScheduleRisk } from '../utils/scheduleGuard.ts';
import { api } from './http.ts';

export interface PoiRankItem {
  key: string;
  queryName: string;
  context?: string;
  targetCity?: string;
  candidates: Array<SearchPoiResult & { distanceMeters?: number }>;
}

export interface PoiRankPick {
  candidateId: string;
  category: PlaceCategory;
  confidence?: number;
}

export interface SearchTriageInputItem {
  id: string;
  title: string;
  snippet: string;
  date?: string;
  url?: string;
}

export interface SearchTriageEntry {
  id: string;
  relevant: number;
  qualityScore: number;
  closureAlert?: number;
  bookingHint?: number;
  filtered: boolean;
}

export interface SharePrivacySnippet {
  id: string;
  label: string;
  text: string;
}

export interface SharePrivacyFinding {
  id: string;
  label: string;
  kind: 'contact' | 'secret';
  score: number;
  snippet: string;
}

export interface ReceiptScreenResult {
  ok: true;
  isReceipt: boolean;
  score: number;
}

export interface ReceiptVerifyField {
  field: 'amount' | 'date';
  label: string;
  verified: boolean;
  score: number;
  box?: { top: number; bottom: number; left: number; right: number };
}

export interface ReceiptVerifyResult {
  ok: true;
  fields: ReceiptVerifyField[];
}

export async function rankPoiCandidates(
  items: ReadonlyArray<PoiRankItem>,
  signal?: AbortSignal,
): Promise<Map<string, PoiRankPick>> {
  const picks = new Map<string, PoiRankPick>();
  const eligible = items.filter(item => item.candidates.length >= 2);
  if (!eligible.length) return picks;
  for (let i = 0; i < eligible.length; i += 20) {
    if (signal?.aborted) break;
    const batch = eligible.slice(i, i + 20).map(item => ({
      key: item.key,
      queryName: item.queryName.slice(0, 200),
      ...(item.context ? { context: item.context.slice(0, 300) } : {}),
      ...(item.targetCity && item.targetCity !== 'all' ? { targetCity: item.targetCity.slice(0, 200) } : {}),
      candidates: item.candidates.slice(0, 6).map(cand => ({
        id: cand.id.slice(0, 160),
        name: cand.name.slice(0, 200),
        ...(cand.address ? { address: cand.address.slice(0, 200) } : {}),
        ...(cand.district ? { district: cand.district.slice(0, 200) } : {}),
        ...(cand.city ? { city: cand.city.slice(0, 200) } : {}),
        ...(cand.rawType ? { rawType: cand.rawType.slice(0, 200) } : {}),
        ...(typeof cand.distanceMeters === 'number' && Number.isFinite(cand.distanceMeters)
          ? { distanceMeters: Math.max(0, Math.round(cand.distanceMeters)) }
          : {}),
      })),
    }));
    try {
      const result = await api.post<{ picks?: Record<string, PoiRankPick> }>(
        '/api/jev/poi',
        { action: 'rank', items: batch },
        { signal }
      );
      if (!result.ok || !result.data.picks) continue;
      for (const [key, pick] of Object.entries(result.data.picks)) {
        picks.set(key, pick);
      }
    } catch {
      // Silent fallback
    }
  }
  return picks;
}

export async function classifyOsmPois(
  items: ReadonlyArray<SearchPoiResult>,
  signal?: AbortSignal,
): Promise<Map<string, PlaceCategory>> {
  const categories = new Map<string, PlaceCategory>();
  if (!items.length) return categories;
  const timeout = AbortSignal.timeout(3500);
  const mergedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  for (let i = 0; i < items.length; i += 32) {
    if (mergedSignal.aborted) break;
    const batch = items.slice(i, i + 32).map(item => ({
      id: item.id.slice(0, 160),
      name: item.name.slice(0, 200),
      ...(item.address ? { address: item.address.slice(0, 200) } : {}),
      ...(item.rawType ? { rawType: item.rawType.slice(0, 200) } : {}),
    }));
    try {
      const result = await api.post<{ categories?: Record<string, PlaceCategory> }>(
        '/api/jev/poi',
        { action: 'classify', items: batch },
        { signal: mergedSignal }
      );
      if (!result.ok || !result.data.categories) continue;
      for (const [id, category] of Object.entries(result.data.categories)) {
        categories.set(id, category);
      }
    } catch {
      // Silent fallback
    }
  }
  return categories;
}

export async function checkScheduleRisksWithJev(
  payload: {
    date: string;
    weekday: string;
    weather?: string;
    stops: Array<{
      stopId: string;
      name: string;
      category: PlaceCategory;
      timeSlot?: string;
      openingHours?: string;
      bookingRequired?: boolean;
      bookingNote?: string;
      notes?: string;
    }>;
  },
  signal?: AbortSignal,
): Promise<Record<string, ScheduleRisk[]>> {
  try {
    const result = await api.post<{ risksByStopId?: Record<string, ScheduleRisk[]> }>(
      '/api/jev/schedule-risks',
      payload,
      { signal }
    );
    return result.ok && result.data.risksByStopId ? result.data.risksByStopId : {};
  } catch {
    return {};
  }
}

export async function triageSearchWithJev(
  payload: {
    mode: 'inspect' | 'events' | 'general';
    targetDate?: string;
    city?: string;
    query?: string;
    items: SearchTriageInputItem[];
  },
  signal?: AbortSignal,
): Promise<SearchTriageEntry[] | null> {
  if (!payload.items.length) return [];
  try {
    const result = await api.post<{ items?: SearchTriageEntry[] }>(
      '/api/jev/search-triage',
      payload,
      { signal }
    );
    return result.ok && Array.isArray(result.data.items) ? result.data.items : null;
  } catch {
    return null;
  }
}

export async function scanSharePrivacyWithJev(
  snippets: ReadonlyArray<SharePrivacySnippet>,
  signal?: AbortSignal,
): Promise<SharePrivacyFinding[] | null> {
  if (!snippets.length) return [];
  try {
    const result = await api.post<{ findings?: SharePrivacyFinding[] }>(
      '/api/jev/privacy-scan',
      { snippets },
      { signal }
    );
    return result.ok && Array.isArray(result.data.findings) ? result.data.findings : null;
  } catch {
    return null;
  }
}

export async function screenReceiptWithJev(
  imageDataUrl: string,
  signal?: AbortSignal,
): Promise<ReceiptScreenResult | null> {
  try {
    const result = await api.post<{ isReceipt?: boolean; score?: number }>(
      '/api/jev/receipt-verify',
      { action: 'screen', imageDataUrl },
      { signal }
    );
    if (!result.ok || typeof result.data.isReceipt !== 'boolean' || typeof result.data.score !== 'number') {
      return null;
    }
    return { ok: true, isReceipt: result.data.isReceipt, score: result.data.score };
  } catch {
    return null;
  }
}

export async function verifyReceiptWithJev(
  payload: {
    imageDataUrl: string;
    amount?: string;
    date?: string;
    note?: string;
  },
  signal?: AbortSignal,
): Promise<ReceiptVerifyResult | null> {
  try {
    const result = await api.post<{ fields?: ReceiptVerifyField[] }>(
      '/api/jev/receipt-verify',
      { action: 'verify', ...payload },
      { signal }
    );
    if (!result.ok || !Array.isArray(result.data.fields)) return null;
    return { ok: true, fields: result.data.fields };
  } catch {
    return null;
  }
}
