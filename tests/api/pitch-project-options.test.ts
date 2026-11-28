import { NextRequest } from 'next/server';
import { GET } from '@/app/api/events/[eventId]/pitch/project-options/route';

jest.mock('@clerk/nextjs/server', () => ({ auth: jest.fn() }));
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    hacker: { findUnique: jest.fn() },
    event: { findUnique: jest.fn() },
    project: { findMany: jest.fn() },
    pitchProject: { findMany: jest.fn() },
  },
}));

const prisma = require('@/lib/prisma').default;
const mockAuth = require('@clerk/nextjs/server').auth as jest.Mock;

describe('GET /api/events/[eventId]/pitch/project-options', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuth.mockReturnValue({ userId: 'clerk-1' });
    prisma.hacker.findUnique.mockResolvedValue({
      id: 'hacker-1',
      role: 'HACKER',
    });
    prisma.event.findUnique.mockResolvedValue({
      id: 'event-1',
      startTime: new Date(Date.now() - 60_000),
      endTime: new Date(Date.now() + 60_000),
      registrations: [{ id: 'registration-1' }],
      staff: [],
      pitchSessions: [{ id: 'pitch-1', phase: 'VOTING' }],
    });
  });

  it('returns only owned published projects with event and pitch flags', async () => {
    prisma.project.findMany.mockResolvedValue([
      {
        id: 'project-1',
        title: 'Queue project',
        preview: 'Ready to pitch',
        startDate: new Date(),
        eventParticipations: [{ id: 'event-project-1' }],
        pitchEntries: [{ id: 'pitch-project-1', status: 'QUEUED' }],
      },
    ]);

    const response = await GET(
      new NextRequest(
        'http://localhost:3000/api/events/event-1/pitch/project-options'
      ),
      { params: { eventId: 'event-1' } }
    );

    expect(response.status).toBe(200);
    expect(prisma.project.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'APPROVED',
          OR: [
            { launchLeadId: 'hacker-1' },
            { participants: { some: { hackerId: 'hacker-1' } } },
          ],
        },
      })
    );
    await expect(response.json()).resolves.toEqual({
      projects: [
        expect.objectContaining({
          id: 'project-1',
          eventAdded: true,
          pitch: { status: 'QUEUED', place: null },
        }),
      ],
    });
    expect(prisma.pitchProject.findMany).not.toHaveBeenCalled();
  });

  it('returns the place in line once pitching starts', async () => {
    prisma.event.findUnique.mockResolvedValue({
      id: 'event-1',
      startTime: new Date(Date.now() - 60_000),
      endTime: new Date(Date.now() + 60_000),
      registrations: [{ id: 'registration-1' }],
      staff: [],
      pitchSessions: [{ id: 'pitch-1', phase: 'PITCHING' }],
    });
    prisma.project.findMany.mockResolvedValue([
      {
        id: 'project-1',
        title: 'Queue project',
        preview: null,
        startDate: new Date(),
        eventParticipations: [{ id: 'event-project-1' }],
        pitchEntries: [{ id: 'pitch-project-1', status: 'APPROVED' }],
      },
      {
        id: 'project-2',
        title: 'Not queued',
        preview: null,
        startDate: new Date(),
        eventParticipations: [],
        pitchEntries: [],
      },
    ]);
    prisma.pitchProject.findMany.mockResolvedValue([
      { id: 'done', status: 'DONE', position: 0 },
      { id: 'current', status: 'CURRENT', position: 1 },
      { id: 'other', status: 'QUEUED', position: 2 },
      { id: 'pitch-project-1', status: 'APPROVED', position: 3 },
    ]);

    const response = await GET(
      new NextRequest(
        'http://localhost:3000/api/events/event-1/pitch/project-options'
      ),
      { params: { eventId: 'event-1' } }
    );

    expect(prisma.pitchProject.findMany).toHaveBeenCalledWith({
      where: { pitchSessionId: 'pitch-1' },
      select: { id: true, status: true, position: true },
    });
    await expect(response.json()).resolves.toEqual({
      projects: [
        expect.objectContaining({
          id: 'project-1',
          pitch: { status: 'APPROVED', place: 2 },
        }),
        expect.objectContaining({ id: 'project-2', pitch: null }),
      ],
    });
  });
});
