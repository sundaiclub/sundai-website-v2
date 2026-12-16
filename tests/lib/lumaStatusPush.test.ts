const mockPrisma = {
  lumaGuest: { findUnique: jest.fn(), update: jest.fn() },
};
const mockNotifyEventDecision = jest.fn();
const mockScheduleLumaStatusPush = jest.fn();

jest.mock('../../src/lib/prisma', () => ({
  __esModule: true,
  default: mockPrisma,
}));

const {
  lumaStatusForRegistration,
  pushRegistrationStatusToLuma,
} = require('../../src/lib/lumaStatusPush');

const config = {
  baseUrl: 'https://luma.test',
  defaultForcePrivate: true,
  chapters: new Map([
    [
      'boston',
      {
        chapterSlug: 'boston',
        apiKey: 'test-key',
        webhookSecret: null,
        baseUrl: 'https://luma.test',
        forcePrivate: true,
      },
    ],
  ]),
};

const event = {
  confirmationMessage: 'Default confirmation',
  waitlistMessage: 'Default waitlist message',
  declineMessage: 'Default decline',
  chapter: { slug: 'boston' },
};

function linkedGuest(
  status: string,
  approvalStatus = 'pending_approval',
  publicSafeMessage: string | null = null
) {
  return {
    id: 'luma-guest-row',
    lumaEventId: 'evt-1',
    lumaGuestId: 'gst-1',
    approvalStatus,
    registration: { status, publicSafeMessage, event },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPrisma.lumaGuest.update.mockResolvedValue({});
});

describe('lumaStatusForRegistration', () => {
  it.each([
    ['PENDING', 'pending_approval'],
    ['APPROVED', 'approved'],
    ['WAITLISTED', 'waitlist'],
    ['DECLINED', 'declined'],
    ['CANCELLED', 'declined'],
    ['BLOCKED', 'declined'],
  ])('maps %s to %s', (status, lumaStatus) => {
    expect(lumaStatusForRegistration(status)).toBe(lumaStatus);
  });
});

