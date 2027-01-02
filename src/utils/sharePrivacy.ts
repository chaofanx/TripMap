import type { TripPlan } from '../types/trip.ts';

export interface PublicShareSnippet {
  id: string;
  label: string;
  text: string;
}

export interface PrivacyFinding {
  id: string;
  label: string;
  kind: 'contact' | 'secret';
  score: number;
  snippet: string;
}

const MAX_SNIPPETS = 40;
const MAX_SNIPPET_LENGTH = 400;

export function collectPublicShareNotes(trip: TripPlan): PublicShareSnippet[] {
  const out: PublicShareSnippet[] = [];
  const push = (id: string, label: string, raw?: string) => {
    if (out.length >= MAX_SNIPPETS) return;
    const text = raw?.trim().replace(/\s+/g, ' ').slice(0, MAX_SNIPPET_LENGTH);
    if (!text) return;
    out.push({ id, label, text });
  };
  for (const place of trip.places) {
    push(`place_notes_${place.id}`, `地点备注 · ${place.name}`, place.notes);
    push(`place_booking_${place.id}`, `预约备注 · ${place.name}`, place.bookingNote);
  }
  for (const day of trip.days) {
    push(`day_note_${day.id}`, `Day ${day.dayNumber} 备注`, day.dayNote);
    push(`day_luggage_${day.id}`, `Day ${day.dayNumber} 行李备注`, day.luggageNote);
    for (const stop of day.stops) {
      const placeName = trip.places.find(p => p.id === stop.placeId)?.name || '站点';
      push(`stop_memo_${stop.id}`, `Day ${day.dayNumber} 站点备忘 · ${placeName}`, stop.stopMemo);
    }
  }
  return out;
}

const CHINA_PHONE_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/;
const CHINA_ID_RE = /(?<!\d)\d{17}[\dXx](?!\d)/;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const SECRET_CODE_RE = /(?:密码|门禁码?|取件码?|开锁码?|核销码|wifi\s*密码?|pin|password|passcode)\s*[:：是为]?\s*[A-Za-z0-9#*_-]{3,}/i;

export function detectLocalPrivacyRisks(snippets: ReadonlyArray<PublicShareSnippet>): PrivacyFinding[] {
  const findings: PrivacyFinding[] = [];
  for (const item of snippets) {
    if (CHINA_PHONE_RE.test(item.text) || CHINA_ID_RE.test(item.text) || EMAIL_RE.test(item.text)) {
      findings.push({
        id: item.id,
        label: item.label,
        kind: 'contact',
        score: 1,
        snippet: item.text.slice(0, 80),
      });
    }
    if (SECRET_CODE_RE.test(item.text)) {
      findings.push({
        id: item.id,
        label: item.label,
        kind: 'secret',
        score: 1,
        snippet: item.text.slice(0, 80),
      });
    }
  }
  return findings;
}
