import { timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';
import { getEventDeliveryAvailability } from '@/lib/eventDelivery';
import {
  listDueLocationReminderEventIds,
  sendEventLocationReminder,
  type LocationReminderResult,
} from '@/lib/eventLocationReminders';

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
 * Vercel Cron job that automatically sends a location reminder 2 hours before
 * an event starts to all approved hackers.
 */
export async function GET(request: Request) {
  if (!authorized(request)) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  const availability = getEventDeliveryAvailability();
  if (!availability.email && !availability.sms) {
    return NextResponse.json({ skipped: 'DELIVERY_NOT_CONFIGURED' });
  }

  const startedAt = Date.now();
  const eventIds = await listDueLocationReminderEventIds();
  const results: Array<{
    eventId: string;
    result: LocationReminderResult;
  }> = [];

  for (const eventId of eventIds) {
    if (Date.now() - startedAt > TIME_BUDGET_MS) break;
    results.push({
      eventId,
      result: await sendEventLocationReminder(eventId),
    });
  }

  return NextResponse.json({
    eventCount: eventIds.length,
    processed: results.length,
    results,
  });
}
