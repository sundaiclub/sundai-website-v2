import { GET } from '@/app/api/events/project-options/route';
import { mockAuthenticatedClerk, resetClerkMocks } from '../utils/api-auth';

jest.mock('@clerk/nextjs/server', () =>
  require('../utils/api-auth').mockClerkServerModule()
);

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    hacker: { findUnique: jest.fn() },
    project: { findUnique: jest.fn() },
    event: { findMany: jest.fn() },
    judgingTrack: { findMany: jest.fn() },
    judgingSubmission: { findMany: jest.fn() },
  },
}));

const prisma = require('@/lib/prisma').default;

describe('GET /api/events/project-options', () => {
  const now = new Date('2026-08-28T17:00:00.000Z');

  beforeEach(() => {
    jest.clearAllMocks();
    resetClerkMocks();
    jest.useFakeTimers().setSystemTime(now);
    mockAuthenticatedClerk({ userId: 'clerk-user' });
    prisma.judgingTrack.findMany.mockResolvedValue([]);
    prisma.judgingSubmission.findMany.mockResolvedValue([]);
  });

  afterEach(() => jest.useRealTimers());

  it('shows current RSVP events selected by default for a hacker', async () => {
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'hacker-1',
      role: 'HACKER',
    });
    prisma.event.findMany.mockResolvedValue([
      {
        id: 'event-1',
        title: 'Boston Build Night',
        startTime: new Date('2026-08-28T16:00:00.000Z'),
        endTime: new Date('2026-08-28T21:00:00.000Z'),
        image: { url: 'https://example.com/event.png', alt: 'Builders' },
        chapter: { id: 'chapter-1', name: 'Sundai Boston', slug: 'boston' },
        pitchSessions: [],
      },
    ]);

    const response = await GET(
      new Request('http://localhost/api/events/project-options')
    );

    expect(response.status).toBe(200);
    expect(prisma.event.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'PUBLISHED',
          AND: [
            {
              OR: expect.arrayContaining([
                {
                  judgingEnabled: false,
                  startTime: { lte: now },
                  endTime: { gte: now },
                },
              ]),
            },
          ],
          OR: expect.arrayContaining([
            {
              registrations: {
                some: {
                  hackerId: 'hacker-1',
                  status: 'APPROVED',
                  cancelledAt: null,
                },
              },
            },
            {
              chapter: {
                memberships: {
                  some: {
                    hackerId: 'hacker-1',
                    role: 'ADMIN',
                    status: 'ACTIVE',
                  },
                },
              },
            },
          ]),
        }),
      })
    );
    await expect(response.json()).resolves.toEqual([
      expect.objectContaining({
        id: 'event-1',
        chapterName: 'Sundai Boston',
        selectedByDefault: true,
        pitchQueueOpen: false,
        judging: null,
      }),
    ]);
  });

  it('only offers pitch queues for happening, unjudged events that are not finished', async () => {
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'hacker-1',
      role: 'HACKER',
    });
    const event = {
      title: 'Build Night',
      image: null,
      chapter: { id: 'chapter-1', name: 'Sundai Boston', slug: 'boston' },
    };
    prisma.event.findMany.mockResolvedValue([
      {
        ...event,
        id: 'event-open',
        startTime: now,
        endTime: new Date('2026-08-28T21:00:00.000Z'),
        pitchSessions: [{ phase: 'PITCHING' }],
      },
      {
        ...event,
        id: 'event-finished',
        startTime: now,
        endTime: new Date('2026-08-28T21:00:00.000Z'),
        pitchSessions: [{ phase: 'FINISHED' }],
      },
      {
        ...event,
        id: 'event-judged',
        judgingEnabled: true,
        judgingPitchEnabled: false,
        startTime: now,
        endTime: new Date('2026-08-28T21:00:00.000Z'),
        pitchSessions: [{ phase: 'VOTING' }],
      },
      {
        ...event,
        id: 'event-judged-with-pitch',
        judgingEnabled: true,
        judgingPitchEnabled: true,
        startTime: now,
        endTime: new Date('2026-08-28T21:00:00.000Z'),
        pitchSessions: [{ phase: 'VOTING' }],
      },
      {
        ...event,
        id: 'event-judging-window',
        startTime: new Date('2026-08-29T16:00:00.000Z'),
        endTime: new Date('2026-08-29T21:00:00.000Z'),
        pitchSessions: [{ phase: 'VOTING' }],
      },
    ]);

    const response = await GET(
      new Request('http://localhost/api/events/project-options')
    );

    await expect(response.json()).resolves.toEqual([
      expect.objectContaining({ id: 'event-open', pitchQueueOpen: true }),
      expect.objectContaining({ id: 'event-finished', pitchQueueOpen: false }),
      expect.objectContaining({ id: 'event-judged', pitchQueueOpen: false }),
      expect.objectContaining({
        id: 'event-judged-with-pitch',
        pitchQueueOpen: true,
      }),
      expect.objectContaining({
        id: 'event-judging-window',
        pitchQueueOpen: false,
      }),
    ]);
  });

  it('offers judging events in their submission window with tracks and saved answers', async () => {
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'hacker-1',
      role: 'HACKER',
    });
    prisma.project.findUnique.mockResolvedValue({
      launchLeadId: 'hacker-1',
      participants: [],
    });
    prisma.event.findMany.mockResolvedValue([
      {
        id: 'event-judged',
        title: 'Demo Day',
        startTime: now,
        endTime: null,
        image: null,
        chapter: { id: 'chapter-1', name: 'Sundai Boston', slug: 'boston' },
        pitchSessions: [],
        projects: [{ id: 'event-project-1', pitchRequested: true }],
      },
    ]);
    prisma.judgingTrack.findMany.mockResolvedValue([
      {
        id: 'track-ai',
        eventId: 'event-judged',
        name: 'AI',
        description: null,
        questionsJson: [
          { id: 'q1', prompt: 'What did you build?', required: true },
        ],
      },
      {
        id: 'track-hw',
        eventId: 'event-judged',
        name: 'Hardware',
        description: null,
        questionsJson: [
          { id: 'q2', prompt: 'What sensors did you use?', required: false },
        ],
      },
    ]);
    prisma.judgingSubmission.findMany.mockResolvedValue([
      {
        eventId: 'event-judged',
        trackId: 'track-ai',
        answersJson: { q1: 'A robot', additionalInfo: 'Live demo ready' },
      },
      {
        eventId: 'event-judged',
        trackId: 'track-hw',
        answersJson: { q2: 'LiDAR', additionalInfo: 'Live demo ready' },
      },
    ]);

    const response = await GET(
      new Request(
        'http://localhost/api/events/project-options?projectId=project-1'
      )
    );

    const query = prisma.event.findMany.mock.calls[0][0];
    expect(query.where.AND[0].OR).toContainEqual(
      expect.objectContaining({ judgingEnabled: true })
    );
    await expect(response.json()).resolves.toEqual([
      expect.objectContaining({
        id: 'event-judged',
        judging: {
          tracks: [
            {
              id: 'track-ai',
              name: 'AI',
              description: null,
              questions: [
                { id: 'q1', prompt: 'What did you build?', required: true },
              ],
            },
            {
              id: 'track-hw',
              name: 'Hardware',
              description: null,
              questions: [
                {
                  id: 'q2',
                  prompt: 'What sensors did you use?',
                  required: false,
                },
              ],
            },
          ],
          submission: {
            trackIds: ['track-ai', 'track-hw'],
            answersByTrack: {
              'track-ai': { q1: 'A robot' },
              'track-hw': { q2: 'LiDAR' },
            },
            additionalInfo: 'Live demo ready',
          },
        },
      }),
    ]);
  });

  it('shows every current event deselected for a site admin', async () => {
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'admin-1',
      role: 'SITE_ADMIN',
    });
    prisma.event.findMany.mockResolvedValue([
      {
        id: 'event-1',
        title: 'Boston Build Night',
        startTime: now,
        endTime: new Date('2026-08-28T21:00:00.000Z'),
        image: null,
        chapter: { id: 'chapter-1', name: 'Sundai Boston', slug: 'boston' },
        pitchSessions: [],
      },
    ]);

    const response = await GET(
      new Request('http://localhost/api/events/project-options')
    );
    const query = prisma.event.findMany.mock.calls[0][0];

    expect(query.where.OR).toBeUndefined();
    await expect(response.json()).resolves.toEqual([
      expect.objectContaining({ id: 'event-1', selectedByDefault: false }),
    ]);
  });

  it('includes active events managed by a chapter admin', async () => {
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'chapter-admin-1',
      role: 'HACKER',
    });
    prisma.event.findMany.mockResolvedValue([]);

    await GET(new Request('http://localhost/api/events/project-options'));

    const query = prisma.event.findMany.mock.calls[0][0];
    expect(query.where.OR).toContainEqual({
      chapter: {
        memberships: {
          some: {
            hackerId: 'chapter-admin-1',
            role: 'ADMIN',
            status: 'ACTIVE',
          },
        },
      },
    });
  });

  it('marks current events that already contain an editable project', async () => {
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'hacker-1',
      role: 'HACKER',
    });
    prisma.project.findUnique.mockResolvedValue({
      launchLeadId: 'hacker-1',
      participants: [],
    });
    prisma.event.findMany.mockResolvedValue([
      {
        id: 'event-added',
        title: 'Boston Build Night',
        startTime: now,
        endTime: new Date('2026-08-28T21:00:00.000Z'),
        image: null,
        chapter: { id: 'chapter-1', name: 'Sundai Boston', slug: 'boston' },
        pitchSessions: [
          { phase: 'VOTING', projects: [{ id: 'pitch-project-1' }] },
        ],
        projects: [{ id: 'event-project-1', pitchRequested: true }],
      },
      {
        id: 'event-new',
        title: 'Cambridge Build Night',
        startTime: now,
        endTime: new Date('2026-08-28T21:00:00.000Z'),
        image: null,
        chapter: {
          id: 'chapter-2',
          name: 'Sundai Cambridge',
          slug: 'cambridge',
        },
        pitchSessions: [{ phase: 'VOTING', projects: [] }],
        projects: [],
      },
    ]);

    const response = await GET(
      new Request(
        'http://localhost/api/events/project-options?projectId=project-1'
      )
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual([
      expect.objectContaining({
        id: 'event-added',
        alreadyAdded: true,
        selectedByDefault: true,
        pitchQueueOpen: true,
        pitchAdded: true,
        pitchRequested: true,
      }),
      expect.objectContaining({
        id: 'event-new',
        alreadyAdded: false,
        selectedByDefault: false,
        pitchQueueOpen: true,
        pitchAdded: false,
        pitchRequested: false,
      }),
    ]);
  });
});
