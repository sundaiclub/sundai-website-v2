import type { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { isUuid } from '@/lib/messageRecipients';
import { publicUrl } from '@/lib/siteUrl';

// Email templates link to this shared address. Each person's copy links to
// their own page, /email/preferences/<token>, which opens without sign-in.
// The token is the random ID of the member's EmailPreferenceLink row, so one
// link works for every email they get, including test sends.
export const EMAIL_PREFERENCES_PATH = '/email/preferences';
export const emailPreferencesUrl = () => publicUrl(EMAIL_PREFERENCES_PATH);
export const preferencesPageUrl = (token: string) =>
  publicUrl(`${EMAIL_PREFERENCES_PATH}/${encodeURIComponent(token)}`);

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Replaces the shared preferences address with the member's own page.
export function personalizePreferenceLinks(text: string, token: string) {
  const pattern = new RegExp(
    `${escapeRegExp(emailPreferencesUrl())}(?![\\w/-])`,
    'g'
  );
  return text.replace(pattern, preferencesPageUrl(token));
}

type TokenDb = Pick<Prisma.TransactionClient, 'emailPreferenceLink'>;

// The preferences token of each member, created on first use.
export async function preferenceTokens(db: TokenDb, hackerIds: string[]) {
  const ids = [...new Set(hackerIds)];
  if (!ids.length) return new Map<string, string>();
  await db.emailPreferenceLink.createMany({
    data: ids.map(hackerId => ({ hackerId })),
    skipDuplicates: true,
  });
  const rows = await db.emailPreferenceLink.findMany({
    where: { hackerId: { in: ids } },
    select: { id: true, hackerId: true },
  });
  return new Map(rows.map(row => [row.hackerId, row.id]));
}

export async function preferenceToken(db: TokenDb, hackerId: string) {
  return (await preferenceTokens(db, [hackerId])).get(hackerId)!;
}

async function tokenOwner(token: string, db: TokenDb) {
  if (!isUuid(token)) return null;
  const row = await db.emailPreferenceLink.findUnique({
    where: { id: token },
    select: { hackerId: true },
  });
  return row?.hackerId ?? null;
}

export type EmailPreferenceChapter = {
  id: string;
  name: string;
  slug: string;
  email: boolean;
  sms: boolean;
};

async function chapterChoices(
  hackerId: string,
  db: Pick<typeof prisma, 'chapterMembership'>
): Promise<EmailPreferenceChapter[]> {
  const memberships = await db.chapterMembership.findMany({
    where: { hackerId, status: 'ACTIVE' },
    select: {
      notificationsAllowed: true,
      emailNotificationsEnabled: true,
      smsNotificationsEnabled: true,
      chapter: { select: { id: true, name: true, slug: true } },
    },
    orderBy: { chapter: { name: 'asc' } },
  });
  return memberships.map(membership => ({
    ...membership.chapter,
    email:
      membership.notificationsAllowed && membership.emailNotificationsEnabled,
    sms: membership.notificationsAllowed && membership.smsNotificationsEnabled,
  }));
}

// The chapter notification choices of the member a token belongs to. No
// contact details are returned: the token is the only credential.
export async function loadPreferences(
  token: string,
  db = prisma
): Promise<{ chapters: EmailPreferenceChapter[] } | null> {
  const hackerId = await tokenOwner(token, db);
  if (!hackerId) return null;
  return { chapters: await chapterChoices(hackerId, db) };
}

export type EmailPreferenceChange = {
  chapterId: string;
  email: boolean;
  sms: boolean;
};

export function parsePreferenceChanges(
  value: unknown
): EmailPreferenceChange[] | null {
  const chapters = (value as { chapters?: unknown } | null)?.chapters;
  if (!Array.isArray(chapters) || !chapters.length || chapters.length > 100)
    return null;
  const changes: EmailPreferenceChange[] = [];
  for (const item of chapters) {
    const { chapterId, email, sms } = (item ?? {}) as Record<string, unknown>;
    if (
      typeof chapterId !== 'string' ||
      typeof email !== 'boolean' ||
      typeof sms !== 'boolean'
    )
      return null;
    changes.push({ chapterId, email, sms });
  }
  return changes;
}

// Saves choices made with a preferences token. The link can turn email on or
// off and turn SMS off. Turning SMS on needs signed-in consent, so a request
// for SMS on a chapter where it is off is rejected.
export async function updatePreferences(
  token: string,
  changes: EmailPreferenceChange[],
  db = prisma
) {
  const hackerId = await tokenOwner(token, db);
  if (!hackerId) return { status: 404 as const };
  return db.$transaction(async tx => {
    const memberships = await tx.chapterMembership.findMany({
      where: {
        hackerId,
        status: 'ACTIVE',
        chapterId: { in: changes.map(change => change.chapterId) },
      },
      select: {
        id: true,
        chapterId: true,
        notificationsAllowed: true,
        smsNotificationsEnabled: true,
      },
    });
    const byChapter = new Map(memberships.map(row => [row.chapterId, row]));
    for (const change of changes) {
      const membership = byChapter.get(change.chapterId);
      if (!membership) return { status: 404 as const };
      const smsOn =
        membership.notificationsAllowed && membership.smsNotificationsEnabled;
      if (change.sms && !smsOn) return { status: 400 as const };
    }
    for (const change of changes) {
      const membership = byChapter.get(change.chapterId)!;
      await tx.chapterMembership.update({
        where: { id: membership.id },
        data: {
          notificationsAllowed: change.email || change.sms,
          emailNotificationsEnabled: change.email,
          ...(change.sms
            ? {}
            : {
                smsNotificationsEnabled: false,
                smsConsentAt: null,
                smsConsentVersion: null,
              }),
        },
      });
    }
    return {
      status: 200 as const,
      chapters: await chapterChoices(hackerId, tx),
    };
  });
}
