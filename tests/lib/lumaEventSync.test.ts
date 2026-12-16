const mockPrisma = {
  event: { findUnique: jest.fn() },
  lumaEvent: {
    create: jest.fn(),
    update: jest.fn(),
    deleteMany: jest.fn(),
    findUnique: jest.fn(),
  },
};
const mockFetchMergedApplicationTemplate = jest.fn();

jest.mock('../../src/lib/prisma', () => ({
  __esModule: true,
  default: mockPrisma,
}));
jest.mock('../../src/lib/applicationTemplateQueries', () => ({
  fetchMergedApplicationTemplate: (...args: unknown[]) =>
    mockFetchMergedApplicationTemplate(...args),
}));

import type { LumaSyncEvent } from '@/lib/lumaEventSync';
import type { LumaConfig } from '@/lib/lumaClient';

const {
  buildLumaEventFields,
  closeLumaEventBeforeDelete,
  syncEventToLuma,
} = require('../../src/lib/lumaEventSync');
const {
  getLumaChapterConfig,
  getLumaConfig,
  LumaApiError,
} = require('../../src/lib/lumaClient');

function makeConfig(
  overrides: { forcePrivate?: boolean; chapterSlug?: string } = {}
): LumaConfig {
  const chapterSlug = overrides.chapterSlug ?? 'boston';
  const forcePrivate = overrides.forcePrivate ?? false;
  return {
    baseUrl: 'https://luma.test',
    defaultForcePrivate: forcePrivate,
    chapters: new Map([
      [
        chapterSlug,
        {
          chapterSlug,
          apiKey: `${chapterSlug}-key`,
          webhookSecret: `whsec_${chapterSlug}`,
          baseUrl: 'https://luma.test',
          forcePrivate,
        },
      ],
    ]),
  };
}

const config: LumaConfig = makeConfig({ forcePrivate: false });

function event(overrides: Partial<LumaSyncEvent> = {}): LumaSyncEvent {
  return {
    id: 'event-1',
    title: 'Sundai Hack',
    description: 'Build things. ![diagram](https://cdn.example.com/a.png)',
    startTime: new Date('2027-01-10T15:00:00.000Z'),
    endTime: new Date('2027-01-10T23:00:00.000Z'),
    timezone: 'America/New_York',
    slug: 'sundai-hack',
    status: 'PUBLISHED',
    visibility: 'PUBLIC',
    location: null,
    publicLocation: 'Cambridge, MA',
    address: '1 Main St, Cambridge, MA',
    virtualUrl: null,
    meetingUrl: null,
    applicationsOpen: true,
    applicationMode: 'REQUIRES_APPROVAL',
    applicationRequired: true,
    confirmationMessage: 'See you there.',
    declineMessage: null,
    chapterId: 'boston',
    chapter: { slug: 'boston', status: 'ACTIVE', accessMode: 'PUBLIC' },
    image: null,
    lumaEvent: null,
    ...overrides,
  } as LumaSyncEvent;
}

function fakeClient() {
  return {
    createEvent: jest.fn().mockResolvedValue({ id: 'evt-luma-1' }),
    updateEvent: jest.fn().mockResolvedValue({}),
    getEvent: jest
      .fn()
      .mockResolvedValue({ id: 'evt-luma-1', url: 'https://luma.com/abc' }),
    listTicketTypes: jest
      .fn()
      .mockResolvedValue([{ id: 'ttype-1', require_approval: true }]),
    updateTicketType: jest.fn().mockResolvedValue({}),
    listAllGuests: jest.fn(),
    updateGuestStatus: jest.fn(),
    uploadImage: jest
      .fn()
      .mockResolvedValue('https://images.lumacdn.com/cover.png'),
  };
}

const questionFields = [
  {
    id: 'name',
    label: 'Full legal name',
    type: 'TEXT',
    required: true,
    siteRequired: true,
  },
  { id: 'why', label: 'Why?', type: 'TEXTAREA', required: true },
];

beforeEach(() => {
  jest.clearAllMocks();
  mockFetchMergedApplicationTemplate.mockResolvedValue({
    fields: questionFields,
  });
  mockPrisma.lumaEvent.create.mockResolvedValue({ id: 'claim-1' });
  mockPrisma.lumaEvent.update.mockResolvedValue({});
});

