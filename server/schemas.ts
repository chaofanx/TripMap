import { z } from 'zod';
import { expenseFxSchema, lockedSettlementSchema } from '../src/types/currency.ts';
import { tripPlanSchema } from '../src/types/tripSchema.ts';

const shortText = z.string().max(500);

const version = z.number().int().positive().max(8640000000000000);
export const stateSchema = z.object({
  changes: z.array(z.object({
    trip: tripPlanSchema,
    version: version.nullable(),
    sortOrder: z.number().int().min(0).max(499),
  })).max(500),
  removed: z.array(z.object({ id: z.string().min(1).max(200), version })).max(500),
  activeTripId: z.string().max(200),
}).refine(({ changes, removed }) => {
  const ids = [...changes.map(c => c.trip.id), ...removed.map(r => r.id)];
  return ids.length > 0 && new Set(ids).size === ids.length;
}, '请提交不同的行程编号及版本');

export type TripChanges = z.infer<typeof stateSchema>;

const changeId = z.string().min(1).max(200);
export const microChangeSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('place_vote'), tripId: changeId, placeId: changeId, wanted: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal('stop_arrival'), tripId: changeId, stopId: changeId,
    arrivedAt: z.number().int().nonnegative().nullable(),
  }),
  z.strictObject({
    kind: z.literal('checklist_toggle'), tripId: changeId, groupId: changeId, itemId: changeId, done: z.boolean(),
  }),
]);
export type MicroChange = z.infer<typeof microChangeSchema>;

const expenseId = z.string().min(1).max(200);
const expenseSplitEntrySchema = z.object({
  travelerId: z.string().min(1).max(200),
  amount: z.number().min(0).max(9999999),
  share: z.number().min(0).max(100000).optional(),
});
export const expenseChangeSchema = z.object({
  tripId: z.string().min(1).max(200),
  previous: z.looseObject({ id: expenseId }).nullable(),
  expense: z.object({
    id: expenseId,
    fx: expenseFxSchema.optional(),
    settled: lockedSettlementSchema.optional(),
    category: z.enum(['food', 'transport', 'hotel', 'ticket', 'entertainment', 'shopping', 'other']),
    amount: z.number().positive().max(9999999),
    date: z.iso.date(),
    time: z.iso.time({ precision: -1 }),
    createdAt: z.number(),
    customIcon: shortText.optional(),
    dayId: shortText.optional(),
    placeId: shortText.optional(),
    bookingId: shortText.optional(),
    note: shortText.optional(),
    paidBy: shortText.optional(),
    splitMode: z.enum(['equal', 'exact', 'shares', 'personal']).optional(),
    splits: z.array(expenseSplitEntrySchema).max(100).optional(),
  }).nullable(),
}).refine(({ previous, expense }) =>
  previous ? !expense || previous.id === expense.id : !!expense, '账目编号无效');

export type ExpenseChange = z.infer<typeof expenseChangeSchema>;

export const setupAdminSchema = z.object({
  accessCode: z.string().max(512).optional().default(''),
  username: z.string().trim().min(2, '登录名至少 2 个字符').max(40, '登录名最多 40 个字符'),
  displayName: z.string().trim().min(1, '请输入显示昵称').max(40, '昵称最多 40 个字符'),
  password: z.string().min(6, '密码至少 6 位').max(128, '密码过长'),
});

export const passwordLoginSchema = z.object({
  username: z.string().trim().min(1, '请输入登录名').max(100),
  password: z.string().min(1, '请输入密码').max(128),
});

export const acceptInviteSchema = z.object({
  displayName: z.string().trim().max(40).optional().default(''),
  username: z.string().trim().max(40).optional().default(''),
  password: z.string().max(128).optional().default(''),
});

export const invitePasskeyOptionsSchema = z.object({
  inviteCode: z.string().trim().min(1).max(200),
  displayName: z.string().trim().min(1, '请输入昵称').max(40, '昵称最多 40 个字符'),
  username: z.string().trim().min(2, '登录名至少 2 个字符').max(40, '登录名最多 40 个字符'),
});

export const passkeyRenameSchema = z.object({
  name: z.string().trim().min(1, '名称不能为空').max(60, '名称最多 60 个字符'),
});

export const updateProfileSchema = z.object({
  displayName: z.string().trim().min(1, '昵称不能为空').max(40, '昵称最多 40 个字符'),
  username: z.string().trim().min(2, '登录名至少 2 个字符').max(40, '登录名最多 40 个字符'),
});

export const updatePasswordSchema = z.object({
  currentPassword: z.string().max(128).optional().default(''),
  newPassword: z.string().min(6, '新密码至少 6 位').max(128, '密码过长'),
});

export const createInviteSchema = z.object({
  kind: z.enum(['invite', 'recovery']).optional().default('invite'),
  label: z.string().trim().max(60).optional().default(''),
  role: z.enum(['member', 'admin']).optional().default('member'),
  targetUserId: z.string().trim().max(100).optional(),
  expiresHours: z.coerce.number().int().min(1).max(24 * 30).optional().default(24 * 7),
});

export const adminUpdateUserSchema = z.object({
  role: z.enum(['member', 'admin']).optional(),
  disabled: z.boolean().optional(),
});

