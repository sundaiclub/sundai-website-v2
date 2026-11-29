import { NextRequest } from 'next/server';
import { GET, POST } from '../../src/app/api/projects/route';
import { mockProject, mockHacker } from '../utils/test-utils';

// Mock Prisma
jest.mock('../../src/lib/prisma', () => ({
  __esModule: true,
  default: {
    project: {
      findMany: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
    },
    hacker: {
      findUnique: jest.fn(),
    },
    event: {
      findMany: jest.fn(),
    },
    week: {
      findFirst: jest.fn(),
      create: jest.fn(),
    },
  },
}));

// Mock Clerk auth
jest.mock('@clerk/nextjs/server', () => ({
  auth: jest.fn(),
}));

// Get the mocked Prisma
const mockPrisma = require('../../src/lib/prisma').default;

describe('/api/projects', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    require('@clerk/nextjs/server').auth.mockReturnValue({ userId: null });
    process.env.IS_RESEARCH_SITE = 'false';
    mockPrisma.event.findMany.mockResolvedValue([]);
  });

  describe('GET', () => {
    it('fetches projects successfully', async () => {
      mockPrisma.project.findMany.mockResolvedValue([mockProject]);

      const request = new NextRequest('http://localhost:3000/api/projects');
      const response = await GET(request);
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data).toHaveLength(1);
      expect(data[0]).toMatchObject({
        id: 'test-project-id',
        title: 'Test Project',
        status: 'APPROVED',
      });
    });

    it('filters projects by status', async () => {
      mockPrisma.project.findMany.mockResolvedValue([mockProject]);

      const request = new NextRequest(
        'http://localhost:3000/api/projects?status=APPROVED'
      );
      const response = await GET(request);
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data).toHaveLength(1);
    });

    it('returns paginated projects when limit and offset are provided', async () => {
      const secondProject = {
        ...mockProject,
        id: 'test-project-id-2',
        title: 'Another Test Project',
      };
      mockPrisma.project.findMany.mockResolvedValue([
        mockProject,
        secondProject,
      ]);
      mockPrisma.project.count.mockResolvedValue(25);

      const request = new NextRequest(
        'http://localhost:3000/api/projects?status=APPROVED&limit=1&offset=2'
      );
      const response = await GET(request);
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 2,
          take: 2,
        })
      );
      expect(data).toMatchObject({
        hasMore: true,
        totalCount: 25,
        projects: [
          expect.objectContaining({
            id: 'test-project-id',
            title: 'Test Project',
          }),
        ],
      });
      expect(data.projects).toHaveLength(1);
    });

    it('returns paginated projects in trending order', async () => {
      mockPrisma.project.findMany
        .mockResolvedValueOnce([
          { id: 'newest-no-likes', _count: { likes: 0 } },
          { id: 'middle-hot', _count: { likes: 3 } },
          { id: 'older-warm', _count: { likes: 1 } },
          { id: 'oldest-hot', _count: { likes: 3 } },
        ])
        .mockResolvedValueOnce([
          { ...mockProject, id: 'older-warm', title: 'Older Warm' },
          { ...mockProject, id: 'oldest-hot', title: 'Oldest Hot' },
        ]);

      const response = await GET(
        new NextRequest(
          'http://localhost:3000/api/projects?status=APPROVED&sort=trending&limit=2&offset=1'
        )
      );
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(mockPrisma.project.findMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          select: {
            id: true,
            _count: {
              select: {
                likes: {
                  where: {
                    createdAt: { gte: expect.any(Date), lte: expect.any(Date) },
                  },
                },
              },
            },
          },
          orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
        })
      );
      expect(mockPrisma.project.findMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { id: { in: ['oldest-hot', 'older-warm'] } },
        })
      );
      expect(mockPrisma.project.count).not.toHaveBeenCalled();
      expect(
        data.projects.map((project: { id: string }) => project.id)
      ).toEqual(['oldest-hot', 'older-warm']);
      expect(data).toMatchObject({ hasMore: true, totalCount: 4 });
      expect(data.projects[0]).not.toHaveProperty('_count');
    });

    it('handles research site environment', async () => {
      process.env.IS_RESEARCH_SITE = 'true';
      mockPrisma.project.findMany.mockResolvedValue([]);

      const request = new NextRequest('http://localhost:3000/api/projects');
      const response = await GET(request);
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data).toEqual([]);
    });

    it('handles database errors', async () => {
      mockPrisma.project.findMany.mockRejectedValue(
        new Error('Database error')
      );

      const request = new NextRequest('http://localhost:3000/api/projects');
      const response = await GET(request);
      const data = await response.json();

      expect(response.status).toBe(500);
      expect(data).toEqual({ error: 'Error fetching projects' });
    });
  });

  describe('POST', () => {
    const mockAuth = require('@clerk/nextjs/server').auth;

    it('creates a new project with the signed-in builder as launch lead', async () => {
      mockAuth.mockReturnValue({ userId: 'test-clerk-id' });
      mockPrisma.hacker.findUnique.mockResolvedValue(mockHacker);
      mockPrisma.week.findFirst.mockResolvedValue({
        id: 'test-week-id',
        number: 1,
      });
      mockPrisma.project.create.mockResolvedValue(mockProject);

      const formData = new FormData();
      formData.append('title', 'New Project');
      formData.append('preview', 'A new project preview');
      formData.append(
        'members',
        JSON.stringify([{ id: 'test-hacker-id', role: 'Developer' }])
      );

      const request = new NextRequest('http://localhost:3000/api/projects', {
        method: 'POST',
        body: formData,
      });

      // Mock the formData method to return our test data
      request.formData = jest.fn().mockResolvedValue(formData);

      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(mockPrisma.hacker.findUnique).toHaveBeenCalledWith({
        where: { clerkId: 'test-clerk-id' },
      });
      expect(data).toMatchObject({
        id: mockProject.id,
        title: mockProject.title,
        preview: mockProject.preview,
        description: mockProject.description,
        githubUrl: mockProject.githubUrl,
        demoUrl: mockProject.demoUrl,
        blogUrl: mockProject.blogUrl,
        status: mockProject.status,
        is_starred: mockProject.is_starred,
        is_broken: mockProject.is_broken,
      });
      expect(mockPrisma.project.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ launchLeadId: mockHacker.id }),
        })
      );
      expect(mockPrisma.project.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.not.objectContaining({
            eventParticipations: expect.anything(),
          }),
        })
      );
    });

    it('does not attach a draft through hidden event logic', async () => {
      mockAuth.mockReturnValue({ userId: 'test-clerk-id' });
      mockPrisma.hacker.findUnique.mockResolvedValue(mockHacker);
      mockPrisma.week.findFirst.mockResolvedValue({
        id: 'test-week-id',
        number: 1,
      });
      mockPrisma.project.create.mockResolvedValue(mockProject);

      const formData = new FormData();
      formData.append('title', 'Event Project');
      formData.append('preview', 'Built during the event');
      formData.append('members', JSON.stringify([]));
      const request = new NextRequest('http://localhost:3000/api/projects', {
        method: 'POST',
        body: formData,
      });
      request.formData = jest.fn().mockResolvedValue(formData);

      expect((await POST(request)).status).toBe(200);
      expect(mockPrisma.event.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.project.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.not.objectContaining({
            eventParticipations: expect.anything(),
          }),
        })
      );
    });

    it.each([true, false])(
      'stores only explicit, available draft events (available=%s)',
      async available => {
        mockAuth.mockReturnValue({ userId: 'test-clerk-id' });
        mockPrisma.hacker.findUnique.mockResolvedValue(mockHacker);
        mockPrisma.week.findFirst.mockResolvedValue({ id: 'week-1' });
        mockPrisma.project.create.mockResolvedValue({
          ...mockProject,
          status: 'DRAFT',
        });
        mockPrisma.event.findMany.mockResolvedValue(
          available ? [{ id: 'event-1' }] : []
        );
        const formData = new FormData();
        formData.append('title', 'Draft');
        formData.append('preview', 'Draft preview');
        formData.append('members', '[]');
        formData.append('eventIds[]', 'event-1');
        formData.append('eventIds[]', 'event-1');
        formData.append('pitchEventIds[]', 'event-1');
        const request = new NextRequest('http://localhost/api/projects', {
          method: 'POST',
        });
        request.formData = jest.fn().mockResolvedValue(formData);

        expect((await POST(request)).status).toBe(available ? 200 : 403);
        expect(mockPrisma.event.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              id: { in: ['event-1'] },
              AND: [expect.objectContaining({ OR: expect.any(Array) })],
            }),
          })
        );
        if (available) {
          expect(mockPrisma.project.create).toHaveBeenCalledWith(
            expect.objectContaining({
              data: expect.objectContaining({
                status: 'DRAFT',
                eventParticipations: {
                  create: [
                    {
                      eventId: 'event-1',
                      addedById: mockHacker.id,
                      pitchRequested: true,
                    },
                  ],
                },
              }),
            })
          );
        } else {
          expect(mockPrisma.project.create).not.toHaveBeenCalled();
        }
      }
    );

    it('returns 401 when user is not authenticated', async () => {
      mockAuth.mockReturnValue({ userId: null });

      const formData = new FormData();
      formData.append('title', 'New Project');
      formData.append('preview', 'A new project preview');
      formData.append('members', JSON.stringify([]));

      const request = new NextRequest('http://localhost:3000/api/projects', {
        method: 'POST',
        body: formData,
      });

      request.formData = jest.fn().mockResolvedValue(formData);

      const response = await POST(request);

      expect(response.status).toBe(401);
    });

    it('returns 400 when title is missing', async () => {
      mockAuth.mockReturnValue({ userId: 'test-clerk-id' });

      const formData = new FormData();
      formData.append('preview', 'A new project preview');
      formData.append('members', JSON.stringify([]));

      const request = new NextRequest('http://localhost:3000/api/projects', {
        method: 'POST',
        body: formData,
      });

      request.formData = jest.fn().mockResolvedValue(formData);

      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data).toEqual({ message: 'Title is required' });
    });

    it('returns 400 when preview is missing', async () => {
      mockAuth.mockReturnValue({ userId: 'test-clerk-id' });

      const formData = new FormData();
      formData.append('title', 'New Project');
      formData.append('members', JSON.stringify([]));

      const request = new NextRequest('http://localhost:3000/api/projects', {
        method: 'POST',
        body: formData,
      });

      request.formData = jest.fn().mockResolvedValue(formData);

      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data).toEqual({ message: 'Preview is required' });
    });

    it('returns 400 when preview is too long', async () => {
      mockAuth.mockReturnValue({ userId: 'test-clerk-id' });

      const formData = new FormData();
      formData.append('title', 'New Project');
      formData.append('preview', 'A'.repeat(101)); // 101 characters
      formData.append('members', JSON.stringify([]));

      const request = new NextRequest('http://localhost:3000/api/projects', {
        method: 'POST',
        body: formData,
      });

      request.formData = jest.fn().mockResolvedValue(formData);

      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data).toEqual({
        message: 'Preview must be 100 characters or less',
      });
    });

    it('returns 404 when hacker is not found', async () => {
      mockAuth.mockReturnValue({ userId: 'test-clerk-id' });
      mockPrisma.hacker.findUnique.mockResolvedValue(null);

      const formData = new FormData();
      formData.append('title', 'New Project');
      formData.append('preview', 'A new project preview');
      formData.append('members', JSON.stringify([]));

      const request = new NextRequest('http://localhost:3000/api/projects', {
        method: 'POST',
        body: formData,
      });

      request.formData = jest.fn().mockResolvedValue(formData);

      const response = await POST(request);

      expect(response.status).toBe(404);
    });

    it('handles database errors during creation', async () => {
      mockAuth.mockReturnValue({ userId: 'test-clerk-id' });
      mockPrisma.hacker.findUnique.mockResolvedValue(mockHacker);
      mockPrisma.week.findFirst.mockResolvedValue({
        id: 'test-week-id',
        number: 1,
      });
      mockPrisma.project.create.mockRejectedValue(new Error('Database error'));

      const formData = new FormData();
      formData.append('title', 'New Project');
      formData.append('preview', 'A new project preview');
      formData.append('members', JSON.stringify([]));

      const request = new NextRequest('http://localhost:3000/api/projects', {
        method: 'POST',
        body: formData,
      });

      request.formData = jest.fn().mockResolvedValue(formData);

      const response = await POST(request);

      expect(response.status).toBe(500);
    });
  });
});
