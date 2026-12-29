import { randomUUID } from 'crypto';
import type { EventCommunicationChannel } from '@prisma/client';
import prisma from '@/lib/prisma';
import { sanitizeApprovedDetailsJson } from '@/lib/approvedEventDetails';
import { emailPreferencesUrl } from '@/lib/emailPreferences';
import { publishEmailBatches } from '@/lib/emailQueue';
import { checkInQrImageUrl, eventTicketUrl } from '@/lib/eventCheckIn';
import {
  fingerprintEventCommunicationAudience,
  finalizeEventCommunication,
  resolveCurrentEventCommunicationAudience,
  snapshotEventCommunicationAudience,
  type CommunicationAudienceResolution,
} from '@/lib/eventCommunications';
import { formatEventSchedule } from '@/lib/eventDateTime';
import {
  deliverEventSmsRecipients,
  getEventDeliveryAvailability,
} from '@/lib/eventDelivery';
import { shortenSmsLinks } from '@/lib/messageLinks';
import { PUBLIC_APP_URL } from '@/lib/siteUrl';

export const LOCATION_REMINDER_LEAD_MS = 2 * 60 * 60 * 1000;
export const LOCATION_REMINDER_PURPOSE = 'LOCATION_REMINDER';

const LOCATION_REMINDER_AUDIENCE_DEFINITION = {
  statuses: ['APPROVED'],
  purpose: LOCATION_REMINDER_PURPOSE,
};

export type LocationReminderEvent = {
  id: string;
  title: string;
  slug: string;
  chapterId: string;
  createdById: string;
  status: string;
  startTime: Date;
  endTime: Date | null;
  timezone: string;
  venueName: string | null;
  publicLocation: string | null;
  location: string | null;
  address: string | null;
  virtualUrl: string | null;
  meetingUrl: string | null;
  approvedDetailsJson: unknown;
  trackAttendance: boolean;
  sendLocationReminder: boolean;
  locationReminderSentAt: Date | null;
  chapter: {
    name: string;
    slug: string;
  };
};

export type EventLocationDetails = {
  address: string | null;
  venueName: string | null;
  publicLocation: string | null;
  virtualUrl: string | null;
  approvedDetails: Array<[string, string]>;
};

export type LocationReminderContent = {
  subject: string;
  text: string;
  html: string;
  sms: string;
};

export type LocationReminderResult =
  | {
      status: 'skipped';
      reason:
        | 'DELIVERY_NOT_CONFIGURED'
        | 'NOT_FOUND'
        | 'NOT_ELIGIBLE'
        | 'NO_LOCATION'
        | 'NO_APPROVED_ATTENDEES'
        | 'NO_ELIGIBLE_RECIPIENTS'
        | 'ALREADY_CLAIMED';
    }
  | {
      status: 'processed';
      sendGroupId: string;
      emailRecipients: number;
      smsRecipients: number;
    };

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function normalizeAppUrl(value: string): string {
  return value.replace(/\/+$/, '');
}

function normalizeKey(key: string): string {
  return key.replace(/[^a-z0-9]/gi, '').toLowerCase();
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function humanizeKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, character => character.toUpperCase());
}

/**
 * Collects sanitized location and arrival details for an approved attendee.
 * Retired approved-only keys (door code, toolkit URL) are stripped first.
 */
export function extractEventLocationDetails(
  event: Pick<
    LocationReminderEvent,
    | 'approvedDetailsJson'
    | 'address'
    | 'venueName'
    | 'publicLocation'
    | 'location'
    | 'virtualUrl'
    | 'meetingUrl'
  >
): EventLocationDetails {
  const sanitized = sanitizeApprovedDetailsJson(event.approvedDetailsJson);
  let approvedAddress: string | null = null;
  const approvedDetails: Array<[string, string]> = [];

  if (sanitized && typeof sanitized === 'object' && !Array.isArray(sanitized)) {
    for (const [key, rawValue] of Object.entries(sanitized)) {
      if (typeof rawValue !== 'string' || !rawValue.trim()) continue;
      const trimmed = rawValue.trim();
      const normalized = normalizeKey(key);
      if (normalized === 'address') {
        approvedAddress = trimmed;
        continue;
      }
      approvedDetails.push([
        normalized === 'details' ? 'Arrival details' : humanizeKey(key),
        trimmed,
      ]);
    }
  }

  const address = approvedAddress || event.address?.trim() || null;
  const venueNameRaw = event.venueName?.trim() || null;
  const venueName =
    venueNameRaw && normalizeText(venueNameRaw) !== normalizeText(address)
      ? venueNameRaw
      : null;

  const publicLocationRaw =
    event.publicLocation?.trim() || event.location?.trim() || null;
  const publicLocation =
    publicLocationRaw &&
    normalizeText(publicLocationRaw) !== normalizeText(address) &&
    normalizeText(publicLocationRaw) !== normalizeText(venueName)
      ? publicLocationRaw
      : null;

  const virtualUrl =
    event.virtualUrl?.trim() || event.meetingUrl?.trim() || null;

  return {
    address,
    venueName,
    publicLocation,
    virtualUrl,
    approvedDetails,
  };
}

