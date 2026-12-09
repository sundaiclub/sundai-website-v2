const mockListLumaReconcileEventIds = jest.fn();
const mockReconcileLumaEvent = jest.fn();

jest.mock('../../src/lib/lumaGuests', () => ({
  listLumaReconcileEventIds: (...args: unknown[]) =>
    mockListLumaReconcileEventIds(...args),
  reconcileLumaEvent: (...args: unknown[]) => mockReconcileLumaEvent(...args),
}));

const { GET } = require('../../src/app/api/cron/luma-sync/route');

function cronRequest(authorization?: string) {
  return new Request('http://test/api/cron/luma-sync', {
    headers: authorization ? { authorization } : {},
  });
}

describe('GET /api/cron/luma-sync', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      CRON_SECRET: 'cron-secret',
      LUMA_CHAPTER_SLUGS: 'boston',
      LUMA_API_KEY_BOSTON: 'test-key',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('rejects requests without the cron secret', async () => {
    expect((await GET(cronRequest())).status).toBe(401);
    expect((await GET(cronRequest('Bearer wrong'))).status).toBe(401);
    delete process.env.CRON_SECRET;
    expect((await GET(cronRequest('Bearer undefined'))).status).toBe(401);
    expect(mockReconcileLumaEvent).not.toHaveBeenCalled();
  });

  it('skips when Luma is not configured', async () => {
    delete process.env.LUMA_API_KEY_BOSTON;
    const response = await GET(cronRequest('Bearer cron-secret'));
    await expect(response.json()).resolves.toEqual({
      skipped: 'LUMA_NOT_CONFIGURED',
    });
  });

  it('reconciles each upcoming Luma event', async () => {
    mockListLumaReconcileEventIds.mockResolvedValue(['event-1', 'event-2']);
    mockReconcileLumaEvent.mockResolvedValue({ guests: {} });
    const response = await GET(cronRequest('Bearer cron-secret'));
    expect(response.status).toBe(200);
    expect(mockReconcileLumaEvent.mock.calls.map(call => call[0])).toEqual([
      'event-1',
      'event-2',
    ]);
    await expect(response.json()).resolves.toMatchObject({
      eventCount: 2,
      reconciled: 2,
    });
  });
});
