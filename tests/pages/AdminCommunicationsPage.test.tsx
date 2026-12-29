import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AdminCommunicationsPage from '../../src/app/admin/communications/page';

jest.mock('../../src/app/contexts/ThemeContext', () => ({
  useTheme: () => ({ isDarkMode: true, toggleDarkMode: jest.fn() }),
}));

jest.mock('../../src/app/contexts/UserContext', () => ({
  useUserContext: () => ({
    isAdmin: true,
    loading: false,
    userInfo: { id: 'admin-1', name: 'Site Admin' },
  }),
}));

const basePayload = (range: '30d' | '90d' | 'all' = '30d') => ({
  page: 1,
  pageSize: 50,
  total: 0,
  items: [],
  health: {
    windowDays: 30,
    emailEventsConfigured: true,
    email: {
      sent: 500,
      delivered: 495,
      hardBounces: 2,
      complaints: 0,
      bounceRate: 0.004,
      complaintRate: 0,
      bounceLevel: 'ok',
      complaintLevel: 'ok',
    },
    sms: { sent: 100, failed: 1, failureRate: 0.01 },
  },
  subscribers: {
    currentSubscribers: 320,
    emailSubscribers: 310,
    smsSubscribers: 75,
    windowDays: 30,
    window: {
      added: 28,
      unsubscribed: 4,
      emailUnsubscribed: 3,
      smsUnsubscribed: 1,
      preferenceClicks: 6,
      netChange: 24,
    },
    trend: {
      range,
      granularity: range === 'all' ? 'week' : 'day',
      addedInRange: range === '90d' ? 85 : 28,
      unsubscribedInRange: range === '90d' ? 9 : 4,
      emailUnsubscribedInRange: range === '90d' ? 7 : 3,
      smsUnsubscribedInRange: range === '90d' ? 2 : 1,
      netChangeInRange: range === '90d' ? 76 : 24,
      points: [
        {
          date: '2026-12-28',
          subscribers: 317,
          added: 5,
          unsubscribed: 1,
          emailUnsubscribed: 1,
          smsUnsubscribed: 0,
        },
        {
          date: '2026-12-29',
          subscribers: 320,
          added: 4,
          unsubscribed: 1,
          emailUnsubscribed: 0,
          smsUnsubscribed: 1,
        },
      ],
    },
  },
});

describe('AdminCommunicationsPage', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('renders the subscriber growth chart above sending health and shows growth and unsubscribe numbers', async () => {
    const fetchMock = jest.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      const range = url.includes('range=90d') ? '90d' : '30d';
      return Promise.resolve({
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue(basePayload(range)),
      } as unknown as Response);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<AdminCommunicationsPage />);

    const chartHeading = await screen.findByRole('heading', {
      name: 'Subscriber growth & unsubscribes',
    });
    const healthHeading = screen.getByRole('heading', {
      name: /Sending health · last 30 days/i,
    });

    // Chart appears above sending health in DOM order.
    expect(
      chartHeading.compareDocumentPosition(healthHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    expect(
      screen.getByRole('img', {
        name: 'Subscriber growth and unsubscribes over time',
      })
    ).toBeInTheDocument();

    // Growth and subtraction numbers inside sending health.
    expect(screen.getByText('+28')).toBeInTheDocument();
    expect(screen.getByText('−4')).toBeInTheDocument();
    expect(screen.getByText('+24')).toBeInTheDocument();
    expect(
      screen.getByText(/3 email · 1 SMS STOP · 6 pref clicks/i)
    ).toBeInTheDocument();

    // Switching the chart range refetches with range=90d.
    fireEvent.click(screen.getByRole('button', { name: '90 days' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/admin/communications?page=1&range=90d'
      )
    );
    expect(await screen.findByText('+85 new')).toBeInTheDocument();
  });
});