export function hasEventLocationInfo(details: EventLocationDetails): boolean {
  return Boolean(
    details.address ||
      details.venueName ||
      details.publicLocation ||
      details.virtualUrl ||
      details.approvedDetails.length > 0
  );
}

function locationDetailRows(
  details: EventLocationDetails
): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  if (details.venueName) rows.push(['Venue', details.venueName]);
  if (details.address) rows.push(['Address', details.address]);
  if (details.publicLocation) {
    rows.push([
      details.address || details.venueName ? 'Area' : 'Location',
      details.publicLocation,
    ]);
  }
  if (details.virtualUrl) rows.push(['Meeting link', details.virtualUrl]);
  rows.push(...details.approvedDetails);
  return rows;
}

export function buildLocationReminderContent(
  input: {
    applicantName: string;
    checkInToken?: string | null;
    event: Pick<
      LocationReminderEvent,
      | 'title'
      | 'slug'
      | 'startTime'
      | 'endTime'
      | 'timezone'
      | 'venueName'
      | 'publicLocation'
      | 'location'
      | 'address'
      | 'virtualUrl'
      | 'meetingUrl'
      | 'approvedDetailsJson'
      | 'trackAttendance'
      | 'chapter'
    >;
  },
  appUrl = PUBLIC_APP_URL
): LocationReminderContent {
  const baseUrl = normalizeAppUrl(appUrl);
  const eventUrl = `${baseUrl}/events/${encodeURIComponent(
    input.event.chapter.slug
  )}/${encodeURIComponent(input.event.slug)}`;
  const preferencesUrl = emailPreferencesUrl();
  const brandImageUrl = `${baseUrl}/images/sundai-social-card.png`;
  const schedule = formatEventSchedule(
    input.event.startTime,
    input.event.endTime,
    input.event.timezone,
    'full'
  );
  const details = extractEventLocationDetails(input.event);
  const rows = locationDetailRows(details);
  const ticketUrl = input.event.trackAttendance
    ? eventTicketUrl(input.event, baseUrl)
    : null;
  const checkIn =
    ticketUrl && input.checkInToken
      ? {
          qrImageUrl: checkInQrImageUrl(input.checkInToken, baseUrl),
          ticketUrl,
        }
      : null;

  const subject = `Location reminder: ${input.event.title}`;
  const introSentence = `“${input.event.title}” starts soon (${schedule}).`;
  const greeting = input.applicantName.trim()
    ? `Hi ${input.applicantName.trim()},`
    : 'Hi there,';
  const leadCopy = 'Here is the event location and arrival info for today:';
  const detailLines = rows.map(([label, value]) => `${label}: ${value}`);
  const detailText =
    detailLines.length > 0 ? `\n\n${detailLines.join('\n\n')}` : '';
  const checkInText = ticketUrl
    ? `\n\nShow your check-in QR code when you arrive: ${ticketUrl}`
    : '';
  const text = `${greeting}\n\n${introSentence}\n\n${leadCopy}${detailText}${checkInText}\n\nView event: ${eventUrl}\n\nManage notification preferences or unsubscribe: ${preferencesUrl}\n\nSundai`;

  const detailsBoxHtml =
    rows.length > 0
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:28px 0 0;background-color:#0e1020;border:1px solid #30385f">
          <tr>
            <td style="padding:22px 24px">
              ${rows
                .map(
                  ([label, value]) =>
                    `<p style="margin:0 0 8px;color:#f7b44f;font-family:'Courier New',Courier,monospace;font-size:11px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase">${escapeHtml(label)}</p><p style="margin:0 0 20px;color:#ffffff;font-family:'Courier New',Courier,monospace;font-size:16px;line-height:1.65">${escapeHtml(value).replaceAll('\n', '<br>')}</p>`
                )
                .join('')}
            </td>
          </tr>
        </table>`
      : '';

  const checkInHtml = checkIn
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:28px 0 0;background-color:#0e1020;border:1px solid #30385f">
          <tr>
            <td align="center" style="padding:24px">
              <p style="margin:0 0 8px;color:#f7b44f;font-family:'Courier New',Courier,monospace;font-size:11px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase">Check-in QR code</p>
              <p style="margin:0 0 18px;color:#e5e7eb;font-family:'Courier New',Courier,monospace;font-size:14px;line-height:1.6">Show this code to an organizer when you arrive.</p>
              <img src="${escapeHtml(checkIn.qrImageUrl)}" width="240" height="240" alt="Check-in QR code" style="display:block;width:240px;height:240px;border:0;background-color:#ffffff">
              <p style="margin:18px 0 0;font-family:'Courier New',Courier,monospace;font-size:14px;line-height:1.6"><a href="${escapeHtml(checkIn.ticketUrl)}" style="color:#f7b44f">Image not loading? View your ticket →</a></p>
            </td>
          </tr>
        </table>`
    : '';

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="dark">
  <title>${escapeHtml(input.event.title)}</title>
  <style>
    @media only screen and (max-width: 640px) {
      .email-shell { width: 100% !important; }
      .email-padding { padding-left: 20px !important; padding-right: 20px !important; }
      .event-title { font-size: 30px !important; }
      .hero-image { height: auto !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#08090d;color:#ffffff">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(introSentence)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:#08090d">
    <tr>
      <td align="center" style="padding:0 12px 40px">
        <table role="presentation" class="email-shell" width="640" cellspacing="0" cellpadding="0" border="0" style="width:640px;max-width:640px">
          <tr>
            <td style="height:8px;background-color:#8fa7df"></td>
            <td style="height:8px;background-color:#b48bca"></td>
            <td style="height:8px;background-color:#e268a9"></td>
            <td style="height:8px;background-color:#f58b76"></td>
            <td style="height:8px;background-color:#f7b44f"></td>
          </tr>
          <tr>
            <td colspan="5" class="email-padding" style="padding:26px 32px 22px;background-color:#08090d;font-family:'Courier New',Courier,monospace;font-size:18px;font-weight:700;letter-spacing:2px;color:#ffffff">SUNDAI CLUB</td>
          </tr>
          <tr>
            <td colspan="5" style="background-color:#000000;border:1px solid #25283a;border-bottom:0">
              <img class="hero-image" src="${escapeHtml(brandImageUrl)}" width="638" alt="Sundai Club" style="display:block;width:100%;max-width:638px;height:auto;border:0">
            </td>
          </tr>
          <tr>
            <td colspan="5" class="email-padding" style="padding:38px 42px 42px;background-color:#151c3f;border:1px solid #30385f;border-top:0">
              <p style="margin:0 0 14px;font-family:'Courier New',Courier,monospace;font-size:12px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#f7b44f">// Starting soon · Location reminder</p>
              <h1 class="event-title" style="margin:0 0 26px;color:#ffffff;font-family:'Courier New',Courier,monospace;font-size:40px;line-height:1.15;letter-spacing:-1px">${escapeHtml(input.event.title)}</h1>
              <div style="height:2px;margin:0 0 26px;background-color:#e268a9;background-image:linear-gradient(90deg,#8fa7df,#e268a9,#f7b44f)"></div>
              <p style="margin:0 0 18px;color:#e5e7eb;font-family:'Courier New',Courier,monospace;font-size:16px;line-height:1.7">${escapeHtml(greeting)}</p>
              <p style="margin:0 0 18px;color:#ffffff;font-family:'Courier New',Courier,monospace;font-size:18px;font-weight:700;line-height:1.6">${escapeHtml(introSentence)}</p>
              <p style="margin:0;color:#e5e7eb;font-family:'Courier New',Courier,monospace;font-size:16px;line-height:1.7">${escapeHtml(leadCopy)}</p>
              ${detailsBoxHtml}
              ${checkInHtml}
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-top:30px">
                <tr>
                  <td align="center" bgcolor="#f7b44f" style="border:2px solid #08090d">
                    <a href="${escapeHtml(eventUrl)}" style="display:inline-block;padding:15px 24px;color:#151c3f;font-family:'Courier New',Courier,monospace;font-size:15px;font-weight:700;letter-spacing:.5px;text-decoration:none">VIEW EVENT →</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td colspan="5" class="email-padding" style="padding:24px 32px;background-color:#0e1020;border:1px solid #25283a;border-top:0">
              <p style="margin:0 0 10px;color:#9ca3af;font-family:'Courier New',Courier,monospace;font-size:11px;line-height:1.7">You received this reminder because you are approved for ${escapeHtml(input.event.title)} (${escapeHtml(input.event.chapter.name)}).</p>
              <p style="margin:0;color:#9ca3af;font-family:'Courier New',Courier,monospace;font-size:11px;line-height:1.7"><a href="${escapeHtml(preferencesUrl)}" style="color:#f7b44f;text-decoration:underline">Manage notification preferences or unsubscribe</a></p>
            </td>
          </tr>
          <tr>
            <td colspan="5" align="center" style="padding:24px 16px;color:#6b7280;font-family:'Courier New',Courier,monospace;font-size:10px;letter-spacing:1px">SUNDAI CLUB · COMMUNITY BUILDS TOGETHER</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const smsTicketUrl = input.event.trackAttendance
    ? eventTicketUrl(input.event, baseUrl)
    : null;
  const sms = [
    `Sundai: Reminder — “${input.event.title}” starts soon (${schedule}).`,
    ...detailLines,
    ...(smsTicketUrl ? [`Your check-in QR code:\n${smsTicketUrl}`] : []),
    `View event:\n${eventUrl}`,
  ].join('\n\n');

  return { subject, text, html, sms };
}

/**
 * Finds published events starting within the next 2 hours that have location
 * reminders enabled and have not yet been sent.
 */
export async function listDueLocationReminderEventIds(
  now = new Date()
): Promise<string[]> {
  const windowEnd = new Date(now.getTime() + LOCATION_REMINDER_LEAD_MS);
  const events = await prisma.event.findMany({
    where: {
      status: 'PUBLISHED',
      sendLocationReminder: true,
      locationReminderSentAt: null,
      startTime: { gt: now, lte: windowEnd },
    },
    orderBy: { startTime: 'asc' },
    select: { id: true },
  });
  return events.map(event => event.id);
}

/**
 * Sends the automatic 2-hour event location reminder to all approved hackers
 * through the event communications path so delivery, clicks, preferences, and
 * organizer history stay consistent across email and SMS.
 */
export async function sendEventLocationReminder(
  eventId: string,
  options: { now?: Date } = {}
): Promise<LocationReminderResult> {
  const now = options.now ?? new Date();
  const availability = getEventDeliveryAvailability();
  const channels: EventCommunicationChannel[] = [
    ...(availability.email ? (['EMAIL'] as const) : []),
    ...(availability.sms ? (['SMS'] as const) : []),
  ];
  if (channels.length === 0) {
    return { status: 'skipped', reason: 'DELIVERY_NOT_CONFIGURED' };
  }

  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: {
      id: true,
      title: true,
      slug: true,
      chapterId: true,
      createdById: true,
      status: true,
      startTime: true,
      endTime: true,
      timezone: true,
      venueName: true,
      publicLocation: true,
      location: true,
      address: true,
      virtualUrl: true,
      meetingUrl: true,
      approvedDetailsJson: true,
      trackAttendance: true,
      sendLocationReminder: true,
      locationReminderSentAt: true,
      chapter: { select: { name: true, slug: true } },
    },
  });
  if (!event) return { status: 'skipped', reason: 'NOT_FOUND' };

  const windowEnd = new Date(now.getTime() + LOCATION_REMINDER_LEAD_MS);
  if (
    event.status !== 'PUBLISHED' ||
    !event.sendLocationReminder ||
    event.locationReminderSentAt !== null ||
    event.startTime <= now ||
    event.startTime > windowEnd
  ) {
    return { status: 'skipped', reason: 'NOT_ELIGIBLE' };
  }

  if (!hasEventLocationInfo(extractEventLocationDetails(event))) {
    return { status: 'skipped', reason: 'NO_LOCATION' };
  }

  const registrations = await prisma.eventRegistration.findMany({
    where: { eventId: event.id, status: 'APPROVED', cancelledAt: null },
    select: { id: true, checkInToken: true },
  });
  if (registrations.length === 0) {
    return { status: 'skipped', reason: 'NO_APPROVED_ATTENDEES' };
  }

  const audiencesByChannel = new Map<
    EventCommunicationChannel,
    CommunicationAudienceResolution
  >();
  for (const channel of channels) {
    const audience = await resolveCurrentEventCommunicationAudience({
      eventId: event.id,
      chapterId: event.chapterId,
      audienceType: 'APPROVED',
      audienceDefinition: LOCATION_REMINDER_AUDIENCE_DEFINITION,
      channel,
    });
    if (audience.recipients.length > 0) {
      audiencesByChannel.set(channel, audience);
    }
  }
  if (audiencesByChannel.size === 0) {
    return { status: 'skipped', reason: 'NO_ELIGIBLE_RECIPIENTS' };
  }

  // Atomically claim the event so overlapping cron invocations cannot send twice.
  const claimed = await prisma.event.updateMany({
    where: {
      id: event.id,
      status: 'PUBLISHED',
      sendLocationReminder: true,
      locationReminderSentAt: null,
      startTime: { gt: now, lte: windowEnd },
    },
    data: { locationReminderSentAt: now },
  });
  if (claimed.count !== 1) {
    return { status: 'skipped', reason: 'ALREADY_CLAIMED' };
  }

  const tokenByRegistration = new Map(
    registrations.map(registration => [
      registration.id,
      registration.checkInToken,
    ])
  );
  const genericContent = buildLocationReminderContent({
    applicantName: '',
    checkInToken: null,
    event,
  });
  const sendGroupId = randomUUID();
  let emailRecipients = 0;
  let smsRecipients = 0;

  for (const [channel, audience] of audiencesByChannel.entries()) {
    try {
      const communication = await prisma.eventCommunication.create({
        data: {
          eventId: event.id,
          createdById: event.createdById,
          sendGroupId,
          channel,
          subject: channel === 'EMAIL' ? genericContent.subject : null,
          body: channel === 'EMAIL' ? genericContent.text : genericContent.sms,
          audienceType: 'APPROVED',
          audienceDefinitionJson: LOCATION_REMINDER_AUDIENCE_DEFINITION,
        },
        select: { id: true },
      });
      const snapshot = await snapshotEventCommunicationAudience({
        communicationId: communication.id,
        senderId: null,
        audience,
        previewFingerprint: fingerprintEventCommunicationAudience({
          channel,
          audienceType: 'APPROVED',
          recipients: audience.recipients,
        }),
        ...(channel === 'EMAIL' && {
          emailContent: recipient => {
            const content = buildLocationReminderContent({
              applicantName: recipient.displayName,
              checkInToken: recipient.registrationId
                ? (tokenByRegistration.get(recipient.registrationId) ?? null)
                : null,
              event,
            });
            return {
              subject: content.subject,
              body: content.text,
              html: content.html,
            };
          },
        }),
      });
      if (!snapshot) continue;

      if (channel === 'EMAIL') {
        const batches = await prisma.emailDeliveryBatch.findMany({
          where: { eventCommunicationId: communication.id, status: 'QUEUED' },
          select: { id: true },
        });
        await publishEmailBatches(batches.map(batch => batch.id));
        emailRecipients = snapshot.recipients.length;
        continue;
      }

      const bodies = await prisma.$transaction(
        tx =>
          shortenSmsLinks(
            tx,
            communication.id,
            genericContent.sms,
            snapshot.recipients.map(recipient => recipient.id)
          ),
        { timeout: 60_000 }
      );
      const outcomes = await deliverEventSmsRecipients({
        recipients: snapshot.recipients.map(recipient => ({
          recipientId: recipient.id,
          contactValue: recipient.contactValue,
          body: bodies.get(recipient.id) ?? genericContent.sms,
        })),
      });
      await finalizeEventCommunication({
        communicationId: communication.id,
        outcomes,
      });
      smsRecipients = snapshot.recipients.length;
    } catch (error) {
      console.error(`[EVENT_LOCATION_REMINDER_${channel}]`, error);
    }
  }

  return {
    status: 'processed',
    sendGroupId,
    emailRecipients,
    smsRecipients,
  };
}
