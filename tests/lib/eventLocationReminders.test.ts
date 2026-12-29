import prisma from '@/lib/prisma';
import {
  finalizeEventCommunication,
  resolveCurrentEventCommunicationAudience,
  snapshotEventCommunicationAudience,
} from '@/lib/eventCommunications';
import {
  deliverEventSmsRecipients,
  getEventDeliveryAvailability,
} from '@/lib/eventDelivery';
import { publishEmailBatches } from '@/lib/emailQueue';
import {
  LOCATION_REMINDER_LEAD_MS,
  buildLocationReminderContent,
  extractEventLocationDetails,
  hasEventLocationInfo,
  listDueLocationReminderEventIds,
  sendEventLocationReminder,
} from '@/lib/eventLocationReminders';

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    event: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    eventRegistration: { findMany: jest.fn() },
    eventCommunication: { create: jest.fn() },
    emailDeliveryBatch: { findMany: jest.fn() },
    $transaction: jest.fn(),
  },
}));

jest.mock('@/lib/messageLinks', () => ({ shortenSmsLinks: jest.fn() }));

jest.mock('@/lib/eventCommunications', () => ({
  ...jest.requireActual('@/lib/eventCommunications'),
  resolveCurrentEventCommunicationAudience: jest.fn(),
  snapshotEventCommunicationAudience: jest.fn(),
  finalizeEventCommunication: jest.fn(),
}));

jest.mock('@/lib/eventDelivery', () => ({
  deliverEventSmsRecipients: jest.fn(),
  getEventDeliveryAvailability: jest.fn(),
}));

jest.mock('@/lib/emailQueue', () => ({ publishEmailBatches: jest.fn() }));

const db = prisma as unknown as {
  event: {
    findMany: jest.Mock;
    findUnique: jest.Mock;
    updateMany: jest.Mock;
  };
  eventRegistration: { findMany: jest.Mock };
  eventCommunication: { create: jest.Mock };
  emailDeliveryBatch: { findMany: jest.Mock };
};
const mockResolveAudience =
  resolveCurrentEventCommunicationAudience as jest.Mock;
const mockSnapshot = snapshotEventCommunicationAudience as jest.Mock;

const adaToken = '11111111-1111-4111-8111-111111111111';
const baseEvent = {
  id: 'event-1',
  title: 'AI Build Night',
  slug: 'ai-build-night',
  chapterId: 'chapter-boston',
  createdById: 'hacker-organizer',
  status: 'PUBLISHED',
  startTime: new Date('2026-07-18T14:00:00.000Z'),
  endTime: new Date('2026-07-18T22:00:00.000Z'),
  timezone: 'America/New_York',
  venueName: 'Build Lab',
  publicLocation: 'Cambridge, MA',
  location: null,
  address: null,
  virtualUrl: null,
  meetingUrl: null,
  approvedDetailsJson: {
    address: '32 Vassar St, Room 32-123, Cambridge, MA',
    details: 'Enter through the main lobby and take elevator to 4th floor.',
    doorCode: 'RETIRED-9999',
    toolkitUrl: 'https://example.com/retired-toolkit',
  },
  trackAttendance: true,
  sendLocationReminder: true,
  locationReminderSentAt: null,
  chapter: { name: 'Sundai Boston', slug: 'boston' },
};
// Exactly 2 hours before startTime.
const now = new Date(
  baseEvent.startTime.getTime() - LOCATION_REMINDER_LEAD_MS
);

