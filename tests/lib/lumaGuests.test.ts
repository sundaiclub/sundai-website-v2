const mockTx = {
  $queryRaw: jest.fn(),
  lumaGuest: {
    findUnique: jest.fn(),
    deleteMany: jest.fn(),
    create: jest.fn(),
  },
};
const mockPrisma = {
  lumaEvent: { findUnique: jest.fn() },
  lumaWebhookDelivery: { updateMany: jest.fn() },
  lumaGuest: { findUnique: jest.fn(), update: jest.fn() },
  $transaction: jest.fn(),
};
const mockRecordLumaEventRegistration = jest.fn();
const mockCancelPublicEventRegistration = jest.fn();
const mockFindOrCreateHackerByEmail = jest.fn();
const mockFetchMergedApplicationTemplate = jest.fn();
const mockSyncEventToLuma = jest.fn();
const mockPushRegistrationStatusToLuma = jest.fn();

jest.mock('../../src/lib/prisma', () => ({
  __esModule: true,
  default: mockPrisma,
}));
jest.mock('../../src/lib/eventRegistrations', () => ({
  recordLumaEventRegistration: (...args: unknown[]) =>
    mockRecordLumaEventRegistration(...args),
  cancelPublicEventRegistration: (...args: unknown[]) =>
    mockCancelPublicEventRegistration(...args),
  createEventManagementClient: (tx: unknown) => ({ tx }),
}));
jest.mock('../../src/lib/hackerEmailProfiles', () => {
  const actual = jest.requireActual('../../src/lib/hackerEmailProfiles');
  return {
    ...actual,
    findOrCreateHackerByEmail: (...args: unknown[]) =>
      mockFindOrCreateHackerByEmail(...args),
  };
});
jest.mock('../../src/lib/applicationTemplateQueries', () => ({
  fetchMergedApplicationTemplate: (...args: unknown[]) =>
    mockFetchMergedApplicationTemplate(...args),
}));
jest.mock('../../src/lib/lumaEventSync', () => ({
  eventRequiresApplication: (event: { applicationMode: string }) =>
    event.applicationMode !== 'OPEN_RSVP',
  syncEventToLuma: (...args: unknown[]) => mockSyncEventToLuma(...args),
}));
jest.mock('../../src/lib/lumaStatusPush', () => ({
  ...jest.requireActual('../../src/lib/lumaStatusPush'),
  pushRegistrationStatusToLuma: (...args: unknown[]) =>
    mockPushRegistrationStatusToLuma(...args),
}));

const {
  processLumaGuest,
  reconcileLumaEvent,
} = require('../../src/lib/lumaGuests');
const { AmbiguousHackerEmailError } = jest.requireActual(
  '../../src/lib/hackerEmailProfiles'
);

const event = {
  id: 'event-1',
  applicationMode: 'REQUIRES_APPROVAL',
  applicationRequired: true,
  chapter: { slug: 'boston' },
};

function guest(overrides = {}) {
  return {
    id: 'gst-1',
    user_email: 'Ada@Example.com',
    user_name: 'Ada Lovelace',
    phone_number: '+1 617 555 0100',
    approval_status: 'pending_approval',
    registration_answers: [],
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPrisma.lumaEvent.findUnique.mockResolvedValue({ event });
  mockPrisma.lumaGuest.findUnique.mockResolvedValue(null);
  mockPrisma.lumaGuest.update.mockResolvedValue({});
  mockPrisma.$transaction.mockImplementation(async (callback: Function) =>
    callback(mockTx)
  );
  mockTx.lumaGuest.findUnique.mockResolvedValue(null);
  mockFetchMergedApplicationTemplate.mockResolvedValue({ fields: [] });
  mockFindOrCreateHackerByEmail.mockResolvedValue({
    id: 'hacker-1',
    created: true,
  });
  mockRecordLumaEventRegistration.mockResolvedValue({
    action: 'CREATED',
    registration: { id: 'reg-1', status: 'PENDING' },
  });
});

