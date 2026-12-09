import { createHmac } from 'crypto';

const mockPrisma = {
  lumaWebhookDelivery: { upsert: jest.fn(), update: jest.fn() },
};
const mockProcessLumaGuest = jest.fn();
const mockScheduleLumaStatusPush = jest.fn();

jest.mock('../../src/lib/prisma', () => ({
  __esModule: true,
  default: mockPrisma,
}));
jest.mock('../../src/lib/lumaGuests', () => ({
  processLumaGuest: (...args: unknown[]) => mockProcessLumaGuest(...args),
}));
jest.mock('../../src/lib/lumaStatusPush', () => ({
  scheduleLumaStatusPush: (...args: unknown[]) =>
    mockScheduleLumaStatusPush(...args),
}));

const {
  POST,
} = require('../../src/app/api/webhooks/luma/[chapterSlug]/route');

const bostonSecret = 'whsec_boston_secret';
const nycSecret = 'whsec_nyc_secret';
const bostonProps = { params: Promise.resolve({ chapterSlug: 'boston' }) };
const nycProps = { params: Promise.resolve({ chapterSlug: 'nyc' }) };
const guest = {
  id: 'gst-1',
  user_email: 'guest@example.test',
  user_name: 'Test Guest',
  approval_status: 'pending_approval',
  event: { id: 'evt-1' },
};

function lumaRequest(
  payload: unknown,
  options: {
    signature?: string;
    webhookId?: string | null;
    secret?: string;
  } = {}
) {
  const rawBody = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature =
    options.signature ??
    createHmac('sha256', options.secret ?? bostonSecret)
      .update(`${timestamp}.${rawBody}`)
      .digest('hex');
  const headers = new Headers({
    'webhook-signature': `t=${timestamp},v1=${signature}`,
  });
  if (options.webhookId !== null) {
    headers.set('webhook-id', options.webhookId ?? 'wh-1');
  }
  return {
    headers,
    text: jest.fn().mockResolvedValue(rawBody),
  } as unknown as Request;
}

