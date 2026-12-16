import { z } from 'zod';

const shortText = z.string().max(500);

/** Minimal structural validation of a TripPlan; extra fields pass through untouched. */
const tripSchema = z.looseObject({
  id: z.string().min(1).max(200),
  name: z.string().max(500).optional(),
  city: z.string().max(200).optional(),
  cities: z.array(z.string().max(200)).max(50).optional(),
  departureCity: z.string().max(200).optional(),
  startDate: z.string().max(100).optional(),
  travelersCount: z.number().optional(),
  days: z.array(z.unknown()).max(1000).optional(),
  places: z.array(z.unknown()).max(10000).optional(),
});

export const stateSchema = z.object({
  trips: z.array(tripSchema).max(500),
  activeTripId: z.string().max(200).optional().default(''),
});

export const loginSchema = z.object({
  code: z.string().max(512).optional().default(''),
});

export const configSchema = z.object({
  amapWebServiceKey: shortText.optional(),
  amapJsKey: shortText.optional(),
  amapSecurityCode: shortText.optional(),
  airlabsApiKey: shortText.optional(),
  aviationstackKey: shortText.optional(),
  llmBaseUrl: z.string().max(2048).optional(),
  llmModel: z.string().max(300).optional(),
  llmApiKey: z.string().max(512).optional(),
  clearLlmApiKey: z.boolean().optional(),
  planPrefs: z.record(z.string(), z.unknown()).optional(),
});

export const llmModelsSchema = z.object({
  baseUrl: z.string().max(2048).optional(),
  apiKey: z.string().max(512).optional(),
});

export const llmRespondSchema = z.object({
  baseUrl: z.string().max(2048).optional(),
  apiKey: z.string().max(512).optional(),
  model: z.string().max(300).optional(),
  instructions: z.string().max(50_000).optional(),
  input: z.string().max(400_000).optional(),
  jsonMode: z.boolean().optional(),
});

export const uploadSchema = z.object({
  dataUrl: z.string().max(6 * 1024 * 1024),
});

const latLngPair = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/;

export const amapSearchQuerySchema = z.object({
  keywords: z.string().trim().max(200).default(''),
  city: z.string().trim().max(100).default(''),
  citylimit: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
});

export const amapTestQuerySchema = z.object({
  key: z.string().trim().max(500).default(''),
});

export const regeoQuerySchema = z.object({
  lng: z.coerce.number().min(-180).max(180),
  lat: z.coerce.number().min(-90).max(90),
});

export const amapRouteQuerySchema = z.object({
  mode: z.enum(['taxi', 'walk', 'transit']).default('taxi'),
  origin: z
    .string()
    .trim()
    .max(64)
    .refine((v) => !v || latLngPair.test(v), 'origin 需为 lng,lat 格式')
    .default(''),
  destination: z
    .string()
    .trim()
    .max(64)
    .refine((v) => !v || latLngPair.test(v), 'destination 需为 lng,lat 格式')
    .default(''),
  city: z.string().trim().max(100).default('北京'),
});

export const flightTestQuerySchema = z.object({
  provider: z.enum(['airlabs', 'aviationstack']).default('airlabs'),
  key: z.string().trim().max(500).default(''),
});

export const flightLookupQuerySchema = z.object({
  flightNo: z.string().trim().max(16).default(''),
});

export const trainLookupQuerySchema = z.object({
  trainNo: z.string().trim().max(16).default(''),
  date: z.string().trim().max(10).optional().default(''),
  depCity: z.string().trim().max(100).default(''),
  arrCity: z.string().trim().max(100).default(''),
  depLoc: z.string().trim().max(200).default(''),
  arrLoc: z.string().trim().max(200).default(''),
});

export function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length ? issue.path.join('.') : '参数';
      return `${path}: ${issue.message}`;
    })
    .join('；');
}