describe('getLumaConfig', () => {
  it('reads per-chapter credentials keyed by chapter slug and normalizes hyphens', () => {
    const parsed = getLumaConfig({
      LUMA_CHAPTER_SLUGS: 'boston, san-francisco, missing-key',
      LUMA_API_KEY_BOSTON: 'key-boston',
      LUMA_WEBHOOK_SECRET_BOSTON: 'whsec_boston',
      LUMA_API_KEY_SAN_FRANCISCO: 'key-sf',
      LUMA_WEBHOOK_SECRET_SAN_FRANCISCO: 'whsec_sf',
      LUMA_FORCE_PRIVATE: 'false',
      LUMA_FORCE_PRIVATE_SAN_FRANCISCO: 'true',
    });

    expect(getLumaChapterConfig('boston', parsed)).toEqual({
      chapterSlug: 'boston',
      apiKey: 'key-boston',
      webhookSecret: 'whsec_boston',
      baseUrl: 'https://public-api.luma.com',
      forcePrivate: false,
    });
    expect(getLumaChapterConfig('san-francisco', parsed)).toEqual({
      chapterSlug: 'san-francisco',
      apiKey: 'key-sf',
      webhookSecret: 'whsec_sf',
      baseUrl: 'https://public-api.luma.com',
      forcePrivate: true,
    });
    expect(getLumaChapterConfig('missing-key', parsed)).toBeNull();
  });

  it('defaults forcePrivate to true unless LUMA_FORCE_PRIVATE is explicitly false', () => {
    const base = {
      LUMA_CHAPTER_SLUGS: 'boston',
      LUMA_API_KEY_BOSTON: 'key',
    };
    expect(
      getLumaChapterConfig('boston', getLumaConfig(base))?.forcePrivate
    ).toBe(true);
    expect(
      getLumaChapterConfig(
        'boston',
        getLumaConfig({ ...base, LUMA_FORCE_PRIVATE: '' })
      )?.forcePrivate
    ).toBe(true);
    expect(
      getLumaChapterConfig(
        'boston',
        getLumaConfig({ ...base, LUMA_FORCE_PRIVATE: 'true' })
      )?.forcePrivate
    ).toBe(true);
    expect(
      getLumaChapterConfig(
        'boston',
        getLumaConfig({ ...base, LUMA_FORCE_PRIVATE: 'yes' })
      )?.forcePrivate
    ).toBe(true);
    expect(
      getLumaChapterConfig(
        'boston',
        getLumaConfig({ ...base, LUMA_FORCE_PRIVATE: 'false' })
      )?.forcePrivate
    ).toBe(false);
    expect(
      getLumaChapterConfig(
        'boston',
        getLumaConfig({ ...base, LUMA_FORCE_PRIVATE: ' FALSE ' })
      )?.forcePrivate
    ).toBe(false);
  });
});

describe('buildLumaEventFields', () => {
  it('defaults to private (unlisted) while keeping registration open when forcePrivate is not false', () => {
    const fields = buildLumaEventFields(event(), {
      questions: questionFields as never,
    });
    expect(fields.visibility).toBe('private');
    expect(fields.registration_open).toBe(true);
  });

  it('builds a public, approval-ready Luma event without approved-only details when forcePrivate is false', () => {
    const fields = buildLumaEventFields(event(), {
      questions: questionFields as never,
      forcePrivate: false,
    });
    expect(fields).toMatchObject({
      name: 'Sundai Hack',
      start_at: '2027-01-10T15:00:00.000Z',
      end_at: '2027-01-10T23:00:00.000Z',
      timezone: 'America/New_York',
      visibility: 'public',
      registration_open: true,
      geo_address_json: { type: 'manual', address: '1 Main St, Cambridge, MA' },
      location_visibility: 'guests-only',
      show_guest_list: false,
      phone_number_requirement: 'required',
      confirmation_email_md: 'See you there.',
      registration_questions: [
        {
          id: 'why',
          label: 'Why?',
          required: true,
          question_type: 'text',
          multiline: true,
        },
      ],
    });
    expect(fields).not.toHaveProperty('max_capacity');
    expect(fields.description_md).not.toContain('cdn.example.com');
    expect(fields.description_md).toContain(
      'https://www.sundai.club/events/boston/sundai-hack'
    );
    expect(fields.pending_approval_email_md).toContain(
      'with this email address'
    );
  });

  it('shows the location publicly when only the public location is set', () => {
    const fields = buildLumaEventFields(event({ address: null }), {
      questions: [],
    });
    expect(fields.geo_address_json).toEqual({
      type: 'manual',
      address: 'Cambridge, MA',
    });
    expect(fields.location_visibility).toBe('public');
  });

  it('uses the meeting link, for guests only, for online events', () => {
    const fields = buildLumaEventFields(
      event({
        address: null,
        publicLocation: null,
        virtualUrl: 'https://meet.example.com/x',
      }),
      { questions: [] }
    );
    expect(fields.geo_address_json).toBeUndefined();
    expect(fields.meeting_url).toBe('https://meet.example.com/x');
    expect(fields.location_visibility).toBe('guests-only');
  });

  it('closes registration and hides the page when the event is not public', () => {
    const fields = buildLumaEventFields(event({ status: 'PAUSED' }), {
      questions: [],
    });
    expect(fields.visibility).toBe('private');
    expect(fields.registration_open).toBe(false);
  });

  it('sends no questions and an optional phone number for RSVP-only events', () => {
    const fields = buildLumaEventFields(
      event({ applicationMode: 'OPEN_RSVP', applicationRequired: false }),
      { questions: questionFields as never }
    );
    expect(fields.registration_questions).toBeUndefined();
    expect(fields.phone_number_requirement).toBe('optional');
  });
});

