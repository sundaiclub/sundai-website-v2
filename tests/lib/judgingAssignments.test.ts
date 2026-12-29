import {
  allocateJudgingAssignments as allocate,
  pullJudgingAssignments as pull,
  reassignJudgingAssignments as reassign,
  rebalanceJudgingTarget as rebalanceTarget,
} from '@/lib/judgingAssignments';
import { orderForJudge } from '@/lib/judging';

const projects = (trackId: string, count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: `${trackId}-${i}`, trackId }));

it('balances total work and splits shared judges between equally sized tracks', () => {
  const submissions = [...projects('a', 12), ...projects('b', 12)];
  const judges = [
    { id: 'a1', trackIds: ['a'] },
    { id: 'a2', trackIds: ['a'] },
    { id: 'b1', trackIds: ['b'] },
    { id: 'b2', trackIds: ['b'] },
    { id: 'shared1', trackIds: ['a', 'b'] },
    { id: 'shared2', trackIds: ['a', 'b'] },
  ];
  const assigned = allocate(submissions, judges, 2);
  expect(assigned).toHaveLength(48);
  for (const project of submissions) {
    expect(
      new Set(
        assigned
          .filter(item => item.submissionId === project.id)
          .map(item => item.judgeId)
      ).size
    ).toBe(2);
  }
  for (const judge of judges)
    expect(assigned.filter(item => item.judgeId === judge.id)).toHaveLength(8);
  for (const id of ['shared1', 'shared2']) {
    expect(
      assigned.filter(
        item => item.judgeId === id && item.submissionId.startsWith('a-')
      )
    ).toHaveLength(4);
  }
  expect(
    allocate([...submissions].reverse(), [...judges].reverse(), 2)
  ).toEqual(assigned);
});

it('fully covers a scarce track even when its judge must take far more work', () => {
  const assigned = allocate(
    [...projects('a', 20), ...projects('b', 2)],
    [
      { id: 'shared', trackIds: ['a', 'b'] },
      { id: 'b-only', trackIds: ['b'] },
    ],
    1
  );
  expect(assigned.filter(item => item.judgeId === 'shared')).toHaveLength(20);
  expect(assigned.filter(item => item.judgeId === 'b-only')).toHaveLength(2);
});

it('adds available judges without duplicate assignments when coverage is impossible', () => {
  const assigned = allocate(
    [...projects('a', 2), ...projects('empty', 1)],
    [{ id: 'one', trackIds: ['a', 'a'] }],
    3
  );
  expect(assigned).toEqual([
    { judgeId: 'one', submissionId: 'a-0' },
    { judgeId: 'one', submissionId: 'a-1' },
  ]);
});

it('redistributes the draft as each judge is added', () => {
  const submissions = projects('a', 12);
  const first = { id: 'first', trackIds: ['a'] };
  const second = { id: 'second', trackIds: ['a'] };
  expect(allocate(submissions, [first], 1)).toHaveLength(12);
  const next = allocate(submissions, [first, second], 1);
  expect(next.filter(item => item.judgeId === first.id)).toHaveLength(6);
  expect(next.filter(item => item.judgeId === second.id)).toHaveLength(6);
});

it('handles no projects or judges', () => {
  expect(allocate([], [], 3)).toEqual([]);
  expect(allocate(projects('a', 2), [], 3)).toEqual([]);
});

it.each([0, -1, 1.5, NaN, Infinity])(
  'rejects an invalid target: %s',
  target => {
    expect(() => allocate([], [], target)).toThrow('positive whole number');
  }
);