describe('pushRegistrationStatusToLuma', () => {
  it('does nothing for registrations that did not come from Luma', async () => {
    mockPrisma.lumaGuest.findUnique.mockResolvedValue(null);
    const client = { updateGuestStatus: jest.fn() };
    await expect(
      pushRegistrationStatusToLuma(
        'reg-1',
        { sendEmail: true },
        { config, client }
      )
    ).resolves.toBe('NOT_LINKED');
    expect(client.updateGuestStatus).not.toHaveBeenCalled();
  });

  it('skips the API when Luma already has the status', async () => {
    mockPrisma.lumaGuest.findUnique.mockResolvedValue(
      linkedGuest('APPROVED', 'approved')
    );
    const client = { updateGuestStatus: jest.fn() };
    await expect(
      pushRegistrationStatusToLuma(
        'reg-1',
        { sendEmail: true },
        { config, client }
      )
    ).resolves.toBe('UNCHANGED');
    expect(client.updateGuestStatus).not.toHaveBeenCalled();
  });

  it('approves the guest in Luma and records the new status', async () => {
    mockPrisma.lumaGuest.findUnique.mockResolvedValue(
      linkedGuest('APPROVED', 'pending_approval', 'Default confirmation')
    );
    const client = { updateGuestStatus: jest.fn().mockResolvedValue({}) };
    await expect(
      pushRegistrationStatusToLuma(
        'reg-1',
        { sendEmail: true },
        { config, client }
      )
    ).resolves.toBe('PUSHED');
    expect(client.updateGuestStatus).toHaveBeenCalledWith({
      lumaEventId: 'evt-1',
      lumaGuestId: 'gst-1',
      status: 'approved',
      sendEmail: true,
      // Luma's approval email already contains the default message.
      message: null,
    });
    expect(mockPrisma.lumaGuest.update).toHaveBeenCalledWith({
      where: { id: 'luma-guest-row' },
      data: {
        approvalStatus: 'approved',
        syncedAt: expect.any(Date),
        syncError: null,
      },
    });
  });

  it('adds the waitlist message and custom messages, cut to Luma’s 200 characters', async () => {
    const client = { updateGuestStatus: jest.fn().mockResolvedValue({}) };
    mockPrisma.lumaGuest.findUnique.mockResolvedValueOnce(
      linkedGuest('WAITLISTED')
    );
    await pushRegistrationStatusToLuma(
      'reg-1',
      { sendEmail: true },
      { config, client }
    );
    expect(client.updateGuestStatus.mock.calls[0][0].message).toBe(
      'Default waitlist message'
    );

    mockPrisma.lumaGuest.findUnique.mockResolvedValueOnce(
      linkedGuest('DECLINED', 'pending_approval', 'x'.repeat(300))
    );
    await pushRegistrationStatusToLuma(
      'reg-1',
      { sendEmail: true },
      { config, client }
    );
    const message = client.updateGuestStatus.mock.calls[1][0].message;
    expect(message).toHaveLength(200);
    expect(message.endsWith('…')).toBe(true);
  });

  it('never emails guests about cancelled or blocked registrations', async () => {
    const client = { updateGuestStatus: jest.fn().mockResolvedValue({}) };
    for (const status of ['CANCELLED', 'BLOCKED']) {
      mockPrisma.lumaGuest.findUnique.mockResolvedValueOnce(
        linkedGuest(status, 'approved')
      );
      await pushRegistrationStatusToLuma(
        'reg-1',
        { sendEmail: true },
        { config, client }
      );
    }
    expect(client.updateGuestStatus.mock.calls.map(call => call[0])).toEqual([
      expect.objectContaining({
        status: 'declined',
        sendEmail: false,
        message: null,
      }),
      expect.objectContaining({
        status: 'declined',
        sendEmail: false,
        message: null,
      }),
    ]);
  });

  it('skips when the guest’s chapter does not have Luma configured', async () => {
    mockPrisma.lumaGuest.findUnique.mockResolvedValue({
      ...linkedGuest('APPROVED'),
      registration: {
        status: 'APPROVED',
        publicSafeMessage: null,
        event: { ...event, chapter: { slug: 'nyc' } },
      },
    });
    const client = { updateGuestStatus: jest.fn() };
    await expect(
      pushRegistrationStatusToLuma(
        'reg-1',
        { sendEmail: true },
        { config, client }
      )
    ).resolves.toBe('SKIPPED');
    expect(client.updateGuestStatus).not.toHaveBeenCalled();
  });

  it('records the error when Luma rejects the change', async () => {
    mockPrisma.lumaGuest.findUnique.mockResolvedValue(linkedGuest('APPROVED'));
    const client = {
      updateGuestStatus: jest.fn().mockRejectedValue(new Error('Luma is down')),
    };
    await expect(
      pushRegistrationStatusToLuma(
        'reg-1',
        { sendEmail: true },
        { config, client }
      )
    ).resolves.toBe('FAILED');
    expect(mockPrisma.lumaGuest.update).toHaveBeenCalledWith({
      where: { id: 'luma-guest-row' },
      data: { syncError: 'Luma is down' },
    });
  });
});

describe('announceRegistrationDecision', () => {
  beforeEach(() => {
    jest.resetModules();
    jest.doMock('../../src/lib/eventDecisionNotifications', () => ({
      notifyEventDecision: mockNotifyEventDecision,
    }));
    jest.doMock('../../src/lib/lumaStatusPush', () => ({
      scheduleLumaStatusPush: mockScheduleLumaStatusPush,
    }));
  });

  it('asks Luma to email only when Sundai did not email the applicant', async () => {
    const {
      announceRegistrationDecision,
    } = require('../../src/lib/registrationAnnouncements');
    const input = {
      eventId: 'event-1',
      registrationId: 'reg-1',
      status: 'APPROVED',
    };

    mockNotifyEventDecision.mockResolvedValueOnce({
      email: 'queued',
      sms: 'skipped',
    });
    await announceRegistrationDecision(input);
    mockNotifyEventDecision.mockResolvedValueOnce({
      email: 'skipped',
      sms: 'sent',
    });
    await announceRegistrationDecision(input);
    mockNotifyEventDecision.mockResolvedValueOnce({
      email: 'failed',
      sms: 'skipped',
    });
    await announceRegistrationDecision(input);

    expect(mockScheduleLumaStatusPush.mock.calls).toEqual([
      ['reg-1', { sendEmail: false }],
      ['reg-1', { sendEmail: true }],
      ['reg-1', { sendEmail: true }],
    ]);
  });
});
