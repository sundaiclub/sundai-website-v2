import prisma from '@/lib/prisma';
import {
  recipientOwner,
  recipientToken,
  type RecipientRef,
} from '@/lib/messageRecipients';
import { publicUrl } from '@/lib/siteUrl';

// Email templates link to this shared address. Each recipient's copy links to
// their own page, /email/preferences/<recipient token>, which opens without
// sign-in. The token is the random ID of one recipient row.
export const EMAIL_PREFERENCES_PATH = '/email/preferences';
export const emailPreferencesUrl = () => publicUrl(EMAIL_PREFERENCES_PATH);
export const recipientPreferencesUrl = (ref: RecipientRef) =>
  publicUrl(`${EMAIL_PREFERENCES_PATH}/${recipientToken(ref)}`);

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Replaces the shared preferences address with the recipient's own page.
export function personalizePreferenceLinks(text: string, ref: RecipientRef) {
  const pattern = new RegExp(
    `${escapeRegExp(emailPreferencesUrl())}(?![\\w/-])`,
    'g'
  );
  return text.replace(pattern, recipientPreferencesUrl(ref));
}

export type EmailPreferenceChapter = {
  id: string;
  name: string;
  slug: string;
  email: boolean;
  sms: boolean;
};

// The chapter notification choices of the person who received a message. The
// chapter of an event message is listed first.
export async function loadRecipientPreferences(
  ref: RecipientRef,
  db = prisma
): Promise<{ chapters: EmailPreferenceChapter[] } | null> {
  const owner = await recipientOwner(ref, db);
  if (!owner) return null;
  const memberships = await db.chapterMembership.findMany({
    where: { hackerId: owner.hackerId, status: 'ACTIVE' },
    select: {
      notificationsAllowed: true,
      emailNotificationsEnabled: true,
      smsNotificationsEnabled: true,
      chapter: { select: { id: true, name: true, slug: true } },
    },
    orderBy: { chapter: { name: 'asc' } },
  });
  const chapters = memberships.map(membership => ({
    ...membership.chapter,
    email:
      membership.notificationsAllowed && membership.emailNotificationsEnabled,
    sms: membership.notificationsAllowed && membership.smsNotificationsEnabled,
  }));
  const focus = chapters.findIndex(chapter => chapter.id === owner.chapterId);
  if (focus > 0) chapters.unshift(...chapters.splice(focus, 1));
  return { chapters };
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

// Saves choices made with a recipient token. The link can turn email on or
// off and turn SMS off. Turning SMS on needs signed-in consent, so a request
// for SMS on a chapter where it is off is rejected.
export async function updateRecipientPreferences(
  ref: RecipientRef,
  changes: EmailPreferenceChange[],
  db = prisma
) {
  const owner = await recipientOwner(ref, db);
  if (!owner) return { status: 404 as const };
  return db.$transaction(async tx => {
    const memberships = await tx.chapterMembership.findMany({
      where: {
        hackerId: owner.hackerId,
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
    return { status: 200 as const };
  });
}
