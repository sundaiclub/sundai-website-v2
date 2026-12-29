import { NextRequest } from 'next/server';
import {
  POST as POST_JOIN,
  PATCH as PATCH_REORDER,
} from '../../src/app/api/events/[eventId]/pitch/queue/route';
import { PATCH as PATCH_STATUS } from '../../src/app/api/events/[eventId]/pitch/queue/[pitchProjectId]/status/route';
import { DELETE as DELETE_QUEUE_ITEM } from '../../src/app/api/events/[eventId]/pitch/queue/[pitchProjectId]/route';

jest.mock('../../src/lib/prisma', () => ({
  __esModule: true,
  default: {
    hacker: { findUnique: jest.fn() },
    chapterMembership: { findFirst: jest.fn() },
    eventRegistration: { findFirst: jest.fn() },
    eventStaff: { findFirst: jest.fn() },
    event: { findUnique: jest.fn() },
    pitchSession: { findFirst: jest.fn() },
    eventProject: { upsert: jest.fn() },
    project: { findUnique: jest.fn() },
    pitchProject: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    pitchProjectVote: { deleteMany: jest.fn() },
    $transaction: jest.fn((operations: Promise<unknown>[]) =>
      Promise.all(operations)
    ),
  },
}));

jest.mock('@clerk/nextjs/server', () => ({ auth: jest.fn() }));

const prisma = require('../../src/lib/prisma').default;
const mockAuth = require('@clerk/nextjs/server').auth as jest.Mock;

