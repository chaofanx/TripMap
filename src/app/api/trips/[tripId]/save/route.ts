import { z } from 'zod';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import {
  jsonResponse,
  parseOrError,
  readRequestJson,
  withAuthRoute,
} from '@server/routeUtils.ts';
import { saveSingleTrip } from '@server/storage.ts';
import { tripPlanSchema } from '@/types/tripSchema.ts';

const singleTripSaveSchema = z.object({
  trip: tripPlanSchema,
  version: z.number().int().positive().max(8640000000000000),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ tripId: string }> }
) {
  return withAuthRoute(req, async ({ req: request, currentUser }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'state-save', 240, 60_000);
    if (limited) return limited;

    const { tripId: rawTripId } = await context.params;
    const tripId = decodeURIComponent(rawTripId);

    const parsed = parseOrError(singleTripSaveSchema, await readRequestJson(request));
    if (!parsed.ok) return parsed.response;

    const result = await saveSingleTrip(
      currentUser.id,
      tripId,
      parsed.data.trip,
      parsed.data.version
    );
    if (!result.ok) {
      return jsonResponse(result.status, { ok: false, error: result.message, message: result.message });
    }
    return jsonResponse(200, { ok: true, version: result.version });
  });
}
