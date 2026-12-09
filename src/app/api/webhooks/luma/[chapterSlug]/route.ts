import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getLumaChapterConfig, type LumaGuest } from '@/lib/lumaClient';
import { processLumaGuest } from '@/lib/lumaGuests';
import { scheduleLumaStatusPush } from '@/lib/lumaStatusPush';
import { verifyLumaWebhookSignature } from '@/lib/lumaWebhookSignature';

const GUEST_EVENT_TYPES = new Set(['guest.registered', 'guest.updated']);

type LumaWebhookPayload = {
  type?: unknown;
  actor?: { type?: unknown } | null;
  data?: (LumaGuest & { event?: { id?: unknown } | null }) | null;
};

function errorMessage(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).slice(
    0,
    1000
  );
}

/**
 * Receives Luma guest webhooks for one chapter calendar. Configure the webhook
 * in that calendar under Settings > Developer for guest.registered and
 * guest.updated pointing to /api/webhooks/luma/<chapter-slug>, and set
 * LUMA_WEBHOOK_SECRET_<SLUG> to its whsec_... secret.
 *
 * Luma expects a 2xx response within 5 seconds and retries other responses
 * three times. Each Webhook-Id is processed once.
 */
export async function POST(
  request: Request,
  props: { params: Promise<{ chapterSlug: string }> }
) {
  const { chapterSlug } = await props.params;
  const chapterConfig = getLumaChapterConfig(chapterSlug);
  if (!chapterConfig?.webhookSecret) {
    return new NextResponse('Luma webhooks are not configured', {
      status: 503,
    });
  }

  const rawBody = await request.text();
  const signatureValid = verifyLumaWebhookSignature({
    rawBody,
    signatureHeader: request.headers.get('webhook-signature'),
    secret: chapterConfig.webhookSecret,
  });
  if (!signatureValid) {
    return new NextResponse('Invalid signature', { status: 401 });
  }

  const webhookId = request.headers.get('webhook-id')?.trim();
  if (!webhookId)
    return new NextResponse('Missing Webhook-Id', { status: 400 });

  let payload: LumaWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as LumaWebhookPayload;
  } catch {
    return new NextResponse('Invalid JSON', { status: 400 });
  }

  const type = typeof payload.type === 'string' ? payload.type : '';
  if (!GUEST_EVENT_TYPES.has(type)) {
    return NextResponse.json({ ignored: true });
  }
  const guest = payload.data;
  const lumaEventId =
    typeof guest?.event?.id === 'string' ? guest.event.id : null;
  if (!guest || !lumaEventId) {
    return new NextResponse('Missing guest or event', { status: 400 });
  }

  const delivery = await prisma.lumaWebhookDelivery.upsert({
    where: { id: webhookId },
    create: { id: webhookId, type, lumaEventId },
    update: {},
    select: { processedAt: true },
  });
  if (delivery.processedAt) {
    return NextResponse.json({ duplicate: true });
  }

  try {
    const result = await processLumaGuest({
      lumaEventId,
      guest,
      ownChange: payload.actor?.type === 'api_key',
      expectedChapterSlug: chapterConfig.chapterSlug,
    });
    await prisma.lumaWebhookDelivery.update({
      where: { id: webhookId },
      data: { outcome: result.outcome, processedAt: new Date(), error: null },
    });
    if (result.registrationIdToPush) {
      scheduleLumaStatusPush(result.registrationIdToPush, { sendEmail: false });
    }
    return NextResponse.json({ outcome: result.outcome });
  } catch (error) {
    const message = errorMessage(error);
    console.error('[LUMA_WEBHOOK]', {
      chapterSlug: chapterConfig.chapterSlug,
      webhookId,
      type,
      error: message,
    });
    await prisma.lumaWebhookDelivery
      .update({ where: { id: webhookId }, data: { error: message } })
      .catch(() => undefined);
    // A 5xx response makes Luma retry the delivery.
    return new NextResponse('Webhook processing failed', { status: 500 });
  }
}
