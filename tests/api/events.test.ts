import { NextRequest } from 'next/server';
import {
  GET as GET_EVENTS,
  POST as POST_EVENTS,
} from '../../src/app/api/events/route';
import {
  DELETE as DELETE_EVENT,
  GET as GET_EVENT,
  PATCH as PATCH_EVENT,
} from '../../src/app/api/events/[eventId]/route';

jest.mock('../../src/lib/prisma', () => ({
  __esModule: true,
  default: {
    event: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    eventRegistration: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      deleteMany: jest.fn(),
    },
    eventRegistrationAudit: {
      deleteMany: jest.fn(),
    },
    hacker: {
      findUnique: jest.fn(),
    },
    chapter: {
      findUnique: jest.fn(),
    },
    chapterMembership: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    eventStaff: {
      findFirst: jest.fn(),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    pitchSession: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      deleteMany: jest.fn(),
    },
    pitchProject: {
      findMany: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    pitchProjectVote: {
      deleteMany: jest.fn(),
    },
    eventProject: {
      deleteMany: jest.fn(),
    },
    $transaction: jest.fn(),
  },
}));

jest.mock('@clerk/nextjs/server', () => ({
  auth: jest.fn(),
}));

jest.mock('../../src/lib/eventCheckInTickets', () => ({
  sendCheckInTickets: jest.fn(),
}));

const prisma = require('../../src/lib/prisma').default;
const mockSendCheckInTickets = require('../../src/lib/eventCheckInTickets')
  .sendCheckInTickets as jest.Mock;
const mockAuth = require('@clerk/nextjs/server').auth as jest.Mock;

function buildPublicEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: 'evt-1',
    slug: 'test',
    title: 'Test',
    description: 'Public test event',
    startTime: new Date('2026-07-01T18:00:00.000Z'),
    endTime: new Date('2026-07-01T20:00:00.000Z'),
    publicLocation: 'Boston, MA',
    status: 'PUBLISHED',
    visibility: 'PUBLIC',
    publicProgramLabel: null,
    programType: 'HACK_NIGHT',
    capacity: 40,
    applicationMode: 'REQUIRES_APPROVAL',
    applicationsOpen: true,
    applicationsClosedAt: null,
    applicationsCloseReason: null,
    autoPromoteWaitlist: true,
    approvedDetailsJson: null,
    applicationQuestionsJson: null,
    hideChapterDefaultQuestions: false,
    chapterId: 'chapter-boston',
    chapter: {
      id: 'chapter-boston',
      slug: 'boston',
      name: 'Sundai Boston',
      timezone: 'America/New_York',
      status: 'ACTIVE',
      accessMode: 'PUBLIC',
    },
    _count: {
      registrations: 0,
    },
    ...overrides,
  };
}

const managedEventIncludeShape = {
  chapter: {
    select: {
      id: true,
      name: true,
      slug: true,
      city: true,
      region: true,
      timezone: true,
      status: true,
      accessMode: true,
      defaultApprovalMessage: true,
      defaultWaitlistMessage: true,
      defaultRejectionMessage: true,
    },
  },
  image: { select: { id: true, url: true, alt: true } },
  staff: {
    select: {
      id: true,
      role: true,
      hacker: { select: { id: true, name: true } },
    },
  },
};

