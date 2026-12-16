import { createHash, randomUUID } from 'crypto';
import { after } from 'next/server';
import type { Prisma } from '@prisma/client';
import sharp from 'sharp';
import prisma from '@/lib/prisma';
import { publicUrl } from '@/lib/siteUrl';
import { fetchMergedApplicationTemplate } from '@/lib/applicationTemplateQueries';
import { DEFAULT_EVENT_MESSAGES } from '@/lib/eventMessageDefaults';
import {
  createLumaClient,
  getLumaChapterConfig,
  getLumaConfig,
  type LumaClient,
  type LumaConfig,
  type LumaEventFields,
} from '@/lib/lumaClient';
import { toLumaRegistrationQuestions } from '@/lib/lumaQuestions';
import type { TemplateFieldDefinition } from '@/types/event-management';

/** A claim older than this is from a sync that crashed before it finished. */
const PENDING_CLAIM_TIMEOUT_MS = 2 * 60 * 1000;
const PENDING_LUMA_EVENT_PREFIX = 'pending:';
const MAX_SYNC_ERROR_LENGTH = 1000;
const MAX_COVER_IMAGE_BYTES = 10 * 1024 * 1024;

export const lumaSyncEventSelect = {
  id: true,
  title: true,
  description: true,
  startTime: true,
  endTime: true,
  timezone: true,
  slug: true,
  status: true,
  visibility: true,
  location: true,
  publicLocation: true,
  address: true,
  virtualUrl: true,
  meetingUrl: true,
  applicationsOpen: true,
  applicationMode: true,
  applicationRequired: true,
  confirmationMessage: true,
  declineMessage: true,
  chapterId: true,
  chapter: { select: { slug: true, status: true, accessMode: true } },
  image: { select: { url: true, mimeType: true } },
  lumaEvent: {
    select: {
      id: true,
      lumaEventId: true,
      payloadHash: true,
      requireApproval: true,
      coverSourceUrl: true,
      coverUrl: true,
      syncError: true,
      updatedAt: true,
    },
  },
} as const satisfies Prisma.EventSelect;

export type LumaSyncEvent = Prisma.EventGetPayload<{
  select: typeof lumaSyncEventSelect;
}>;

export type LumaEventSyncResult =
  | { status: 'skipped'; reason: string }
  | { status: 'created' | 'updated' | 'unchanged'; lumaEventId: string }
  | { status: 'failed'; error: string };

/**
 * Luma takes registrations only for events that anyone can register for on
 * Sundai: published, public events in active, public chapters.
 */
export function isLumaPublishable(
  event: Pick<LumaSyncEvent, 'status' | 'visibility' | 'chapter'>
): boolean {
  return (
    event.status === 'PUBLISHED' &&
    event.visibility === 'PUBLIC' &&
    event.chapter.status === 'ACTIVE' &&
    event.chapter.accessMode === 'PUBLIC'
  );
}

export function sundaiEventUrl(
  event: Pick<LumaSyncEvent, 'slug' | 'chapter'>
): string {
  return publicUrl(`/events/${event.chapter.slug}/${event.slug}`);
}

export function eventRequiresApplication(
  event: Pick<LumaSyncEvent, 'applicationMode' | 'applicationRequired'>
): boolean {
  return (
    event.applicationMode !== 'OPEN_RSVP' || event.applicationRequired !== false
  );
}

/** Luma only shows images hosted on its own CDN, so other images are removed. */
function stripForeignMarkdownImages(markdown: string): string {
  return markdown.replace(
    /!\[[^\]]*\]\((?!https:\/\/images\.lumacdn\.com\/)[^)]*\)/g,
    ''
  );
}

/**
 * Builds the Luma event fields from a Sundai event. Approved-only details are
 * never sent. A private address is shown only to approved Luma guests.
 */
