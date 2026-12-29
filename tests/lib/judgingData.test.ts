import {
  JudgingError,
  loadJudgingResults,
  loadJudgingAssignments,
  loadJudgePanel,
  loadProjectJudgingOptions,
  upsertEventJudge,
  updateEventJudge,
  saveJudgeReview,
  saveJudgingConfig,
  saveProjectJudgingSubmission,
} from '../../src/lib/judgingData';

jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('@clerk/nextjs/server', () => ({ auth: jest.fn() }));

jest.mock('../../src/lib/prisma', () => {
  const client = {
    $queryRaw: jest.fn(),
    judgingAssignment: { createMany: jest.fn(), deleteMany: jest.fn() },
    eventJudge: {
      update: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
    },
    event: { findUnique: jest.fn(), update: jest.fn() },
    eventProject: { findUnique: jest.fn() },
    judgingTrack: {
      findMany: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
      deleteMany: jest.fn(),
    },
    judgingCriterion: {
      findMany: jest.fn(),
      deleteMany: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
    },
    judgingSubmission: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      upsert: jest.fn(),
      deleteMany: jest.fn(),
    },
    judgingReview: { upsert: jest.fn(), deleteMany: jest.fn() },
    judgingReviewScore: { deleteMany: jest.fn(), createMany: jest.fn() },
    eventJudgeTrack: { findMany: jest.fn() },
    project: { update: jest.fn() },
    $transaction: jest.fn(),
  };
  client.$transaction.mockImplementation((operation: unknown) =>
    typeof operation === 'function'
      ? operation(client)
      : Promise.all(operation as unknown[])
  );
  return { __esModule: true, default: client };
});

const prisma = require('../../src/lib/prisma').default;

const eventCriterion = {
  id: 'crit-idea',
  trackId: null,
  name: 'Idea',
  description: null,
  weight: 1,
};
const trackCriterion = {
  id: 'crit-ml',
  trackId: 'track-ai',
  name: 'ML depth',
  description: null,
  weight: 1,
};

beforeEach(() => {
  jest.clearAllMocks();
  prisma.$transaction.mockImplementation((operation: unknown) =>
    typeof operation === 'function'
      ? (operation as (tx: unknown) => unknown)(prisma)
      : Promise.all(operation as unknown[])
  );
});

describe('saveJudgeReview', () => {
  const input = {
    eventId: 'event-1',
    judgeId: 'judge-1',
    submissionId: 'submission-1',
    scores: { 'crit-idea': 4, 'crit-ml': 3 },
    comment: '  Strong demo ',
  };

  beforeEach(() => {
    prisma.event.findUnique.mockResolvedValue({
      judgingEnabled: true,
      judgingOpen: true,
      judgingAssignmentsPublishedAt: new Date(),
    });
    prisma.judgingSubmission.findFirst.mockResolvedValue({
      id: 'submission-1',
      trackId: 'track-ai',
    });
    prisma.judgingCriterion.findMany.mockResolvedValue([
      eventCriterion,
      trackCriterion,
    ]);
    prisma.judgingReview.upsert.mockResolvedValue({
      id: 'review-1',
      updatedAt: new Date('2026-10-10T12:00:00Z'),
    });
  });

  it('replaces the judge scores for an assigned project', async () => {
    await expect(saveJudgeReview(input)).resolves.toEqual({
      scores: { 'crit-idea': 4, 'crit-ml': 3 },
      comment: 'Strong demo',
      updatedAt: '2026-10-10T12:00:00.000Z',
    });
    expect(prisma.judgingSubmission.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'submission-1',
          assignments: {
            some: {
              judgeId: 'judge-1',
              judge: { eventId: 'event-1', revokedAt: null },
            },
          },
        }),
      })
    );
    expect(prisma.judgingReviewScore.deleteMany).toHaveBeenCalledWith({
      where: { reviewId: 'review-1' },
    });
    expect(prisma.judgingReviewScore.createMany).toHaveBeenCalledWith({
      data: [
        { criterionId: 'crit-idea', score: 4, reviewId: 'review-1' },
        { criterionId: 'crit-ml', score: 3, reviewId: 'review-1' },
      ],
    });
  });

  it('rejects scores once judging is closed', async () => {
    prisma.event.findUnique.mockResolvedValue({
      judgingEnabled: true,
      judgingOpen: false,
    });
    await expect(saveJudgeReview(input)).rejects.toMatchObject({ status: 409 });
    expect(prisma.judgingReview.upsert).not.toHaveBeenCalled();
  });

  it('hides projects outside the judge tracks', async () => {
    prisma.judgingSubmission.findFirst.mockResolvedValue(null);
    await expect(saveJudgeReview(input)).rejects.toMatchObject({ status: 404 });
  });

  it('rejects out-of-range scores and criteria from other tracks', async () => {
    await expect(
      saveJudgeReview({ ...input, scores: { 'crit-idea': 11 } })
    ).rejects.toBeInstanceOf(JudgingError);
    prisma.judgingCriterion.findMany.mockResolvedValue([
      eventCriterion,
      { ...trackCriterion, trackId: 'track-web' },
    ]);
    await expect(saveJudgeReview(input)).rejects.toThrow(
      'Unknown judging criterion.'
    );
  });
});