function audience(contactValue: string) {
  return {
    recipients: [
      {
        hackerId: 'hacker-ada',
        registrationId: 'registration-ada',
        contactValue,
        displayName: 'Ada Lovelace',
      },
    ],
    exclusions: {
      cancelled: 0,
      missingContact: 0,
      preferenceDisabled: 0,
      ineligible: 0,
    },
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  (prisma.$transaction as jest.Mock).mockImplementation(
    (operation: (tx: unknown) => unknown) => operation({})
  );
  require('@/lib/messageLinks').shortenSmsLinks.mockImplementation(
    async (_tx: unknown, _id: string, body: string, ids: string[]) =>
      new Map(ids.map(id => [id, `${body} [short:${id}]`]))
  );
  db.event.findUnique.mockResolvedValue(baseEvent);
  db.event.updateMany.mockResolvedValue({ count: 1 });
  db.eventRegistration.findMany.mockResolvedValue([
    { id: 'registration-ada', checkInToken: adaToken },
  ]);
  db.eventCommunication.create.mockImplementation(({ data }) => ({
    id: `communication-${data.channel.toLowerCase()}`,
  }));
  db.emailDeliveryBatch.findMany.mockResolvedValue([{ id: 'batch-1' }]);
  (getEventDeliveryAvailability as jest.Mock).mockReturnValue({
    email: true,
    sms: true,
  });
  mockResolveAudience.mockImplementation(({ channel }) =>
    audience(channel === 'EMAIL' ? 'ada@example.com' : '+16175550123')
  );
  mockSnapshot.mockImplementation(({ communicationId }) => ({
    id: communicationId,
    recipients: [
      {
        id: `${communicationId}-recipient`,
        contactValue: communicationId.endsWith('email')
          ? 'ada@example.com'
          : '+16175550123',
        registrationId: 'registration-ada',
        displayName: 'Ada Lovelace',
      },
    ],
  }));
  (deliverEventSmsRecipients as jest.Mock).mockResolvedValue([
    { recipientId: 'communication-sms-recipient', status: 'SENT' },
  ]);
});

describe('extractEventLocationDetails & buildLocationReminderContent', () => {
  it('extracts approved address and arrival details while stripping retired keys', () => {
    const details = extractEventLocationDetails(baseEvent);
    expect(details).toEqual({
      address: '32 Vassar St, Room 32-123, Cambridge, MA',
      venueName: 'Build Lab',
      publicLocation: 'Cambridge, MA',
      virtualUrl: null,
      approvedDetails: [
        [
          'Arrival details',
          'Enter through the main lobby and take elevator to 4th floor.',
        ],
      ],
    });
    expect(hasEventLocationInfo(details)).toBe(true);

    const content = buildLocationReminderContent(
      {
        applicantName: 'Ada Lovelace',
        checkInToken: adaToken,
        event: baseEvent,
      },
      'https://www.sundai.club'
    );
    expect(content.subject).toBe('Location reminder: AI Build Night');
    expect(content.text).toContain('Hi Ada Lovelace,');
    expect(content.text).toContain('32 Vassar St, Room 32-123, Cambridge, MA');
    expect(content.text).toContain('Enter through the main lobby');
    expect(content.text).not.toContain('RETIRED-9999');
    expect(content.text).not.toContain('retired-toolkit');
    expect(content.html).toContain(`/api/qr/check-in/${adaToken}`);
    expect(content.html).not.toContain('RETIRED-9999');
    expect(content.sms).toContain('32 Vassar St, Room 32-123, Cambridge, MA');
    expect(content.sms).toContain(
      'https://www.sundai.club/events/boston/ai-build-night?tab=ticket'
    );
  });

  it('omits check-in QR links when trackAttendance is false and falls back to publicLocation', () => {
    const content = buildLocationReminderContent(
      {
        applicantName: 'Ada',
        checkInToken: adaToken,
        event: {
          ...baseEvent,
          venueName: null,
          approvedDetailsJson: null,
          trackAttendance: false,
          virtualUrl: 'https://meet.example.com/sundai',
        },
      },
      'https://www.sundai.club'
    );
    expect(content.text).toContain('Location: Cambridge, MA');
    expect(content.text).toContain(
      'Meeting link: https://meet.example.com/sundai'
    );
    expect(content.html).not.toContain('/api/qr/check-in/');
    expect(content.sms).not.toContain('?tab=ticket');
  });

  it('reports no location info when every location field is empty', () => {
    const details = extractEventLocationDetails({
      approvedDetailsJson: null,
      address: null,
      venueName: null,
      publicLocation: '   ',
      location: null,
      virtualUrl: null,
      meetingUrl: null,
    });
    expect(hasEventLocationInfo(details)).toBe(false);
  });
});