export function buildLumaEventFields(
  event: LumaSyncEvent,
  options: {
    questions: readonly TemplateFieldDefinition[];
    coverUrl?: string | null;
    forcePrivate?: boolean;
  }
): LumaEventFields {
  const eventUrl = sundaiEventUrl(event);
  const publishable = isLumaPublishable(event);
  const forcePrivate = options.forcePrivate ?? true;
  const description = stripForeignMarkdownImages(
    event.description ?? ''
  ).trim();
  const physicalLocation =
    event.address?.trim() ||
    event.publicLocation?.trim() ||
    event.location?.trim() ||
    null;
  const onlineUrl =
    event.virtualUrl?.trim() || event.meetingUrl?.trim() || null;
  const addressIsPrivate =
    !!event.address?.trim() &&
    event.address.trim() !== (event.publicLocation ?? '').trim();

  const fields: LumaEventFields = {
    name: event.title,
    start_at: event.startTime.toISOString(),
    ...(event.endTime && { end_at: event.endTime.toISOString() }),
    timezone: event.timezone,
    description_md: [
      description,
      `Registrations are reviewed on Sundai. After you register, sign in at [${eventUrl}](${eventUrl}) with the same email address to see your status and complete your profile.`,
    ]
      .filter(Boolean)
      .join('\n\n'),
    visibility: publishable && !forcePrivate ? 'public' : 'private',
    registration_open: publishable && event.applicationsOpen,
    // Sundai manages capacity and the waitlist, so Luma gets no capacity limit.
    show_guest_list: false,
    name_requirement: 'full-name',
    phone_number_requirement: eventRequiresApplication(event)
      ? 'required'
      : 'optional',
    confirmation_email_md:
      event.confirmationMessage?.trim() || DEFAULT_EVENT_MESSAGES.confirmation,
    declined_email_md:
      event.declineMessage?.trim() || DEFAULT_EVENT_MESSAGES.decline,
    pending_approval_email_md: `Thanks for registering. The organizers review every registration on Sundai and will email you when they decide.\n\nSign in at [${eventUrl}](${eventUrl}) with this email address to see your status and complete your profile.`,
    ...(eventRequiresApplication(event) && {
      registration_questions: toLumaRegistrationQuestions(options.questions),
    }),
    ...(options.coverUrl && { cover_url: options.coverUrl }),
  };

  if (physicalLocation) {
    fields.geo_address_json = { type: 'manual', address: physicalLocation };
    fields.location_visibility = addressIsPrivate ? 'guests-only' : 'public';
  } else if (onlineUrl) {
    fields.meeting_url = onlineUrl;
    fields.location_visibility = 'guests-only';
  }

  return fields;
}

function payloadHash(fields: LumaEventFields, requireApproval: boolean) {
  return createHash('sha256')
    .update(JSON.stringify({ fields, requireApproval }))
    .digest('hex');
}

function errorMessage(error: unknown): string {
  const message =
    error instanceof Error ? error.message : String(error ?? 'Unknown error');
  return message.slice(0, MAX_SYNC_ERROR_LENGTH);
}

function isPendingClaim(lumaEventId: string) {
  return lumaEventId.startsWith(PENDING_LUMA_EVENT_PREFIX);
}

/** Converts an image Luma does not accept (WebP, GIF) to PNG. */
async function convertImageToPng(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const png = await sharp(Buffer.from(bytes)).png().toBuffer();
  return png.buffer.slice(
    png.byteOffset,
    png.byteOffset + png.byteLength
  ) as ArrayBuffer;
}

/**
 * Copies the event image to Luma's CDN when it changed. Luma accepts JPEG and
 * PNG only, so other formats are converted to PNG first. Image problems never
 * block the rest of the sync.
 */
async function resolveCoverUrl(
  event: LumaSyncEvent,
  client: LumaClient,
  fetchImpl: typeof fetch,
  convertImage: (bytes: ArrayBuffer) => Promise<ArrayBuffer>
): Promise<{
  coverSourceUrl: string | null;
  coverUrl: string | null;
  warning?: string;
}> {
  const sourceUrl = event.image?.url ?? null;
  const previous = event.lumaEvent;
  if (!sourceUrl) return { coverSourceUrl: null, coverUrl: null };
  if (previous?.coverSourceUrl === sourceUrl && previous.coverUrl) {
    return { coverSourceUrl: sourceUrl, coverUrl: previous.coverUrl };
  }
  const needsConversion =
    !!event.image?.mimeType &&
    !/^image\/(png|jpe?g)$/.test(event.image.mimeType);
  const contentType =
    needsConversion || event.image?.mimeType === 'image/png'
      ? 'image/png'
      : 'image/jpeg';
  try {
    const response = await fetchImpl(sourceUrl, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok)
      throw new Error(`Image download failed with ${response.status}`);
    const downloaded = await response.arrayBuffer();
    const bytes = needsConversion
      ? await convertImage(downloaded)
      : downloaded;
    if (bytes.byteLength > MAX_COVER_IMAGE_BYTES) {
      throw new Error('Image is larger than 10 MB');
    }
    const coverUrl = await client.uploadImage({ bytes, contentType });
    return { coverSourceUrl: sourceUrl, coverUrl };
  } catch (error) {
    return {
      coverSourceUrl: null,
      coverUrl: null,
      warning: `The event image was not copied to Luma: ${errorMessage(error)}`,
    };
  }
}