describe('loadJudgingResults', () => {
  it('ranks by normalized score and reports judge coverage', async () => {
    prisma.event.findUnique.mockResolvedValue({ judgesPerProject: 3 });
    prisma.judgingTrack.findMany.mockResolvedValue([
      { id: 'track-ai', name: 'AI' },
    ]);
    prisma.judgingCriterion.findMany.mockResolvedValue([eventCriterion]);
    prisma.eventJudgeTrack.findMany.mockResolvedValue([
      { trackId: 'track-ai' },
      { trackId: 'track-ai' },
    ]);
    const review = (judgeId: string, score: number) => ({
      judgeId,
      comment: null,
      judge: { name: judgeId, email: `${judgeId}@example.com` },
      scores: [{ criterionId: 'crit-idea', score }],
    });
    prisma.judgingSubmission.findMany.mockResolvedValue([
      {
        id: 's-low',
        trackId: 'track-ai',
        _count: { assignments: 2 },
        project: { id: 'p-low', title: 'Low' },
        reviews: [review('harsh', 1)],
      },
      {
        id: 's-high',
        trackId: 'track-ai',
        _count: { assignments: 2 },
        project: { id: 'p-high', title: 'High' },
        reviews: [review('harsh', 2), review('kind', 5)],
      },
      {
        id: 's-unscored',
        trackId: 'track-ai',
        _count: { assignments: 2 },
        project: { id: 'p-none', title: 'Unscored' },
        reviews: [],
      },
    ]);

    const results = await loadJudgingResults('event-1');

    expect(results.overall.map(row => row.title)).toEqual([
      'High',
      'Low',
      'Unscored',
    ]);
    expect(results.overall[0]).toMatchObject({
      judgeCount: 2,
      assignedJudgeCount: 2,
      rawScore: 3.5,
      criterionAverages: { 'crit-idea': 3.5 },
    });
    expect(results.overall[2]).toMatchObject({
      rawScore: null,
      normalizedScore: null,
    });
    expect(results.tracks[0].rows).toHaveLength(3);
  });
});

