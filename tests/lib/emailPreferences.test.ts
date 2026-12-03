import {
  loadPreferences,
  parsePreferenceChanges,
  personalizePreferenceLinks,
  preferenceTokens,
  updatePreferences,
} from '@/lib/emailPreferences';

jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }));

const token = '0b6d7c1e-4f3a-4b2c-9d8e-1a2b3c4d5e6f';

function preferencesDb(owner: string | null = 'h1') {
  const db: any = {
    emailPreferenceLink: {
      findUnique: jest
        .fn()
        .mockResolvedValue(owner ? { hackerId: owner } : null),
      createMany: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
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
  it('points the shared address at the member page only', () => {
    const text =
      'Unsubscribe: https://www.sundai.club/email/preferences\nOther: https://www.sundai.club/email/preferences/help';
    expect(personalizePreferenceLinks(text, token)).toBe(
      `Unsubscribe: https://www.sundai.club/email/preferences/${token}\nOther: https://www.sundai.club/email/preferences/help`
    );
    expect(
      personalizePreferenceLinks(
        'href="https://www.sundai.club/email/preferences"',
        token
      )
    ).toBe(`href="https://www.sundai.club/email/preferences/${token}"`);
  });

  it('creates one token per member on first use', async () => {
    const db = preferencesDb();
    db.emailPreferenceLink.findMany.mockResolvedValue([
      { id: 't1', hackerId: 'h1' },
      { id: 't2', hackerId: 'h2' },
    ]);
    const tokens = await preferenceTokens(db, ['h1', 'h2', 'h1']);
    expect(db.emailPreferenceLink.createMany).toHaveBeenCalledWith({
      data: [{ hackerId: 'h1' }, { hackerId: 'h2' }],
      skipDuplicates: true,
    });
    expect([...tokens]).toEqual([
      ['h1', 't1'],
      ['h2', 't2'],
    ]);
  });

  it('skips the database when there are no members', async () => {
    const db = preferencesDb();
    expect((await preferenceTokens(db, [])).size).toBe(0);
    expect(db.emailPreferenceLink.createMany).not.toHaveBeenCalled();
  });
});

describe('loadPreferences', () => {
  it('lists active chapter choices with no contact details', async () => {
    const db = preferencesDb();
    db.chapterMembership.findMany.mockResolvedValue([
      membership('boston', 'Boston'),
      membership('nyc', 'NYC', { smsNotificationsEnabled: true }),
      membership('sf', 'SF', { notificationsAllowed: false }),
    ]);
    const result = await loadPreferences(token, db);
    expect(db.emailPreferenceLink.findUnique).toHaveBeenCalledWith({
      where: { id: token },
      select: { hackerId: true },
    });
    expect(db.chapterMembership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { hackerId: 'h1', status: 'ACTIVE' } })
    );
    expect(result).toEqual({
      chapters: [
        {
          id: 'boston',
          name: 'Boston',
          slug: 'boston',
          email: true,
          sms: false,
        },
        { id: 'nyc', name: 'NYC', slug: 'nyc', email: true, sms: true },
        { id: 'sf', name: 'SF', slug: 'sf', email: false, sms: false },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/@|hackerId|h1/);
  });

  it('returns null for an unknown token', async () => {
    expect(await loadPreferences(token, preferencesDb(null))).toBeNull();
  });

  it('rejects a malformed token without a lookup', async () => {
    const db = preferencesDb();
    expect(await loadPreferences('not-a-token', db)).toBeNull();
    expect(db.emailPreferenceLink.findUnique).not.toHaveBeenCalled();
  });
});

describe('updatePreferences', () => {
  const row = (chapterId: string, sms: boolean) => ({
    id: `m-${chapterId}`,
    chapterId,
    notificationsAllowed: true,
    smsNotificationsEnabled: sms,
  });

  it('turns email on or off, keeps SMS that is on, and returns the new choices', async () => {
    const db = preferencesDb();
    db.chapterMembership.findMany
      .mockResolvedValueOnce([row('boston', false), row('nyc', true)])
      .mockResolvedValueOnce([
        membership('boston', 'Boston', { notificationsAllowed: false }),
      ]);
    expect(
      await updatePreferences(
        token,
        [
          { chapterId: 'boston', email: false, sms: false },
          { chapterId: 'nyc', email: true, sms: true },
        ],
        db
      )
    ).toEqual({
      status: 200,
      chapters: [
        {
          id: 'boston',
          name: 'Boston',
          slug: 'boston',
          email: false,
          sms: false,
        },
      ],
    });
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

  it('never turns SMS on without signed-in consent', async () => {
    const db = preferencesDb();
    db.chapterMembership.findMany.mockResolvedValue([row('boston', false)]);
    expect(
      await updatePreferences(
        token,
        [{ chapterId: 'boston', email: true, sms: true }],
        db
      )
    ).toEqual({ status: 400 });
    expect(db.chapterMembership.update).not.toHaveBeenCalled();
  });

  it('rejects a chapter the member is not active in', async () => {
    const db = preferencesDb();
    expect(
      await updatePreferences(
        token,
        [{ chapterId: 'other', email: true, sms: false }],
        db
      )
    ).toEqual({ status: 404 });
    expect(db.chapterMembership.update).not.toHaveBeenCalled();
  });

  it('rejects an unknown token', async () => {
    const db = preferencesDb(null);
    expect(
      await updatePreferences(
        token,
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