describe('listDueLocationReminderEventIds', () => {
  it('queries published, enabled, unsent events starting within the next 2 hours', async () => {
    db.event.findMany.mockResolvedValue([{ id: 'event-1' }, { id: 'event-2' }]);
    const ids = await listDueLocationReminderEventIds(now);

    expect(ids).toEqual(['event-1', 'event-2']);
    expect(db.event.findMany).toHaveBeenCalledWith({
      where: {
        status: 'PUBLISHED',
        sendLocationReminder: true,
        locationReminderSentAt: null,
        startTime: {
          gt: now,
          lte: new Date(now.getTime() + LOCATION_REMINDER_LEAD_MS),
        },
      },
      orderBy: { startTime: 'asc' },
      select: { id: true },
    });
  });
});

describe('sendEventLocationReminder', () => {
  it('atomically claims the event and sends grouped email and SMS reminders to approved hackers', async () => {
    const result = await sendEventLocationReminder('event-1', { now });

    expect(result).toEqual({
      status: 'processed',
      sendGroupId: expect.any(String),
      emailRecipients: 1,
      smsRecipients: 1,
    });

    expect(db.event.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'event-1',
        status: 'PUBLISHED',
        sendLocationReminder: true,
        locationReminderSentAt: null,
        startTime: {
          gt: now,
          lte: new Date(now.getTime() + LOCATION_REMINDER_LEAD_MS),
        },
      },
      data: { locationReminderSentAt: now },
    });

    expect(db.eventCommunication.create).toHaveBeenCalledTimes(2);
    const [emailCreate, smsCreate] = db.eventCommunication.create.mock.calls;
    expect(emailCreate[0].data.sendGroupId).toBe(smsCreate[0].data.sendGroupId);
    expect(emailCreate[0].data).toMatchObject({
      eventId: 'event-1',
      createdById: 'hacker-organizer',
      channel: 'EMAIL',
      subject: 'Location reminder: AI Build Night',
      audienceType: 'APPROVED',
      audienceDefinitionJson: {
        statuses: ['APPROVED'],
        purpose: 'LOCATION_REMINDER',
      },
    });
    expect(smsCreate[0].data).toMatchObject({
      eventId: 'event-1',
      channel: 'SMS',
      subject: null,
      audienceType: 'APPROVED',
    });

    const emailSnapshot = mockSnapshot.mock.calls.find(
      ([input]) => input.communicationId === 'communication-email'
    )![0];
    expect(emailSnapshot.senderId).toBeNull();
    const personalized = emailSnapshot.emailContent({
      id: 'recipient-1',
      contactValue: 'ada@example.com',
      registrationId: 'registration-ada',
      displayName: 'Ada Lovelace',
    });
    expect(personalized.body).toContain('Hi Ada Lovelace,');
    expect(personalized.html).toContain(`/api/qr/check-in/${adaToken}`);
    expect(publishEmailBatches).toHaveBeenCalledWith(['batch-1']);

    expect(deliverEventSmsRecipients).toHaveBeenCalledWith({
      recipients: [
        {
          recipientId: 'communication-sms-recipient',
          contactValue: '+16175550123',
          body: expect.stringContaining('[short:communication-sms-recipient]'),
        },
      ],
    });
    expect(finalizeEventCommunication).toHaveBeenCalledWith({
      communicationId: 'communication-sms',
      outcomes: [
        { recipientId: 'communication-sms-recipient', status: 'SENT' },
      ],
    });
  });

  it('skips without sending when another cron worker already claimed the event', async () => {
    db.event.updateMany.mockResolvedValue({ count: 0 });
    const result = await sendEventLocationReminder('event-1', { now });

    expect(result).toEqual({ status: 'skipped', reason: 'ALREADY_CLAIMED' });
    expect(db.eventCommunication.create).not.toHaveBeenCalled();
    expect(publishEmailBatches).not.toHaveBeenCalled();
    expect(deliverEventSmsRecipients).not.toHaveBeenCalled();
  });

  it('skips when event is not published, disabled, already sent, started, or > 2 hours away', async () => {
    db.event.findUnique.mockResolvedValue({
      ...baseEvent,
      status: 'DRAFT',
    });
    expect(await sendEventLocationReminder('event-1', { now })).toEqual({
      status: 'skipped',
      reason: 'NOT_ELIGIBLE',
    });

    db.event.findUnique.mockResolvedValue({
      ...baseEvent,
      sendLocationReminder: false,
    });
    expect(await sendEventLocationReminder('event-1', { now })).toEqual({
      status: 'skipped',
      reason: 'NOT_ELIGIBLE',
    });

    db.event.findUnique.mockResolvedValue({
      ...baseEvent,
      locationReminderSentAt: new Date('2026-07-18T12:00:00.000Z'),
    });
    expect(await sendEventLocationReminder('event-1', { now })).toEqual({
      status: 'skipped',
      reason: 'NOT_ELIGIBLE',
    });

    db.event.findUnique.mockResolvedValue(baseEvent);
    expect(
      await sendEventLocationReminder('event-1', {
        now: new Date(baseEvent.startTime.getTime() - LOCATION_REMINDER_LEAD_MS - 1000),
      })
    ).toEqual({
      status: 'skipped',
      reason: 'NOT_ELIGIBLE',
    });

    expect(
      await sendEventLocationReminder('event-1', {
        now: new Date(baseEvent.startTime.getTime() + 1000),
      })
    ).toEqual({
      status: 'skipped',
      reason: 'NOT_ELIGIBLE',
    });

    expect(db.event.updateMany).not.toHaveBeenCalled();
  });

  it('skips without claiming when no location or no approved attendees exist', async () => {
    db.event.findUnique.mockResolvedValue({
      ...baseEvent,
      venueName: null,
      publicLocation: null,
      approvedDetailsJson: null,
    });
    expect(await sendEventLocationReminder('event-1', { now })).toEqual({
      status: 'skipped',
      reason: 'NO_LOCATION',
    });

    db.event.findUnique.mockResolvedValue(baseEvent);
    db.eventRegistration.findMany.mockResolvedValue([]);
    expect(await sendEventLocationReminder('event-1', { now })).toEqual({
      status: 'skipped',
      reason: 'NO_APPROVED_ATTENDEES',
    });

    expect(db.event.updateMany).not.toHaveBeenCalled();
  });

  it('skips without claiming when delivery providers are unconfigured', async () => {
    (getEventDeliveryAvailability as jest.Mock).mockReturnValue({
      email: false,
      sms: false,
    });
    const result = await sendEventLocationReminder('event-1', { now });
    expect(result).toEqual({
      status: 'skipped',
      reason: 'DELIVERY_NOT_CONFIGURED',
    });
    expect(db.event.findUnique).not.toHaveBeenCalled();
  });

  it('still sends SMS when email queue publishing fails', async () => {
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    (publishEmailBatches as jest.Mock).mockRejectedValue(
      new Error('queue down')
    );

    const result = await sendEventLocationReminder('event-1', { now });
    expect(result).toMatchObject({
      status: 'processed',
      emailRecipients: 0,
      smsRecipients: 1,
    });
    expect(deliverEventSmsRecipients).toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledWith(
      '[EVENT_LOCATION_REMINDER_EMAIL]',
      expect.any(Error)
    );
    consoleError.mockRestore();
  });
});
