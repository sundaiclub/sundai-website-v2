/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
/**
 * End-to-end Luma registration flow against PostgreSQL:
 * Luma guest -> profile without an account + pending registration -> the
 * guest signs up on Sundai with the same verified email -> the profile and
 * its registration become theirs.
 *
 * Run against a disposable database after `prisma migrate deploy`:
 *   LUMA_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55439/luma_integration_test
 */
const databaseUrl = process.env.LUMA_TEST_DATABASE_URL;
const integrationDescribe = databaseUrl ? describe : describe.skip;

jest.mock('../../src/lib/prisma', () => {
  const { PrismaClient } = jest.requireActual('@prisma/client');
  return {
    __esModule: true,
    default: process.env.LUMA_TEST_DATABASE_URL
      ? new PrismaClient({
          datasources: { db: { url: process.env.LUMA_TEST_DATABASE_URL } },
        })
      : {},
  };
});
jest.mock('svix', () => ({
  Webhook: jest.fn().mockImplementation(() => ({
    verify: (body: string) => JSON.parse(body),
  })),
}));
jest.mock('next/headers', () => ({
  headers: async () =>
    new Headers({
      'svix-id': 'msg_1',
      'svix-timestamp': '1',
      'svix-signature': 'v1,test',
    }),
}));

integrationDescribe('Luma registration flow in PostgreSQL', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const prisma = require('../../src/lib/prisma').default;
  const { processLumaGuest } = require('../../src/lib/lumaGuests');
  const {
    POST: clerkWebhook,
  } = require('../../src/app/api/webhooks/clerk/route');

  let eventId: string;
  const lumaEventId = 'evt-integration';

  function guest(overrides: Record<string, unknown> = {}) {
    return {
      id: 'gst-ada',
      user_email: 'Ada@Example.test',
      user_name: 'Ada Lovelace',
      phone_number: '+16175550100',
      approval_status: 'pending_approval',
      registration_answers: [
        {
          question_id: 'why',
          label: 'Why?',
          question_type: 'text',
          value: 'To build',
        },
      ],
      ...overrides,
    };
  }

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (
      !['localhost', '127.0.0.1'].includes(url.hostname) ||
      url.pathname !== '/luma_integration_test'
    ) {
      throw new Error('Use a local luma_integration_test database.');
    }
    await prisma.$executeRawUnsafe(`
      TRUNCATE "LumaWebhookDelivery", "LumaGuest", "LumaEvent",
        "EventRegistrationAudit", "EventRegistration", "PitchSession",
        "EventStaff", "Event", "ApplicationTemplate", "ChapterMembership",
        "UserBan", "Chapter", "Hacker" CASCADE
    `);

    const organizer = await prisma.hacker.create({
      data: {
        name: 'Organizer',
        clerkId: 'user_organizer',
        email: 'organizer@example.test',
      },
    });
    await prisma.chapter.create({
      data: {
        id: 'boston',
        name: 'Boston',
        slug: 'boston',
        city: 'Boston',
        country: 'US',
        timezone: 'America/New_York',
      },
    });
    await prisma.applicationTemplate.create({
      data: {
        scope: 'SITE',
        name: 'Site',
        createdById: organizer.id,
        fieldsJson: [
          {
            id: 'name',
            label: 'Full legal name',
            type: 'TEXT',
            required: true,
            siteRequired: true,
            order: 0,
          },
          {
            id: 'email',
            label: 'Email',
            type: 'EMAIL',
            required: true,
            siteRequired: true,
            order: 1,
          },
          {
            id: 'phoneNumber',
            label: 'Phone number',
            type: 'PHONE',
            required: true,
            siteRequired: true,
            order: 2,
          },
          {
            id: 'why',
            label: 'Why?',
            type: 'TEXTAREA',
            required: true,
            order: 3,
          },
        ],
      },
    });
    const event = await prisma.event.create({
      data: {
        title: 'Integration Hack',
        startTime: new Date('2027-01-10T15:00:00Z'),
        timezone: 'America/New_York',
        slug: 'integration-hack',
        status: 'PUBLISHED',
        chapterId: 'boston',
        createdById: organizer.id,
      },
    });
    eventId = event.id;
    await prisma.lumaEvent.create({ data: { eventId, lumaEventId } });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('creates a profile without an account and a pending Luma registration', async () => {
    await expect(
      processLumaGuest({ lumaEventId, guest: guest() })
    ).resolves.toEqual({ outcome: 'CREATED' });

    const hacker = await prisma.hacker.findFirst({
      where: { email: 'ada@example.test' },
      select: {
        id: true,
        clerkId: true,
        name: true,
        phoneNumber: true,
        smsConsentAt: true,
      },
    });
    expect(hacker).toMatchObject({
      clerkId: null,
      name: 'Ada Lovelace',
      phoneNumber: '+16175550100',
      smsConsentAt: null,
    });
    const registration = await prisma.eventRegistration.findFirst({
      where: { eventId, hackerId: hacker.id },
      include: { lumaGuest: true, audits: true },
    });
    expect(registration).toMatchObject({
      status: 'PENDING',
      source: 'LUMA',
      answersJson: expect.objectContaining({
        why: 'To build',
        email: 'ada@example.test',
      }),
      lumaGuest: expect.objectContaining({
        lumaGuestId: 'gst-ada',
        approvalStatus: 'pending_approval',
      }),
    });
    expect(registration.audits).toHaveLength(1);
    expect(registration.audits[0].changeJson).toMatchObject({
      action: 'SUBMIT_LUMA_REGISTRATION',
      source: 'LUMA',
    });
  });

  it('handles Luma’s simultaneous registered and updated webhooks without duplicates', async () => {
    const newGuest = guest({
      id: 'gst-grace',
      user_email: 'grace@example.test',
      user_name: 'Grace Hopper',
    });
    const results = await Promise.all([
      processLumaGuest({ lumaEventId, guest: newGuest }),
      processLumaGuest({ lumaEventId, guest: newGuest }),
      processLumaGuest({ lumaEventId, guest: newGuest }),
    ]);
    expect(results.map(result => result.outcome).sort()).toEqual([
      'CREATED',
      'UNCHANGED',
      'UNCHANGED',
    ]);
    expect(
      await prisma.hacker.count({ where: { email: 'grace@example.test' } })
    ).toBe(1);
    expect(
      await prisma.lumaGuest.count({ where: { lumaGuestId: 'gst-grace' } })
    ).toBe(1);
  });

  it('links a Luma guest to an existing member without changing their profile', async () => {
    const member = await prisma.hacker.create({
      data: {
        name: 'Katherine J.',
        clerkId: 'user_katherine',
        email: 'katherine@example.test',
      },
    });
    await expect(
      processLumaGuest({
        lumaEventId,
        guest: guest({
          id: 'gst-kj',
          user_email: 'KATHERINE@example.test',
          user_name: 'Someone Else',
        }),
      })
    ).resolves.toEqual({ outcome: 'CREATED' });

    const updated = await prisma.hacker.findUnique({
      where: { id: member.id },
    });
    expect(updated.name).toBe('Katherine J.');
    expect(
      await prisma.eventRegistration.count({
        where: { eventId, hackerId: member.id },
      })
    ).toBe(1);
  });

  it('gives the profile and registration to the person who signs up with the same verified email', async () => {
    const clerkPayload = {
      type: 'user.created',
      data: {
        id: 'user_ada',
        first_name: 'Ada',
        last_name: 'Lovelace',
        username: null,
        image_url: null,
        primary_email_address_id: 'email_1',
        email_addresses: [
          {
            id: 'email_1',
            email_address: 'ada@example.test',
            verification: { status: 'verified' },
          },
        ],
      },
    };
    const response = await clerkWebhook({
      json: async () => clerkPayload,
    } as unknown as Request);
    expect(response.status).toBe(200);

    const hacker = await prisma.hacker.findUnique({
      where: { clerkId: 'user_ada' },
      include: { eventRegistrations: { include: { lumaGuest: true } } },
    });
    expect(hacker.email).toBe('ada@example.test');
    expect(hacker.eventRegistrations).toEqual([
      expect.objectContaining({
        eventId,
        status: 'PENDING',
        lumaGuest: expect.objectContaining({ lumaGuestId: 'gst-ada' }),
      }),
    ]);
    expect(
      await prisma.hacker.count({ where: { email: 'ada@example.test' } })
    ).toBe(1);
  });

  it('cancels the registration when the guest leaves on Luma, and reopens it when they come back', async () => {
    await expect(
      processLumaGuest({
        lumaEventId,
        guest: guest({ approval_status: 'declined' }),
      })
    ).resolves.toEqual({ outcome: 'CANCELLED' });
    const lumaGuest = await prisma.lumaGuest.findUnique({
      where: { lumaGuestId: 'gst-ada' },
      include: { registration: true },
    });
    expect(lumaGuest.registration.status).toBe('CANCELLED');
    expect(lumaGuest.approvalStatus).toBe('declined');

    await expect(
      processLumaGuest({ lumaEventId, guest: guest() })
    ).resolves.toEqual({ outcome: 'REOPENED' });
    const reopened = await prisma.eventRegistration.findUnique({
      where: { id: lumaGuest.registrationId },
    });
    expect(reopened.status).toBe('PENDING');
    expect(reopened.cancelledAt).toBeNull();
  });

  it('keeps an organizer decision when Luma reports something else', async () => {
    const lumaGuest = await prisma.lumaGuest.findUnique({
      where: { lumaGuestId: 'gst-grace' },
    });
    await prisma.eventRegistration.update({
      where: { id: lumaGuest.registrationId },
      data: { status: 'DECLINED' },
    });
    await expect(
      processLumaGuest({
        lumaEventId,
        guest: guest({
          id: 'gst-grace',
          user_email: 'grace@example.test',
          approval_status: 'approved',
        }),
      })
    ).resolves.toEqual({
      outcome: 'UNCHANGED',
      registrationIdToPush: lumaGuest.registrationId,
    });
    const registration = await prisma.eventRegistration.findUnique({
      where: { id: lumaGuest.registrationId },
    });
    expect(registration.status).toBe('DECLINED');
  });

  it('blocks banned members who register on Luma', async () => {
    const banned = await prisma.hacker.create({
      data: { name: 'Banned', email: 'banned@example.test' },
    });
    const organizer = await prisma.hacker.findUnique({
      where: { clerkId: 'user_organizer' },
    });
    await prisma.userBan.create({
      data: {
        hackerId: banned.id,
        createdById: organizer.id,
        publicSafeReason: 'Code of conduct',
        internalNote: 'Test',
      },
    });
    await expect(
      processLumaGuest({
        lumaEventId,
        guest: guest({ id: 'gst-banned', user_email: 'banned@example.test' }),
      })
    ).resolves.toMatchObject({
      outcome: 'BLOCKED',
      registrationIdToPush: expect.any(String),
    });
  });
});