describe('/api/events', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuth.mockReturnValue({ userId: null });
    prisma.chapterMembership.findMany.mockResolvedValue([]);
    prisma.chapterMembership.findFirst.mockResolvedValue(null);
    prisma.event.findFirst.mockResolvedValue(null);
    prisma.eventRegistration.findMany.mockResolvedValue([]);
    prisma.eventRegistration.findFirst.mockResolvedValue(null);
  });

  it('GET lists upcoming events', async () => {
    prisma.event.findMany.mockResolvedValue([]);
    const request = new NextRequest(
      'http://localhost:3000/api/events?upcoming=true'
    );
    const res = await GET_EVENTS(request as any);
    expect(res.status).toBe(200);
  });

  it('GET lists public upcoming events soonest first', async () => {
    prisma.event.findMany.mockResolvedValue([]);

    const request = new NextRequest('http://localhost:3000/api/events');
    const res = await GET_EVENTS(request as any);

    expect(res.status).toBe(200);
    expect(prisma.event.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ startTime: 'asc' }, { title: 'asc' }],
      })
    );
  });

  it('POST requires site admin or chapter admin', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-1' });
    prisma.hacker.findUnique.mockResolvedValue({ id: 'h1', role: 'HACKER' });
    const request = new NextRequest('http://localhost:3000/api/events', {
      method: 'POST',
    });
    request.json = jest
      .fn()
      .mockResolvedValue({ title: 'E', startTime: new Date().toISOString() });
    const res = await POST_EVENTS(request as any);
    expect(res.status).toBe(403);
  });

  it('POST creates event with VOTING phase by default', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-admin' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-admin',
      role: 'SITE_ADMIN',
    });
    prisma.chapter.findUnique.mockResolvedValue({
      id: 'boston',
      defaultApprovalMessage: null,
      defaultWaitlistMessage: null,
      defaultRejectionMessage: null,
    });
    const created = {
      id: 'evt-1',
      title: 'Test',
      phase: 'VOTING',
      startTime: new Date().toISOString(),
    };
    prisma.event.create.mockResolvedValue(created);
    const request = new NextRequest('http://localhost:3000/api/events', {
      method: 'POST',
    });
    request.json = jest.fn().mockResolvedValue({
      title: 'Test',
      startTime: new Date().toISOString(),
      meetingUrl: 'zoom.us/j/1234567890',
    });
    const res = await POST_EVENTS(request as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(prisma.event.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          meetingUrl: 'https://zoom.us/j/1234567890',
          virtualUrl: 'https://zoom.us/j/1234567890',
          pitchSessions: {
            create: expect.objectContaining({
              chapterId: 'boston',
              title: 'Test',
              createdById: 'h-admin',
              meetingUrl: 'https://zoom.us/j/1234567890',
            }),
          },
        }),
      })
    );
  });

  it('POST defaults voting to 15 minutes into the final two hours', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-admin' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-admin',
      role: 'SITE_ADMIN',
    });
    prisma.chapter.findUnique.mockResolvedValue({
      id: 'boston',
      defaultApprovalMessage: null,
      defaultWaitlistMessage: null,
      defaultRejectionMessage: null,
    });
    prisma.event.create.mockResolvedValue({ id: 'evt-1' });

    const request = new NextRequest('http://localhost:3000/api/events', {
      method: 'POST',
    });
    request.json = jest.fn().mockResolvedValue({
      title: 'Test',
      chapterId: 'boston',
      timezone: 'America/New_York',
      startTime: '2026-08-30T18:00:00.000Z',
      endTime: '2026-08-31T02:00:00.000Z',
    });

    const response = await POST_EVENTS(request as any);

    expect(response.status).toBe(200);
    expect(prisma.event.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          pitchSessions: {
            create: expect.objectContaining({
              votingEndTime: new Date('2026-08-31T00:15:00.000Z'),
            }),
          },
        }),
      })
    );
  });

  it.each([true, false, undefined, 'true', null])(
    'POST validates and saves the GitHub requirement: %s',
    async requireGithubUrl => {
      mockAuth.mockReturnValue({ userId: 'clerk-admin' });
      prisma.hacker.findUnique.mockResolvedValue({
        id: 'h-admin',
        role: 'SITE_ADMIN',
      });
      prisma.chapter.findUnique.mockResolvedValue({ id: 'boston' });
      prisma.event.create.mockResolvedValue({ id: 'evt-1' });
      const response = await POST_EVENTS(
        new NextRequest('http://localhost/api/events', {
          method: 'POST',
          body: JSON.stringify({
            title: 'Test',
            startTime: '2026-10-25T14:00:00Z',
            requireGithubUrl,
          }),
        })
      );
      const valid =
        requireGithubUrl === undefined || typeof requireGithubUrl === 'boolean';
      expect(response.status).toBe(valid ? 200 : 400);
      if (valid) {
        expect(prisma.event.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              requireGithubUrl: requireGithubUrl ?? false,
            }),
          })
        );
      } else {
        expect(prisma.event.create).not.toHaveBeenCalled();
      }
    }
  );
});

