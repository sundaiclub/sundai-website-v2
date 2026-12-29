import prisma from '@/lib/prisma';
import type {
  SubscriberStats,
  SubscriberTrendPoint,
  SubscriberTrendRange,
} from '@/types/delivery-stats';

export const SUBSCRIBER_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKLY_THRESHOLD_DAYS = 120;

type CurrentCountsRow = {
  currentSubscribers: number;
  emailSubscribers: number;
  smsSubscribers: number;
};

type DailyAddedRow = {
  day: string;
  count: number;
};

type DailyUnsubscribedRow = {
  day: string;
  email: number;
  sms: number;
};

type CountRow = {
  count: number;
};

export function parseSubscriberTrendRange(
  value: string | null | undefined
): SubscriberTrendRange {
  if (value === '90d' || value === 'all') return value;
  return '30d';
}

export function utcDayString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseUtcDay(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

function addUtcDays(day: string, delta: number): string {
  return utcDayString(new Date(parseUtcDay(day).getTime() + delta * DAY_MS));
}

function diffUtcDays(startDay: string, endDay: string): number {
  return Math.round(
    (parseUtcDay(endDay).getTime() - parseUtcDay(startDay).getTime()) / DAY_MS
  );
}

function utcWeekStart(day: string): string {
  const date = parseUtcDay(day);
  const offsetFromMonday = (date.getUTCDay() + 6) % 7;
  return addUtcDays(day, -offsetFromMonday);
}

export type SubscriberStatsInput = {
  current: CurrentCountsRow;
  dailyAdded: DailyAddedRow[];
  dailyUnsubscribed: DailyUnsubscribedRow[];
  preferenceClicks30d: number;
};

export function buildSubscriberStats(
  input: SubscriberStatsInput,
  range: SubscriberTrendRange,
  now = new Date()
): SubscriberStats {
  const today = utcDayString(now);
  const windowStartDay = addUtcDays(today, -(SUBSCRIBER_WINDOW_DAYS - 1));

  const addedByDay = new Map<string, number>();
  for (const row of input.dailyAdded) {
    if (row.day <= today) {
      addedByDay.set(row.day, (addedByDay.get(row.day) ?? 0) + row.count);
    }
  }

  const unsubByDay = new Map<string, { email: number; sms: number }>();
  for (const row of input.dailyUnsubscribed) {
    if (row.day <= today) {
      const prev = unsubByDay.get(row.day) ?? { email: 0, sms: 0 };
      unsubByDay.set(row.day, {
        email: prev.email + row.email,
        sms: prev.sms + row.sms,
      });
    }
  }

  let windowAdded = 0;
  let windowEmailUnsub = 0;
  let windowSmsUnsub = 0;
  for (let i = 0; i < SUBSCRIBER_WINDOW_DAYS; i++) {
    const day = addUtcDays(windowStartDay, i);
    windowAdded += addedByDay.get(day) ?? 0;
    const unsub = unsubByDay.get(day);
    if (unsub) {
      windowEmailUnsub += unsub.email;
      windowSmsUnsub += unsub.sms;
    }
  }
  const windowUnsubscribed = windowEmailUnsub + windowSmsUnsub;

  let startDay: string;
  if (range === '30d') {
    startDay = windowStartDay;
  } else if (range === '90d') {
    startDay = addUtcDays(today, -89);
  } else {
    const allDays = [...addedByDay.keys(), ...unsubByDay.keys()].sort();
    startDay =
      allDays[0] && allDays[0] < windowStartDay ? allDays[0] : windowStartDay;
  }

  const spanDays = Math.max(0, diffUtcDays(startDay, today));
  const granularity: 'day' | 'week' =
    range === 'all' && spanDays > WEEKLY_THRESHOLD_DAYS ? 'week' : 'day';

  const bucketMap = new Map<
    string,
    { added: number; emailUnsubscribed: number; smsUnsubscribed: number }
  >();

  if (granularity === 'day') {
    for (let i = 0; i <= spanDays; i++) {
      const day = addUtcDays(startDay, i);
      const unsub = unsubByDay.get(day) ?? { email: 0, sms: 0 };
      bucketMap.set(day, {
        added: addedByDay.get(day) ?? 0,
        emailUnsubscribed: unsub.email,
        smsUnsubscribed: unsub.sms,
      });
    }
  } else {
    const firstWeek = utcWeekStart(startDay);
    const lastWeek = utcWeekStart(today);
    for (let week = firstWeek; week <= lastWeek; week = addUtcDays(week, 7)) {
      bucketMap.set(week, {
        added: 0,
        emailUnsubscribed: 0,
        smsUnsubscribed: 0,
      });
    }
    for (const [day, count] of addedByDay.entries()) {
      if (day < startDay || day > today) continue;
      const bucket = bucketMap.get(utcWeekStart(day));
      if (bucket) bucket.added += count;
    }
    for (const [day, unsub] of unsubByDay.entries()) {
      if (day < startDay || day > today) continue;
      const bucket = bucketMap.get(utcWeekStart(day));
      if (bucket) {
        bucket.emailUnsubscribed += unsub.email;
        bucket.smsUnsubscribed += unsub.sms;
      }
    }
  }

  const dates = [...bucketMap.keys()].sort();
  const points: SubscriberTrendPoint[] = dates.map(date => {
    const bucket = bucketMap.get(date)!;
    const unsubscribed = bucket.emailUnsubscribed + bucket.smsUnsubscribed;
    return {
      date,
      subscribers: 0,
      added: bucket.added,
      unsubscribed,
      emailUnsubscribed: bucket.emailUnsubscribed,
      smsUnsubscribed: bucket.smsUnsubscribed,
    };
  });

  if (points.length > 0) {
    points[points.length - 1].subscribers = Math.max(
      0,
      input.current.currentSubscribers
    );
    for (let i = points.length - 2; i >= 0; i--) {
      const next = points[i + 1];
      points[i].subscribers = Math.max(
        0,
        next.subscribers - next.added + next.unsubscribed
      );
    }
  }

  let addedInRange = 0;
  let emailUnsubscribedInRange = 0;
  let smsUnsubscribedInRange = 0;
  for (const point of points) {
    addedInRange += point.added;
    emailUnsubscribedInRange += point.emailUnsubscribed;
    smsUnsubscribedInRange += point.smsUnsubscribed;
  }
  const unsubscribedInRange = emailUnsubscribedInRange + smsUnsubscribedInRange;

  return {
    currentSubscribers: input.current.currentSubscribers,
    emailSubscribers: input.current.emailSubscribers,
    smsSubscribers: input.current.smsSubscribers,
    windowDays: SUBSCRIBER_WINDOW_DAYS,
    window: {
      added: windowAdded,
      unsubscribed: windowUnsubscribed,
      emailUnsubscribed: windowEmailUnsub,
      smsUnsubscribed: windowSmsUnsub,
      preferenceClicks: input.preferenceClicks30d,
      netChange: windowAdded - windowUnsubscribed,
    },
    trend: {
      range,
      granularity,
      addedInRange,
      unsubscribedInRange,
      emailUnsubscribedInRange,
      smsUnsubscribedInRange,
      netChangeInRange: addedInRange - unsubscribedInRange,
      points,
    },
  };
}

export async function loadSubscriberStats(
  range: SubscriberTrendRange = '30d',
  db = prisma,
  now = new Date()
): Promise<SubscriberStats> {
  const today = utcDayString(now);
  const since30d = parseUtcDay(
    addUtcDays(today, -(SUBSCRIBER_WINDOW_DAYS - 1))
  );

  const [currentRows, dailyAdded, dailyUnsubscribed, prefClickRows] =
    await Promise.all([
      db.$queryRaw<CurrentCountsRow[]>`
        SELECT
          COUNT(*) FILTER (WHERE is_email OR is_sms)::int AS "currentSubscribers",
          COUNT(*) FILTER (WHERE is_email)::int AS "emailSubscribers",
          COUNT(*) FILTER (WHERE is_sms)::int AS "smsSubscribers"
        FROM (
          SELECT
            h.id,
            (
              btrim(COALESCE(h.email, '')) <> ''
              AND BOOL_OR(
                cm.status = 'ACTIVE'
                AND cm."notificationsAllowed" = true
                AND cm."emailNotificationsEnabled" = true
              )
            ) AS is_email,
            (
              btrim(COALESCE(h."phoneNumber", '')) <> ''
              AND BOOL_OR(
                cm.status = 'ACTIVE'
                AND cm."notificationsAllowed" = true
                AND cm."smsNotificationsEnabled" = true
              )
            ) AS is_sms
          FROM "Hacker" h
          JOIN "ChapterMembership" cm ON cm."hackerId" = h.id
          WHERE NOT EXISTS (
            SELECT 1 FROM "UserBan" b
            WHERE b."hackerId" = h.id AND b."revokedAt" IS NULL
          )
          GROUP BY h.id, h.email, h."phoneNumber"
        ) sub
        WHERE is_email OR is_sms
      `,
      db.$queryRaw<DailyAddedRow[]>`
        WITH unsubscribed_hackers AS (
          SELECT DISTINCT "hackerId"
          FROM "EventCommunicationRecipient"
          WHERE "unsubscribedAt" IS NOT NULL
          UNION
          SELECT DISTINCT "hackerId"
          FROM "WeeklyEmailRecipient"
          WHERE "unsubscribedAt" IS NOT NULL
          UNION
          SELECT DISTINCT "hackerId"
          FROM "SmsPreferenceEvent"
          WHERE type = 'STOP' AND "hackerId" IS NOT NULL
        ),
        subscriber_first_seen AS (
          SELECT
            cm."hackerId",
            MIN(COALESCE(cm."joinedAt", cm."createdAt")) AS "subscribedAt"
          FROM "ChapterMembership" cm
          JOIN "Hacker" h ON h.id = cm."hackerId"
          LEFT JOIN unsubscribed_hackers u ON u."hackerId" = cm."hackerId"
          WHERE (
            (
              cm.status = 'ACTIVE'
              AND cm."notificationsAllowed" = true
              AND (
                (cm."emailNotificationsEnabled" = true AND btrim(COALESCE(h.email, '')) <> '')
                OR (cm."smsNotificationsEnabled" = true AND btrim(COALESCE(h."phoneNumber", '')) <> '')
              )
            )
            OR u."hackerId" IS NOT NULL
          )
          AND NOT EXISTS (
            SELECT 1 FROM "UserBan" b
            WHERE b."hackerId" = h.id AND b."revokedAt" IS NULL
          )
          GROUP BY cm."hackerId"
        )
        SELECT
          TO_CHAR(DATE_TRUNC('day', "subscribedAt"), 'YYYY-MM-DD') AS day,
          COUNT(*)::int AS count
        FROM subscriber_first_seen
        WHERE "subscribedAt" <= ${now}
        GROUP BY 1
        ORDER BY 1 ASC
      `,
      db.$queryRaw<DailyUnsubscribedRow[]>`
        SELECT
          day,
          SUM(email)::int AS email,
          SUM(sms)::int AS sms
        FROM (
          SELECT
            TO_CHAR(DATE_TRUNC('day', "unsubscribedAt"), 'YYYY-MM-DD') AS day,
            1 AS email,
            0 AS sms
          FROM "EventCommunicationRecipient"
          WHERE "unsubscribedAt" IS NOT NULL AND "unsubscribedAt" <= ${now}
          UNION ALL
          SELECT
            TO_CHAR(DATE_TRUNC('day', "unsubscribedAt"), 'YYYY-MM-DD') AS day,
            1 AS email,
            0 AS sms
          FROM "WeeklyEmailRecipient"
          WHERE "unsubscribedAt" IS NOT NULL AND "unsubscribedAt" <= ${now}
          UNION ALL
          SELECT
            TO_CHAR(DATE_TRUNC('day', "receivedAt"), 'YYYY-MM-DD') AS day,
            0 AS email,
            1 AS sms
          FROM "SmsPreferenceEvent"
          WHERE type = 'STOP' AND "receivedAt" <= ${now}
        ) events
        GROUP BY day
        ORDER BY day ASC
      `,
      db.$queryRaw<CountRow[]>`
        SELECT COUNT(DISTINCT COALESCE(c."eventRecipientId", c."weeklyRecipientId", c.id))::int AS count
        FROM "MessageLinkClick" c
        JOIN "MessageLink" l ON l.id = c."linkId"
        WHERE l.kind = 'PREFERENCES'
          AND c."isBot" = false
          AND c."clickedAt" >= ${since30d}
          AND c."clickedAt" <= ${now}
      `,
    ]);

  const current = currentRows[0] ?? {
    currentSubscribers: 0,
    emailSubscribers: 0,
    smsSubscribers: 0,
  };
  const preferenceClicks30d = prefClickRows[0]?.count ?? 0;

  return buildSubscriberStats(
    {
      current,
      dailyAdded,
      dailyUnsubscribed,
      preferenceClicks30d,
    },
    range,
    now
  );
}