describe('processLumaGuest for a new guest', () => {
  it('creates a profile without an account, a pending registration, and the Luma link', async () => {
    await expect(
      processLumaGuest({ lumaEventId: 'evt-1', guest: guest() })
    ).resolves.toEqual({ outcome: 'CREATED' });

    expect(mockTx.$queryRaw).toHaveBeenCalled();
    expect(mockFindOrCreateHackerByEmail).toHaveBeenCalledWith(
      mockTx,
      'ada@example.com',
      { name: 'Ada Lovelace', phoneNumber: '+16175550100' }
    );
    expect(mockRecordLumaEventRegistration).toHaveBeenCalledWith(
      {
        eventId: 'event-1',
        hackerId: 'hacker-1',
        answersJson: expect.objectContaining({ email: 'ada@example.com' }),
        templateSnapshotJson: [],
      },
      { tx: mockTx }
    );
    expect(mockTx.lumaGuest.create).toHaveBeenCalledWith({
      data: {
        lumaEventId: 'evt-1',
        lumaGuestId: 'gst-1',
        registrationId: 'reg-1',
        approvalStatus: 'pending_approval',
      },
    });
  });

  it('links a Luma guest to an existing Sundai registration and asks for Luma to match it', async () => {
    mockFindOrCreateHackerByEmail.mockResolvedValue({
      id: 'member-1',
      created: false,
    });
    mockRecordLumaEventRegistration.mockResolvedValue({
      action: 'EXISTING',
      registration: { id: 'reg-9', status: 'APPROVED' },
    });

    await expect(
      processLumaGuest({ lumaEventId: 'evt-1', guest: guest() })
    ).resolves.toEqual({ outcome: 'LINKED', registrationIdToPush: 'reg-9' });
    expect(mockTx.lumaGuest.deleteMany).toHaveBeenCalledWith({
      where: { registrationId: 'reg-9' },
    });
  });

  it('blocks banned members and asks for Luma to decline them', async () => {
    mockRecordLumaEventRegistration.mockResolvedValue({
      action: 'BLOCKED',
      registration: { id: 'reg-1', status: 'BLOCKED' },
    });
    await expect(
      processLumaGuest({ lumaEventId: 'evt-1', guest: guest() })
    ).resolves.toEqual({ outcome: 'BLOCKED', registrationIdToPush: 'reg-1' });
  });

  it('does not import guests who already left the Luma event', async () => {
    await expect(
      processLumaGuest({
        lumaEventId: 'evt-1',
        guest: guest({ approval_status: 'declined' }),
      })
    ).resolves.toEqual({ outcome: 'NOT_REGISTERED' });
    expect(mockFindOrCreateHackerByEmail).not.toHaveBeenCalled();
  });

  it('waits for a concurrent delivery and reuses its registration', async () => {
    mockTx.lumaGuest.findUnique.mockResolvedValue({
      registration: { id: 'reg-1', status: 'PENDING' },
    });
    await expect(
      processLumaGuest({ lumaEventId: 'evt-1', guest: guest() })
    ).resolves.toEqual({ outcome: 'UNCHANGED' });
    expect(mockRecordLumaEventRegistration).not.toHaveBeenCalled();
  });

  it('reports an email address that matches several profiles', async () => {
    mockFindOrCreateHackerByEmail.mockRejectedValue(
      new AmbiguousHackerEmailError()
    );
    await expect(
      processLumaGuest({ lumaEventId: 'evt-1', guest: guest() })
    ).resolves.toEqual({ outcome: 'AMBIGUOUS_EMAIL' });
  });

  it('rejects guests without a valid email and events Sundai did not create', async () => {
    await expect(
      processLumaGuest({
        lumaEventId: 'evt-1',
        guest: guest({ user_email: 'nope' }),
      })
    ).resolves.toEqual({ outcome: 'INVALID_GUEST' });

    mockPrisma.lumaEvent.findUnique.mockResolvedValue(null);
    await expect(
      processLumaGuest({ lumaEventId: 'evt-other', guest: guest() })
    ).resolves.toEqual({ outcome: 'EVENT_NOT_LINKED' });
  });
});