describe('/api/events/[eventId]', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.eventStaff.findFirst.mockResolvedValue(null);
    mockAuth.mockReturnValue({ userId: null });
    prisma.chapterMembership.findMany.mockResolvedValue([]);
    prisma.chapterMembership.findFirst.mockResolvedValue(null);
    prisma.event.findFirst.mockResolvedValue(null);
    prisma.eventRegistration.findMany.mockResolvedValue([]);
    prisma.eventRegistration.findFirst.mockResolvedValue(null);
  });

  it.each([true, false, undefined, 'true', null])(
    'PATCH validates and saves the GitHub requirement for an MC: %s',
    async requireGithubUrl => {
      mockAuth.mockReturnValue({ userId: 'clerk-mc' });
      prisma.hacker.findUnique.mockResolvedValue({
        id: 'h-mc',
        role: 'HACKER',
      });
      prisma.event.findUnique.mockResolvedValue({
        id: 'evt-1',
        chapterId: 'boston',
      });
      prisma.eventStaff.findFirst.mockResolvedValue({
        role: 'MC',
        hackerId: 'h-mc',
      });
      const response = await PATCH_EVENT(
        new NextRequest('http://localhost/api/events/evt-1', {
          method: 'PATCH',
          body: JSON.stringify({ requireGithubUrl }),
        }),
        { params: { eventId: 'evt-1' } }
      );
      const valid =
        requireGithubUrl === undefined || typeof requireGithubUrl === 'boolean';
      expect(response.status).toBe(valid ? 200 : 400);
      if (valid) {
        const data = prisma.event.update.mock.calls[0][0].data;
        if (requireGithubUrl === undefined) {
          expect(data).not.toHaveProperty('requireGithubUrl');
        } else {
          expect(data.requireGithubUrl).toBe(requireGithubUrl);
        }
      } else {
        expect(prisma.event.update).not.toHaveBeenCalled();
      }
    }
  );

  it.each([
    [
      'docs.google.com/presentation/d/fake-guide/edit',
      200,
      'https://docs.google.com/presentation/d/fake-guide/edit',
    ],
    ['', 200, null],
    ['http://example.com/guide', 400, undefined],
    [42, 400, undefined],
  ])(
    'PATCH validates and saves the guide URL for an MC: %s',
    async (guideUrl, status, saved) => {
      mockAuth.mockReturnValue({ userId: 'clerk-mc' });
      prisma.hacker.findUnique.mockResolvedValue({
        id: 'h-mc',
        role: 'HACKER',
      });
      prisma.event.findUnique.mockResolvedValue({
        id: 'evt-1',
        chapterId: 'boston',
      });
      prisma.eventStaff.findFirst.mockResolvedValue({
        role: 'MC',
        hackerId: 'h-mc',
      });
      const response = await PATCH_EVENT(
        new NextRequest('http://localhost/api/events/evt-1', {
          method: 'PATCH',
          body: JSON.stringify({ guideUrl }),
        }),
        { params: { eventId: 'evt-1' } }
      );
      expect(response.status).toBe(status);
      if (status === 200) {
        expect(prisma.event.update.mock.calls[0][0].data.guideUrl).toBe(saved);
      } else {
        expect(prisma.event.update).not.toHaveBeenCalled();
        const body = await response.json();
        expect(body.message).toContain('Sundai Survival Guide URL');
      }
    }
  );

  it('GET returns 404 when missing', async () => {
    prisma.event.findFirst.mockResolvedValue(null);
    const request = new NextRequest('http://localhost:3000/api/events/evt-1');
    const res = await GET_EVENT(
      request as any,
      { params: { eventId: 'evt-1' } } as any
    );
    expect(res.status).toBe(404);
  });

  it('GET single event returns public event detail', async () => {
    prisma.event.findFirst.mockResolvedValue(
      buildPublicEvent({ meetingUrl: 'https://zoom.us/j/1234567890' })
    );
    const request = new NextRequest('http://localhost:3000/api/events/evt-1');
    const res = await GET_EVENT(
      request as any,
      { params: { eventId: 'evt-1' } } as any
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual(
      expect.objectContaining({
        id: 'evt-1',
        slug: 'test',
        title: 'Test',
        description: 'Public test event',
        publicLocation: 'Boston, MA',
        approvedDetailsVisible: false,
        viewerRegistration: null,
      })
    );
    expect(body.applicationControls).toEqual(
      expect.objectContaining({
        applicationMode: 'REQUIRES_APPROVAL',
        applicationsOpen: true,
        canSubmit: false,
        signInRequired: true,
      })
    );
    expect(body.meetingUrl).toBe('https://zoom.us/j/1234567890');
    expect(body).not.toHaveProperty('phase');
  });

  it.each([0, 2])('GET hides voting (%i projects)', async projectCount => {
    mockAuth.mockReturnValue({ userId: 'clerk-viewer' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-viewer',
      role: 'HACKER',
    });
    prisma.event.findFirst.mockResolvedValue(
      buildPublicEvent({
        pitchSessions: [
          { phase: 'VOTING', _count: { projects: projectCount } },
        ],
      })
    );

    const response = await GET_EVENT(
      new NextRequest('http://localhost:3000/api/events/evt-1') as any,
      { params: { eventId: 'evt-1' } } as any
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual(
      expect.objectContaining({
        canViewPitch: false,
        pitchPhase: 'VOTING',
        hasPitchProjects: projectCount > 0,
      })
    );
    expect(body).not.toHaveProperty('pitchSessions');
    expect(prisma.event.findUnique).not.toHaveBeenCalled();
  });

  it('GET hides pitch sessions for judged events unless judgingPitchEnabled is true', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-approved' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-approved',
      role: 'HACKER',
    });
    prisma.event.findFirst.mockResolvedValue(
      buildPublicEvent({
        judgingEnabled: true,
        judgingPitchEnabled: false,
        pitchSessions: [{ phase: 'PITCHING', _count: { projects: 1 } }],
      })
    );
    prisma.eventRegistration.findFirst.mockResolvedValue({
      id: 'registration-approved',
      eventId: 'evt-1',
      hackerId: 'h-approved',
      status: 'APPROVED',
      submittedAt: new Date('2026-06-01T12:00:00.000Z'),
      cancelledAt: null,
    });
    prisma.eventStaff.findFirst.mockResolvedValue(null);

    const hiddenResponse = await GET_EVENT(
      new NextRequest('http://localhost:3000/api/events/evt-1') as any,
      { params: { eventId: 'evt-1' } } as any
    );
    const hiddenBody = await hiddenResponse.json();

    expect(hiddenResponse.status).toBe(200);
    expect(hiddenBody.canViewPitch).toBe(false);
    expect(hiddenBody).not.toHaveProperty('pitchSessions');
    expect(prisma.event.findUnique).not.toHaveBeenCalled();

    prisma.event.findFirst.mockResolvedValue(
      buildPublicEvent({
        judgingEnabled: true,
        judgingPitchEnabled: true,
        pitchSessions: [{ phase: 'PITCHING', _count: { projects: 1 } }],
      })
    );
    prisma.event.findUnique.mockResolvedValue({
      staff: [],
      pitchSessions: [{ id: 'pitch-1', phase: 'PITCHING', projects: [] }],
    });

    const visibleResponse = await GET_EVENT(
      new NextRequest('http://localhost:3000/api/events/evt-1') as any,
      { params: { eventId: 'evt-1' } } as any
    );
    const visibleBody = await visibleResponse.json();

    expect(visibleResponse.status).toBe(200);
    expect(visibleBody.canViewPitch).toBe(true);
    expect(visibleBody.pitchSessions).toEqual([
      expect.objectContaining({ id: 'pitch-1', phase: 'PITCHING' }),
    ]);
  });

  it('GET exposes the usual pitch UI once pitching starts to signed-in viewers', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-viewer' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-viewer',
      role: 'HACKER',
    });
    prisma.event.findFirst.mockResolvedValue(
      buildPublicEvent({ pitchSessions: [{ phase: 'PITCHING' }] })
    );
    prisma.event.findUnique.mockResolvedValue({
      staff: [],
      pitchSessions: [{ id: 'pitch-1', phase: 'PITCHING', projects: [] }],
    });

    const response = await GET_EVENT(
      new NextRequest('http://localhost:3000/api/events/evt-1') as any,
      { params: { eventId: 'evt-1' } } as any
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual(
      expect.objectContaining({
        canViewPitch: true,
        pitchPhase: 'PITCHING',
        pitchSessions: [
          expect.objectContaining({ id: 'pitch-1', phase: 'PITCHING' }),
        ],
      })
    );
  });

  it('GET exposes the attached pitch event and meeting URL to an approved attendee', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-approved' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-approved',
      role: 'HACKER',
    });
    prisma.event.findFirst.mockResolvedValue(
      buildPublicEvent({
        meetingUrl: 'https://zoom.us/j/1234567890',
        pitchSessions: [{ phase: 'VOTING', _count: { projects: 2 } }],
      })
    );
    prisma.eventRegistration.findFirst.mockResolvedValue({
      id: 'registration-approved',
      eventId: 'evt-1',
      hackerId: 'h-approved',
      status: 'APPROVED',
      submittedAt: new Date('2026-06-01T12:00:00.000Z'),
      cancelledAt: null,
    });
    prisma.eventStaff.findFirst.mockResolvedValue(null);
    prisma.event.findUnique.mockResolvedValue({
      meetingUrl: 'https://zoom.us/j/1234567890',
      staff: [],
      pitchSessions: [
        {
          id: 'pitch-1',
          phase: 'VOTING',
          projects: [],
        },
      ],
    });

    const response = await GET_EVENT(
      new NextRequest('http://localhost:3000/api/events/evt-1') as any,
      { params: { eventId: 'evt-1' } } as any
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.pitchSession).toEqual({ phase: 'VOTING' });
    expect(body.pitchSessions).toEqual([
      expect.objectContaining({ id: 'pitch-1', phase: 'VOTING' }),
    ]);
    expect(body.canManagePitch).toBe(false);
    expect(body.meetingUrl).toBe('https://zoom.us/j/1234567890');
  });

  it('GET identifies a chapter admin as a pitch manager', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-chapter-admin' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-chapter-admin',
      role: 'HACKER',
    });
    prisma.event.findFirst.mockResolvedValue(
      buildPublicEvent({ pitchSessions: [{ phase: 'VOTING' }] })
    );
    prisma.chapterMembership.findFirst.mockResolvedValue({
      role: 'ADMIN',
      status: 'ACTIVE',
    });
    prisma.eventStaff.findFirst.mockResolvedValue(null);
    prisma.event.findUnique.mockResolvedValue({
      staff: [],
      pitchSessions: [{ id: 'pitch-1', phase: 'VOTING', projects: [] }],
    });

    const response = await GET_EVENT(
      new NextRequest('http://localhost:3000/api/events/evt-1') as any,
      { params: { eventId: 'evt-1' } } as any
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        canManagePitch: true,
        canManageEventSettings: true,
        canAdminister: true,
      })
    );
  });

  it('GET keeps the meeting URL and exposes MC capabilities in pitch refresh responses', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-mc' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-mc',
      role: 'HACKER',
    });
    prisma.event.findFirst.mockResolvedValue(
      buildPublicEvent({
        meetingUrl: 'https://zoom.us/j/1234567890',
        pitchSessions: [{ phase: 'VOTING' }],
      })
    );
    prisma.eventStaff.findFirst.mockResolvedValue({ role: 'MC' });
    prisma.event.findUnique.mockResolvedValue({
      meetingUrl: 'https://zoom.us/j/1234567890',
      staff: [
        {
          id: 'staff-mc',
          role: 'MC',
          hacker: { id: 'h-mc', name: 'Event MC' },
        },
      ],
      pitchSessions: [
        {
          id: 'pitch-1',
          phase: 'VOTING',
          projects: [],
        },
      ],
    });

    const response = await GET_EVENT(
      new NextRequest('http://localhost:3000/api/events/evt-1') as any,
      { params: { eventId: 'evt-1' } } as any
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(body.meetingUrl).toBe('https://zoom.us/j/1234567890');
    expect(body.canManagePitch).toBe(true);
    expect(body.canManageEventSettings).toBe(true);
    expect(body.canAdminister).toBe(false);
  });

  it('GET marks a co-MC as pitch manager without event settings or admin access', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-co-mc' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-co-mc',
      role: 'HACKER',
    });
    prisma.event.findFirst.mockResolvedValue(
      buildPublicEvent({ pitchSessions: [{ phase: 'VOTING' }] })
    );
    prisma.chapterMembership.findFirst.mockResolvedValue(null);
    prisma.eventStaff.findFirst.mockResolvedValue({ role: 'CO_MC' });
    prisma.event.findUnique.mockResolvedValue({
      staff: [
        {
          id: 'staff-co-mc',
          role: 'CO_MC',
          hacker: { id: 'h-co-mc', name: 'Event Co-MC' },
        },
      ],
      pitchSessions: [{ id: 'pitch-1', phase: 'VOTING', projects: [] }],
    });

    const response = await GET_EVENT(
      new NextRequest('http://localhost:3000/api/events/evt-1') as any,
      { params: { eventId: 'evt-1' } } as any
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.canManagePitch).toBe(true);
    expect(body.canManageEventSettings).toBe(false);
    expect(body.canAdminister).toBe(false);
  });

  it('GET management event details requires sign-in', async () => {
    prisma.event.findUnique.mockResolvedValue({
      id: 'evt-1',
      title: 'Test',
      phase: 'VOTING',
      startTime: new Date().toISOString(),
      projects: [],
      staff: [],
    });

    const request = new NextRequest(
      'http://localhost:3000/api/events/evt-1?management=true'
    );
    const res = await GET_EVENT(
      request as any,
      { params: { eventId: 'evt-1' } } as any
    );

    expect(res.status).toBe(401);
  });

  it('GET management event details denies users without event permissions', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-regular' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-regular',
      role: 'HACKER',
    });
    prisma.eventStaff.findFirst.mockResolvedValue(null);
    prisma.chapterMembership.findFirst.mockResolvedValue(null);
    prisma.event.findUnique
      .mockResolvedValueOnce({
        id: 'evt-1',
        title: 'Test',
        phase: 'VOTING',
        chapterId: 'chapter-boston',
        startTime: new Date().toISOString(),
        projects: [],
        staff: [],
      })
      .mockResolvedValueOnce({
        id: 'evt-1',
        chapterId: 'chapter-boston',
      });

    const request = new NextRequest(
      'http://localhost:3000/api/events/evt-1?management=true'
    );
    const res = await GET_EVENT(
      request as any,
      { params: { eventId: 'evt-1' } } as any
    );

    expect(res.status).toBe(403);
  });

  it('GET management event details for a site admin selects only staff names', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-admin' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-admin',
      role: 'SITE_ADMIN',
    });
    prisma.eventStaff.findFirst.mockResolvedValue(null);
    prisma.event.findUnique.mockImplementation(async (args: any) =>
      args.include
        ? {
            id: 'evt-1',
            title: 'Test',
            chapterId: 'chapter-boston',
            approvedDetailsJson: null,
            chapter: { id: 'chapter-boston', slug: 'boston' },
            staff: [
              { id: 's1', role: 'MC', hacker: { id: 'h1', name: 'Ada' } },
            ],
          }
        : { id: 'evt-1', chapterId: 'chapter-boston' }
    );

    const res = await GET_EVENT(
      new NextRequest(
        'http://localhost:3000/api/events/evt-1?management=true'
      ) as any,
      { params: { eventId: 'evt-1' } } as any
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(prisma.event.findUnique).toHaveBeenLastCalledWith({
      where: { id: 'evt-1' },
      include: managedEventIncludeShape,
    });
    const body = await res.json();
    expect(body.staff).toEqual([
      { id: 's1', role: 'MC', hacker: { id: 'h1', name: 'Ada' } },
    ]);
    expect(body.pitchSessions).toBeUndefined();
    expect(body.canAdminister).toBe(true);
  });

  it('PATCH updates pitch session settings', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-admin' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-admin',
      role: 'SITE_ADMIN',
    });
    prisma.eventStaff.findFirst.mockResolvedValue(null);
    prisma.event.findUnique
      .mockResolvedValueOnce({
        id: 'evt-1',
        chapterId: 'chapter-boston',
      })
      .mockResolvedValueOnce({
        chapterId: 'chapter-boston',
      })
      .mockResolvedValueOnce({
        chapterId: 'chapter-boston',
      })
      .mockResolvedValueOnce({
        id: 'evt-1',
        title: 'Updated Event',
        chapter: {
          id: 'chapter-boston',
          slug: 'boston',
          timezone: 'America/New_York',
        },
        pitchSessions: [
          {
            id: 'pitch-1',
            phase: 'PITCHING',
            topProjectCount: 3,
            projects: [],
          },
        ],
        staff: [],
      });
    prisma.event.update.mockResolvedValue({ id: 'evt-1' });
    prisma.pitchSession.findFirst.mockResolvedValue({
      id: 'pitch-1',
      phase: 'PITCHING',
      topProjectCount: 5,
    });
    prisma.pitchSession.update.mockResolvedValue({ id: 'pitch-1' });
    prisma.$transaction.mockImplementation(
      async (ops: Array<Promise<unknown>>) => Promise.all(ops)
    );

    const request = new NextRequest('http://localhost:3000/api/events/evt-1', {
      method: 'PATCH',
    });
    request.json = jest.fn().mockResolvedValue({
      title: 'Updated Event',
      topProjectCount: 3,
    });

    const res = await PATCH_EVENT(
      request as any,
      { params: { eventId: 'evt-1' } } as any
    );

    expect(res.status).toBe(200);
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(prisma.pitchSession.update).toHaveBeenCalledWith({
      where: { id: 'pitch-1' },
      data: { topProjectCount: 3 },
    });

    const body = await res.json();
    expect(body.chapter.slug).toBe('boston');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    // The response names staff but carries no member contact or account data.
    expect(prisma.event.findUnique).toHaveBeenLastCalledWith({
      where: { id: 'evt-1' },
      include: managedEventIncludeShape,
    });
  });

  it.each([
    ['MC', 'hacker-event-mc'],
    ['CO_MC', 'hacker-event-co-mc'],
  ])(
    'PATCH allows an MC and denies a co-MC changing event settings: %s',
    async (staffRole, hackerId) => {
      mockAuth.mockReturnValue({ userId: `clerk-${staffRole.toLowerCase()}` });
      prisma.hacker.findUnique.mockResolvedValue({
        id: hackerId,
        role: 'HACKER',
      });
      prisma.event.findUnique.mockResolvedValue({
        id: 'evt-1',
        chapterId: 'chapter-boston',
      });
      prisma.chapterMembership.findFirst.mockResolvedValue(null);
      prisma.eventStaff.findFirst.mockResolvedValue({
        id: `staff-${staffRole.toLowerCase()}`,
        eventId: 'evt-1',
        hackerId,
        role: staffRole,
      });

      const response = await PATCH_EVENT(
        new NextRequest('http://localhost:3000/api/events/evt-1', {
          method: 'PATCH',
          body: JSON.stringify({ title: 'Unauthorized title change' }),
          headers: { 'content-type': 'application/json' },
        }) as any,
        { params: { eventId: 'evt-1' } } as any
      );

      if (staffRole === 'MC') {
        expect(response.status).toBe(200);
        expect(prisma.event.update).toHaveBeenCalled();
      } else {
        expect(response.status).toBe(403);
        expect(prisma.event.update).not.toHaveBeenCalled();
      }
    }
  );

  describe('attendance tracking', () => {
    const startTime = new Date('2026-07-18T14:00:00.000Z');
    const endTime = new Date('2026-07-18T22:00:00.000Z');

    function mockMcEvent(trackAttendance: boolean) {
      mockAuth.mockReturnValue({ userId: 'clerk-mc' });
      prisma.hacker.findUnique.mockResolvedValue({
        id: 'hacker-event-mc',
        role: 'HACKER',
      });
      prisma.event.findUnique.mockResolvedValue({
        id: 'evt-1',
        chapterId: 'chapter-boston',
        trackAttendance,
        startTime,
        endTime,
      });
      prisma.eventStaff.findFirst.mockResolvedValue({
        id: 'staff-mc',
        eventId: 'evt-1',
        hackerId: 'hacker-event-mc',
        role: 'MC',
      });
    }

    const patchTracking = (trackAttendance: unknown) =>
      PATCH_EVENT(
        new NextRequest('http://localhost:3000/api/events/evt-1', {
          method: 'PATCH',
          body: JSON.stringify({ trackAttendance }),
          headers: { 'content-type': 'application/json' },
        }) as any,
        { params: { eventId: 'evt-1' } } as any
      );

    it('sends approved attendees their QR codes when tracking is turned on', async () => {
      mockMcEvent(false);

      const response = await patchTracking(true);

      expect(response.status).toBe(200);
      expect(prisma.event.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ trackAttendance: true }),
        })
      );
      expect(mockSendCheckInTickets).toHaveBeenCalledWith({
        eventId: 'evt-1',
        actorId: 'hacker-event-mc',
      });
    });

    it('does not resend QR codes when tracking was already on', async () => {
      mockMcEvent(true);

      const response = await patchTracking(true);

      expect(response.status).toBe(200);
      expect(mockSendCheckInTickets).not.toHaveBeenCalled();
    });

    it('rejects a non-boolean tracking value', async () => {
      mockMcEvent(false);

      const response = await patchTracking('yes');

      expect(response.status).toBe(400);
      expect(prisma.event.update).not.toHaveBeenCalled();
    });
  });

  it('allows an assigned MC to save a Zoom meeting URL without administrative fields', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-mc' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'hacker-event-mc',
      role: 'HACKER',
    });
    prisma.event.findUnique.mockResolvedValue({
      id: 'evt-1',
      chapterId: 'chapter-boston',
    });
    prisma.chapterMembership.findFirst.mockResolvedValue(null);
    prisma.eventStaff.findFirst.mockResolvedValue({
      id: 'staff-mc',
      eventId: 'evt-1',
      hackerId: 'hacker-event-mc',
      role: 'MC',
    });
    prisma.pitchSession.findFirst.mockResolvedValue({
      id: 'pitch-1',
      phase: 'VOTING',
      topProjectCount: 5,
    });
    prisma.event.update.mockResolvedValue({ id: 'evt-1' });
    prisma.pitchSession.update.mockResolvedValue({ id: 'pitch-1' });
    prisma.$transaction.mockImplementation(
      async (ops: Array<Promise<unknown>>) => Promise.all(ops)
    );

    const response = await PATCH_EVENT(
      new NextRequest('http://localhost:3000/api/events/evt-1', {
        method: 'PATCH',
        body: JSON.stringify({
          title: 'Demo Night',
          startTime: '2026-08-30T14:00',
          timezone: 'America/New_York',
          meetingUrl: 'zoom.us/j/123456789',
          votingEndTime: '2026-08-30T16:00',
          topProjectCount: 5,
        }),
        headers: { 'content-type': 'application/json' },
      }) as any,
      { params: { eventId: 'evt-1' } } as any
    );

    expect(response.status).toBe(200);
    expect(prisma.event.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          meetingUrl: 'https://zoom.us/j/123456789',
        }),
      })
    );
  });

  it('denies an assigned MC administrative fields through the settings endpoint', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-mc' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'hacker-event-mc',
      role: 'HACKER',
    });
    prisma.event.findUnique.mockResolvedValue({
      id: 'evt-1',
      chapterId: 'chapter-boston',
    });
    prisma.chapterMembership.findFirst.mockResolvedValue(null);
    prisma.eventStaff.findFirst.mockResolvedValue({
      id: 'staff-mc',
      eventId: 'evt-1',
      hackerId: 'hacker-event-mc',
      role: 'MC',
    });

    const response = await PATCH_EVENT(
      new NextRequest('http://localhost:3000/api/events/evt-1', {
        method: 'PATCH',
        body: JSON.stringify({ applicationsOpen: false }),
        headers: { 'content-type': 'application/json' },
      }) as any,
      { params: { eventId: 'evt-1' } } as any
    );

    expect(response.status).toBe(403);
    expect(prisma.event.update).not.toHaveBeenCalled();
  });

  it('DELETE rejects non-draft events', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-admin' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-admin',
      role: 'SITE_ADMIN',
    });
    prisma.event.findUnique.mockResolvedValue({
      id: 'evt-1',
      chapterId: 'chapter-boston',
      status: 'PUBLISHED',
    });

    const response = await DELETE_EVENT(
      new NextRequest('http://localhost:3000/api/events/evt-1', {
        method: 'DELETE',
      }) as any,
      { params: { eventId: 'evt-1' } } as any
    );

    expect(response.status).toBe(409);
    expect(prisma.event.delete).not.toHaveBeenCalled();
  });

  it('DELETE removes a draft and its event-owned records transactionally', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-admin' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-admin',
      role: 'SITE_ADMIN',
    });
    prisma.event.findUnique.mockResolvedValue({
      id: 'evt-1',
      chapterId: 'chapter-boston',
      status: 'DRAFT',
    });
    prisma.pitchSession.findMany.mockResolvedValue([{ id: 'pitch-1' }]);
    prisma.pitchProject.findMany.mockResolvedValue([{ id: 'queue-1' }]);
    prisma.$transaction.mockResolvedValue([]);

    const response = await DELETE_EVENT(
      new NextRequest('http://localhost:3000/api/events/evt-1', {
        method: 'DELETE',
      }) as any,
      { params: { eventId: 'evt-1' } } as any
    );

    expect(response.status).toBe(204);
    expect(prisma.pitchProjectVote.deleteMany).toHaveBeenCalledWith({
      where: { pitchProjectId: { in: ['queue-1'] } },
    });
    expect(prisma.eventRegistrationAudit.deleteMany).toHaveBeenCalledWith({
      where: { eventId: 'evt-1' },
    });
    expect(prisma.eventProject.deleteMany).toHaveBeenCalledWith({
      where: { eventId: 'evt-1' },
    });
    expect(prisma.eventStaff.deleteMany).toHaveBeenCalledWith({
      where: { eventId: 'evt-1' },
    });
    expect(prisma.event.delete).toHaveBeenCalledWith({
      where: { id: 'evt-1' },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('PATCH updates sendLocationReminder and resets locationReminderSentAt when rescheduled past the 2-hour window', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-admin' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-admin',
      role: 'SITE_ADMIN',
    });
    const oldStart = new Date('2026-07-18T14:00:00.000Z');
    const newStart = new Date(Date.now() + 24 * 60 * 60 * 1000);
    prisma.event.findUnique.mockResolvedValue({
      id: 'evt-1',
      chapterId: 'chapter-boston',
      applicationMode: 'REQUIRES_APPROVAL',
      trackAttendance: false,
      startTime: oldStart,
      locationReminderSentAt: new Date('2026-07-18T12:00:00.000Z'),
    });
    prisma.event.update.mockResolvedValue({ id: 'evt-1' });

    const response = await PATCH_EVENT(
      new NextRequest('http://localhost:3000/api/events/evt-1', {
        method: 'PATCH',
        body: JSON.stringify({
          sendLocationReminder: true,
          startTime: newStart.toISOString(),
          timezone: 'America/New_York',
        }),
        headers: { 'content-type': 'application/json' },
      }) as any,
      { params: { eventId: 'evt-1' } } as any
    );

    expect(response.status).toBe(200);
    expect(prisma.event.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sendLocationReminder: true,
          locationReminderSentAt: null,
        }),
      })
    );
  });

  it('PATCH rejects non-boolean sendLocationReminder', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-admin' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-admin',
      role: 'SITE_ADMIN',
    });
    prisma.event.findUnique
      .mockResolvedValueOnce({
        id: 'evt-1',
        chapterId: 'chapter-boston',
      })
      .mockResolvedValueOnce({
        chapterId: 'chapter-boston',
        applicationMode: 'REQUIRES_APPROVAL',
        trackAttendance: false,
        startTime: new Date('2026-07-18T14:00:00.000Z'),
        locationReminderSentAt: null,
      });

    const response = await PATCH_EVENT(
      new NextRequest('http://localhost:3000/api/events/evt-1', {
        method: 'PATCH',
        body: JSON.stringify({ sendLocationReminder: 'yes' }),
        headers: { 'content-type': 'application/json' },
      }) as any,
      { params: { eventId: 'evt-1' } } as any
    );

    expect(response.status).toBe(400);
    expect(prisma.event.update).not.toHaveBeenCalled();
  });
});
