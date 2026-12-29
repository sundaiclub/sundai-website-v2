import prisma from '@/lib/prisma';
import { fetchMergedApplicationTemplate } from '@/lib/applicationTemplateQueries';
import {
  cancelPublicEventRegistration,
  createEventManagementClient,
  recordLumaEventRegistration,
} from '@/lib/eventRegistrations';
import {
  AmbiguousHackerEmailError,
  findOrCreateHackerByEmail,
  normalizeProfileEmail,
} from '@/lib/hackerEmailProfiles';
import {
  createLumaClient,
  getLumaChapterConfig,
  getLumaConfig,
  normalizeLumaChapterSlug,
  type LumaClient,
  type LumaConfig,
  type LumaGuest,
} from '@/lib/lumaClient';
import {
  eventRequiresApplication,
  syncEventToLuma,
  type LumaEventSyncResult,
} from '@/lib/lumaEventSync';
import { lumaGuestApplication, lumaGuestName } from '@/lib/lumaQuestions';
import {
  lumaStatusForRegistration,
  pushRegistrationStatusToLuma,
} from '@/lib/lumaStatusPush';
import { phoneNumberForStorage } from '@/lib/phoneNumbers';
import type { RegistrationStatus } from '@/types/event-management';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ACTIVE_REGISTRATION_STATUSES: readonly RegistrationStatus[] = [
  'PENDING',
  'APPROVED',
  'WAITLISTED',
];
const LUMA_REGISTERED_STATUSES = new Set([
  'approved',
  'pending_approval',
  'waitlist',
]);

export type LumaGuestOutcome =
  | 'CREATED'
  | 'LINKED'
  | 'REOPENED'
  | 'BLOCKED'
  | 'CANCELLED'
  | 'UNCHANGED'
  | 'OWN_CHANGE'
  | 'NOT_REGISTERED'
  | 'EVENT_NOT_LINKED'
  | 'AMBIGUOUS_EMAIL'
  | 'INVALID_GUEST';

export type LumaGuestResult = {
  outcome: LumaGuestOutcome;
  /** Set when Sundai's status differs from Luma's and Luma must be updated. */
  registrationIdToPush?: string;
};

/** Outcomes that need an organizer's attention. */
export const LUMA_GUEST_PROBLEM_OUTCOMES: readonly LumaGuestOutcome[] = [
  'AMBIGUOUS_EMAIL',
  'INVALID_GUEST',
];

function isValidGuest(guest: LumaGuest | null | undefined): guest is LumaGuest {
  return (
    !!guest &&
    typeof guest.id === 'string' &&
    guest.id.length > 0 &&
    typeof guest.user_email === 'string' &&
    guest.user_email.length <= 254 &&
    EMAIL_PATTERN.test(guest.user_email.trim())
  );
}

async function loadApplicationFields(event: {
  id: string;
  applicationMode: 'REQUIRES_APPROVAL' | 'OPEN_RSVP';
  applicationRequired: boolean;
}) {
  if (!eventRequiresApplication(event)) return [];
  return (await fetchMergedApplicationTemplate({ eventId: event.id })).fields;
}

/**
 * Applies one Luma guest to Sundai. Sundai is the source of truth for
 * decisions, so Luma changes are accepted only when a guest registers, comes
 * back after cancelling, or leaves (Luma "Not Going"). Any other difference
 * is reported through `registrationIdToPush` so the caller can set Luma back
 * to Sundai's status.
 *
 * `ownChange` marks a webhook caused by Sundai's own API key; it only records
 * Luma's status.
 */
