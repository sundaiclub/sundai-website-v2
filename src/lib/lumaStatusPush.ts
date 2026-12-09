import prisma from '@/lib/prisma';
import {
  createLumaClient,
  getLumaChapterConfig,
  getLumaConfig,
  type LumaClient,
  type LumaConfig,
  type LumaSettableApprovalStatus,
} from '@/lib/lumaClient';
import { runLumaTaskAfterResponse } from '@/lib/lumaEventSync';
import type { RegistrationStatus } from '@/types/event-management';

/** Luma's limit for the personal note in a status email. */
const LUMA_MESSAGE_MAX_LENGTH = 200;

/**
 * The Luma status that matches a Sundai registration status. Luma has no
 * cancelled or blocked status, so both become "declined" (Not Going).
 */
export function lumaStatusForRegistration(
  status: RegistrationStatus
): LumaSettableApprovalStatus {
  switch (status) {
    case 'APPROVED':
      return 'approved';
    case 'WAITLISTED':
      return 'waitlist';
    case 'PENDING':
      return 'pending_approval';
    default:
      return 'declined';
  }
}

function truncateMessage(message: string | null | undefined): string | null {
  const trimmed = message?.trim();
  if (!trimmed) return null;
  return trimmed.length > LUMA_MESSAGE_MAX_LENGTH
    ? `${trimmed.slice(0, LUMA_MESSAGE_MAX_LENGTH - 1)}…`
    : trimmed;
}

/**
 * The note for Luma's status email. Luma's approval and decline emails already
 * contain the event's default messages, so only a custom message is added.
 * Luma has no waitlist template, so the waitlist message is always added.
 */
function decisionMessage(registration: {
  status: RegistrationStatus;
  publicSafeMessage: string | null;
  event: {
    confirmationMessage: string | null;
    waitlistMessage: string | null;
    declineMessage: string | null;
  };
}): string | null {
  const custom = registration.publicSafeMessage;
  switch (registration.status) {
    case 'WAITLISTED':
      return truncateMessage(custom ?? registration.event.waitlistMessage);
    case 'APPROVED':
      return custom !== registration.event.confirmationMessage
        ? truncateMessage(custom)
        : null;
    case 'DECLINED':
      return custom !== registration.event.declineMessage
        ? truncateMessage(custom)
        : null;
    default:
      return null;
  }
}

export type LumaStatusPushResult =
  | 'SKIPPED'
  | 'NOT_LINKED'
  | 'UNCHANGED'
  | 'PUSHED'
  | 'FAILED';

/**
 * Sets the Luma guest's status to match the Sundai registration. Only
 * registrations that came from Luma have a Luma guest. Failures are saved on
 * the LumaGuest row; the next reconciliation retries them.
 *
 * `sendEmail` asks Luma to email the guest about the change. Luma never emails
 * about cancelled or blocked registrations.
 */
export async function pushRegistrationStatusToLuma(
  registrationId: string,
  options: { sendEmail: boolean },
  dependencies: { config?: LumaConfig | null; client?: LumaClient } = {}
): Promise<LumaStatusPushResult> {
  const config =
    dependencies.config === undefined ? getLumaConfig() : dependencies.config;
  if (!config) return 'SKIPPED';

  const lumaGuest = await prisma.lumaGuest.findUnique({
    where: { registrationId },
    select: {
      id: true,
      lumaEventId: true,
      lumaGuestId: true,
      approvalStatus: true,
      registration: {
        select: {
          status: true,
          publicSafeMessage: true,
          event: {
            select: {
              confirmationMessage: true,
              waitlistMessage: true,
              declineMessage: true,
              chapter: { select: { slug: true } },
            },
          },
        },
      },
    },
  });
  if (!lumaGuest) return 'NOT_LINKED';

  const chapterConfig = getLumaChapterConfig(
    lumaGuest.registration.event.chapter.slug,
    config
  );
  if (!chapterConfig) return 'SKIPPED';

  const status = lumaStatusForRegistration(lumaGuest.registration.status);
  if (status === lumaGuest.approvalStatus) return 'UNCHANGED';

  const silent =
    lumaGuest.registration.status === 'CANCELLED' ||
    lumaGuest.registration.status === 'BLOCKED';
  const sendEmail = options.sendEmail && !silent;
  try {
    await (
      dependencies.client ?? createLumaClient(chapterConfig)
    ).updateGuestStatus({
      lumaEventId: lumaGuest.lumaEventId,
      lumaGuestId: lumaGuest.lumaGuestId,
      status,
      sendEmail,
      message: sendEmail ? decisionMessage(lumaGuest.registration) : null,
    });
    await prisma.lumaGuest.update({
      where: { id: lumaGuest.id },
      data: { approvalStatus: status, syncedAt: new Date(), syncError: null },
    });
    return 'PUSHED';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[LUMA_STATUS_PUSH]', { registrationId, error: message });
    await prisma.lumaGuest
      .update({
        where: { id: lumaGuest.id },
        data: { syncError: message.slice(0, 1000) },
      })
      .catch(() => undefined);
    return 'FAILED';
  }
}

export function scheduleLumaStatusPush(
  registrationId: string,
  options: { sendEmail: boolean }
): void {
  runLumaTaskAfterResponse('STATUS_PUSH', () =>
    pushRegistrationStatusToLuma(registrationId, options)
  );
}
