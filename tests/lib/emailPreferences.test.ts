import {
  loadRecipientPreferences,
  parsePreferenceChanges,
  personalizePreferenceLinks,
  updateRecipientPreferences,
} from '@/lib/emailPreferences';

jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }));

const recipientId = '0b6d7c1e-4f3a-4b2c-9d8e-1a2b3c4d5e6f';
const eventRef = { kind: 'event' as const, id: recipientId };
const weeklyRef = { kind: 'weekly' as const, id: recipientId };

function preferencesDb() {
  const db: any = {
    eventCommunicationRecipient: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    weeklyEmailRecipient: { findUnique: jest.fn().mockResolvedValue(null) },
    chapterMembership: {
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  db.$transaction.mockImplementation((operation: any) => operation(db));
  return db;
}

const membership = (
  id: string,
  name: string,
  values: Partial<Record<string, boolean>> = {}
) => ({
  notificationsAllowed: true,
  emailNotificationsEnabled: true,
  smsNotificationsEnabled: false,
  ...values,
  chapter: { id, name, slug: name.toLowerCase() },
});

describe('preference links', () => {
  it('points the shared address at the recipient page only', () => {
    const text =
      'Unsubscribe: https://www.sundai.club/email/preferences\nOther: https://www.sundai.club/email/preferences/help';
    expect(personalizePreferenceLinks(text, eventRef)).toBe(
      `Unsubscribe: https://www.sundai.club/email/preferences/event-${recipientId}\nOther: https://www.sundai.club/email/preferences/help`
    );
    expect(
      personalizePreferenceLinks(
        'href="https://www.sundai.club/email/preferences"',
        weeklyRef
      )
    ).toBe(
      `href="https://www.sundai.club/email/preferences/weekly-${recipientId}"`
    );
  });
});

describe('loadRecipientPreferences', () => {
  it('lists active chapters with the event chapter first and no contact details', async () => {
    const db = preferencesDb();
    db.eventCommunicationRecipient.findUnique.mockResolvedValue({
      hackerId: 'h1',
      communication: { event: { chapterId: 'nyc' } },
    });
    db.chapterMembership.findMany.mockResolvedValue([
      membership('boston', 'Boston'),
      membership('nyc', 'NYC', {
        smsNotificationsEnabled: true,
        notificationsAllowed: true,
      }),
      membership('sf', 'SF', { notificationsAllowed: false }),
    ]);
    const result = await loadRecipientPreferences(eventRef, db);
    expect(db.chapterMembership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { hackerId: 'h1', status: 'ACTIVE' },
      })
    );
    expect(result).toEqual({
      chapters: [
        { id: 'nyc', name: 'NYC', slug: 'nyc', email: true, sms: true },
        {
          id: 'boston',
          name: 'Boston',
          slug: 'boston',
          email: true,
          sms: false,
        },
        { id: 'sf', name: 'SF', slug: 'sf', email: false, sms: false },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/@|hackerId|h1/);
  });

  it('returns null for an unknown recipient', async () => {
    expect(
      await loadRecipientPreferences(weeklyRef, preferencesDb())
    ).toBeNull();
  });
});

describe('updateRecipientPreferences', () => {
  const owned = (db: any) =>
    db.weeklyEmailRecipient.findUnique.mockResolvedValue({ hackerId: 'h1' });
  const row = (chapterId: string, sms: boolean) => ({
    id: `m-${chapterId}`,
    chapterId,
    notificationsAllowed: true,
    smsNotificationsEnabled: sms,
  });

  it('turns email on or off and keeps SMS that is already on', async () => {
    const db = preferencesDb();
    owned(db);
    db.chapterMembership.findMany.mockResolvedValue([
      row('boston', false),
      row('nyc', true),
    ]);
    expect(
      await updateRecipientPreferences(
        weeklyRef,
        [
          { chapterId: 'boston', email: false, sms: false },
          { chapterId: 'nyc', email: true, sms: true },
        ],
        db
      )
    ).toEqual({ status: 200 });
    expect(db.chapterMembership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          hackerId: 'h1',
          status: 'ACTIVE',
          chapterId: { in: ['boston', 'nyc'] },
        },
      })
    );
    expect(db.chapterMembership.update).toHaveBeenCalledWith({
      where: { id: 'm-boston' },
      data: {
        notificationsAllowed: false,
        emailNotificationsEnabled: false,
        smsNotificationsEnabled: false,
        smsConsentAt: null,
        smsConsentVersion: null,
      },
    });
    expect(db.chapterMembership.update).toHaveBeenCalledWith({
      where: { id: 'm-nyc' },
      data: { notificationsAllowed: true, emailNotificationsEnabled: true },
    });
  });

  it('turns SMS off and clears its consent', async () => {
    const db = preferencesDb();
    owned(db);
    db.chapterMembership.findMany.mockResolvedValue([row('nyc', true)]);
    await updateRecipientPreferences(
      weeklyRef,
      [{ chapterId: 'nyc', email: true, sms: false }],
      db
    );
    expect(db.chapterMembership.update).toHaveBeenCalledWith({
      where: { id: 'm-nyc' },
      data: expect.objectContaining({
        smsNotificationsEnabled: false,
        smsConsentAt: null,
      }),
    });
  });

  it('never turns SMS on without signed-in consent', async () => {
    const db = preferencesDb();
    owned(db);
    db.chapterMembership.findMany.mockResolvedValue([row('boston', false)]);
    expect(
      await updateRecipientPreferences(
        weeklyRef,
        [{ chapterId: 'boston', email: true, sms: true }],
        db
      )
    ).toEqual({ status: 400 });
    expect(db.chapterMembership.update).not.toHaveBeenCalled();
  });

  it('rejects a chapter the recipient is not an active member of', async () => {
    const db = preferencesDb();
    owned(db);
    expect(
      await updateRecipientPreferences(
        weeklyRef,
        [{ chapterId: 'other', email: true, sms: false }],
        db
      )
    ).toEqual({ status: 404 });
    expect(db.chapterMembership.update).not.toHaveBeenCalled();
  });

  it('rejects an unknown recipient', async () => {
    const db = preferencesDb();
    expect(
      await updateRecipientPreferences(
        eventRef,
        [{ chapterId: 'boston', email: false, sms: false }],
        db
      )
    ).toEqual({ status: 404 });
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe('parsePreferenceChanges', () => {
  it('accepts a choice for each chapter', () => {
    expect(
      parsePreferenceChanges({
        chapters: [{ chapterId: 'boston', email: true, sms: false, extra: 1 }],
      })
    ).toEqual([{ chapterId: 'boston', email: true, sms: false }]);
  });

  it.each([
    null,
    {},
    { chapters: [] },
    { chapters: [{ chapterId: 'boston', email: 'yes', sms: false }] },
    { chapters: [{ email: true, sms: false }] },
  ])('rejects %p', value => {
    expect(parsePreferenceChanges(value)).toBeNull();
  });
});
