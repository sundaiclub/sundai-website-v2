import {
  buildSubscriberStats,
  loadSubscriberStats,
  parseSubscriberTrendRange,
} from '@/lib/subscriberStats';

describe('subscriber stats', () => {
  const now = new Date('2026-12-29T18:00:00.000Z');

  it('parses valid trend ranges and falls back to 30d', () => {
    expect(parseSubscriberTrendRange('30d')).toBe('30d');
    expect(parseSubscriberTrendRange('90d')).toBe('90d');
    expect(parseSubscriberTrendRange('all')).toBe('all');
    expect(parseSubscriberTrendRange('7d')).toBe('30d');
    expect(parseSubscriberTrendRange(null)).toBe('30d');
  });

  it('builds a 30-day daily series anchored to current active subscribers', () => {
    const stats = buildSubscriberStats(
      {
        current: {
          currentSubscribers: 120,
          emailSubscribers: 115,
          smsSubscribers: 35,
        },
        dailyAdded: [
          { day: '2026-11-15', count: 50 },
          { day: '2026-12-20', count: 10 },
          { day: '2026-12-28', count: 15 },
          { day: '2026-12-29', count: 5 },
        ],
        dailyUnsubscribed: [
          { day: '2026-11-16', email: 2, sms: 0 },
          { day: '2026-12-21', email: 3, sms: 1 },
          { day: '2026-12-29', email: 1, sms: 0 },
        ],
        preferenceClicks30d: 7,
      },
      '30d',
      now
    );

    expect(stats.currentSubscribers).toBe(120);
    expect(stats.emailSubscribers).toBe(115);
    expect(stats.smsSubscribers).toBe(35);
    expect(stats.windowDays).toBe(30);
    expect(stats.window).toEqual({
      added: 30,
      unsubscribed: 5,
      emailUnsubscribed: 4,
      smsUnsubscribed: 1,
      preferenceClicks: 7,
      netChange: 25,
    });

    expect(stats.trend.range).toBe('30d');
    expect(stats.trend.granularity).toBe('day');
    expect(stats.trend.points).toHaveLength(30);
    expect(stats.trend.points[0].date).toBe('2026-11-30');
    expect(stats.trend.points[29].date).toBe('2026-12-29');

    // Final point matches current active subscribers exactly.
    expect(stats.trend.points[29].subscribers).toBe(120);
    // Dec 28 ended at 120 - 5 + 1 = 116.
    expect(stats.trend.points[28].subscribers).toBe(116);
    // First point (Nov 30) matches 120 - 30 + 5 = 95.
    expect(stats.trend.points[0].subscribers).toBe(95);
    expect(stats.trend.addedInRange).toBe(30);
    expect(stats.trend.unsubscribedInRange).toBe(5);
    expect(stats.trend.netChangeInRange).toBe(25);
  });

  it('aggregates all-time history into weekly buckets when spanning over 120 days', () => {
    const stats = buildSubscriberStats(
      {
        current: {
          currentSubscribers: 200,
          emailSubscribers: 190,
          smsSubscribers: 40,
        },
        dailyAdded: [
          { day: '2026-06-03', count: 80 },
          { day: '2026-06-05', count: 20 },
          { day: '2026-12-28', count: 10 },
        ],
        dailyUnsubscribed: [
          { day: '2026-06-04', email: 4, sms: 1 },
          { day: '2026-12-29', email: 2, sms: 0 },
        ],
        preferenceClicks30d: 3,
      },
      'all',
      now
    );

    expect(stats.trend.granularity).toBe('week');
    expect(stats.trend.points[0].date).toBe('2026-06-01');
    expect(stats.trend.points[0].added).toBe(100);
    expect(stats.trend.points[0].unsubscribed).toBe(5);
    const lastPoint = stats.trend.points[stats.trend.points.length - 1];
    expect(lastPoint.date).toBe('2026-12-28');
    expect(lastPoint.added).toBe(10);
    expect(lastPoint.unsubscribed).toBe(2);
    expect(lastPoint.subscribers).toBe(200);
    expect(stats.window).toEqual({
      added: 10,
      unsubscribed: 2,
      emailUnsubscribed: 2,
      smsUnsubscribed: 0,
      preferenceClicks: 3,
      netChange: 8,
    });
  });

  it('handles empty databases without negative subscriber totals', () => {
    const stats = buildSubscriberStats(
      {
        current: {
          currentSubscribers: 0,
          emailSubscribers: 0,
          smsSubscribers: 0,
        },
        dailyAdded: [],
        dailyUnsubscribed: [],
        preferenceClicks30d: 0,
      },
      '90d',
      now
    );

    expect(stats.trend.points).toHaveLength(90);
    expect(stats.trend.points.every(point => point.subscribers === 0)).toBe(
      true
    );
    expect(stats.window.netChange).toBe(0);
  });

  it('loads aggregate counts from database queries', async () => {
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([
        { currentSubscribers: 42, emailSubscribers: 40, smsSubscribers: 12 },
      ])
      .mockResolvedValueOnce([{ day: '2026-12-28', count: 4 }])
      .mockResolvedValueOnce([{ day: '2026-12-29', email: 1, sms: 1 }])
      .mockResolvedValueOnce([{ count: 5 }]);

    const stats = await loadSubscriberStats(
      '30d',
      { $queryRaw: queryRaw } as never,
      now
    );

    expect(queryRaw).toHaveBeenCalledTimes(4);
    expect(stats.currentSubscribers).toBe(42);
    expect(stats.window).toEqual({
      added: 4,
      unsubscribed: 2,
      emailUnsubscribed: 1,
      smsUnsubscribed: 1,
      preferenceClicks: 5,
      netChange: 2,
    });
  });
});