describe('saveJudgingConfig', () => {
  beforeEach(() => {
    prisma.event.findUnique.mockResolvedValue({ timezone: 'America/New_York' });
    prisma.judgingCriterion.findMany.mockResolvedValue([]);
  });

  it('refuses to delete a track that has submissions', async () => {
    prisma.judgingTrack.findMany.mockResolvedValue([
      { id: 'track-ai', name: 'AI', _count: { submissions: 2 } },
    ]);
    await expect(
      saveJudgingConfig('event-1', {
        judgingEnabled: false,
        judgingOpen: false,
        judgesPerProject: 3,
        judgingSubmissionsOpenAt: null,
        judgingSubmissionsCloseAt: null,
        criteria: [],
        tracks: [],
      })
    ).rejects.toThrow('"AI" has project submissions and cannot be deleted.');
  });

  it('stores submission windows in the event timezone', async () => {
    prisma.judgingTrack.findMany.mockResolvedValue([]);
    prisma.judgingTrack.create.mockResolvedValue({ id: 'track-new' });
    await saveJudgingConfig('event-1', {
      judgingEnabled: true,
      judgingOpen: false,
      judgesPerProject: 3,
      judgingSubmissionsOpenAt: '2026-10-10T09:00',
      judgingSubmissionsCloseAt: null,
      criteria: [{ name: 'Idea', description: null, weight: 2 }],
      tracks: [
        {
          name: 'AI',
          description: null,
          questions: [{ id: 'q1', prompt: 'What?', required: true }],
          criteria: [],
        },
      ],
    });
    expect(prisma.event.update).toHaveBeenCalledWith({
      where: { id: 'event-1' },
      data: expect.objectContaining({
        judgingEnabled: true,
        judgingSubmissionsOpenAt: new Date('2026-10-10T13:00:00.000Z'),
      }),
    });
    expect(prisma.judgingCriterion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: 'Idea',
        weight: 2,
        trackId: null,
        eventId: 'event-1',
      }),
    });
  });

  it('requires a track before judging is enabled', async () => {
    await expect(
      saveJudgingConfig('event-1', {
        judgingEnabled: true,
        judgingOpen: false,
        judgesPerProject: 3,
        judgingSubmissionsOpenAt: null,
        judgingSubmissionsCloseAt: null,
        criteria: [],
        tracks: [],
      })
    ).rejects.toThrow('Add at least one track before enabling judging.');
  });

  it.each([true, false])(
    'saves the project visibility choice: %s',
    async projectsHidden => {
      prisma.event.findUnique.mockResolvedValue({
        timezone: 'America/New_York',
        judgingEnabled: true,
        projectsHidden: !projectsHidden,
      });
      prisma.judgingTrack.findMany.mockResolvedValue([]);
      prisma.judgingTrack.create.mockResolvedValue({ id: 'track-new' });
      await saveJudgingConfig('event-1', {
        judgingEnabled: true,
        projectsHidden,
        judgingOpen: false,
        judgesPerProject: 3,
        judgingSubmissionsOpenAt: null,
        judgingSubmissionsCloseAt: null,
        criteria: [],
        tracks: [
          { name: 'General', description: null, questions: [], criteria: [] },
        ],
      });
      expect(prisma.event.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ projectsHidden }),
        })
      );
    }
  );

  it('hides projects by default when enabling judging without a visibility choice', async () => {
    prisma.event.findUnique.mockResolvedValue({
      timezone: 'America/New_York',
      judgingEnabled: false,
      projectsHidden: false,
    });
    prisma.judgingTrack.findMany.mockResolvedValue([]);
    prisma.judgingTrack.create.mockResolvedValue({ id: 'track-new' });
    await saveJudgingConfig('event-1', {
      judgingEnabled: true,
      judgingOpen: false,
      judgesPerProject: 3,
      judgingSubmissionsOpenAt: null,
      judgingSubmissionsCloseAt: null,
      criteria: [],
      tracks: [
        { name: 'General', description: null, questions: [], criteria: [] },
      ],
    } as Parameters<typeof saveJudgingConfig>[1]);
    expect(prisma.event.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ projectsHidden: true }),
      })
    );
  });

  it('rejects a non-boolean visibility value', async () => {
    await expect(
      saveJudgingConfig('event-1', { projectsHidden: 'false' } as any)
    ).rejects.toThrow('Project visibility must be on or off.');
    expect(prisma.event.update).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'saves the judging pitch choice when judging is enabled: %s',
    async judgingPitchEnabled => {
      prisma.event.findUnique.mockResolvedValue({
        timezone: 'America/New_York',
        judgingEnabled: true,
        judgingPitchEnabled: !judgingPitchEnabled,
        projectsHidden: true,
      });
      prisma.judgingTrack.findMany.mockResolvedValue([]);
      prisma.judgingTrack.create.mockResolvedValue({ id: 'track-new' });
      await saveJudgingConfig('event-1', {
        judgingEnabled: true,
        judgingPitchEnabled,
        projectsHidden: true,
        judgingOpen: false,
        judgesPerProject: 3,
        judgingSubmissionsOpenAt: null,
        judgingSubmissionsCloseAt: null,
        criteria: [],
        tracks: [
          { name: 'General', description: null, questions: [], criteria: [] },
        ],
      });
      expect(prisma.event.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ judgingPitchEnabled }),
        })
      );
    }
  );

  it('defaults judging pitch to off when enabling judging without a pitch choice', async () => {
    prisma.event.findUnique.mockResolvedValue({
      timezone: 'America/New_York',
      judgingEnabled: false,
      judgingPitchEnabled: false,
      projectsHidden: false,
    });
    prisma.judgingTrack.findMany.mockResolvedValue([]);
    prisma.judgingTrack.create.mockResolvedValue({ id: 'track-new' });
    await saveJudgingConfig('event-1', {
      judgingEnabled: true,
      judgingOpen: false,
      judgesPerProject: 3,
      judgingSubmissionsOpenAt: null,
      judgingSubmissionsCloseAt: null,
      criteria: [],
      tracks: [
        { name: 'General', description: null, questions: [], criteria: [] },
      ],
    } as Parameters<typeof saveJudgingConfig>[1]);
    expect(prisma.event.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ judgingPitchEnabled: false }),
      })
    );
  });

  it('resets judging pitch to off when judging is disabled', async () => {
    prisma.event.findUnique.mockResolvedValue({
      timezone: 'America/New_York',
      judgingEnabled: true,
      judgingPitchEnabled: true,
      projectsHidden: true,
    });
    prisma.judgingTrack.findMany.mockResolvedValue([]);
    await saveJudgingConfig('event-1', {
      judgingEnabled: false,
      judgingPitchEnabled: true,
      projectsHidden: true,
      judgingOpen: false,
      judgesPerProject: 3,
      judgingSubmissionsOpenAt: null,
      judgingSubmissionsCloseAt: null,
      criteria: [],
      tracks: [],
    });
    expect(prisma.event.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          judgingEnabled: false,
          judgingPitchEnabled: false,
        }),
      })
    );
  });

  it('allows toggling judging pitch after scoring has started', async () => {
    prisma.event.findUnique.mockResolvedValue({
      timezone: 'America/New_York',
      judgingEnabled: true,
      judgingPitchEnabled: false,
      projectsHidden: true,
      judgesPerProject: 3,
      judgingAssignmentsPublishedAt: new Date('2026-10-10T12:00:00Z'),
      judgingSubmissionsOpenAt: null,
      judgingSubmissionsCloseAt: null,
    });
    prisma.judgingTrack.findMany.mockResolvedValue([
      {
        id: 'track-1',
        name: 'General',
        description: null,
        questionsJson: [],
        _count: { submissions: 1 },
      },
    ]);
    await saveJudgingConfig('event-1', {
      judgingEnabled: true,
      judgingPitchEnabled: true,
      projectsHidden: true,
      judgingOpen: true,
      judgesPerProject: 3,
      judgingSubmissionsOpenAt: null,
      judgingSubmissionsCloseAt: null,
      criteria: [],
      tracks: [
        {
          id: 'track-1',
          name: 'General',
          description: null,
          questions: [],
          criteria: [],
        },
      ],
    });
    expect(prisma.event.update).toHaveBeenCalledWith({
      where: { id: 'event-1' },
      data: expect.objectContaining({
        judgingEnabled: true,
        judgingPitchEnabled: true,
        judgingOpen: true,
        projectsHidden: true,
      }),
    });
  });

  it('rejects a non-boolean judging pitch value', async () => {
    await expect(
      saveJudgingConfig('event-1', { judgingPitchEnabled: 'true' } as any)
    ).rejects.toThrow('Pitch setting must be on or off.');
    expect(prisma.event.update).not.toHaveBeenCalled();
  });

  it('rebalances assignments when judgesPerProject increases after scoring starts', async () => {
    prisma.event.findUnique
      .mockResolvedValueOnce({
        timezone: 'America/New_York',
        judgingEnabled: true,
        projectsHidden: true,
        judgesPerProject: 1,
        judgingAssignmentsPublishedAt: new Date('2026-10-10T12:00:00Z'),
        judgingSubmissionsOpenAt: null,
        judgingSubmissionsCloseAt: null,
      })
      .mockResolvedValueOnce({
        judgesPerProject: 2,
        judgingAssignmentsPublishedAt: new Date('2026-10-10T12:00:00Z'),
        judgingCriteria: [eventCriterion],
        judgingTracks: [{ id: 'track-1' }],
        judges: [
          {
            id: 'judge-1',
            viewingSubmissionId: null,
            tracks: [{ trackId: 'track-1' }],
          },
          {
            id: 'judge-2',
            viewingSubmissionId: null,
            tracks: [{ trackId: 'track-1' }],
          },
        ],
        judgingSubmissions: [
          {
            id: 'sub-1',
            trackId: 'track-1',
            project: { title: 'Alpha' },
            assignments: [{ judgeId: 'judge-1' }],
            reviews: [],
          },
        ],
      });
    prisma.judgingTrack.findMany.mockResolvedValue([
      {
        id: 'track-1',
        name: 'General',
        description: null,
        questionsJson: [],
        _count: { submissions: 1 },
      },
    ]);

    const result = await saveJudgingConfig('event-1', {
      judgingEnabled: true,
      judgingPitchEnabled: false,
      projectsHidden: true,
      judgingOpen: true,
      judgesPerProject: 2,
      judgingSubmissionsOpenAt: null,
      judgingSubmissionsCloseAt: null,
      criteria: [],
      tracks: [
        {
          id: 'track-1',
          name: 'General',
          description: null,
          questions: [],
          criteria: [],
        },
      ],
    });

    expect(prisma.event.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ judgesPerProject: 2 }),
      })
    );
    expect(prisma.judgingAssignment.createMany).toHaveBeenCalledWith({
      data: [{ judgeId: 'judge-2', submissionId: 'sub-1' }],
    });
    expect(prisma.judgingAssignment.deleteMany).not.toHaveBeenCalled();
    expect(result).toEqual({
      added: 1,
      removed: 0,
      undercoveredProjects: [],
      overTargetProjects: [],
    });
  });

  it('removes only unstarted assignments when judgesPerProject decreases after scoring starts', async () => {
    prisma.event.findUnique
      .mockResolvedValueOnce({
        timezone: 'America/New_York',
        judgingEnabled: true,
        projectsHidden: true,
        judgesPerProject: 2,
        judgingAssignmentsPublishedAt: new Date('2026-10-10T12:00:00Z'),
        judgingSubmissionsOpenAt: null,
        judgingSubmissionsCloseAt: null,
      })
      .mockResolvedValueOnce({
        judgesPerProject: 1,
        judgingAssignmentsPublishedAt: new Date('2026-10-10T12:00:00Z'),
        judgingCriteria: [eventCriterion],
        judgingTracks: [{ id: 'track-1' }],
        judges: [
          {
            id: 'judge-1',
            viewingSubmissionId: null,
            tracks: [{ trackId: 'track-1' }],
          },
          {
            id: 'judge-2',
            viewingSubmissionId: null,
            tracks: [{ trackId: 'track-1' }],
          },
        ],
        judgingSubmissions: [
          {
            id: 'sub-1',
            trackId: 'track-1',
            project: { title: 'Alpha' },
            assignments: [{ judgeId: 'judge-1' }, { judgeId: 'judge-2' }],
            reviews: [
              {
                judgeId: 'judge-1',
                scores: [{ criterionId: 'crit-idea', score: 8 }],
              },
            ],
          },
          {
            id: 'sub-2',
            trackId: 'track-1',
            project: { title: 'Beta' },
            assignments: [{ judgeId: 'judge-1' }, { judgeId: 'judge-2' }],
            reviews: [
              {
                judgeId: 'judge-1',
                scores: [{ criterionId: 'crit-idea', score: 7 }],
              },
              {
                judgeId: 'judge-2',
                scores: [{ criterionId: 'crit-idea', score: 9 }],
              },
            ],
          },
        ],
      });
    prisma.judgingTrack.findMany.mockResolvedValue([
      {
        id: 'track-1',
        name: 'General',
        description: null,
        questionsJson: [],
        _count: { submissions: 2 },
      },
    ]);

    const result = await saveJudgingConfig('event-1', {
      judgingEnabled: true,
      judgingPitchEnabled: false,
      projectsHidden: true,
      judgingOpen: true,
      judgesPerProject: 1,
      judgingSubmissionsOpenAt: null,
      judgingSubmissionsCloseAt: null,
      criteria: [],
      tracks: [
        {
          id: 'track-1',
          name: 'General',
          description: null,
          questions: [],
          criteria: [],
        },
      ],
    });

    expect(prisma.judgingAssignment.deleteMany).toHaveBeenCalledWith({
      where: { judgeId: 'judge-2', submissionId: { in: ['sub-1'] } },
    });
    expect(prisma.judgingAssignment.createMany).not.toHaveBeenCalled();
    expect(result).toEqual({
      added: 0,
      removed: 1,
      undercoveredProjects: [],
      overTargetProjects: ['Beta'],
    });
  });

  it('still locks tracks and criteria after scoring has started', async () => {
    prisma.event.findUnique.mockResolvedValue({
      timezone: 'America/New_York',
      judgingEnabled: true,
      projectsHidden: true,
      judgesPerProject: 2,
      judgingAssignmentsPublishedAt: new Date('2026-10-10T12:00:00Z'),
      judgingSubmissionsOpenAt: null,
      judgingSubmissionsCloseAt: null,
    });
    prisma.judgingTrack.findMany.mockResolvedValue([
      {
        id: 'track-1',
        name: 'General',
        description: null,
        questionsJson: [],
        _count: { submissions: 1 },
      },
    ]);

    await expect(
      saveJudgingConfig('event-1', {
        judgingEnabled: true,
        judgingPitchEnabled: false,
        projectsHidden: true,
        judgingOpen: true,
        judgesPerProject: 2,
        judgingSubmissionsOpenAt: null,
        judgingSubmissionsCloseAt: null,
        criteria: [],
        tracks: [
          {
            id: 'track-1',
            name: 'Renamed',
            description: null,
            questions: [],
            criteria: [],
          },
        ],
      })
    ).rejects.toThrow(
      'Tracks, criteria, and submission dates are fixed because scoring has started.'
    );
  });
});