describe('syncEventToLuma', () => {
  it('does nothing when Luma is not configured', async () => {
    await expect(syncEventToLuma('event-1', { config: null })).resolves.toEqual(
      {
        status: 'skipped',
        reason: 'LUMA_NOT_CONFIGURED',
      }
    );
    expect(mockPrisma.event.findUnique).not.toHaveBeenCalled();
  });

  it('skips chapters that are not turned on and drafts that were never published', async () => {
    const client = fakeClient();
    mockPrisma.event.findUnique.mockResolvedValueOnce(
      event({
        chapterId: 'nyc-uuid',
        chapter: { slug: 'nyc', status: 'ACTIVE', accessMode: 'PUBLIC' },
      })
    );
    await expect(
      syncEventToLuma('event-1', { config, client: client as never })
    ).resolves.toMatchObject({ reason: 'CHAPTER_NOT_ENABLED' });

    mockPrisma.event.findUnique.mockResolvedValueOnce(
      event({ status: 'DRAFT' })
    );
    await expect(
      syncEventToLuma('event-1', { config, client: client as never })
    ).resolves.toMatchObject({ reason: 'EVENT_NOT_PUBLIC' });
    expect(client.createEvent).not.toHaveBeenCalled();
  });

  it('claims creation, creates the Luma event with an approval ticket, and saves the link', async () => {
    const client = fakeClient();
    mockPrisma.event.findUnique.mockResolvedValue(event());

    await expect(
      syncEventToLuma('event-1', { config, client: client as never })
    ).resolves.toEqual({ status: 'created', lumaEventId: 'evt-luma-1' });

    expect(mockPrisma.lumaEvent.create).toHaveBeenCalledWith({
      data: {
        eventId: 'event-1',
        lumaEventId: expect.stringMatching(/^pending:/),
      },
      select: { id: true },
    });
    expect(client.createEvent).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Sundai Hack', visibility: 'public' }),
      [{ name: 'Standard', type: 'free', require_approval: true }]
    );
    expect(mockPrisma.lumaEvent.update).toHaveBeenCalledWith({
      where: { id: 'claim-1' },
      data: expect.objectContaining({
        lumaEventId: 'evt-luma-1',
        url: 'https://luma.com/abc',
        requireApproval: true,
        payloadHash: expect.any(String),
        syncError: null,
      }),
    });
  });

  it('creates an unlisted (private) Luma event with registration open when forcePrivate is true', async () => {
    const client = fakeClient();
    mockPrisma.event.findUnique.mockResolvedValue(event());

    await expect(
      syncEventToLuma('event-1', {
        config: makeConfig({ forcePrivate: true }),
        client: client as never,
      })
    ).resolves.toEqual({ status: 'created', lumaEventId: 'evt-luma-1' });

    expect(client.createEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Sundai Hack',
        visibility: 'private',
        registration_open: true,
      }),
      [{ name: 'Standard', type: 'free', require_approval: true }]
    );
  });

  it('does not create a second Luma event while another sync holds the claim', async () => {
    const client = fakeClient();
    mockPrisma.event.findUnique.mockResolvedValue(
      event({
        lumaEvent: {
          id: 'claim-1',
          lumaEventId: 'pending:abc',
          payloadHash: null,
          requireApproval: null,
          coverSourceUrl: null,
          coverUrl: null,
          syncError: null,
          updatedAt: new Date(),
        },
      })
    );

    await expect(
      syncEventToLuma('event-1', { config, client: client as never })
    ).resolves.toEqual({ status: 'skipped', reason: 'SYNC_ALREADY_RUNNING' });
    expect(client.createEvent).not.toHaveBeenCalled();
  });

  it('keeps the error on the claim when Luma creation fails, and retries on the next sync', async () => {
    const client = fakeClient();
    client.createEvent.mockRejectedValueOnce(
      new LumaApiError(500, '/v1/events/create', 'boom')
    );
    mockPrisma.event.findUnique.mockResolvedValue(event());

    const result = await syncEventToLuma('event-1', {
      config,
      client: client as never,
    });
    expect(result).toMatchObject({ status: 'failed' });
    expect(mockPrisma.lumaEvent.update).toHaveBeenCalledWith({
      where: { id: 'claim-1' },
      data: { syncError: expect.stringContaining('boom') },
    });

    // A failed claim does not block the next sync.
    mockPrisma.lumaEvent.deleteMany.mockResolvedValueOnce({ count: 1 });
    mockPrisma.event.findUnique.mockResolvedValue(
      event({
        lumaEvent: {
          id: 'claim-1',
          lumaEventId: 'pending:abc',
          payloadHash: null,
          requireApproval: null,
          coverSourceUrl: null,
          coverUrl: null,
          syncError: 'boom',
          updatedAt: new Date(),
        },
      })
    );
    await expect(
      syncEventToLuma('event-1', { config, client: client as never })
    ).resolves.toMatchObject({ status: 'created' });
    expect(mockPrisma.lumaEvent.deleteMany).toHaveBeenCalledWith({
      where: { id: 'claim-1', lumaEventId: 'pending:abc' },
    });
  });

  it('does not create the Luma event without its application questions', async () => {
    const client = fakeClient();
    client.createEvent.mockRejectedValue(
      new LumaApiError(400, '/v1/events/create', 'bad question')
    );
    mockPrisma.event.findUnique.mockResolvedValue(event());

    await expect(
      syncEventToLuma('event-1', { config, client: client as never })
    ).resolves.toMatchObject({ status: 'failed' });
    expect(client.createEvent).toHaveBeenCalledTimes(1);
    expect(
      client.createEvent.mock.calls[0][0].registration_questions.length
    ).toBeGreaterThan(0);
  });

  it('skips the API when nothing changed, and updates Luma when details change', async () => {
    const client = fakeClient();
    mockPrisma.event.findUnique.mockResolvedValue(event());
    await syncEventToLuma('event-1', { config, client: client as never });
    const savedHash =
      mockPrisma.lumaEvent.update.mock.calls[0][0].data.payloadHash;

    const linked = {
      id: 'link-1',
      lumaEventId: 'evt-luma-1',
      payloadHash: savedHash,
      requireApproval: true,
      coverSourceUrl: null,
      coverUrl: null,
      updatedAt: new Date(),
    };
    mockPrisma.event.findUnique.mockResolvedValue(event({ lumaEvent: linked }));
    await expect(
      syncEventToLuma('event-1', { config, client: client as never })
    ).resolves.toEqual({ status: 'unchanged', lumaEventId: 'evt-luma-1' });
    expect(client.updateEvent).not.toHaveBeenCalled();

    mockPrisma.event.findUnique.mockResolvedValue(
      event({
        title: 'Renamed hack',
        applicationMode: 'OPEN_RSVP',
        lumaEvent: linked,
      })
    );
    await expect(
      syncEventToLuma('event-1', { config, client: client as never })
    ).resolves.toEqual({ status: 'updated', lumaEventId: 'evt-luma-1' });
    expect(client.updateEvent).toHaveBeenCalledWith(
      'evt-luma-1',
      expect.objectContaining({ name: 'Renamed hack' }),
      { suppressEmail: false }
    );
    expect(client.updateTicketType).toHaveBeenCalledWith('ttype-1', {
      require_approval: false,
    });
  });

  it('copies a new event image to Luma once', async () => {
    const client = fakeClient();
    const fetchImpl = jest.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
    });
    mockPrisma.event.findUnique.mockResolvedValue(
      event({
        image: {
          url: 'https://images.sundai.test/cover.png',
          mimeType: 'image/png',
        },
      })
    );

    await syncEventToLuma('event-1', {
      config,
      client: client as never,
      fetchImpl: fetchImpl as never,
    });
    expect(client.uploadImage).toHaveBeenCalledWith({
      bytes: expect.any(ArrayBuffer),
      contentType: 'image/png',
    });
    expect(client.createEvent.mock.calls[0][0].cover_url).toBe(
      'https://images.lumacdn.com/cover.png'
    );
  });

  it('converts a WebP image to PNG before copying it to Luma', async () => {
    const client = fakeClient();
    const fetchImpl = jest.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
    });
    const converted = new ArrayBuffer(16);
    const convertImage = jest.fn().mockResolvedValue(converted);
    mockPrisma.event.findUnique.mockResolvedValue(
      event({
        image: {
          url: 'https://images.sundai.test/cover.webp',
          mimeType: 'image/webp',
        },
      })
    );

    await expect(
      syncEventToLuma('event-1', {
        config,
        client: client as never,
        fetchImpl: fetchImpl as never,
        convertImage,
      })
    ).resolves.toMatchObject({ status: 'created' });
    expect(convertImage).toHaveBeenCalledTimes(1);
    expect(client.uploadImage).toHaveBeenCalledWith({
      bytes: converted,
      contentType: 'image/png',
    });
    expect(client.createEvent.mock.calls[0][0].cover_url).toBe(
      'https://images.lumacdn.com/cover.png'
    );
    expect(
      mockPrisma.lumaEvent.update.mock.calls[0][0].data.syncError
    ).toBeNull();
  });

  it('keeps syncing and saves a warning when the image cannot be converted', async () => {
    const client = fakeClient();
    const fetchImpl = jest.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
    });
    mockPrisma.event.findUnique.mockResolvedValue(
      event({
        image: {
          url: 'https://images.sundai.test/cover.webp',
          mimeType: 'image/webp',
        },
      })
    );

    await expect(
      syncEventToLuma('event-1', {
        config,
        client: client as never,
        fetchImpl: fetchImpl as never,
        convertImage: jest.fn().mockRejectedValue(new Error('bad image')),
      })
    ).resolves.toMatchObject({ status: 'created' });
    expect(client.uploadImage).not.toHaveBeenCalled();
    expect(
      mockPrisma.lumaEvent.update.mock.calls[0][0].data.syncError
    ).toContain('was not copied to Luma: bad image');
  });

  it('saves an image warning when nothing else changed on Luma', async () => {
    const client = fakeClient();
    const failedFetch = jest.fn().mockResolvedValue({ ok: false, status: 403 });
    mockPrisma.event.findUnique.mockResolvedValue(event());
    await syncEventToLuma('event-1', { config, client: client as never });
    const saved = mockPrisma.lumaEvent.update.mock.calls[0][0].data;
    mockPrisma.lumaEvent.update.mockClear();

    mockPrisma.event.findUnique.mockResolvedValue(
      event({
        image: {
          url: 'https://images.sundai.test/cover.png',
          mimeType: 'image/png',
        },
        lumaEvent: {
          id: 'link-1',
          lumaEventId: 'evt-luma-1',
          payloadHash: saved.payloadHash,
          requireApproval: true,
          coverSourceUrl: null,
          coverUrl: null,
          syncError: null,
          updatedAt: new Date(),
        },
      })
    );

    await expect(
      syncEventToLuma('event-1', {
        config,
        client: client as never,
        fetchImpl: failedFetch as never,
      })
    ).resolves.toMatchObject({ status: 'unchanged' });
    expect(mockPrisma.lumaEvent.update).toHaveBeenCalledWith({
      where: { id: 'link-1' },
      data: {
        syncError:
          'The event image was not copied to Luma: Image download failed with 403',
      },
    });
  });
});

describe('closeLumaEventBeforeDelete', () => {
  it('closes registration and hides the Luma event without cancelling it', async () => {
    const client = fakeClient();
    mockPrisma.lumaEvent.findUnique.mockResolvedValue({
      lumaEventId: 'evt-luma-1',
      event: { chapter: { slug: 'boston' } },
    });

    await closeLumaEventBeforeDelete('event-1', {
      config,
      client: client as never,
    });
    expect(client.updateEvent).toHaveBeenCalledWith(
      'evt-luma-1',
      { registration_open: false, visibility: 'private' },
      { suppressEmail: true }
    );
  });
});
