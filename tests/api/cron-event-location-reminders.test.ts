const mockListDueLocationReminderEventIds = jest.fn();
const mockSendEventLocationReminder = jest.fn();
const mockGetEventDeliveryAvailability = jest.fn();

jest.mock('../../src/lib/eventLocationReminders', () => ({
  listDueLocationReminderEventIds: (...args: unknown[]) =>
    mockListDueLocationReminderEventIds(...args),
  sendEventLocationReminder: (...args: unknown[]) =>
    mockSendEventLocationReminder(...args),
}));

jest.mock('../../src/lib/eventDelivery', () => ({
  getEventDeliveryAvailability: (...args: unknown[]) =>
    mockGetEventDeliveryAvailability(...args),
}));

const {
  GET,
} = require('../../src/app/api/cron/event-location-reminders/route');

function cronRequest(authorization?: string) {
  return new Request('http://test/api/cron/event-location-reminders', {
    headers: authorization ? { authorization } : {},
  });
}

describe('GET /api/cron/event-location-reminders', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      CRON_SECRET: 'cron-secret',
    };
    mockGetEventDeliveryAvailability.mockReturnValue({
      email: true,
      sms: true,
    });
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('rejects requests without the cron secret', async () => {
    expect((await GET(cronRequest())).status).toBe(401);
    expect((await GET(cronRequest('Bearer wrong'))).status).toBe(401);
    delete process.env.CRON_SECRET;
    expect((await GET(cronRequest('Bearer undefined'))).status).toBe(401);
    expect(mockSendEventLocationReminder).not.toHaveBeenCalled();
  });

  it('skips when neither email nor SMS delivery is configured', async () => {
    mockGetEventDeliveryAvailability.mockReturnValue({
      email: false,
      sms: false,
    });
    const response = await GET(cronRequest('Bearer cron-secret'));
    await expect(response.json()).resolves.toEqual({
      skipped: 'DELIVERY_NOT_CONFIGURED',
    });
    expect(mockListDueLocationReminderEventIds).not.toHaveBeenCalled();
  });

  it('processes each due event starting within 2 hours', async () => {
    mockListDueLocationReminderEventIds.mockResolvedValue([
      'event-1',
      'event-2',
    ]);
    mockSendEventLocationReminder.mockResolvedValue({
      status: 'processed',
      sendGroupId: 'group-1',
      emailRecipients: 5,
      smsRecipients: 3,
    });

    const response = await GET(cronRequest('Bearer cron-secret'));
    expect(response.status).toBe(200);
    expect(
      mockSendEventLocationReminder.mock.calls.map(call => call[0])
    ).toEqual(['event-1', 'event-2']);
    await expect(response.json()).resolves.toMatchObject({
      eventCount: 2,
      processed: 2,
    });
  });
});