describe('POST /api/webhooks/luma/[chapterSlug]', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      LUMA_CHAPTER_SLUGS: 'boston,nyc',
      LUMA_API_KEY_BOSTON: 'boston-key',
      LUMA_WEBHOOK_SECRET_BOSTON: bostonSecret,
      LUMA_API_KEY_NYC: 'nyc-key',
      LUMA_WEBHOOK_SECRET_NYC: nycSecret,
    };
    mockPrisma.lumaWebhookDelivery.upsert.mockResolvedValue({
      processedAt: null,
    });
    mockPrisma.lumaWebhookDelivery.update.mockResolvedValue({});
    mockProcessLumaGuest.mockResolvedValue({ outcome: 'CREATED' });
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('returns 503 when Luma webhooks are not configured for the chapter', async () => {
    delete process.env.LUMA_WEBHOOK_SECRET_BOSTON;
    const response = await POST(
      lumaRequest({ type: 'guest.registered', data: guest }),
      bostonProps
    );
    expect(response.status).toBe(503);

    const unknownChapter = await POST(
      lumaRequest({ type: 'guest.registered', data: guest }),
      { params: Promise.resolve({ chapterSlug: 'sf' }) }
    );
    expect(unknownChapter.status).toBe(503);
  });

  it('verifies each chapter with its own webhook secret', async () => {
    const wrongChapterSecret = await POST(
      lumaRequest(
        { type: 'guest.registered', data: guest },
        { secret: bostonSecret }
      ),
      nycProps
    );
    expect(wrongChapterSecret.status).toBe(401);

    const rightChapterSecret = await POST(
      lumaRequest(
        { type: 'guest.registered', data: guest },
        { secret: nycSecret }
      ),
      nycProps
    );
    expect(rightChapterSecret.status).toBe(200);
    expect(mockProcessLumaGuest).toHaveBeenCalledWith({
      lumaEventId: 'evt-1',
      guest,
      ownChange: false,
      expectedChapterSlug: 'nyc',
    });
  });

  it('rejects an invalid signature before reading the payload', async () => {
    const response = await POST(
      lumaRequest(
        { type: 'guest.registered', data: guest },
        { signature: 'f'.repeat(64) }
      ),
      bostonProps
    );
    expect(response.status).toBe(401);
    expect(mockPrisma.lumaWebhookDelivery.upsert).not.toHaveBeenCalled();
    expect(mockProcessLumaGuest).not.toHaveBeenCalled();
  });

  it('requires a Webhook-Id for deduplication', async () => {
    const response = await POST(
      lumaRequest(
        { type: 'guest.registered', data: guest },
        { webhookId: null }
      ),
      bostonProps
    );
    expect(response.status).toBe(400);
  });

  it('ignores event types other than guest registrations and updates', async () => {
    const response = await POST(
      lumaRequest({ type: 'event.updated', data: {} }),
      bostonProps
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ignored: true });
    expect(mockProcessLumaGuest).not.toHaveBeenCalled();
  });

  it('processes a new guest once and records the outcome without the payload', async () => {
    const response = await POST(
      lumaRequest({ type: 'guest.registered', data: guest }),
      bostonProps
    );
    expect(response.status).toBe(200);
    expect(mockPrisma.lumaWebhookDelivery.upsert).toHaveBeenCalledWith({
      where: { id: 'wh-1' },
      create: { id: 'wh-1', type: 'guest.registered', lumaEventId: 'evt-1' },
      update: {},
      select: { processedAt: true },
    });
    expect(mockProcessLumaGuest).toHaveBeenCalledWith({
      lumaEventId: 'evt-1',
      guest,
      ownChange: false,
      expectedChapterSlug: 'boston',
    });
    expect(mockPrisma.lumaWebhookDelivery.update).toHaveBeenCalledWith({
      where: { id: 'wh-1' },
      data: { outcome: 'CREATED', processedAt: expect.any(Date), error: null },
    });
    expect(
      JSON.stringify(mockPrisma.lumaWebhookDelivery.update.mock.calls)
    ).not.toContain('guest@example.test');
  });

  it('skips a delivery that was already processed', async () => {
    mockPrisma.lumaWebhookDelivery.upsert.mockResolvedValue({
      processedAt: new Date(),
    });
    const response = await POST(
      lumaRequest({ type: 'guest.updated', data: guest }),
      bostonProps
    );
    await expect(response.json()).resolves.toEqual({ duplicate: true });
    expect(mockProcessLumaGuest).not.toHaveBeenCalled();
  });

  it('marks changes made by an API key as Sundai’s own', async () => {
    await POST(
      lumaRequest({
        type: 'guest.updated',
        actor: { type: 'api_key', api_key_id: 'apik-1' },
        data: guest,
      }),
      bostonProps
    );
    expect(mockProcessLumaGuest).toHaveBeenCalledWith(
      expect.objectContaining({
        ownChange: true,
        expectedChapterSlug: 'boston',
      })
    );
  });

  it('schedules a silent Luma correction when Sundai’s status differs', async () => {
    mockProcessLumaGuest.mockResolvedValue({
      outcome: 'BLOCKED',
      registrationIdToPush: 'reg-1',
    });
    await POST(
      lumaRequest({ type: 'guest.registered', data: guest }),
      bostonProps
    );
    expect(mockScheduleLumaStatusPush).toHaveBeenCalledWith('reg-1', {
      sendEmail: false,
    });
  });

  it('returns 500 so Luma retries when processing fails', async () => {
    mockProcessLumaGuest.mockRejectedValue(new Error('database unavailable'));
    const response = await POST(
      lumaRequest({ type: 'guest.registered', data: guest }),
      bostonProps
    );
    expect(response.status).toBe(500);
    expect(mockPrisma.lumaWebhookDelivery.update).toHaveBeenCalledWith({
      where: { id: 'wh-1' },
      data: { error: 'database unavailable' },
    });
  });
});