export async function processLumaGuest(input: {
  lumaEventId: string;
  guest: LumaGuest;
  ownChange?: boolean;
  /** When set (e.g. by a chapter webhook), ignores events from other chapters. */
  expectedChapterSlug?: string;
}): Promise<LumaGuestResult> {
  const { guest } = input;
  if (!isValidGuest(guest)) return { outcome: 'INVALID_GUEST' };

  const lumaEvent = await prisma.lumaEvent.findUnique({
    where: { lumaEventId: input.lumaEventId },
    select: {
      event: {
        select: {
          id: true,
          applicationMode: true,
          applicationRequired: true,
          chapter: { select: { slug: true } },
        },
      },
    },
  });
  if (!lumaEvent) return { outcome: 'EVENT_NOT_LINKED' };
  if (
    input.expectedChapterSlug &&
    normalizeLumaChapterSlug(lumaEvent.event.chapter.slug) !==
      normalizeLumaChapterSlug(input.expectedChapterSlug)
  ) {
    return { outcome: 'EVENT_NOT_LINKED' };
  }
  const event = lumaEvent.event;

  const linkedGuest = await prisma.lumaGuest.findUnique({
    where: { lumaGuestId: guest.id },
    select: {
      id: true,
      registration: {
        select: { id: true, status: true, hackerId: true, cancelledAt: true },
      },
    },
  });

  if (linkedGuest) {
    await prisma.lumaGuest.update({
      where: { id: linkedGuest.id },
      data: { approvalStatus: guest.approval_status },
    });
    if (input.ownChange) return { outcome: 'OWN_CHANGE' };

    const registration = linkedGuest.registration;
    if (
      guest.approval_status === 'declined' &&
      ACTIVE_REGISTRATION_STATUSES.includes(registration.status)
    ) {
      const result = await cancelPublicEventRegistration({
        eventId: event.id,
        hackerId: registration.hackerId,
        source: 'LUMA',
      });
      return { outcome: result.ok ? 'CANCELLED' : 'UNCHANGED' };
    }

    if (
      registration.status === 'CANCELLED' &&
      LUMA_REGISTERED_STATUSES.has(guest.approval_status) &&
      registeredAfterCancellation(guest, registration.cancelledAt)
    ) {
      const { answers, snapshot } = lumaGuestApplication(
        guest,
        await loadApplicationFields(event)
      );
      const recorded = await recordLumaEventRegistration({
        eventId: event.id,
        hackerId: registration.hackerId,
        answersJson: answers,
        templateSnapshotJson: snapshot,
      });
      return withPush(
        recorded?.action === 'REOPENED' ? 'REOPENED' : 'UNCHANGED',
        registration.id,
        recorded?.registration.status ?? registration.status,
        guest.approval_status
      );
    }

    return withPush(
      'UNCHANGED',
      registration.id,
      registration.status,
      guest.approval_status
    );
  }

  // A guest Sundai has not seen. Guests who already left the Luma event are
  // not imported.
  if (!LUMA_REGISTERED_STATUSES.has(guest.approval_status)) {
    return { outcome: 'NOT_REGISTERED' };
  }

  const fields = await loadApplicationFields(event);
  const { answers, snapshot } = lumaGuestApplication(guest, fields);
  const phoneNumber = guest.phone_number
    ? phoneNumberForStorage(guest.phone_number) || null
    : null;

  try {
    // Luma sends guest.registered and guest.updated together for a new guest.
    // The lock makes the second delivery wait and then find the first one's
    // registration.
    const result = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${`luma-guest:${guest.id}`}))`;
      const alreadyLinked = await tx.lumaGuest.findUnique({
        where: { lumaGuestId: guest.id },
        select: { registration: { select: { id: true, status: true } } },
      });
      if (alreadyLinked) {
        return {
          outcome: 'UNCHANGED' as const,
          registration: alreadyLinked.registration,
        };
      }

      // A new profile gets the Luma name and phone number. An existing
      // profile is not changed, because Luma does not verify email addresses.
      const hacker = await findOrCreateHackerByEmail(
        tx,
        normalizeProfileEmail(guest.user_email),
        { name: lumaGuestName(guest), phoneNumber }
      );
      const recorded = await recordLumaEventRegistration(
        {
          eventId: event.id,
          hackerId: hacker.id,
          answersJson: answers,
          templateSnapshotJson: snapshot,
        },
        createEventManagementClient(tx)
      );
      if (!recorded) return null;

      // A member with a Sundai registration who also registered on Luma: the
      // Luma guest is linked to that registration. A registration links to one
      // Luma guest, so an older link is replaced.
      await tx.lumaGuest.deleteMany({
        where: { registrationId: recorded.registration.id },
      });
      await tx.lumaGuest.create({
        data: {
          lumaEventId: input.lumaEventId,
          lumaGuestId: guest.id,
          registrationId: recorded.registration.id,
          approvalStatus: guest.approval_status,
        },
      });
      const outcome: LumaGuestOutcome =
        recorded.action === 'EXISTING' ? 'LINKED' : recorded.action;
      return { outcome, registration: recorded.registration };
    });
    if (!result) return { outcome: 'EVENT_NOT_LINKED' };

    return withPush(
      result.outcome,
      result.registration.id,
      result.registration.status,
      guest.approval_status
    );
  } catch (error) {
    if (error instanceof AmbiguousHackerEmailError) {
      return { outcome: 'AMBIGUOUS_EMAIL' };
    }
    throw error;
  }
}

/**
 * A guest who registers again on Luma gets a new registration time. A late
 * retry of the original registration webhook keeps the old one, so it must not
 * reopen a registration cancelled since.
 */
function registeredAfterCancellation(
  guest: LumaGuest,
  cancelledAt: Date | null
): boolean {
  if (!cancelledAt || !guest.registered_at) return true;
  const registeredAt = new Date(guest.registered_at);
  return Number.isNaN(registeredAt.valueOf()) || registeredAt > cancelledAt;
}

function withPush(
  outcome: LumaGuestOutcome,
  registrationId: string,
  status: RegistrationStatus,
  lumaStatus: string
): LumaGuestResult {
  return lumaStatusForRegistration(status) === lumaStatus
    ? { outcome }
    : { outcome, registrationIdToPush: registrationId };
}

export type LumaReconcileResult = {
  event: LumaEventSyncResult;
  guests: Partial<Record<LumaGuestOutcome, number>>;
  statusPushes: { pushed: number; failed: number };
  error?: string;
};

/**
 * Brings Sundai and Luma back in line for one event: syncs the event details,
 * imports Luma guests that webhooks missed, and sets Luma guest statuses to
 * Sundai's. Luma retries a failed webhook only three times, so this catches
 * what webhooks miss. Status corrections never email the guest.
 */
export async function reconcileLumaEvent(
  eventId: string,
  dependencies: { config?: LumaConfig | null; client?: LumaClient } = {}
): Promise<LumaReconcileResult | null> {
  const config =
    dependencies.config === undefined ? getLumaConfig() : dependencies.config;
  if (!config) return null;

  const eventResult = await syncEventToLuma(eventId, {
    config,
    client: dependencies.client,
  });
  const result: LumaReconcileResult = {
    event: eventResult,
    guests: {},
    statusPushes: { pushed: 0, failed: 0 },
  };
  const lumaEvent = await prisma.lumaEvent.findUnique({
    where: { eventId },
    select: {
      lumaEventId: true,
      event: { select: { chapter: { select: { slug: true } } } },
    },
  });
  if (!lumaEvent || lumaEvent.lumaEventId.startsWith('pending:')) return result;
  const chapterConfig = getLumaChapterConfig(
    lumaEvent.event.chapter.slug,
    config
  );
  if (!chapterConfig) return result;
  const client = dependencies.client ?? createLumaClient(chapterConfig);

  try {
    const guests = await client.listAllGuests(lumaEvent.lumaEventId);
    const pushIds = new Set<string>();
    for (const guest of guests) {
      const guestResult = await processLumaGuest({
        lumaEventId: lumaEvent.lumaEventId,
        guest,
      });
      result.guests[guestResult.outcome] =
        (result.guests[guestResult.outcome] ?? 0) + 1;
      if (guestResult.registrationIdToPush) {
        pushIds.add(guestResult.registrationIdToPush);
      }
    }
    for (const registrationId of pushIds) {
      const pushed = await pushRegistrationStatusToLuma(
        registrationId,
        { sendEmail: false },
        { config, client }
      );
      if (pushed === 'PUSHED') result.statusPushes.pushed += 1;
      if (pushed === 'FAILED') result.statusPushes.failed += 1;
    }
    // Every guest was just processed, so failed webhook deliveries for this
    // event are resolved. Guests that still need an organizer are counted again
    // in this result.
    await prisma.lumaWebhookDelivery.updateMany({
      where: { lumaEventId: lumaEvent.lumaEventId, processedAt: null },
      data: { processedAt: new Date(), outcome: 'RECONCILED' },
    });
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    console.error('[LUMA_RECONCILE]', { eventId, error: result.error });
  }
  return result;
}

/** How long after an event starts it keeps reconciling, to catch late changes. */
const RECONCILE_AFTER_START_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * Events to reconcile: upcoming or recent events in Luma-enabled chapters that
 * already have a Luma event, or that can take public registrations and should
 * get one.
 */
export async function listLumaReconcileEventIds(
  config: LumaConfig,
  now: Date = new Date()
): Promise<string[]> {
  const chapterSlugs = Array.from(config.chapters.keys());
  if (chapterSlugs.length === 0) return [];
  const events = await prisma.event.findMany({
    where: {
      chapter: { slug: { in: chapterSlugs } },
      startTime: { gte: new Date(now.getTime() - RECONCILE_AFTER_START_MS) },
      OR: [
        { lumaEvent: { isNot: null } },
        {
          status: 'PUBLISHED',
          visibility: 'PUBLIC',
          chapter: { status: 'ACTIVE', accessMode: 'PUBLIC' },
        },
      ],
    },
    orderBy: { startTime: 'asc' },
    select: { id: true },
  });
  return events.map(event => event.id);
}

export type LumaEventStatus = {
  configured: boolean;
  chapterEnabled: boolean;
  publishable: boolean;
  /** The event is over, so a Luma event is no longer created for it. */
  ended: boolean;
  forcePrivate: boolean;
  lumaEvent: {
    url: string | null;
    syncedAt: Date | null;
    syncError: string | null;
    creating: boolean;
    /** The last attempt to create the Luma event failed with syncError. */
    createFailed: boolean;
  } | null;
  guests: { linked: number; statusErrors: number };
  webhookProblems: number;
};

/**
 * The Luma sync state shown to organizers. It has counts only, no guest
 * contact details.
 */
export async function loadLumaEventStatus(
  eventId: string,
  config: LumaConfig | null = getLumaConfig()
): Promise<LumaEventStatus | null> {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: {
      chapterId: true,
      status: true,
      visibility: true,
      startTime: true,
      endTime: true,
      chapter: { select: { slug: true, status: true, accessMode: true } },
      lumaEvent: {
        select: {
          lumaEventId: true,
          url: true,
          syncedAt: true,
          syncError: true,
        },
      },
    },
  });
  if (!event) return null;

  const link = event.lumaEvent;
  const pending = !!link?.lumaEventId.startsWith('pending:');
  const createFailed = pending && !!link?.syncError;
  const [linked, statusErrors, webhookProblems] =
    link && !pending
      ? await Promise.all([
          prisma.lumaGuest.count({ where: { lumaEventId: link.lumaEventId } }),
          prisma.lumaGuest.count({
            where: { lumaEventId: link.lumaEventId, syncError: { not: null } },
          }),
          prisma.lumaWebhookDelivery.count({
            where: {
              lumaEventId: link.lumaEventId,
              OR: [
                { outcome: { in: [...LUMA_GUEST_PROBLEM_OUTCOMES] } },
                { processedAt: null, error: { not: null } },
              ],
            },
          }),
        ])
      : [0, 0, 0];

  const chapterConfig = getLumaChapterConfig(event.chapter.slug, config);

  return {
    configured: !!config,
    chapterEnabled: !!chapterConfig,
    publishable:
      event.status === 'PUBLISHED' &&
      event.visibility === 'PUBLIC' &&
      event.chapter.status === 'ACTIVE' &&
      event.chapter.accessMode === 'PUBLIC',
    ended: (event.endTime ?? event.startTime).getTime() < Date.now(),
    forcePrivate:
      chapterConfig?.forcePrivate ?? config?.defaultForcePrivate ?? true,
    lumaEvent: link
      ? {
          url: link.url,
          syncedAt: link.syncedAt,
          syncError: link.syncError,
          creating: pending && !createFailed,
          createFailed,
        }
      : null,
    guests: { linked, statusErrors },
    webhookProblems,
  };
}