async function syncTicketApproval(
  client: LumaClient,
  lumaEventId: string,
  requireApproval: boolean
) {
  const ticketTypes = await client.listTicketTypes(lumaEventId);
  await Promise.all(
    ticketTypes
      .filter(ticket => ticket.require_approval !== requireApproval)
      .map(ticket =>
        client.updateTicketType(ticket.id, {
          require_approval: requireApproval,
        })
      )
  );
}

/**
 * Claims the right to create the Luma event, so two syncs of the same event
 * never create two Luma events. Returns the claim row ID, or null when another
 * sync holds a recent claim.
 */
async function claimLumaEventCreation(
  event: LumaSyncEvent
): Promise<string | null> {
  const existing = event.lumaEvent;
  if (existing) {
    // A claim with an error is from a failed creation and can be retried now.
    const stale =
      !!existing.syncError ||
      Date.now() - existing.updatedAt.getTime() > PENDING_CLAIM_TIMEOUT_MS;
    if (!stale) return null;
    const removed = await prisma.lumaEvent.deleteMany({
      where: { id: existing.id, lumaEventId: existing.lumaEventId },
    });
    if (removed.count === 0) return null;
  }
  try {
    const claim = await prisma.lumaEvent.create({
      data: {
        eventId: event.id,
        lumaEventId: `${PENDING_LUMA_EVENT_PREFIX}${randomUUID()}`,
      },
      select: { id: true },
    });
    return claim.id;
  } catch (error) {
    if ((error as { code?: string })?.code === 'P2002') return null;
    throw error;
  }
}

export type LumaSyncDependencies = {
  config?: LumaConfig | null;
  client?: LumaClient;
  fetchImpl?: typeof fetch;
  convertImage?: (bytes: ArrayBuffer) => Promise<ArrayBuffer>;
};

/**
 * Creates or updates the Luma event for a Sundai event. A Luma event is
 * created the first time the event can take public registrations. Later, when
 * the event stops taking them (draft, paused, archived, or not public), Luma
 * registration closes and the Luma event becomes private. Luma events are
 * never cancelled automatically, because Luma cancellation emails every guest
 * and cannot be undone.
 *
 * Failures are saved on the LumaEvent row and returned, never thrown.
 */
