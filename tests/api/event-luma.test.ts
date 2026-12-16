import { NextResponse } from 'next/server';

const mockPrisma = {
  event: { findUnique: jest.fn() },
  lumaGuest: { count: jest.fn() },
  lumaWebhookDelivery: { count: jest.fn() },
};
const mockRequireEventWorkspaceAccess = jest.fn();
const mockRequireEventSettingsManager = jest.fn();
const mockReconcileLumaEvent = jest.fn();

jest.mock('../../src/lib/prisma', () => ({
  __esModule: true,
  default: mockPrisma,
}));
jest.mock('../../src/lib/eventManagementApi', () => ({
  requireEventWorkspaceAccess: (...args: unknown[]) =>
    mockRequireEventWorkspaceAccess(...args),
  requireEventSettingsManager: (...args: unknown[]) =>
    mockRequireEventSettingsManager(...args),
}));
jest.mock('../../src/lib/lumaGuests', () => ({
  ...jest.requireActual('../../src/lib/lumaGuests'),
  reconcileLumaEvent: (...args: unknown[]) => mockReconcileLumaEvent(...args),
}));

const { GET, POST } = require('../../src/app/api/events/[eventId]/luma/route');

const props = { params: Promise.resolve({ eventId: 'event-1' }) };
const unauthorized = () => new NextResponse('Unauthorized', { status: 401 });
const forbidden = () => new NextResponse('Forbidden', { status: 403 });

describe('/api/events/[eventId]/luma', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      LUMA_CHAPTER_SLUGS: 'boston',
      LUMA_API_KEY_BOSTON: 'test-key',
    };
    mockRequireEventWorkspaceAccess.mockResolvedValue({
      hacker: { id: 'mc-1' },
      event: { id: 'event-1', chapterId: 'chapter-boston-uuid' },
      response: null,
    });
    mockRequireEventSettingsManager.mockResolvedValue({
      hacker: { id: 'mc-1' },
      event: { id: 'event-1', chapterId: 'chapter-boston-uuid' },
      response: null,
    });
    mockPrisma.event.findUnique.mockResolvedValue({
      chapterId: 'chapter-boston-uuid',
      status: 'PUBLISHED',
      visibility: 'PUBLIC',
      startTime: new Date('2999-01-01T00:00:00Z'),
      endTime: null,
      chapter: { slug: 'boston', status: 'ACTIVE', accessMode: 'PUBLIC' },
      lumaEvent: {
        lumaEventId: 'evt-1',
        url: 'https://luma.com/abc',
        syncedAt: new Date('2027-01-01T00:00:00Z'),
        syncError: null,
      },
    });
    mockPrisma.lumaGuest.count
      .mockResolvedValueOnce(12)
      .mockResolvedValueOnce(1);
    mockPrisma.lumaWebhookDelivery.count.mockResolvedValue(2);
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('rejects anonymous users and people outside the event workspace', async () => {
    mockRequireEventWorkspaceAccess.mockResolvedValueOnce({
      response: unauthorized(),
    });
    expect((await GET(new Request('http://test'), props)).status).toBe(401);

    mockRequireEventWorkspaceAccess.mockResolvedValueOnce({
      response: forbidden(),
    });
    expect((await GET(new Request('http://test'), props)).status).toBe(403);
    expect(mockPrisma.event.findUnique).not.toHaveBeenCalled();
  });

  it('returns counts and sync health with private caching and no guest details', async () => {
    const response = await GET(new Request('http://test'), props);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const body = await response.json();
    expect(body).toEqual({
      configured: true,
      chapterEnabled: true,
      publishable: true,
      ended: false,
      forcePrivate: true,
      lumaEvent: {
        url: 'https://luma.com/abc',
        syncedAt: '2027-01-01T00:00:00.000Z',
        syncError: null,
        creating: false,
        createFailed: false,
      },
      guests: { linked: 12, statusErrors: 1 },
      webhookProblems: 2,
    });
  });

  it('reports a failed Luma event creation with its error', async () => {
    mockPrisma.event.findUnique.mockResolvedValueOnce({
      chapterId: 'chapter-boston-uuid',
      status: 'PUBLISHED',
      visibility: 'PUBLIC',
      startTime: new Date('2020-01-01T00:00:00Z'),
      endTime: new Date('2020-01-02T00:00:00Z'),
      chapter: { slug: 'boston', status: 'ACTIVE', accessMode: 'PUBLIC' },
      lumaEvent: {
        lumaEventId: 'pending:abc',
        url: null,
        syncedAt: null,
        syncError: 'Luma API 400 bad question',
      },
    });
    const body = await (await GET(new Request('http://test'), props)).json();
    expect(body.lumaEvent).toEqual({
      url: null,
      syncedAt: null,
      syncError: 'Luma API 400 bad question',
      creating: false,
      createFailed: true,
    });
    expect(body.guests).toEqual({ linked: 0, statusErrors: 0 });
    expect(body.ended).toBe(true);
  });

  it('reports forcePrivate as false when LUMA_FORCE_PRIVATE=false', async () => {
    process.env.LUMA_FORCE_PRIVATE = 'false';
    const response = await GET(new Request('http://test'), props);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.forcePrivate).toBe(false);
  });

  it('lets only event settings managers run a sync', async () => {
    mockRequireEventSettingsManager.mockResolvedValueOnce({
      response: forbidden(),
    });
    expect((await POST(new Request('http://test'), props)).status).toBe(403);
    expect(mockReconcileLumaEvent).not.toHaveBeenCalled();
  });

  it('refuses to sync chapters where Luma is off', async () => {
    mockPrisma.event.findUnique.mockResolvedValueOnce({
      chapter: { slug: 'nyc' },
    });
    const response = await POST(new Request('http://test'), props);
    expect(response.status).toBe(409);
    expect(mockReconcileLumaEvent).not.toHaveBeenCalled();
  });

  it('reconciles the event and returns the new status', async () => {
    mockReconcileLumaEvent.mockResolvedValue({
      event: { status: 'unchanged', lumaEventId: 'evt-1' },
      guests: { CREATED: 2 },
      statusPushes: { pushed: 0, failed: 0 },
    });
    const response = await POST(new Request('http://test'), props);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.result.guests).toEqual({ CREATED: 2 });
    expect(body.status.guests.linked).toBe(12);
  });
});
