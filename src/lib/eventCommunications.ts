import {
  matchesEventLocations,
  selectedEventLocationIds,
  validateEventLocationAudience,
  type EventLocationConfig,
} from '@/lib/eventLocations';
import { createHash } from 'crypto';
import type { PrismaClient } from '@prisma/client';
import prisma from '@/lib/prisma';
import { createEmailBatches } from '@/lib/emailQueue';
import { normalizeSmsPhoneNumber } from '@/lib/phoneNumbers';
import { SMS_CONSENT_CONFIGURED, SMS_CONSENT_VERSION } from '@/lib/smsConsent';
import type {
  EventCommunicationAudience,
  EventCommunicationChannel,
} from '@/types/event-workspace';

export const EVENT_COMMUNICATION_AUDIENCES = [
  'ACTIVE_REGISTERED',
  'CHAPTER_MEMBERS',
  'PENDING',
  'APPROVED',
  'WAITLISTED',
  'DECLINED',
  'SELECTED',
] as const;

export const EVENT_COMMUNICATION_STATUS_AUDIENCES = [
  'PENDING',
  'APPROVED',
  'WAITLISTED',
  'DECLINED',
] as const;

export type EventCommunicationMaterialReference = {
  kind: 'EVENT_MATERIAL';
  materialId: string;
};

type ReferencedEventMaterial = {
  id: string;
  visibility: 'PUBLIC' | 'APPROVED_ATTENDEES' | 'ORGANIZERS_ONLY';
  removedAt?: Date | string | null;
};

type AudienceRegistration = {
  id: string;
  status: string;
  cancelledAt?: Date | string | null;
  answersJson?: unknown;
  templateSnapshotJson?: unknown;
  hacker: {
    id: string;
    name: string;
    email?: string | null;
    phoneNumber?: string | null;
    smsConsentAt?: Date | string | null;
    smsConsentVersion?: string | null;
    isGloballyBanned?: boolean;
  };
  membership?: {
    status?: string;
    notificationsAllowed?: boolean;
    emailNotificationsEnabled?: boolean;
    smsNotificationsEnabled?: boolean;
    smsConsentAt?: Date | string | null;
    smsConsentVersion?: string | null;
  } | null;
};

type AudienceChapterMembership = {
  status: string;
  notificationsAllowed: boolean;
  emailNotificationsEnabled: boolean;
  smsNotificationsEnabled: boolean;
  smsConsentAt?: Date | string | null;
  smsConsentVersion?: string | null;
  hacker: AudienceRegistration['hacker'];
};

export type ResolvedCommunicationRecipient = {
  hackerId: string;
  registrationId: string | null;
  contactValue: string;
  displayName: string;
};

export type CommunicationAudienceResolution = {
  recipients: ResolvedCommunicationRecipient[];
  exclusions: {
    cancelled: number;
    missingContact: number;
    preferenceDisabled: number;
    ineligible: number;
  };
};

type CommunicationAudienceDb = Pick<
  PrismaClient,
  'eventRegistration' | 'chapterMembership' | 'userBan'
>;

function isAudienceStatus(
  status: string,
  audienceType: EventCommunicationAudience,
  audienceTypes: EventCommunicationAudience[],
  selected: Set<string>,
  hackerId: string
): boolean {
  if (audienceTypes.length > 0) {
    return audienceTypes.some(type =>
      isAudienceStatus(status, type, [], selected, hackerId)
    );
  }
  if (audienceType === 'SELECTED') return selected.has(hackerId);
  if (audienceType === 'ACTIVE_REGISTERED') {
    return ['PENDING', 'APPROVED', 'WAITLISTED'].includes(status);
  }
  return status === audienceType;
}