describe('loadProjectJudgingOptions', () => {
  it('aggregates multiple track submissions in track order with shared additional info', async () => {
    prisma.judgingTrack.findMany.mockResolvedValue([
      {
        id: 'track-ai',
        eventId: 'event-1',
        name: 'AI',
        description: 'AI projects',
        questionsJson: [{ id: 'q1', prompt: 'Model?', required: true }],
      },
      {
        id: 'track-hw',
        eventId: 'event-1',
        name: 'Hardware',
        description: 'Hardware projects',
        questionsJson: [{ id: 'q1', prompt: 'Board?', required: true }],
      },
    ]);
    prisma.judgingSubmission.findMany.mockResolvedValue([
      {
        eventId: 'event-1',
        trackId: 'track-hw',
        answersJson: { q1: 'ESP32', additionalInfo: 'Runs on battery' },
      },
      {
        eventId: 'event-1',
        trackId: 'track-ai',
        answersJson: { q1: 'Gemini', additionalInfo: 'Runs on battery' },
      },
    ]);

    const result = await loadProjectJudgingOptions(['event-1'], 'project-1');

    expect(result.get('event-1')?.submission).toEqual({
      trackIds: ['track-ai', 'track-hw'],
      answersByTrack: {
        'track-ai': { q1: 'Gemini' },
        'track-hw': { q1: 'ESP32' },
      },
      additionalInfo: 'Runs on battery',
    });
  });
});

