import { timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';
import { getLumaConfig } from '@/lib/lumaClient';
import {
  listLumaReconcileEventIds,
  reconcileLumaEvent,
  type LumaReconcileResult,
} from '@/lib/lumaGuests';

export const dynamic = 'force-dynamic';

/** Stop starting new events with time left before the function limit. */
const TIME_BUDGET_MS = 240_000;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(request.headers.get('authorization') ?? '');
  return (
    received.length === expected.length && timingSafeEqual(received, expected)
  );
}

/**
 * Vercel Cron job that reconciles Luma events with Sundai, so guests whose
 * webhooks failed are still imported and Luma statuses match Sundai.
 */
export async function GET(request: Request) {
  if (!authorized(request)) {
    return new NextResponse('Unauthorized', { status: 401 });
  }
  const config = getLumaConfig();
  if (!config) return NextResponse.json({ skipped: 'LUMA_NOT_CONFIGURED' });

  const startedAt = Date.now();
  const eventIds = await listLumaReconcileEventIds(config);
  const results: Array<{
    eventId: string;
    result: LumaReconcileResult | null;
  }> = [];
  for (const eventId of eventIds) {
    if (Date.now() - startedAt > TIME_BUDGET_MS) break;
    results.push({
      eventId,
      result: await reconcileLumaEvent(eventId, { config }),
    });
  }

  return NextResponse.json({
    eventCount: eventIds.length,
    reconciled: results.length,
    results,
  });
}