function usableEmail(value: string | null | undefined) {
  return !!value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function resolveEventCommunicationAudience({
  registrations,
  audienceType,
  audienceTypes = [],
  selectedHackerIds = [],
  locationIds,
  locationConfig,
  channel,
}: {
  registrations: AudienceRegistration[];
  audienceType: EventCommunicationAudience;
  audienceTypes?: EventCommunicationAudience[];
  selectedHackerIds?: string[];
  locationIds?: string[];
  locationConfig?: EventLocationConfig | null;
  channel: EventCommunicationChannel;
}): CommunicationAudienceResolution {
  if (!EVENT_COMMUNICATION_AUDIENCES.includes(audienceType)) {
    throw new Error('Unsupported communication audience.');
  }

  if (
    locationIds &&
    (!locationConfig ||
      validateEventLocationAudience(
        { locationIds },
        audienceType,
        locationConfig
      ))
  ) {
    throw new Error('Invalid event location selection.');
  }
  const selected = new Set(selectedHackerIds);
  const recipients: ResolvedCommunicationRecipient[] = [];
  const exclusions = {
    cancelled: 0,
    missingContact: 0,
    preferenceDisabled: 0,
    ineligible: 0,
  };

  for (const registration of registrations) {
    if (
      locationIds &&
      !matchesEventLocations(
        registration.answersJson,
        locationConfig!,
        locationIds,
        registration.templateSnapshotJson
      )
    )
      continue;
    if (registration.cancelledAt || registration.status === 'CANCELLED') {
      exclusions.cancelled += 1;
      continue;
    }
    if (
      !isAudienceStatus(
        registration.status,
        audienceType,
        audienceTypes,
        selected,
        registration.hacker.id
      )
    ) {
      continue;
    }
    if (registration.hacker.isGloballyBanned) {
      exclusions.ineligible += 1;
      continue;
    }

    let contactValue: string | null | undefined;
    if (channel === 'EMAIL') {
      const membership = registration.membership;
      if (!membership || membership.status !== 'ACTIVE') {
        exclusions.ineligible += 1;
        continue;
      }
      if (!membership.notificationsAllowed) {
        exclusions.preferenceDisabled += 1;
        continue;
      }
      contactValue = registration.hacker.email;
      if (!usableEmail(contactValue)) {
        exclusions.missingContact += 1;
        continue;
      }
      if (!membership.emailNotificationsEnabled) {
        exclusions.preferenceDisabled += 1;
        continue;
      }
    } else {
      const membership = registration.membership;
      if (!membership || membership.status !== 'ACTIVE') {
        exclusions.ineligible += 1;
        continue;
      }
      if (
        !membership.notificationsAllowed ||
        !membership.smsNotificationsEnabled
      ) {
        exclusions.preferenceDisabled += 1;
        continue;
      }
      contactValue = normalizeSmsPhoneNumber(registration.hacker.phoneNumber);
      if (!contactValue) {
        exclusions.missingContact += 1;
        continue;
      }
      if (
        !SMS_CONSENT_CONFIGURED ||
        !membership.smsConsentAt ||
        membership.smsConsentVersion !== SMS_CONSENT_VERSION
      ) {
        exclusions.ineligible += 1;
        continue;
      }
    }

    recipients.push({
      hackerId: registration.hacker.id,
      registrationId: registration.id,
      contactValue: contactValue!,
      displayName: registration.hacker.name,
    });
  }

  recipients.sort((left, right) => left.hackerId.localeCompare(right.hackerId));
  return { recipients, exclusions };
}

export function resolveChapterMemberCommunicationAudience({
  memberships,
  channel,
}: {
  memberships: AudienceChapterMembership[];
  channel: EventCommunicationChannel;
}): CommunicationAudienceResolution {
  const recipients: ResolvedCommunicationRecipient[] = [];
  const exclusions = {
    cancelled: 0,
    missingContact: 0,
    preferenceDisabled: 0,
    ineligible: 0,
  };

  for (const membership of memberships) {
    if (membership.status !== 'ACTIVE' || membership.hacker.isGloballyBanned) {
      exclusions.ineligible += 1;
      continue;
    }
    if (!membership.notificationsAllowed) {
      exclusions.preferenceDisabled += 1;
      continue;
    }

    let contactValue: string | null | undefined;
    if (channel === 'EMAIL') {
      if (!membership.emailNotificationsEnabled) {
        exclusions.preferenceDisabled += 1;
        continue;
      }
      contactValue = membership.hacker.email;
      if (!usableEmail(contactValue)) {
        exclusions.missingContact += 1;
        continue;
      }
    } else {
      if (!membership.smsNotificationsEnabled) {
        exclusions.preferenceDisabled += 1;
        continue;
      }
      contactValue = normalizeSmsPhoneNumber(membership.hacker.phoneNumber);
      if (!contactValue) {
        exclusions.missingContact += 1;
        continue;
      }
      if (
        !SMS_CONSENT_CONFIGURED ||
        !membership.smsConsentAt ||
        membership.smsConsentVersion !== SMS_CONSENT_VERSION
      ) {
        exclusions.ineligible += 1;
        continue;
      }
    }

    recipients.push({
      hackerId: membership.hacker.id,
      registrationId: null,
      contactValue: contactValue!,
      displayName: membership.hacker.name,
    });
  }

  recipients.sort((left, right) => left.hackerId.localeCompare(right.hackerId));
  return { recipients, exclusions };
}

export async function resolveCurrentEventCommunicationAudience({
  db = prisma,
  eventId,
  chapterId,
  audienceType,
  audienceDefinition,
  locationConfig,
  channel,
}: {
  db?: CommunicationAudienceDb;
  eventId: string;
  chapterId: string;
  audienceType: EventCommunicationAudience;
  audienceDefinition: unknown;
  locationConfig?: EventLocationConfig | null;
  channel: EventCommunicationChannel;
}): Promise<CommunicationAudienceResolution> {
  const locationError = validateEventLocationAudience(
    audienceDefinition,
    audienceType,
    locationConfig ?? null
  );
  if (locationError) throw new Error(locationError);
  const locationIds = selectedEventLocationIds(audienceDefinition);
  if (audienceType === 'CHAPTER_MEMBERS') {
    const memberships = await db.chapterMembership.findMany({
      where: { chapterId, status: 'ACTIVE' },
      select: {
        status: true,
        notificationsAllowed: true,
        emailNotificationsEnabled: true,
        smsNotificationsEnabled: true,
        smsConsentAt: true,
        smsConsentVersion: true,
        hacker: {
          select: {
            id: true,
            name: true,
            email: true,
            phoneNumber: true,
          },
        },
      },
    });
    const hackerIds = memberships.map(membership => membership.hacker.id);
    const activeBans = await db.userBan.findMany({
      where: { hackerId: { in: hackerIds }, revokedAt: null },
      select: { hackerId: true },
    });
    const bannedHackerIds = new Set(activeBans.map(ban => ban.hackerId));
    return resolveChapterMemberCommunicationAudience({
      memberships: memberships.map(membership => ({
        ...membership,
        hacker: {
          ...membership.hacker,
          isGloballyBanned: bannedHackerIds.has(membership.hacker.id),
        },
      })),
      channel,
    });
  }

  const registrations = await db.eventRegistration.findMany({
    where: { eventId },
    select: {
      id: true,
      hackerId: true,
      status: true,
      cancelledAt: true,
      answersJson: true,
      templateSnapshotJson: true,
      hacker: {
        select: {
          id: true,
          name: true,
          email: true,
          phoneNumber: true,
          smsConsentAt: true,
          smsConsentVersion: true,
        },
      },
    },
  });
  const hackerIds = registrations.map(registration => registration.hackerId);
  const [memberships, activeBans] = await Promise.all([
    db.chapterMembership.findMany({
      where: { chapterId, hackerId: { in: hackerIds } },
      select: {
        hackerId: true,
        status: true,
        notificationsAllowed: true,
        emailNotificationsEnabled: true,
        smsNotificationsEnabled: true,
        smsConsentAt: true,
        smsConsentVersion: true,
      },
    }),
    db.userBan.findMany({
      where: { hackerId: { in: hackerIds }, revokedAt: null },
      select: { hackerId: true },
    }),
  ]);
  const membershipByHacker = new Map(
    memberships.map(membership => [membership.hackerId, membership])
  );
  const bannedHackerIds = new Set(activeBans.map(ban => ban.hackerId));
  const definition = audienceDefinition as {
    hackerIds?: unknown;
    statuses?: unknown;
  } | null;
  const selectedHackerIds = Array.isArray(definition?.hackerIds)
    ? definition.hackerIds.filter(
        (value): value is string => typeof value === 'string'
      )
    : [];
  const audienceTypes = Array.isArray(definition?.statuses)
    ? definition.statuses.filter(
        (value): value is 'PENDING' | 'APPROVED' | 'WAITLISTED' | 'DECLINED' =>
          typeof value === 'string' &&
          EVENT_COMMUNICATION_STATUS_AUDIENCES.includes(
            value as (typeof EVENT_COMMUNICATION_STATUS_AUDIENCES)[number]
          )
      )
    : [];

  return resolveEventCommunicationAudience({
    registrations: registrations.map(registration => ({
      ...registration,
      hacker: {
        ...registration.hacker,
        isGloballyBanned: bannedHackerIds.has(registration.hackerId),
      },
      membership: membershipByHacker.get(registration.hackerId) ?? null,
    })),
    audienceType,
    audienceTypes,
    selectedHackerIds,
    locationIds,
    locationConfig,
    channel,
  });
}

export function fingerprintEventCommunicationAudience({
  channel,
  audienceType,
  audienceTypes = [],
  locationIds,
  recipients,
}: {
  channel: EventCommunicationChannel;
  audienceType: EventCommunicationAudience;
  audienceTypes?: EventCommunicationAudience[];
  locationIds?: string[];
  recipients: Array<
    Pick<
      ResolvedCommunicationRecipient,
      'hackerId' | 'registrationId' | 'contactValue'
    >
  >;
}) {
  const canonical = [...recipients]
    .sort((left, right) =>
      `${left.hackerId}\0${left.registrationId}`.localeCompare(
        `${right.hackerId}\0${right.registrationId}`
      )
    )
    .map(recipient => [
      recipient.hackerId,
      recipient.registrationId,
      recipient.contactValue,
    ]);
  const digest = createHash('sha256')
    .update(
      JSON.stringify({
        channel,
        audienceType,
        audienceTypes: [...audienceTypes].sort(),
        ...(locationIds ? { locationIds: [...locationIds].sort() } : {}),
        recipients: canonical,
      })
    )
    .digest('hex');
  return `sha256:${digest}`;
}

export function validateEventCommunicationDraft(input: {
  channel: unknown;
  audienceType: unknown;
  subject?: unknown;
  body: unknown;
  audienceDefinition?: unknown;
}) {
  const errors: Record<string, string> = {};
  if (input.channel !== 'EMAIL' && input.channel !== 'SMS') {
    errors.channel = 'Channel must be EMAIL or SMS.';
  }
  if (
    typeof input.audienceType !== 'string' ||
    !EVENT_COMMUNICATION_AUDIENCES.includes(
      input.audienceType as EventCommunicationAudience
    )
  ) {
    errors.audienceType = 'Audience is not supported.';
  }
  if (
    input.audienceDefinition &&
    typeof input.audienceDefinition === 'object' &&
    'statuses' in input.audienceDefinition
  ) {
    const statuses = (input.audienceDefinition as { statuses?: unknown })
      .statuses;
    if (
      !Array.isArray(statuses) ||
      statuses.length === 0 ||
      statuses.some(
        status =>
          typeof status !== 'string' ||
          !EVENT_COMMUNICATION_STATUS_AUDIENCES.includes(
            status as (typeof EVENT_COMMUNICATION_STATUS_AUDIENCES)[number]
          )
      )
    ) {
      errors.audienceDefinition =
        'Audience statuses must include at least one supported registration status.';
    }
  }
  if (typeof input.body !== 'string' || !input.body.trim()) {
    errors.body = 'Message body is required.';
  }
  if (
    input.channel === 'EMAIL' &&
    (typeof input.subject !== 'string' || !input.subject.trim())
  ) {
    errors.subject = 'Email subject is required.';
  }
  if (
    input.channel === 'SMS' &&
    input.subject !== undefined &&
    input.subject !== null &&
    input.subject !== ''
  ) {
    errors.subject = 'SMS messages do not have a subject.';
  }
  if (
    input.audienceType === 'SELECTED' &&
    (!input.audienceDefinition ||
      typeof input.audienceDefinition !== 'object' ||
      !Array.isArray(
        (input.audienceDefinition as { hackerIds?: unknown }).hackerIds
      ))
  ) {
    errors.audienceDefinition = 'Selected audiences require hackerIds.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateEventCommunicationMaterialReferences({
  references,
  materials,
  audienceType,
}: {
  references: unknown;
  materials: ReferencedEventMaterial[];
  audienceType: EventCommunicationAudience;
}): {
  valid: boolean;
  references: EventCommunicationMaterialReference[];
  errors: Record<string, string>;
} {
  const errors: Record<string, string> = {};
  if (!Array.isArray(references)) {
    return {
      valid: false,
      references: [],
      errors: { references: 'Material references must be an array.' },
    };
  }

  const materialsById = new Map(
    materials.map(material => [material.id, material])
  );
  const parsed: EventCommunicationMaterialReference[] = [];
  references.forEach((reference, index) => {
    const key = `references.${index}`;
    if (
      !reference ||
      typeof reference !== 'object' ||
      Array.isArray(reference) ||
      (reference as { kind?: unknown }).kind !== 'EVENT_MATERIAL' ||
      typeof (reference as { materialId?: unknown }).materialId !== 'string' ||
      !(reference as { materialId: string }).materialId.trim() ||
      Object.keys(reference).some(
        field => !['kind', 'materialId'].includes(field)
      )
    ) {
      errors[key] =
        'Material references require only kind EVENT_MATERIAL and materialId.';
      return;
    }

    const materialId = (reference as { materialId: string }).materialId.trim();
    const material = materialsById.get(materialId);
    if (!material || material.removedAt) {
      errors[key] = 'Referenced material is unavailable.';
      return;
    }
    if (material.visibility === 'ORGANIZERS_ONLY') {
      errors[key] = 'Organizer-only materials cannot be message attachments.';
      return;
    }
    if (
      material.visibility === 'APPROVED_ATTENDEES' &&
      audienceType !== 'APPROVED'
    ) {
      errors[key] =
        'Approved-attendee materials require an approved-only audience.';
      return;
    }
    parsed.push({ kind: 'EVENT_MATERIAL', materialId });
  });

  return {
    valid: Object.keys(errors).length === 0,
    references: parsed,
    errors,
  };
}

export function getEventCommunicationProviderAvailability(
  env: Record<string, string | undefined> = process.env
) {
  const email = !!env.AWS_REGION && !!env.AWS_SES_FROM_EMAIL;
  const smsProvider =
    !!env.TWILIO_ACCOUNT_SID &&
    !!env.TWILIO_AUTH_TOKEN &&
    !!env.TWILIO_MESSAGING_SERVICE_SID;
  return {
    email: {
      available: email,
      reason: email ? null : 'AWS SES is not configured.',
    },
    sms: {
      available: smsProvider,
      reason: smsProvider ? null : 'Twilio is not configured.',
    },
  };
}

export function aggregateCommunicationFinalState(
  outcomes: Array<{ status: 'SENT' | 'FAILED' }>
): {
  status: 'SENT' | 'FAILED' | 'PARTIAL';
  recipientCount: number;
  sentCount: number;
  failedCount: number;
} {
  const sentCount = outcomes.filter(
    outcome => outcome.status === 'SENT'
  ).length;
  const failedCount = outcomes.length - sentCount;
  const status =
    failedCount === 0 ? 'SENT' : sentCount === 0 ? 'FAILED' : 'PARTIAL';
  return { status, recipientCount: outcomes.length, sentCount, failedCount };
}

type CommunicationEmailContent = {
  subject: string;
  body: string;
  html?: string;
};

export type SnapshotCommunicationRecipient = {
  id: string;
  contactValue: string;
  registrationId: string | null;
  displayName: string;
};

export async function snapshotEventCommunicationAudience({
  db = prisma,
  communicationId,
  senderId,
  audience,
  previewFingerprint,
  emailContent,
}: {
  db?: Pick<PrismaClient, '$transaction'>;
  communicationId: string;
  senderId?: string | null;
  audience: CommunicationAudienceResolution;
  previewFingerprint: string;
  // Pass a function to personalize each recipient's email.
  emailContent?:
    | CommunicationEmailContent
    | ((
        recipient: SnapshotCommunicationRecipient
      ) => CommunicationEmailContent);
}) {
  return db.$transaction(async tx => {
    const transitioned = await tx.eventCommunication.updateMany({
      where: { id: communicationId, status: 'DRAFT' },
      data: {
        status: 'SENDING',
        sentById: senderId ?? null,
        previewFingerprint,
        recipientCount: audience.recipients.length,
        sentCount: 0,
        failedCount: 0,
      },
    });
    if (transitioned.count !== 1) {
      throw new Error('Communication is no longer an editable draft.');
    }
    if (audience.recipients.length > 0) {
      await tx.eventCommunicationRecipient.createMany({
        data: audience.recipients.map(recipient => ({
          communicationId,
          ...recipient,
          status: 'PENDING',
        })),
      });
    }
    const snapshot = await tx.eventCommunication.findUnique({
      where: { id: communicationId },
      // Delivery needs every snapshotted recipient, but not their relations or
      // provider/audit metadata. Keep the relation projection narrow.
      select: {
        id: true,
        recipients: {
          select: {
            id: true,
            hackerId: true,
            contactValue: true,
            registrationId: true,
            displayName: true,
          },
          orderBy: { hackerId: 'asc' },
        },
      },
    });
    if (emailContent && snapshot) {
      await createEmailBatches(
        tx,
        snapshot.recipients.map(recipient => ({
          ...(typeof emailContent === 'function'
            ? emailContent(recipient)
            : emailContent),
          to: recipient.contactValue,
          eventRecipientId: recipient.id,
          hackerId: recipient.hackerId,
        })),
        { eventCommunicationId: communicationId }
      );
      if (!snapshot.recipients.length)
        await tx.eventCommunication.update({
          where: { id: communicationId },
          data: { status: 'SENT', sentAt: new Date() },
        });
    }
    return snapshot;
  });
}

export async function finalizeEventCommunication({
  db = prisma,
  communicationId,
  outcomes,
}: {
  db?: Pick<PrismaClient, '$transaction'>;
  communicationId: string;
  outcomes: Array<{
    recipientId: string;
    status: 'SENT' | 'FAILED';
    providerMessageId?: string | null;
    errorCode?: string | null;
    errorMessage?: string | null;
    attemptedAt?: Date;
    deliveredAt?: Date | null;
  }>;
}) {
  const aggregate = aggregateCommunicationFinalState(outcomes);
  return db.$transaction(async tx => {
    for (const outcome of outcomes) {
      await tx.eventCommunicationRecipient.update({
        where: { id: outcome.recipientId },
        data: {
          status: outcome.status,
          providerMessageId: outcome.providerMessageId ?? null,
          errorCode: outcome.errorCode ?? null,
          errorMessage: outcome.errorMessage ?? null,
          attemptedAt: outcome.attemptedAt ?? new Date(),
          deliveredAt: outcome.deliveredAt ?? null,
        },
      });
    }
    return tx.eventCommunication.update({
      where: { id: communicationId, status: 'SENDING' },
      data: { ...aggregate, sentAt: new Date() },
    });
  });
}