export async function syncEventToLuma(
  eventId: string,
  dependencies: LumaSyncDependencies = {}
): Promise<LumaEventSyncResult> {
  const config =
    dependencies.config === undefined ? getLumaConfig() : dependencies.config;
  if (!config) return { status: 'skipped', reason: 'LUMA_NOT_CONFIGURED' };

  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: lumaSyncEventSelect,
  });
  if (!event) return { status: 'skipped', reason: 'EVENT_NOT_FOUND' };
  const chapterConfig = getLumaChapterConfig(event.chapter.slug, config);
  if (!chapterConfig) {
    return { status: 'skipped', reason: 'CHAPTER_NOT_ENABLED' };
  }
  const link =
    event.lumaEvent && !isPendingClaim(event.lumaEvent.lumaEventId)
      ? event.lumaEvent
      : null;
  if (!link && !isLumaPublishable(event)) {
    return { status: 'skipped', reason: 'EVENT_NOT_PUBLIC' };
  }

  const client = dependencies.client ?? createLumaClient(chapterConfig);
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  let claimId: string | null = null;

  try {
    const requireApproval = event.applicationMode !== 'OPEN_RSVP';
    const questions = eventRequiresApplication(event)
      ? (await fetchMergedApplicationTemplate({ eventId: event.id })).fields
      : [];
    const cover = await resolveCoverUrl(
      event,
      client,
      fetchImpl,
      dependencies.convertImage ?? convertImageToPng
    );
    const fields = buildLumaEventFields(event, {
      questions,
      coverUrl: cover.coverUrl,
      forcePrivate: chapterConfig.forcePrivate,
    });
    const hash = payloadHash(fields, requireApproval);

    if (link) {
      if (link.payloadHash === hash) {
        // An image that could not be copied leaves the Luma fields unchanged,
        // so the warning is saved here for organizers to see.
        if (cover.warning && cover.warning !== link.syncError) {
          await prisma.lumaEvent.update({
            where: { id: link.id },
            data: { syncError: cover.warning },
          });
        }
        return { status: 'unchanged', lumaEventId: link.lumaEventId };
      }
      // Luma emails guests about name, time, and location changes.
      await client.updateEvent(link.lumaEventId, fields, {
        suppressEmail: false,
      });
      if (link.requireApproval !== requireApproval) {
        await syncTicketApproval(client, link.lumaEventId, requireApproval);
      }
      await prisma.lumaEvent.update({
        where: { id: link.id },
        data: {
          payloadHash: hash,
          requireApproval,
          coverSourceUrl: cover.coverSourceUrl,
          coverUrl: cover.coverUrl,
          syncedAt: new Date(),
          syncError: cover.warning ?? null,
        },
      });
      return { status: 'updated', lumaEventId: link.lumaEventId };
    }

    claimId = await claimLumaEventCreation(event);
    if (!claimId) {
      return { status: 'skipped', reason: 'SYNC_ALREADY_RUNNING' };
    }
    const created = await client.createEvent(fields, [
      { name: 'Standard', type: 'free', require_approval: requireApproval },
    ]);
    let url: string | null = null;
    try {
      url = (await client.getEvent(created.id)).url ?? null;
    } catch (error) {
      console.error('[LUMA_EVENT_GET]', errorMessage(error));
    }
    await prisma.lumaEvent.update({
      where: { id: claimId },
      data: {
        lumaEventId: created.id,
        url,
        payloadHash: hash,
        requireApproval,
        coverSourceUrl: cover.coverSourceUrl,
        coverUrl: cover.coverUrl,
        syncedAt: new Date(),
        syncError: cover.warning ?? null,
      },
    });
    claimId = null;
    return { status: 'created', lumaEventId: created.id };
  } catch (error) {
    const message = errorMessage(error);
    console.error('[LUMA_EVENT_SYNC]', { eventId, error: message });
    // A failed creation keeps its claim row with the error, so organizers see
    // why the event is not on Luma. The next sync replaces the row and retries.
    const rowId = claimId ?? link?.id;
    if (rowId) {
      await prisma.lumaEvent
        .update({ where: { id: rowId }, data: { syncError: message } })
        .catch(() => undefined);
    }
    return { status: 'failed', error: message };
  }
}

/**
 * Runs Luma work after the response is sent, so a slow or unavailable Luma
 * never delays or fails a Sundai request. Outside a request (scripts and
 * tests) the task starts immediately instead.
 */
export function runLumaTaskAfterResponse(
  name: string,
  task: () => Promise<unknown>
): void {
  if (!getLumaConfig()) return;
  const run = () =>
    task().catch(error => console.error(`[LUMA_${name}]`, errorMessage(error)));
  try {
    after(run);
  } catch {
    void run();
  }
}

export function scheduleLumaEventSync(eventId: string): void {
  runLumaTaskAfterResponse('EVENT_SYNC', () => syncEventToLuma(eventId));
}

/**
 * Closes registration on the Luma event and makes it private before its
 * Sundai event is deleted. The Luma event is not cancelled, because Luma
 * cancellation emails every guest and cannot be undone. Failures are logged
 * and never block the deletion.
 */
export async function closeLumaEventBeforeDelete(
  eventId: string,
  dependencies: LumaSyncDependencies = {}
): Promise<void> {
  const config =
    dependencies.config === undefined ? getLumaConfig() : dependencies.config;
  if (!config) return;
  const link = await prisma.lumaEvent.findUnique({
    where: { eventId },
    select: {
      lumaEventId: true,
      event: { select: { chapter: { select: { slug: true } } } },
    },
  });
  if (!link || isPendingClaim(link.lumaEventId)) return;
  const chapterConfig = getLumaChapterConfig(link.event.chapter.slug, config);
  if (!chapterConfig) return;
  try {
    await (
      dependencies.client ?? createLumaClient(chapterConfig)
    ).updateEvent(
      link.lumaEventId,
      { registration_open: false, visibility: 'private' },
      { suppressEmail: true }
    );
  } catch (error) {
    console.error('[LUMA_EVENT_CLOSE]', {
      eventId,
      error: errorMessage(error),
    });
  }
}