it('matches exhaustive optimal workloads across small overlapping track rosters', () => {
  const submissions = [...projects('a', 2), ...projects('b', 2)];
  for (let mask = 1; mask < 64; mask += 1) {
    const judges = Array.from({ length: 3 }, (_, i) => ({
      id: `j${i}`,
      trackIds: ['a', 'b'].filter((_, t) => mask & (1 << (i * 2 + t))),
    }));
    const choices = submissions.map(project =>
      judges
        .filter(judge => judge.trackIds.includes(project.trackId))
        .map(judge => judge.id)
    );
    if (choices.some(choice => choice.length === 0)) continue;
    const cost = (ids: string[]) => {
      const total = judges.reduce(
        (sum, judge) => sum + ids.filter(id => id === judge.id).length ** 2,
        0
      );
      const perTrack = judges.reduce(
        (sum, judge) =>
          sum +
          ['a', 'b'].reduce(
            (sub, track) =>
              sub +
              ids.filter(
                (id, i) => id === judge.id && submissions[i].trackId === track
              ).length **
                2,
            0
          ),
        0
      );
      return total * 17 + perTrack;
    };
    let best = Infinity;
    const enumerate = (ids: string[]) => {
      if (ids.length === submissions.length) {
        best = Math.min(best, cost(ids));
        return;
      }
      choices[ids.length].forEach(id => enumerate([...ids, id]));
    };
    enumerate([]);
    const assigned = allocate(submissions, judges, 1);
    expect(
      cost(
        submissions.map(
          project =>
            assigned.find(item => item.submissionId === project.id)!.judgeId
        )
      )
    ).toBe(best);
  }
});

describe('reassignJudgingAssignments', () => {
  it('gives released projects to the least-loaded eligible judges', () => {
    const result = reassign(
      [
        { id: 'p1', trackId: 'a' },
        { id: 'p2', trackId: 'a' },
      ],
      [
        { id: 'j1', trackIds: ['a'] },
        { id: 'j2', trackIds: ['a'] },
        { id: 'j3', trackIds: ['a'] },
      ],
      [
        { judgeId: 'j1', submissionId: 'p1' },
        { judgeId: 'j1', submissionId: 'p3' },
        { judgeId: 'j2', submissionId: 'p4' },
      ]
    );
    expect(result).toEqual({
      assignments: [
        { judgeId: 'j3', submissionId: 'p1' },
        { judgeId: 'j2', submissionId: 'p2' },
      ],
      uncovered: [],
    });
  });

  it('never doubles a judge on a project or crosses tracks', () => {
    const result = reassign(
      [
        { id: 'p1', trackId: 'a' },
        { id: 'p2', trackId: 'b' },
      ],
      [
        { id: 'j1', trackIds: ['a'] },
        { id: 'j2', trackIds: ['a'] },
      ],
      [
        { judgeId: 'j1', submissionId: 'p1' },
        { judgeId: 'j2', submissionId: 'p1' },
      ]
    );
    expect(result).toEqual({ assignments: [], uncovered: ['p1', 'p2'] });
  });

  it('serves the scarcest projects before flexible ones', () => {
    const result = reassign(
      [
        { id: 'p1', trackId: 'a' },
        { id: 'p2', trackId: 'b' },
      ],
      [
        { id: 'j1', trackIds: ['a', 'b'] },
        { id: 'j2', trackIds: ['a', 'b'] },
      ],
      [{ judgeId: 'j1', submissionId: 'p2' }]
    );
    expect(result.assignments).toEqual([
      { judgeId: 'j2', submissionId: 'p2' },
      { judgeId: 'j1', submissionId: 'p1' },
    ]);
  });
});

