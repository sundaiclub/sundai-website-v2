import { NextResponse } from 'next/server';

const mockRequireSiteAdmin = jest.fn();
const mockLoadMessagingHealth = jest.fn();
const mockLoadSubscriberStats = jest.fn();
const mockLoadAdminCommunicationGroups = jest.fn();
const mockGroupBy = jest.fn();

jest.mock('@/lib/eventManagementApi', () => ({
  requireSiteAdmin: (...args: unknown[]) => mockRequireSiteAdmin(...args),
}));

jest.mock('@/lib/messagingHealth', () => ({
  loadMessagingHealth: (...args: unknown[]) => mockLoadMessagingHealth(...args),
}));

jest.mock('@/lib/subscriberStats', () => {
  const actual = jest.requireActual('@/lib/subscriberStats');
  return {
    ...actual,
    loadSubscriberStats: (...args: unknown[]) =>
      mockLoadSubscriberStats(...args),
  };
});

jest.mock('@/lib/adminCommunications', () => ({
  loadAdminCommunicationGroups: (...args: unknown[]) =>
    mockLoadAdminCommunicationGroups(...args),
}));

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    eventCommunication: {
      groupBy: (...args: unknown[]) => mockGroupBy(...args),
    },
  },
}));

import { GET } from '@/app/api/admin/communications/route';

describe('GET /api/admin/communications', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rejects non-admin callers', async () => {
    mockRequireSiteAdmin.mockResolvedValue({
      response: NextResponse.json({ message: 'Forbidden' }, { status: 403 }),
    });

    const response = await GET(
      new Request('http://localhost/api/admin/communications')
    );

    expect(response.status).toBe(403);
    expect(mockLoadSubscriberStats).not.toHaveBeenCalled();
  });

  it('returns health, subscriber stats, and private cache headers for site admins', async () => {
    mockRequireSiteAdmin.mockResolvedValue({
      actor: { id: 'admin-1' },
      response: null,
    });
    mockGroupBy.mockResolvedValue([]);
    mockLoadAdminCommunicationGroups.mockResolvedValue([]);
    mockLoadMessagingHealth.mockResolvedValue({
      windowDays: 30,
      emailEventsConfigured: true,
      email: {
        sent: 100,
        delivered: 98,
        hardBounces: 1,
        complaints: 0,
        bounceRate: 0.01,
        complaintRate: 0,
        bounceLevel: 'ok',
        complaintLevel: 'ok',
      },
      sms: { sent: 20, failed: 0, failureRate: 0 },
    });
    mockLoadSubscriberStats.mockResolvedValue({
      currentSubscribers: 150,
      emailSubscribers: 145,
      smsSubscribers: 30,
      windowDays: 30,
      window: {
        added: 12,
        unsubscribed: 3,
        emailUnsubscribed: 2,
        smsUnsubscribed: 1,
        preferenceClicks: 4,
        netChange: 9,
      },
      trend: {
        range: '90d',
        granularity: 'day',
        addedInRange: 40,
        unsubscribedInRange: 5,
        emailUnsubscribedInRange: 4,
        smsUnsubscribedInRange: 1,
        netChangeInRange: 35,
        points: [],
      },
    });

    const response = await GET(
      new Request('http://localhost/api/admin/communications?page=1&range=90d')
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mockLoadSubscriberStats).toHaveBeenCalledWith('90d');

    const body = await response.json();
    expect(body.subscribers.currentSubscribers).toBe(150);
    expect(body.subscribers.window.added).toBe(12);
    expect(body.subscribers.window.unsubscribed).toBe(3);
  });
});