describe('queue endpoints', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.chapterMembership.findFirst.mockResolvedValue(null);
    prisma.eventRegistration.findFirst.mockResolvedValue({
      status: 'APPROVED',
    });
    prisma.eventStaff.findFirst.mockResolvedValue(null);
    prisma.pitchProject.findMany.mockResolvedValue([]);
    prisma.pitchSession.findFirst.mockResolvedValue({
      id: 'ps1',
      eventId: 'e1',
      event: {
        chapterId: 'chapter-boston',
        startTime: new Date(Date.now() - 60_000),
        endTime: new Date(Date.now() + 60_000),
      },
      phase: 'PITCHING',
      audienceCanReorder: true,
    });
    prisma.eventProject.upsert.mockResolvedValue({ id: 'event-project-1' });
  });

  it('join requires auth', async () => {
    mockAuth.mockReturnValue({ userId: null });
    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue',
      { method: 'POST' }
    );
    request.json = jest.fn().mockResolvedValue({ projectId: 'p1' });
    const res = await POST_JOIN(
      request as any,
      { params: { eventId: 'e1' } } as any
    );
    expect(res.status).toBe(401);
  });

  it('rejects joining the pitch queue on a judged event unless judgingPitchEnabled is true', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-1' });
    prisma.hacker.findUnique.mockResolvedValue({ id: 'h1', role: 'HACKER' });
    prisma.pitchSession.findFirst.mockResolvedValue({
      id: 'ps1',
      phase: 'VOTING',
      event: {
        chapterId: 'chapter-boston',
        startTime: new Date(Date.now() - 60_000),
        endTime: new Date(Date.now() + 60_000),
        judgingEnabled: true,
        judgingPitchEnabled: false,
      },
    });

    const blocked = await POST_JOIN(
      new NextRequest('http://localhost/api/events/e1/pitch/queue', {
        method: 'POST',
        body: JSON.stringify({ projectId: 'p1' }),
      }),
      { params: { eventId: 'e1' } }
    );
    expect(blocked.status).toBe(400);
    expect(await blocked.json()).toEqual({
      message: 'Pitch is not enabled for this event',
    });

    prisma.pitchSession.findFirst.mockResolvedValue({
      id: 'ps1',
      phase: 'VOTING',
      event: {
        chapterId: 'chapter-boston',
        startTime: new Date(Date.now() - 60_000),
        endTime: new Date(Date.now() + 60_000),
        judgingEnabled: true,
        judgingPitchEnabled: true,
      },
    });
    prisma.project.findUnique.mockResolvedValue({
      id: 'p1',
      launchLeadId: 'h1',
      participants: [],
    });
    prisma.pitchProject.findUnique.mockResolvedValue(null);
    prisma.pitchProject.findFirst.mockResolvedValue(null);
    prisma.pitchProject.create.mockResolvedValue({ id: 'entry-1' });

    const allowed = await POST_JOIN(
      new NextRequest('http://localhost/api/events/e1/pitch/queue', {
        method: 'POST',
        body: JSON.stringify({ projectId: 'p1' }),
      }),
      { params: { eventId: 'e1' } }
    );
    expect(allowed.status).toBe(200);
  });

  it.each([
    [null, 400],
    ['https://gitlab.com/team/project', 400],
    ['https://github.com/team', 200],
  ])(
    'checks the GitHub requirement for an existing project: %s',
    async (githubUrl, expectedStatus) => {
      mockAuth.mockReturnValue({ userId: 'clerk-1' });
      prisma.hacker.findUnique.mockResolvedValue({ id: 'h1', role: 'HACKER' });
      prisma.pitchSession.findFirst.mockResolvedValue({
        id: 'ps1',
        phase: 'VOTING',
        event: {
          chapterId: 'chapter-boston',
          startTime: new Date(Date.now() - 60_000),
          endTime: new Date(Date.now() + 60_000),
          requireGithubUrl: true,
        },
      });
      prisma.project.findUnique.mockResolvedValue({
        id: 'p1',
        launchLeadId: 'h1',
        participants: [],
        githubUrl,
      });
      prisma.pitchProject.findUnique.mockResolvedValue(null);
      prisma.pitchProject.findFirst.mockResolvedValue(null);
      prisma.pitchProject.create.mockResolvedValue({ id: 'entry-1' });

      const response = await POST_JOIN(
        new NextRequest('http://localhost/api/events/e1/pitch/queue', {
          method: 'POST',
          body: JSON.stringify({ projectId: 'p1' }),
        }),
        { params: { eventId: 'e1' } }
      );

      expect(response.status).toBe(expectedStatus);
      if (expectedStatus === 400) {
        expect(await response.json()).toEqual({
          message:
            'GitHub link is required. Enter a URL that contains github.com.',
        });
        expect(prisma.eventProject.upsert).not.toHaveBeenCalled();
        expect(prisma.pitchProject.create).not.toHaveBeenCalled();
      }
    }
  );

  it('join rejects a project owner who is not part of the event', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-1' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h1',
      clerkId: 'clerk-1',
      role: 'HACKER',
    });
    prisma.eventRegistration.findFirst.mockResolvedValue(null);
    prisma.project.findUnique.mockResolvedValue({
      id: 'p1',
      launchLeadId: 'h1',
      participants: [],
    });

    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue',
      { method: 'POST' }
    );
    request.json = jest.fn().mockResolvedValue({ projectId: 'p1' });

    const res = await POST_JOIN(
      request as any,
      {
        params: { eventId: 'e1' },
      } as any
    );

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({
      message: 'You must be part of this event to add a project',
    });
    expect(prisma.eventProject.upsert).not.toHaveBeenCalled();
    expect(prisma.pitchProject.create).not.toHaveBeenCalled();
  });

  it('allows an active chapter admin to join the queue', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-admin' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'chapter-admin',
      role: 'HACKER',
    });
    prisma.eventRegistration.findFirst.mockResolvedValue(null);
    prisma.chapterMembership.findFirst.mockResolvedValue({
      id: 'membership-1',
    });
    prisma.project.findUnique.mockResolvedValue({
      id: 'p1',
      launchLeadId: 'chapter-admin',
      participants: [],
    });
    prisma.pitchProject.findUnique.mockResolvedValue(null);
    prisma.pitchProject.findFirst.mockResolvedValue(null);
    prisma.pitchProject.create.mockResolvedValue({ id: 'pitch-project-1' });

    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue',
      { method: 'POST' }
    );
    request.json = jest.fn().mockResolvedValue({ projectId: 'p1' });

    const response = await POST_JOIN(
      request as any,
      {
        params: { eventId: 'e1' },
      } as any
    );

    expect(response.status).toBe(200);
    expect(prisma.pitchProject.create).toHaveBeenCalled();
  });

  it('requires confirmation before adding a project queued in another active event', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-1' });
    prisma.hacker.findUnique.mockResolvedValue({ id: 'h1', role: 'HACKER' });
    prisma.project.findUnique.mockResolvedValue({
      id: 'p1',
      launchLeadId: 'h1',
      participants: [],
    });
    prisma.pitchProject.findMany.mockResolvedValue([
      {
        pitchSession: {
          event: { id: 'event-2', title: 'Cambridge Build Night' },
        },
      },
    ]);

    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue',
      { method: 'POST' }
    );
    request.json = jest.fn().mockResolvedValue({ projectId: 'p1' });

    const response = await POST_JOIN(
      request as any,
      {
        params: { eventId: 'e1' },
      } as any
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      code: 'ACTIVE_EVENT_CONFLICT',
      message: 'This project is already queued in another active event',
      events: [{ id: 'event-2', title: 'Cambridge Build Night' }],
    });
    expect(prisma.pitchProject.create).not.toHaveBeenCalled();
  });

  it('status patch requires site admin or assigned event staff', async () => {
    mockAuth.mockReturnValue({ userId: 'u1' });
    prisma.hacker.findUnique.mockResolvedValue({ id: 'h1', role: 'HACKER' });
    prisma.event.findUnique.mockResolvedValue({
      id: 'e1',
      chapterId: 'chapter-boston',
      staff: [],
    });
    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue/ep1/status',
      { method: 'PATCH' }
    );
    request.json = jest.fn().mockResolvedValue({ status: 'APPROVED' });
    const res = await PATCH_STATUS(
      request as any,
      { params: { eventId: 'e1', pitchProjectId: 'ep1' } } as any
    );
    expect(res.status).toBe(403);
  });

  it('allows assigned EventStaff MCs to update queue item status', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-mc' });
    prisma.hacker.findUnique.mockResolvedValue({ id: 'h-mc', role: 'HACKER' });
    prisma.event.findUnique.mockResolvedValue({
      id: 'e1',
      chapterId: 'chapter-boston',
      staff: [{ role: 'MC' }],
    });
    prisma.pitchProject.findUnique.mockResolvedValue({
      id: 'ep1',
      pitchSession: {
        eventId: 'e1',
        event: { staff: [{ hackerId: 'h-mc', role: 'MC' }] },
      },
    });
    prisma.pitchProject.update.mockResolvedValue({
      id: 'ep1',
      status: 'APPROVED',
    });

    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue/ep1/status',
      { method: 'PATCH' }
    );
    request.json = jest.fn().mockResolvedValue({ status: 'APPROVED' });
    const res = await PATCH_STATUS(
      request as any,
      { params: { eventId: 'e1', pitchProjectId: 'ep1' } } as any
    );
    expect(res.status).toBe(200);
  });

  it('allows assigned EventStaff co-MCs to update queue item status', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-co-mc' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-co-mc',
      role: 'HACKER',
    });
    prisma.event.findUnique.mockResolvedValue({
      id: 'e1',
      chapterId: 'chapter-boston',
      staff: [{ role: 'CO_MC' }],
    });
    prisma.pitchProject.findUnique.mockResolvedValue({
      id: 'ep1',
      pitchSession: {
        eventId: 'e1',
        event: { staff: [{ hackerId: 'h-co-mc', role: 'CO_MC' }] },
      },
    });
    prisma.pitchProject.update.mockResolvedValue({
      id: 'ep1',
      status: 'APPROVED',
    });

    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue/ep1/status',
      { method: 'PATCH' }
    );
    request.json = jest.fn().mockResolvedValue({ status: 'APPROVED' });
    const res = await PATCH_STATUS(
      request as any,
      { params: { eventId: 'e1', pitchProjectId: 'ep1' } } as any
    );
    expect(res.status).toBe(200);
  });

  it.each([
    ['site admin', { role: 'SITE_ADMIN' }, null],
    ['chapter admin', { role: 'HACKER' }, { role: 'ADMIN', status: 'ACTIVE' }],
  ])(
    'allows a %s to remove a queue item and its votes',
    async (_label, hacker, chapterMembership) => {
      mockAuth.mockReturnValue({ userId: 'clerk-admin' });
      prisma.hacker.findUnique.mockResolvedValue({ id: 'h-admin', ...hacker });
      prisma.pitchProject.findUnique.mockResolvedValue({
        id: 'ep1',
        addedById: 'someone-else',
        status: 'QUEUED',
        pitchSession: { eventId: 'e1' },
      });
      prisma.event.findUnique.mockResolvedValue({
        id: 'e1',
        chapterId: 'chapter-boston',
        staff: [],
      });
      prisma.chapterMembership.findFirst.mockResolvedValue(chapterMembership);
      prisma.pitchProjectVote.deleteMany.mockResolvedValue({ count: 2 });
      prisma.pitchProject.delete.mockResolvedValue({ id: 'ep1' });

      const response = await DELETE_QUEUE_ITEM(
        new NextRequest('http://localhost:3000/api/events/e1/pitch/queue/ep1', {
          method: 'DELETE',
        }) as any,
        { params: { eventId: 'e1', pitchProjectId: 'ep1' } } as any
      );

      expect(response.status).toBe(204);
      expect(prisma.pitchProjectVote.deleteMany).toHaveBeenCalledWith({
        where: { pitchProjectId: 'ep1' },
      });
      expect(prisma.pitchProject.delete).toHaveBeenCalledWith({
        where: { id: 'ep1' },
      });
      expect(prisma.$transaction).toHaveBeenCalled();
    }
  );

  it('reorder rejects when audience disabled and not admin', async () => {
    mockAuth.mockReturnValue({ userId: 'u1' });
    prisma.hacker.findUnique.mockResolvedValue({ id: 'h1', role: 'HACKER' });
    prisma.event.findUnique.mockResolvedValue({ id: 'e1', staff: [] });
    prisma.pitchSession.findFirst.mockResolvedValue({
      id: 'ps1',
      eventId: 'e1',
      phase: 'PITCHING',
      audienceCanReorder: false,
    });
    // Mock for top-group check (fewer than 5 projects → no top group)
    prisma.pitchProject.findMany.mockResolvedValue([]);
    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue',
      { method: 'PATCH' }
    );
    request.json = jest.fn().mockResolvedValue({ items: [] });
    const res = await PATCH_REORDER(
      request as any,
      { params: { eventId: 'e1' } } as any
    );
    expect(res.status).toBe(401);
  });

  it('join queue creates an event entry without changing project likes', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-1' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h1',
      clerkId: 'clerk-1',
    });
    prisma.event.findUnique.mockResolvedValue({ id: 'e1', phase: 'VOTING' });
    prisma.project.findUnique.mockResolvedValue({
      id: 'p1',
      launchLeadId: 'h1',
      participants: [],
    });
    prisma.pitchProject.findUnique.mockResolvedValue(null);
    prisma.pitchProject.findFirst.mockResolvedValue(null);
    prisma.pitchProject.create.mockResolvedValue({
      id: 'ep1',
      pitchSessionId: 'ps1',
      projectId: 'p1',
      position: 1,
    });

    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue',
      { method: 'POST' }
    );
    request.json = jest.fn().mockResolvedValue({ projectId: 'p1' });
    const res = await POST_JOIN(
      request as any,
      { params: { eventId: 'e1' } } as any
    );

    expect(res.status).toBe(200);
    expect(prisma.eventProject.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { eventId_projectId: { eventId: 'e1', projectId: 'p1' } },
      })
    );
  });

  it('join queue works in both VOTING and PITCHING phases', async () => {
    for (const phase of ['VOTING', 'PITCHING']) {
      jest.clearAllMocks();
      mockAuth.mockReturnValue({ userId: 'clerk-1' });
      prisma.hacker.findUnique.mockResolvedValue({
        id: 'h1',
        clerkId: 'clerk-1',
      });
      prisma.event.findUnique.mockResolvedValue({ id: 'e1', phase });
      prisma.project.findUnique.mockResolvedValue({
        id: 'p1',
        launchLeadId: 'h1',
        participants: [],
      });
      prisma.pitchProject.findUnique.mockResolvedValue(null);
      prisma.pitchProject.findFirst.mockResolvedValue({ position: 5 });
      prisma.pitchProject.create.mockResolvedValue({
        id: 'ep1',
        pitchSessionId: 'ps1',
        projectId: 'p1',
        position: 6,
      });

      const request = new NextRequest(
        'http://localhost:3000/api/events/e1/pitch/queue',
        { method: 'POST' }
      );
      request.json = jest.fn().mockResolvedValue({ projectId: 'p1' });
      const res = await POST_JOIN(
        request as any,
        { params: { eventId: 'e1' } } as any
      );
      expect(res.status).toBe(200);
    }
  });

  it('PITCHING join is always created as a non-top project with default times', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-1' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h1',
      clerkId: 'clerk-1',
    });
    prisma.event.findUnique.mockResolvedValue({
      id: 'e1',
      phase: 'PITCHING',
    });
    prisma.project.findUnique.mockResolvedValue({
      id: 'p1',
      launchLeadId: 'h1',
      participants: [],
    });
    prisma.pitchProject.findUnique.mockResolvedValue(null);
    prisma.pitchProject.findFirst.mockResolvedValue({ position: 5 });
    prisma.pitchProject.create.mockResolvedValue({
      id: 'ep1',
      pitchSessionId: 'ps1',
      projectId: 'p1',
      position: 6,
    });

    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue',
      { method: 'POST' }
    );
    request.json = jest.fn().mockResolvedValue({ projectId: 'p1' });
    const res = await POST_JOIN(
      request as any,
      { params: { eventId: 'e1' } } as any
    );

    expect(res.status).toBe(200);
    expect(prisma.pitchProject.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        position: 6,
        isTopProject: false,
      }),
    });
  });

  it('rejects join queue when event is FINISHED', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-1' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h1',
      clerkId: 'clerk-1',
    });
    prisma.pitchSession.findFirst.mockResolvedValue({
      id: 'ps1',
      eventId: 'e1',
      event: {
        chapterId: 'chapter-boston',
        startTime: new Date(Date.now() - 60_000),
        endTime: new Date(Date.now() + 60_000),
      },
      phase: 'FINISHED',
      audienceCanReorder: true,
    });

    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue',
      { method: 'POST' }
    );
    request.json = jest.fn().mockResolvedValue({ projectId: 'p1' });
    const res = await POST_JOIN(
      request as any,
      { params: { eventId: 'e1' } } as any
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toContain('finished event');
  });

  it('PITCHING join appends to end position', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-1' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h1',
      clerkId: 'clerk-1',
    });
    prisma.event.findUnique.mockResolvedValue({
      id: 'e1',
      phase: 'PITCHING',
    });
    prisma.project.findUnique.mockResolvedValue({
      id: 'p1',
      launchLeadId: 'h1',
      participants: [],
    });
    prisma.pitchProject.findUnique.mockResolvedValue(null);
    prisma.pitchProject.findFirst.mockResolvedValue({ position: 10 });
    prisma.pitchProject.create.mockResolvedValue({
      id: 'ep1',
      pitchSessionId: 'ps1',
      projectId: 'p1',
      position: 11,
    });

    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue',
      { method: 'POST' }
    );
    request.json = jest.fn().mockResolvedValue({ projectId: 'p1' });
    const res = await POST_JOIN(
      request as any,
      { params: { eventId: 'e1' } } as any
    );

    expect(res.status).toBe(200);
    expect(prisma.pitchProject.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ position: 11 }),
    });
  });

  it('rejects a stale join after the event ends', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-1' });
    prisma.hacker.findUnique.mockResolvedValue({ id: 'h1', role: 'HACKER' });
    prisma.pitchSession.findFirst.mockResolvedValue({
      id: 'ps1',
      eventId: 'e1',
      event: {
        chapterId: 'chapter-boston',
        startTime: new Date(Date.now() - 120_000),
        endTime: new Date(Date.now() - 60_000),
      },
      phase: 'VOTING',
    });

    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue',
      { method: 'POST' }
    );
    request.json = jest.fn().mockResolvedValue({ projectId: 'p1' });

    const response = await POST_JOIN(
      request as any,
      {
        params: { eventId: 'e1' },
      } as any
    );

    expect(response.status).toBe(400);
    expect(prisma.pitchProject.create).not.toHaveBeenCalled();
  });

  it('reorder rejects moving top-group projects in PITCHING phase', async () => {
    mockAuth.mockReturnValue({ userId: 'u1' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h1',
      role: 'SITE_ADMIN',
    });
    prisma.event.findUnique.mockResolvedValue({
      id: 'e1',
      audienceCanReorder: true,
      phase: 'PITCHING',
    });

    prisma.pitchProject.findMany.mockResolvedValue([
      { id: 'ep1', position: 1, isTopProject: true },
      { id: 'ep2', position: 2, isTopProject: true },
      { id: 'ep3', position: 3, isTopProject: true },
      { id: 'ep4', position: 4, isTopProject: true },
      { id: 'ep5', position: 5, isTopProject: true },
      { id: 'ep6', position: 6, isTopProject: false },
    ]);

    // Try to move ep1 (top-group) — should be rejected
    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue',
      { method: 'PATCH' }
    );
    request.json = jest
      .fn()
      .mockResolvedValue({ items: [{ id: 'ep1', position: 6 }] });
    const res = await PATCH_REORDER(
      request as any,
      { params: { eventId: 'e1' } } as any
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toContain('top-group');
  });

  it('reorder rejects moving non-top projects into top-group positions', async () => {
    mockAuth.mockReturnValue({ userId: 'u1' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h1',
      role: 'SITE_ADMIN',
    });
    prisma.event.findUnique.mockResolvedValue({
      id: 'e1',
      audienceCanReorder: true,
      phase: 'PITCHING',
    });

    prisma.pitchProject.findMany.mockResolvedValue([
      { id: 'ep1', position: 1, isTopProject: true },
      { id: 'ep2', position: 2, isTopProject: true },
      { id: 'ep3', position: 3, isTopProject: true },
      { id: 'ep4', position: 4, isTopProject: true },
      { id: 'ep5', position: 5, isTopProject: true },
      { id: 'ep6', position: 6, isTopProject: false },
    ]);

    // Try to move ep6 into position 1 (top-group position) — should be rejected
    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue',
      { method: 'PATCH' }
    );
    request.json = jest
      .fn()
      .mockResolvedValue({ items: [{ id: 'ep6', position: 1 }] });
    const res = await PATCH_REORDER(
      request as any,
      { params: { eventId: 'e1' } } as any
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toContain('top-group');
  });

  it('reorder allows moving non-top projects among themselves', async () => {
    mockAuth.mockReturnValue({ userId: 'u1' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h1',
      role: 'SITE_ADMIN',
    });
    prisma.event.findUnique.mockResolvedValue({
      id: 'e1',
      audienceCanReorder: true,
      phase: 'PITCHING',
    });

    prisma.pitchProject.findMany.mockResolvedValue([
      { id: 'ep1', position: 1, isTopProject: true },
      { id: 'ep2', position: 2, isTopProject: true },
      { id: 'ep3', position: 3, isTopProject: true },
      { id: 'ep4', position: 4, isTopProject: true },
      { id: 'ep5', position: 5, isTopProject: true },
      { id: 'ep6', position: 6, isTopProject: false },
      { id: 'ep7', position: 7, isTopProject: false },
    ]);

    prisma.pitchProject.update.mockResolvedValue({});
    prisma.$transaction.mockResolvedValue([]);

    // Move ep6 and ep7 — both non-top, both to non-top positions
    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue',
      { method: 'PATCH' }
    );
    request.json = jest.fn().mockResolvedValue({
      items: [
        { id: 'ep7', position: 6 },
        { id: 'ep6', position: 7 },
      ],
    });
    const res = await PATCH_REORDER(
      request as any,
      { params: { eventId: 'e1' } } as any
    );
    expect(res.status).toBe(204);
  });

  it('allows assigned EventStaff MCs to reorder when audience reordering is disabled', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-mc' });
    prisma.hacker.findUnique.mockResolvedValue({ id: 'h-mc', role: 'HACKER' });
    prisma.event.findUnique.mockResolvedValue({
      id: 'e1',
      audienceCanReorder: false,
      phase: 'PITCHING',
      staff: [{ hackerId: 'h-mc', role: 'MC' }],
    });
    prisma.pitchProject.findMany
      .mockResolvedValueOnce([{ id: 'ep1', position: 1, isTopProject: false }])
      .mockResolvedValueOnce([
        { id: 'ep1', addedById: 'other-hacker', pitchSessionId: 'ps1' },
      ]);
    prisma.pitchProject.update.mockResolvedValue({});
    prisma.$transaction.mockResolvedValue([]);

    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue',
      { method: 'PATCH' }
    );
    request.json = jest
      .fn()
      .mockResolvedValue({ items: [{ id: 'ep1', position: 2 }] });
    const res = await PATCH_REORDER(
      request as any,
      { params: { eventId: 'e1' } } as any
    );
    expect(res.status).toBe(204);
  });

  it('allows assigned EventStaff co-MCs to reorder when audience reordering is disabled', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-co-mc' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-co-mc',
      role: 'HACKER',
    });
    prisma.event.findUnique.mockResolvedValue({
      id: 'e1',
      audienceCanReorder: false,
      phase: 'PITCHING',
      staff: [{ hackerId: 'h-co-mc', role: 'CO_MC' }],
    });
    prisma.pitchProject.findMany
      .mockResolvedValueOnce([{ id: 'ep1', position: 1, isTopProject: false }])
      .mockResolvedValueOnce([
        { id: 'ep1', addedById: 'other-hacker', pitchSessionId: 'ps1' },
      ]);
    prisma.pitchProject.update.mockResolvedValue({});
    prisma.$transaction.mockResolvedValue([]);

    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue',
      { method: 'PATCH' }
    );
    request.json = jest
      .fn()
      .mockResolvedValue({ items: [{ id: 'ep1', position: 2 }] });
    const res = await PATCH_REORDER(
      request as any,
      { params: { eventId: 'e1' } } as any
    );
    expect(res.status).toBe(204);
  });

  it('does not gate organizer queue status changes on project card readiness', async () => {
    mockAuth.mockReturnValue({ userId: 'clerk-co-mc' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'h-co-mc',
      role: 'HACKER',
    });
    prisma.pitchProject.findUnique.mockResolvedValue({
      id: 'ep-draft-card',
      cardStatus: 'DRAFT',
      pitchSession: {
        eventId: 'e1',
        event: { staff: [{ hackerId: 'h-co-mc', role: 'CO_MC' }] },
      },
    });
    prisma.pitchProject.update.mockResolvedValue({
      id: 'ep-draft-card',
      cardStatus: 'DRAFT',
      status: 'APPROVED',
    });

    const request = new NextRequest(
      'http://localhost:3000/api/events/e1/pitch/queue/ep-draft-card/status',
      { method: 'PATCH' }
    );
    request.json = jest.fn().mockResolvedValue({ status: 'APPROVED' });
    const response = await PATCH_STATUS(
      request as any,
      {
        params: { eventId: 'e1', pitchProjectId: 'ep-draft-card' },
      } as any
    );

    expect(response.status).toBe(200);
    expect(prisma.pitchProject.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'APPROVED' } })
    );
  });
});