describe('pullJudgingAssignments', () => {
  const projects = Array.from({ length: 8 }, (_, index) => ({
    id: `p${index}`,
    trackId: 'a',
  }));
  const veteran = { id: 'vet', trackIds: ['a'] };
  const late = { id: 'late', trackIds: ['a'] };
  const queue = orderForJudge(
    veteran.id,
    projects.map(project => ({ submissionId: project.id }))
  ).map(item => item.submissionId);
  const owned = (done: number, started = done, viewing = -1) =>
    queue.map((submissionId, index) => ({
      judgeId: veteran.id,
      submissionId,
      started: index < started,
      viewing: index === viewing,
      complete: index < done,
    }));
  const run = (assignments: ReturnType<typeof owned>, judgesPerProject = 1) =>
    pull({
      judge: late,
      judges: [veteran, late],
      projects,
      assignments,
      judgesPerProject,
      trackOrder: ['a'],
    });

  it('evens out remaining work from the back of the busy queue', () => {
    const { added, moved } = run(owned(2));
    expect(added).toEqual([]);
    // 6 left for the veteran: hand over 3, taken from the end of their queue.
    expect(moved.map(item => item.submissionId)).toEqual([
      queue[7],
      queue[6],
      queue[5],
    ]);
    expect(moved.every(item => item.fromJudgeId === 'vet')).toBe(true);
  });

  it('never takes a started project or the one a judge has open', () => {
    // Seven opened but unfinished: only the unopened last one can move.
    const { moved } = run(owned(0, 7));
    expect(moved.map(item => item.submissionId)).toEqual([queue[7]]);
    // 3 left and the judge has the last one open: the next one moves instead.
    const open = run(owned(5, 5, 7)).moved.map(item => item.submissionId);
    expect(open).toEqual([queue[6]]);
  });

  it('can take the next project in a queue when the judge has another open', () => {
    // 2 left, the judge has the deeper one open: the nearer one moves.
    expect(run(owned(6, 6, 7)).moved.map(item => item.submissionId)).toEqual([
      queue[6],
    ]);
  });

  it('fills under-covered projects before taking any work', () => {
    const { added, moved } = run(owned(8), 2);
    expect(added.map(item => item.submissionId).sort()).toEqual(
      projects.map(project => project.id)
    );
    expect(moved).toEqual([]);
  });

  it('only takes projects in its own tracks', () => {
    const result = pull({
      judge: { id: 'late', trackIds: ['b'] },
      judges: [veteran, { id: 'late', trackIds: ['b'] }],
      projects,
      assignments: owned(0),
      judgesPerProject: 1,
      trackOrder: ['a', 'b'],
    });
    expect(result).toEqual({ added: [], moved: [] });
  });
});