describe('saveProjectJudgingSubmission', () => {
  const now = new Date('2026-10-10T15:00:00.000Z');
  const event = {
    id: 'event-1',
    startTime: new Date('2026-10-10T14:00:00.000Z'),
    endTime: new Date('2026-10-10T22:00:00.000Z'),
    judgingEnabled: true,
    judgingSubmissionsOpenAt: null,
    judgingSubmissionsCloseAt: null,
    judgingTracks: [
      {
        id: 'track-ai',
        name: 'AI',
        questionsJson: [
          { id: 'q1', prompt: 'What did you build?', required: true },
        ],
      },
      {
        id: 'track-web',
        name: 'Web',
        questionsJson: [
          { id: 'q1', prompt: 'What stack did you use?', required: true },
        ],
      },
      { id: 'track-open', name: 'Open', questionsJson: [] },
    ],
  };
  const input = {
    projectId: 'project-1',
    eventId: 'event-1',
    trackIds: ['track-ai'],
    answersByTrack: { 'track-ai': { q1: 'A robot' } },
    additionalInfo: 'Built in 6h',
    actorId: 'hacker-1',
    bypassWindow: false,
  };

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(now);
    prisma.event.findUnique.mockResolvedValue(event);
    prisma.judgingSubmission.findFirst.mockResolvedValue(null);
    prisma.judgingSubmission.findMany.mockResolvedValue([]);
  });

  afterEach(() => jest.useRealTimers());

  it('stores answers and regenerates the project description', async () => {
    await expect(saveProjectJudgingSubmission(input)).resolves.toEqual({
      description:
        '### What did you build?\n\nA robot\n\n### Additional info\n\nBuilt in 6h',
    });
    expect(prisma.judgingSubmission.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          eventId_projectId_trackId: {
            eventId: 'event-1',
            projectId: 'project-1',
            trackId: 'track-ai',
          },
        },
        create: expect.objectContaining({
          trackId: 'track-ai',
          answersJson: { q1: 'A robot', additionalInfo: 'Built in 6h' },
        }),
      })
    );
    expect(prisma.project.update).toHaveBeenCalledWith({
      where: { id: 'project-1' },
      data: { description: expect.stringContaining('A robot') },
    });
  });

  it('supports submitting one project to multiple tracks without question ID collisions', async () => {
    await expect(
      saveProjectJudgingSubmission({
        projectId: 'project-1',
        eventId: 'event-1',
        trackIds: ['track-web', 'track-ai'],
        answersByTrack: {
          'track-ai': { q1: 'A vision model' },
          'track-web': { q1: 'Next.js' },
        },
        additionalInfo: 'Built in 6h',
        actorId: 'hacker-1',
        bypassWindow: false,
      })
    ).resolves.toEqual({
      description:
        '## AI\n\n### What did you build?\n\nA vision model\n\n## Web\n\n### What stack did you use?\n\nNext.js\n\n### Additional info\n\nBuilt in 6h',
    });

    expect(prisma.judgingSubmission.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.judgingSubmission.upsert).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: {
          eventId_projectId_trackId: {
            eventId: 'event-1',
            projectId: 'project-1',
            trackId: 'track-ai',
          },
        },
        create: expect.objectContaining({
          trackId: 'track-ai',
          answersJson: {
            q1: 'A vision model',
            additionalInfo: 'Built in 6h',
          },
        }),
      })
    );
    expect(prisma.judgingSubmission.upsert).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: {
          eventId_projectId_trackId: {
            eventId: 'event-1',
            projectId: 'project-1',
            trackId: 'track-web',
          },
        },
        create: expect.objectContaining({
          trackId: 'track-web',
          answersJson: { q1: 'Next.js', additionalInfo: 'Built in 6h' },
        }),
      })
    );
  });

  it('still accepts legacy single-track payloads', async () => {
    await expect(
      saveProjectJudgingSubmission({
        projectId: 'project-1',
        eventId: 'event-1',
        trackId: 'track-ai',
        answers: { q1: 'Legacy robot', additionalInfo: 'Legacy info' },
        actorId: 'hacker-1',
        bypassWindow: false,
      })
    ).resolves.toEqual({
      description:
        '### What did you build?\n\nLegacy robot\n\n### Additional info\n\nLegacy info',
    });
  });

  it('requires at least one valid track and required answers for every selected track', async () => {
    await expect(
      saveProjectJudgingSubmission({ ...input, trackIds: [] })
    ).rejects.toThrow('Choose at least one track for this project.');
    await expect(
      saveProjectJudgingSubmission({
        ...input,
        trackIds: ['track-ai', 'missing-track'],
      })
    ).rejects.toThrow('Choose valid tracks for this project.');
    await expect(
      saveProjectJudgingSubmission({
        ...input,
        answersByTrack: { 'track-ai': { q1: ' ' } },
      })
    ).rejects.toThrow('Answer "What did you build?" before saving.');
    await expect(
      saveProjectJudgingSubmission({
        ...input,
        trackIds: ['track-ai', 'track-web'],
        answersByTrack: {
          'track-ai': { q1: 'A robot' },
          'track-web': { q1: '   ' },
        },
      })
    ).rejects.toThrow('Answer "What stack did you use?" before saving.');
  });

  it('rejects submissions after the window unless an organizer bypasses it', async () => {
    jest.setSystemTime(new Date('2026-10-11T00:00:00.000Z'));
    await expect(saveProjectJudgingSubmission(input)).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      saveProjectJudgingSubmission({ ...input, bypassWindow: true })
    ).resolves.toBeDefined();
  });

  it('allows existing answers to change after judging concludes when tracks stay the same', async () => {
    jest.setSystemTime(new Date('2026-10-11T00:00:00.000Z'));
    prisma.event.findUnique.mockResolvedValue({
      ...event,
      judgingOpen: false,
      judgingAssignmentsPublishedAt: now,
    });
    prisma.judgingSubmission.findMany.mockResolvedValue([
      { id: 'submission-1', trackId: 'track-ai' },
    ]);
    await expect(saveProjectJudgingSubmission(input)).resolves.toBeDefined();
    expect(prisma.project.update).toHaveBeenCalled();
  });

  it('blocks adding or removing a track after scoring has started', async () => {
    prisma.event.findUnique.mockResolvedValue({
      ...event,
      judgingOpen: false,
      judgingAssignmentsPublishedAt: now,
    });
    prisma.judgingSubmission.findMany.mockResolvedValue([
      { id: 'submission-1', trackId: 'track-ai' },
    ]);
    await expect(
      saveProjectJudgingSubmission({
        ...input,
        trackIds: ['track-ai', 'track-open'],
        bypassWindow: true,
      })
    ).rejects.toMatchObject({
      status: 409,
      message: 'Project assignments are fixed because scoring has started.',
    });
    expect(prisma.judgingSubmission.upsert).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'does not accept new submissions after scoring starts (open=%s)',
    async judgingOpen => {
      prisma.event.findUnique.mockResolvedValue({
        ...event,
        judgingOpen,
        judgingAssignmentsPublishedAt: now,
      });
      await expect(saveProjectJudgingSubmission(input)).rejects.toMatchObject({
        status: 409,
      });
      expect(prisma.judgingSubmission.upsert).not.toHaveBeenCalled();
    }
  );

  it('keeps existing answers locked during scoring', async () => {
    prisma.event.findUnique.mockResolvedValue({
      ...event,
      judgingOpen: true,
      judgingAssignmentsPublishedAt: now,
    });
    prisma.judgingSubmission.findMany.mockResolvedValue([
      { id: 'submission-1', trackId: 'track-ai' },
    ]);
    await expect(saveProjectJudgingSubmission(input)).rejects.toMatchObject({
      status: 409,
    });
    expect(prisma.project.update).not.toHaveBeenCalled();
  });

  it('allows only one judged event per project', async () => {
    prisma.judgingSubmission.findFirst.mockResolvedValue({
      event: { title: 'Other Demo Day' },
    });
    await expect(saveProjectJudgingSubmission(input)).rejects.toThrow(
      'already submitted for judging at Other Demo Day'
    );
  });

  it('removes deselected tracks and clears their reviews while keeping remaining tracks', async () => {
    prisma.judgingSubmission.findMany.mockResolvedValue([
      { id: 'submission-1', trackId: 'track-ai' },
      { id: 'submission-2', trackId: 'track-open' },
    ]);
    await saveProjectJudgingSubmission(input);
    expect(prisma.judgingReview.deleteMany).toHaveBeenCalledWith({
      where: { submissionId: { in: ['submission-2'] } },
    });
    expect(prisma.judgingSubmission.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['submission-2'] } },
    });
    expect(prisma.judgingSubmission.upsert).toHaveBeenCalledTimes(1);
  });
});