describe('processLumaGuest for a linked guest', () => {
  function linked(status: string, cancelledAt: Date | null = null) {
    mockPrisma.lumaGuest.findUnique.mockResolvedValue({
      id: 'luma-guest-row',
      registration: { id: 'reg-1', status, hackerId: 'hacker-1', cancelledAt },
    });
  }

  it('records Luma status changes caused by Sundai’s own API key and does nothing else', async () => {
    linked('APPROVED');
    await expect(
      processLumaGuest({
        lumaEventId: 'evt-1',
        guest: guest({ approval_status: 'approved' }),
        ownChange: true,
      })
    ).resolves.toEqual({ outcome: 'OWN_CHANGE' });
    expect(mockPrisma.lumaGuest.update).toHaveBeenCalledWith({
      where: { id: 'luma-guest-row' },
      data: { approvalStatus: 'approved' },
    });
    expect(mockCancelPublicEventRegistration).not.toHaveBeenCalled();
  });

  it('cancels the Sundai registration when the guest leaves the Luma event', async () => {
    linked('APPROVED');
    mockCancelPublicEventRegistration.mockResolvedValue({ ok: true });
    await expect(
      processLumaGuest({
        lumaEventId: 'evt-1',
        guest: guest({ approval_status: 'declined' }),
      })
    ).resolves.toEqual({ outcome: 'CANCELLED' });
    expect(mockCancelPublicEventRegistration).toHaveBeenCalledWith({
      eventId: 'event-1',
      hackerId: 'hacker-1',
      source: 'LUMA',
    });
  });

  it('reopens a cancelled registration when the guest registers again on Luma', async () => {
    linked('CANCELLED');
    mockRecordLumaEventRegistration.mockResolvedValue({
      action: 'REOPENED',
      registration: { id: 'reg-1', status: 'PENDING' },
    });
    await expect(
      processLumaGuest({ lumaEventId: 'evt-1', guest: guest() })
    ).resolves.toEqual({ outcome: 'REOPENED' });
  });

  it('does not reopen a cancellation because of a late retry of the original registration', async () => {
    linked('CANCELLED', new Date('2027-01-02T12:00:00Z'));
    await expect(
      processLumaGuest({
        lumaEventId: 'evt-1',
        guest: guest({ registered_at: '2027-01-02T11:55:00Z' }),
      })
    ).resolves.toEqual({ outcome: 'UNCHANGED', registrationIdToPush: 'reg-1' });
    expect(mockRecordLumaEventRegistration).not.toHaveBeenCalled();
  });

  it('keeps the Sundai decision when Luma differs, and asks for Luma to be corrected', async () => {
    linked('DECLINED');
    await expect(
      processLumaGuest({
        lumaEventId: 'evt-1',
        guest: guest({ approval_status: 'approved' }),
      })
    ).resolves.toEqual({ outcome: 'UNCHANGED', registrationIdToPush: 'reg-1' });
    expect(mockCancelPublicEventRegistration).not.toHaveBeenCalled();
    expect(mockRecordLumaEventRegistration).not.toHaveBeenCalled();
  });

  it('ignores events that belong to a different chapter than the webhook', async () => {
    const result = await processLumaGuest({
      lumaEventId: 'evt-1',
      guest: guest(),
      expectedChapterSlug: 'nyc',
    });
    expect(result).toEqual({ outcome: 'EVENT_NOT_LINKED' });
    expect(mockRecordLumaEventRegistration).not.toHaveBeenCalled();
  });
});

describe('reconcileLumaEvent', () => {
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

  it('imports missed guests and silently corrects Luma statuses', async () => {
    mockSyncEventToLuma.mockResolvedValue({
      status: 'unchanged',
      lumaEventId: 'evt-1',
    });
    mockPrisma.lumaEvent.findUnique
      .mockResolvedValueOnce({
        lumaEventId: 'evt-1',
        event: { chapter: { slug: 'boston' } },
      })
      .mockResolvedValue({ event });
    mockRecordLumaEventRegistration.mockResolvedValue({
      action: 'BLOCKED',
      registration: { id: 'reg-1', status: 'BLOCKED' },
    });
    mockPushRegistrationStatusToLuma.mockResolvedValue('PUSHED');
    const client = {
      listAllGuests: jest
        .fn()
        .mockResolvedValue([
          guest(),
          guest({ id: 'gst-2', approval_status: 'declined' }),
        ]),
    };

    const result = await reconcileLumaEvent('event-1', { config, client });
    expect(result).toMatchObject({
      guests: { BLOCKED: 1, NOT_REGISTERED: 1 },
      statusPushes: { pushed: 1, failed: 0 },
    });
    expect(mockPushRegistrationStatusToLuma).toHaveBeenCalledWith(
      'reg-1',
      { sendEmail: false },
      { config, client }
    );
    expect(mockPrisma.lumaWebhookDelivery.updateMany).toHaveBeenCalledWith({
      where: { lumaEventId: 'evt-1', processedAt: null },
      data: { processedAt: expect.any(Date), outcome: 'RECONCILED' },
    });
  });

  it('stops after the event sync when there is no Luma event yet', async () => {
    mockSyncEventToLuma.mockResolvedValue({
      status: 'skipped',
      reason: 'EVENT_NOT_PUBLIC',
    });
    mockPrisma.lumaEvent.findUnique.mockResolvedValue(null);
    const client = { listAllGuests: jest.fn() };
    const result = await reconcileLumaEvent('event-1', { config, client });
    expect(result.event).toEqual({
      status: 'skipped',
      reason: 'EVENT_NOT_PUBLIC',
    });
    expect(client.listAllGuests).not.toHaveBeenCalled();
  });
});