describe('rebalanceJudgingTarget', () => {
  const trackAProjects = Array.from({ length: 4 }, (_, index) => ({
    id: `p${index}`,
    trackId: 'a',
  }));
  const judges = [
    { id: 'j1', trackIds: ['a'] },
    { id: 'j2', trackIds: ['a'] },
    { id: 'j3', trackIds: ['a'] },
  ];

  it('adds least-loaded eligible judges when increasing the target', () => {
    const initial = [
      {
        judgeId: 'j1',
        submissionId: 'p0',
        started: true,
        viewing: false,
        complete: true,
      },
      {
        judgeId: 'j1',
        submissionId: 'p1',
        started: false,
        viewing: false,
        complete: false,
      },
      {
        judgeId: 'j2',
        submissionId: 'p2',
        started: false,
        viewing: false,
        complete: false,
      },
      {
        judgeId: 'j2',
        submissionId: 'p3',
        started: false,
        viewing: false,
        complete: false,
      },
    ];
    const result = rebalanceTarget({
      judges,
      projects: trackAProjects,
      assignments: initial,
      judgesPerProject: 2,
      trackOrder: ['a'],
    });
    expect(result.removed).toEqual([]);
    expect(result.undercovered).toEqual([]);
    expect(result.overTarget).toEqual([]);
    expect(result.added).toHaveLength(4);
    const combined = [...initial, ...result.added];
    for (const project of trackAProjects) {
      const assigned = combined.filter(
        item => item.submissionId === project.id
      );
      expect(new Set(assigned.map(item => item.judgeId)).size).toBe(2);
    }
    // j3 started at 0 remaining, so j3 picks up the bulk of the new work.
    expect(
      result.added.filter(item => item.judgeId === 'j3').length
    ).toBeGreaterThanOrEqual(2);
  });

  it('reports undercovered projects when fewer eligible judges exist than the target', () => {
    const result = rebalanceTarget({
      judges: [
        { id: 'j1', trackIds: ['a'] },
        { id: 'j2', trackIds: ['a'] },
      ],
      projects: [
        { id: 'p0', trackId: 'a' },
        { id: 'p1', trackId: 'b' },
      ],
      assignments: [
        {
          judgeId: 'j1',
          submissionId: 'p0',
          started: false,
          viewing: false,
          complete: false,
        },
      ],
      judgesPerProject: 3,
      trackOrder: ['a', 'b'],
    });
    expect(result.added).toEqual([{ judgeId: 'j2', submissionId: 'p0' }]);
    expect(result.undercovered).toEqual(['p0', 'p1']);
    expect(result.overTarget).toEqual([]);
  });

  it('removes unstarted assignments from the busiest judges and back of their queues when decreasing', () => {
    const queue = orderForJudge(
      'j1',
      trackAProjects.map(project => ({ submissionId: project.id }))
    ).map(item => item.submissionId);
    const assignments = [
      // j1 has all 4 projects; j2 has 2 projects (creating excess on those 2).
      ...queue.map(submissionId => ({
        judgeId: 'j1',
        submissionId,
        started: false,
        viewing: false,
        complete: false,
      })),
      {
        judgeId: 'j2',
        submissionId: queue[0],
        started: false,
        viewing: false,
        complete: false,
      },
      {
        judgeId: 'j2',
        submissionId: queue[3],
        started: false,
        viewing: false,
        complete: false,
      },
    ];
    const result = rebalanceTarget({
      judges: [
        { id: 'j1', trackIds: ['a'] },
        { id: 'j2', trackIds: ['a'] },
      ],
      projects: trackAProjects,
      assignments,
      judgesPerProject: 1,
      trackOrder: ['a'],
    });
    // j1 starts busier (4 vs 2), so j1 sheds the deeper over-covered project first (queue[3]),
    // then j1 still has 3 vs 2 so j1 sheds queue[0] as well, balancing workloads to 2 and 2.
    expect(result.removed).toEqual([
      { judgeId: 'j1', submissionId: queue[3] },
      { judgeId: 'j1', submissionId: queue[0] },
    ]);
    expect(result.added).toEqual([]);
    expect(result.undercovered).toEqual([]);
    expect(result.overTarget).toEqual([]);
  });

  it('never removes started, completed, or currently open assignments and reports over-target projects', () => {
    const result = rebalanceTarget({
      judges,
      projects: [
        { id: 'p0', trackId: 'a' },
        { id: 'p1', trackId: 'a' },
      ],
      assignments: [
        // p0: j1 started, j2 viewing, j3 unstarted -> only j3 can be removed (leaves 2 > target 1)
        {
          judgeId: 'j1',
          submissionId: 'p0',
          started: true,
          viewing: false,
          complete: false,
        },
        {
          judgeId: 'j2',
          submissionId: 'p0',
          started: false,
          viewing: true,
          complete: false,
        },
        {
          judgeId: 'j3',
          submissionId: 'p0',
          started: false,
          viewing: false,
          complete: false,
        },
        // p1: j1 completed, j2 completed -> neither can be removed
        {
          judgeId: 'j1',
          submissionId: 'p1',
          started: true,
          viewing: false,
          complete: true,
        },
        {
          judgeId: 'j2',
          submissionId: 'p1',
          started: true,
          viewing: false,
          complete: true,
        },
      ],
      judgesPerProject: 1,
      trackOrder: ['a'],
    });
    expect(result.removed).toEqual([{ judgeId: 'j3', submissionId: 'p0' }]);
    expect(result.overTarget).toEqual(['p0', 'p1']);
    expect(result.undercovered).toEqual([]);
  });

  it('prioritizes scarce tracks when adding assignments', () => {
    const result = rebalanceTarget({
      judges: [
        { id: 'a1', trackIds: ['a'] },
        { id: 'a2', trackIds: ['a'] },
        { id: 'shared', trackIds: ['a', 'b'] },
        { id: 'b1', trackIds: ['b'] },
      ],
      projects: [
        { id: 'a0', trackId: 'a' },
        { id: 'b0', trackId: 'b' },
      ],
      assignments: [
        {
          judgeId: 'a1',
          submissionId: 'a0',
          started: false,
          viewing: false,
          complete: false,
        },
        {
          judgeId: 'b1',
          submissionId: 'b0',
          started: false,
          viewing: false,
          complete: false,
        },
      ],
      judgesPerProject: 2,
      trackOrder: ['a', 'b'],
    });
    expect(result.added).toEqual([
      { judgeId: 'shared', submissionId: 'b0' },
      { judgeId: 'a2', submissionId: 'a0' },
    ]);
    expect(result.undercovered).toEqual([]);
  });

  it.each([0, -1, 1.5, NaN])('rejects invalid target: %s', target => {
    expect(() =>
      rebalanceTarget({
        judges,
        projects: trackAProjects,
        assignments: [],
        judgesPerProject: target,
        trackOrder: ['a'],
      })
    ).toThrow('positive whole number');
  });
});