export const createTripInviteSchema = z.object({
  travelerId: z.string().trim().min(1).max(200).optional(),
  label: z.string().trim().max(60).optional().default(''),
  tripRole: z.enum(['member', 'admin']).optional().default('member'),
  expiresHours: z.coerce.number().int().min(1).max(24 * 30).optional().default(24 * 7),
});

export const bindTravelerSchema = z.object({
  travelerId: z.string().trim().min(1).max(200).optional(),
  userId: z.string().trim().min(1).max(200),
  tripRole: z.enum(['member', 'admin']).optional().default('member'),
});

export const unbindTravelerSchema = z.object({
  travelerId: z.string().trim().min(1).max(200),
});

export const updateTripMemberRoleSchema = z.object({
  role: z.enum(['member', 'admin']),
});

export const tripShareUpdateSchema = z.object({
  showDate: z.boolean().optional(),
  includeImages: z.boolean().optional(),
  regenerate: z.boolean().optional(),
});

export const jevBaseUrlSchema = z.url({ normalize: true }).max(2048)
  .transform(value => value.replace(/\/+$/, ''))
  .refine(value => {
    const url = new URL(value);
    const local = process.env.NODE_ENV !== 'production' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    return (url.protocol === 'https:' || (local && url.protocol === 'http:')) &&
      !url.username && !url.password && !/[?#]/.test(value) && !url.pathname.endsWith('/systemone');
  });

export const configSchema = z.object({
  amapWebServiceKey: shortText.optional(),
  clearAmapWebServiceKey: z.boolean().optional(),
  amapJsKey: shortText.optional(),
  amapSecurityCode: shortText.optional(),
  airlabsApiKey: shortText.optional(),
  clearAirlabsApiKey: z.boolean().optional(),
  aviationstackKey: shortText.optional(),
  clearAviationstackKey: z.boolean().optional(),
  llmBaseUrl: z.string().max(2048).optional(),
  llmModel: z.string().max(300).optional(),
  llmApiKey: z.string().max(512).optional(),
  clearLlmApiKey: z.boolean().optional(),
  qianfanApiKey: z.string().trim().max(512).optional(),
  jevBaseUrl: jevBaseUrlSchema.optional(),
  jevModel: z.string().trim().min(1).max(300).optional(),
  jevApiKey: z.string().trim().max(512).optional(),
  jevEnableImages: z.boolean().optional(),
  clearQianfanApiKey: z.boolean().optional(),
  clearJevApiKey: z.boolean().optional(),
  unsplashAccessKey: shortText.optional(),
  clearUnsplashAccessKey: z.boolean().optional(),
  planPrefs: z.record(z.string(), z.unknown()).optional(),
});

export const webSearchSchema = z.strictObject({
  query: z.string().trim().min(1).max(180).refine(
    query => !/https?:\/\/|@|\d{11,}|\d{1,3}\.\d{4,}\s*[,，]\s*\d{1,3}\.\d{4,}/i.test(query),
    '请移除搜索词中的链接、联系方式、长号码或精确坐标'
  ),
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
  images: z.array(
    z.string().max(1_500_000).refine(
      (v) => /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(v),
      '仅支持 PNG/JPEG/WEBP 图片 DataURL'
    )
  ).max(3).optional(),
  jsonMode: z.boolean().optional(),
});

const toolName = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const dataImageUrl = z.string().max(1_500_000).regex(/^data:image\/(png|jpeg|jpg|webp);base64,/i);
// Only inline images may reach the model: a remote URL would make the server download it.
const assistantPart = z.union([
  z.looseObject({ type: z.literal('file'), mediaType: z.string().regex(/^image\/(png|jpeg|jpg|webp)$/i), url: dataImageUrl }),
  z.looseObject({ type: z.string().max(100).refine(type => type !== 'file') }),
]);
export const assistantChatSchema = z.looseObject({
  messages: z.array(z.looseObject({
    id: z.string().max(200),
    role: z.enum(['user', 'assistant']),
    parts: z.array(assistantPart).max(200),
  })).min(1).max(200),
  system: z.string().max(100_000).optional(),
  tools: z.record(toolName, z.looseObject({
    description: z.string().max(8000).optional(),
    parameters: z.record(z.string(), z.unknown()),
  })).refine(tools => Object.keys(tools).length <= 32, '工具数量过多').optional(),
});

export const uploadSchema = z.object({
  dataUrl: z.string().max(6 * 1024 * 1024),
});

const latLngPair = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/;

export const amapWeatherQuerySchema = z.object({
  cities: z.string().trim().max(300).default(''),
});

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

export const cityCoverQuerySchema = z.object({
  cities: z.string().trim().max(400).default(''),
});

export const cityCoverImageQuerySchema = z.object({
  city: z.string().trim().min(1).max(100),
});

export const unsplashTestQuerySchema = z.object({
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

const webAuthnResponseSchema = z.object({
  id: z.string().min(1),
  rawId: z.string().min(1),
  type: z.literal('public-key'),
  clientExtensionResults: z.looseObject({}),
  response: z.looseObject({ clientDataJSON: z.string().min(1) }),
}).passthrough();

export const authenticationSchema = webAuthnResponseSchema.extend({
  response: z.looseObject({ clientDataJSON: z.string(), authenticatorData: z.string(), signature: z.string() }),
});
export const registrationSchema = webAuthnResponseSchema.extend({
  response: z.looseObject({ clientDataJSON: z.string(), attestationObject: z.string() }),
});

export const oauthModeSchema = z.enum(['link', 'login']);
