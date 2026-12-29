import { orderForJudge } from '@/lib/judging';

/** A deterministic minimum-cost flow: coverage first, total load second,
 * then load within each track. No judge has a workload cap. */
export function allocateJudgingAssignments(
  projects: Array<{ id: string; trackId: string }>,
  judges: Array<{ id: string; trackIds: string[] }>,
  judgesPerProject: number
): Array<{ judgeId: string; submissionId: string }> {
  if (!Number.isSafeInteger(judgesPerProject) || judgesPerProject < 1) {
    throw new Error('Judges per project must be a positive whole number.');
  }
  type Edge = { to: number; reverse: number; capacity: number; cost: number };
  const graph: Edge[][] = [[], []];
  const source = 0;
  const sink = 1;
  const node = () => graph.push([]) - 1;
  const edge = (from: number, to: number, capacity: number, cost = 0) => {
    const forward = { to, reverse: graph[to].length, capacity, cost };
    graph[from].push(forward);
    graph[to].push({
      to: from,
      reverse: graph[from].length - 1,
      capacity: 0,
      cost: -cost,
    });
    return forward;
  };
  const orderedProjects = [...projects].sort((a, b) =>
    a.id.localeCompare(b.id)
  );
  const orderedJudges = [...judges].sort((a, b) => a.id.localeCompare(b.id));
  const trackCounts = new Map<string, number>();
  for (const project of projects) {
    trackCounts.set(
      project.trackId,
      (trackCounts.get(project.trackId) ?? 0) + 1
    );
  }
  // Larger than any possible change in the sum of squared track loads.
  const maxAssignments =
    projects.length * Math.min(judgesPerProject, judges.length);
  const totalWeight = maxAssignments ** 2 + 1;
  const judgeTracks = new Map<string, Map<string, number>>();
  for (const judge of orderedJudges) {
    const judgeNode = node();
    const tracks = new Map<string, number>();
    judgeTracks.set(judge.id, tracks);
    let eligibleCount = 0;
    for (const trackId of Array.from(new Set(judge.trackIds)).sort()) {
      const count = trackCounts.get(trackId) ?? 0;
      if (!count) continue;
      eligibleCount += count;
      const trackNode = node();
      tracks.set(trackId, trackNode);
      for (let load = 0; load < count; load += 1) {
        edge(trackNode, judgeNode, 1, 2 * load + 1);
      }
    }
    for (let load = 0; load < eligibleCount; load += 1) {
      edge(judgeNode, sink, 1, (2 * load + 1) * totalWeight);
    }
  }
  const candidates: Array<{
    judgeId: string;
    submissionId: string;
    edge: Edge;
  }> = [];
  for (const project of orderedProjects) {
    const projectNode = node();
    edge(source, projectNode, judgesPerProject);
    for (const judge of orderedJudges) {
      const trackNode = judgeTracks.get(judge.id)!.get(project.trackId);
      if (trackNode === undefined) continue;
      candidates.push({
        judgeId: judge.id,
        submissionId: project.id,
        edge: edge(projectNode, trackNode, 1),
      });
    }
  }

  // Successive shortest augmenting paths. Reverse edges allow earlier choices
  // to move, so a flexible judge cannot take capacity needed by another track.
  while (true) {
    const distance = Array<number>(graph.length).fill(Infinity);
    const previous = Array<{ from: number; index: number } | undefined>(
      graph.length
    );
    const queued = Array<boolean>(graph.length).fill(false);
    const queue = [source];
    distance[source] = 0;
    queued[source] = true;
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const from = queue[cursor];
      queued[from] = false;
      graph[from].forEach((item, index) => {
        const next = distance[from] + item.cost;
        if (item.capacity === 0 || next >= distance[item.to]) return;
        distance[item.to] = next;
        previous[item.to] = { from, index };
        if (!queued[item.to]) {
          queue.push(item.to);
          queued[item.to] = true;
        }
      });
    }
    if (!previous[sink]) break;
    for (let to = sink; to !== source; ) {
      const { from, index } = previous[to]!;
      const item = graph[from][index];
      item.capacity -= 1;
      graph[to][item.reverse].capacity += 1;
      to = from;
    }
  }
  return candidates
    .filter(item => item.edge.capacity === 0)
    .map(({ judgeId, submissionId }) => ({ judgeId, submissionId }));
}

/** Hands each released project to the least-loaded eligible judge not already
 * on it, leaving every existing assignment in place so scoring in progress is
 * undisturbed. Projects nobody eligible can take are returned as uncovered. */
export function reassignJudgingAssignments(
  released: Array<{ id: string; trackId: string }>,
  judges: Array<{ id: string; trackIds: string[] }>,
  existing: Array<{ judgeId: string; submissionId: string }>
): {
  assignments: Array<{ judgeId: string; submissionId: string }>;
  uncovered: string[];
} {
  const load = new Map(judges.map(judge => [judge.id, 0]));
  const taken = new Set<string>();
  for (const item of existing) {
    taken.add(`${item.judgeId}:${item.submissionId}`);
    if (load.has(item.judgeId))
      load.set(item.judgeId, load.get(item.judgeId)! + 1);
  }
  const orderedJudges = [...judges].sort((a, b) => a.id.localeCompare(b.id));
  const assignments: Array<{ judgeId: string; submissionId: string }> = [];
  const uncovered: string[] = [];
  // Scarcest projects first so a flexible judge is not spent on an easy one.
  const eligibleFor = (project: { id: string; trackId: string }) =>
    orderedJudges.filter(
      judge =>
        judge.trackIds.includes(project.trackId) &&
        !taken.has(`${judge.id}:${project.id}`)
    );
  const ordered = [...released].sort(
    (a, b) =>
      eligibleFor(a).length - eligibleFor(b).length || a.id.localeCompare(b.id)
  );
  for (const project of ordered) {
    const judge = eligibleFor(project).reduce<
      (typeof orderedJudges)[number] | null
    >(
      (best, candidate) =>
        !best || load.get(candidate.id)! < load.get(best.id)!
          ? candidate
          : best,
      null
    );
    if (!judge) {
      uncovered.push(project.id);
      continue;
    }
    taken.add(`${judge.id}:${project.id}`);
    load.set(judge.id, load.get(judge.id)! + 1);
    assignments.push({ judgeId: judge.id, submissionId: project.id });
  }
  return { assignments, uncovered };
}

type LiveAssignment = {
  judgeId: string;
  submissionId: string;
  /** The judge has saved anything for this project. */
  started: boolean;
  /** The judge's page has this project open right now. */
  viewing: boolean;
  complete: boolean;
};

/** Projects a judge must still see before reaching each project that can
 * move, in the order the judging page shows them: track by track, then
 * shuffled. Started projects and the one the judge has open never move. */
function queueDepths(
  judge: { id: string; trackIds: string[] },
  owned: LiveAssignment[],
  trackOf: Map<string, string>,
  trackOrder: string[]
): Map<string, number> {
  const visible = owned.filter(item =>
    judge.trackIds.includes(trackOf.get(item.submissionId)!)
  );
  const queue = trackOrder.flatMap(trackId =>
    orderForJudge(
      judge.id,
      visible.filter(item => trackOf.get(item.submissionId) === trackId)
    )
  );
  const depths = new Map<string, number>();
  let ahead = 0;
  for (const item of queue) {
    if (!item.started && !item.viewing) depths.set(item.submissionId, ahead);
    if (!item.complete) ahead += 1;
  }
  return depths;
}

/**
 * Gives a judge added during scoring a fair share of the remaining work.
 * Under-covered projects come first; then unstarted projects move over from
 * the busiest judges, never one a judge has open, taking those deepest in each
 * judge's queue first. The judging page reloads its assignments on every move,
 * so judges simply skip projects that left their list. Moves stop once
 * remaining work is as even as it can get.
 */
export function pullJudgingAssignments(input: {
  judge: { id: string; trackIds: string[] };
  judges: Array<{ id: string; trackIds: string[] }>;
  projects: Array<{ id: string; trackId: string }>;
  assignments: LiveAssignment[];
  judgesPerProject: number;
  trackOrder: string[];
}): {
  added: Array<{ judgeId: string; submissionId: string }>;
  moved: Array<{ fromJudgeId: string; judgeId: string; submissionId: string }>;
} {
  const { judge } = input;
  const trackOf = new Map(input.projects.map(item => [item.id, item.trackId]));
  const assignments = input.assignments.filter(item =>
    trackOf.has(item.submissionId)
  );
  const onProject = (judgeId: string, submissionId: string) =>
    assignments.some(
      item => item.judgeId === judgeId && item.submissionId === submissionId
    );
  const added: Array<{ judgeId: string; submissionId: string }> = [];
  const gaps = input.projects
    .filter(
      project =>
        judge.trackIds.includes(project.trackId) &&
        !onProject(judge.id, project.id)
    )
    .map(project => ({
      project,
      coverage: assignments.filter(item => item.submissionId === project.id)
        .length,
    }))
    .filter(item => item.coverage < input.judgesPerProject)
    .sort(
      (a, b) =>
        a.coverage - b.coverage || a.project.id.localeCompare(b.project.id)
    );
  for (const { project } of gaps) {
    const item = {
      judgeId: judge.id,
      submissionId: project.id,
      started: false,
      viewing: false,
      complete: false,
    };
    assignments.push(item);
    added.push({ judgeId: judge.id, submissionId: project.id });
  }

  const moved: Array<{
    fromJudgeId: string;
    judgeId: string;
    submissionId: string;
  }> = [];
  const remaining = (judgeId: string) =>
    assignments.filter(item => item.judgeId === judgeId && !item.complete)
      .length;
  const donors = input.judges
    .filter(item => item.id !== judge.id)
    .sort((a, b) => a.id.localeCompare(b.id));
  while (true) {
    const own = remaining(judge.id);
    let best: {
      donor: string;
      load: number;
      depth: number;
      submissionId: string;
    } | null = null;
    for (const donor of donors) {
      const load = remaining(donor.id);
      if (load < own + 2) continue;
      const owned = assignments.filter(item => item.judgeId === donor.id);
      const depths = queueDepths(donor, owned, trackOf, input.trackOrder);
      for (const [submissionId, depth] of Array.from(depths)) {
        if (
          !judge.trackIds.includes(trackOf.get(submissionId)!) ||
          onProject(judge.id, submissionId)
        )
          continue;
        if (
          !best ||
          load > best.load ||
          (load === best.load && depth > best.depth)
        )
          best = { donor: donor.id, load, depth, submissionId };
      }
    }
    if (!best) break;
    const item = assignments.find(
      entry =>
        entry.judgeId === best!.donor &&
        entry.submissionId === best!.submissionId
    )!;
    item.judgeId = judge.id;
    moved.push({
      fromJudgeId: best.donor,
      judgeId: judge.id,
      submissionId: best.submissionId,
    });
  }
  return { added, moved };
}

/**
 * Adjusts live assignments when an organizer changes judges per project after
 * scoring has started.
 *
 * - Decreasing removes only unstarted, non-completed, non-open assignments from
 *   the busiest judges first, deepest in each judge's queue first.
 * - Increasing assigns additional eligible judges to under-covered projects,
 *   handling the scarcest projects first and favoring the least-loaded judges.
 */
export function rebalanceJudgingTarget(input: {
  judges: Array<{ id: string; trackIds: string[] }>;
  projects: Array<{ id: string; trackId: string }>;
  assignments: LiveAssignment[];
  judgesPerProject: number;
  trackOrder: string[];
}): {
  added: Array<{ judgeId: string; submissionId: string }>;
  removed: Array<{ judgeId: string; submissionId: string }>;
  undercovered: string[];
  overTarget: string[];
} {
  if (
    !Number.isSafeInteger(input.judgesPerProject) ||
    input.judgesPerProject < 1
  ) {
    throw new Error('Judges per project must be a positive whole number.');
  }

  const trackOf = new Map(input.projects.map(item => [item.id, item.trackId]));
  const assignments = input.assignments
    .filter(item => trackOf.has(item.submissionId))
    .map(item => ({ ...item }));
  const orderedJudges = [...input.judges].sort((a, b) =>
    a.id.localeCompare(b.id)
  );
  const judgeById = new Map(orderedJudges.map(judge => [judge.id, judge]));

  const coverageOf = (submissionId: string) =>
    assignments.filter(item => item.submissionId === submissionId).length;
  const remainingLoad = (judgeId: string) =>
    assignments.filter(item => item.judgeId === judgeId && !item.complete)
      .length;
  const totalLoad = (judgeId: string) =>
    assignments.filter(item => item.judgeId === judgeId).length;
  const trackLoad = (judgeId: string, trackId: string) =>
    assignments.filter(
      item =>
        item.judgeId === judgeId && trackOf.get(item.submissionId) === trackId
    ).length;
  const hasAssignment = (judgeId: string, submissionId: string) =>
    assignments.some(
      item => item.judgeId === judgeId && item.submissionId === submissionId
    );

  // Remove excess unstarted assignments first so freed judges can cover gaps.
  const removed: Array<{ judgeId: string; submissionId: string }> = [];
  while (true) {
    const overCovered = new Map<string, number>();
    for (const project of input.projects) {
      const excess = coverageOf(project.id) - input.judgesPerProject;
      if (excess > 0) overCovered.set(project.id, excess);
    }
    if (overCovered.size === 0) break;

    const depthsByJudge = new Map<string, Map<string, number>>();
    for (const judge of orderedJudges) {
      const owned = assignments.filter(item => item.judgeId === judge.id);
      depthsByJudge.set(
        judge.id,
        queueDepths(judge, owned, trackOf, input.trackOrder)
      );
    }

    let best: {
      index: number;
      inactive: boolean;
      remaining: number;
      total: number;
      depth: number;
      excess: number;
      judgeId: string;
      submissionId: string;
    } | null = null;

    for (let index = 0; index < assignments.length; index += 1) {
      const item = assignments[index];
      const excess = overCovered.get(item.submissionId);
      if (!excess) continue;
      if (item.started || item.complete || item.viewing) continue;

      const judge = judgeById.get(item.judgeId);
      const trackId = trackOf.get(item.submissionId)!;
      const inactive = !judge || !judge.trackIds.includes(trackId);
      const remaining = remainingLoad(item.judgeId);
      const total = totalLoad(item.judgeId);
      const depth =
        depthsByJudge.get(item.judgeId)?.get(item.submissionId) ?? -1;

      const better =
        !best ||
        (inactive && !best.inactive) ||
        (inactive === best.inactive &&
          (remaining > best.remaining ||
            (remaining === best.remaining &&
              (total > best.total ||
                (total === best.total &&
                  (depth > best.depth ||
                    (depth === best.depth &&
                      (excess > best.excess ||
                        (excess === best.excess &&
                          (item.judgeId.localeCompare(best.judgeId) < 0 ||
                            (item.judgeId === best.judgeId &&
                              item.submissionId.localeCompare(
                                best.submissionId
                              ) < 0)))))))))));

      if (better) {
        best = {
          index,
          inactive,
          remaining,
          total,
          depth,
          excess,
          judgeId: item.judgeId,
          submissionId: item.submissionId,
        };
      }
    }

    if (!best) break;
    assignments.splice(best.index, 1);
    removed.push({ judgeId: best.judgeId, submissionId: best.submissionId });
  }

  // Fill projects below target: scarcest projects first, least-loaded judges first.
  const added: Array<{ judgeId: string; submissionId: string }> = [];
  while (true) {
    let targetProject: {
      id: string;
      trackId: string;
      coverage: number;
      eligible: Array<{ id: string; trackIds: string[] }>;
    } | null = null;

    for (const project of input.projects) {
      const coverage = coverageOf(project.id);
      if (coverage >= input.judgesPerProject) continue;
      const eligible = orderedJudges.filter(
        judge =>
          judge.trackIds.includes(project.trackId) &&
          !hasAssignment(judge.id, project.id)
      );
      if (eligible.length === 0) continue;

      if (
        !targetProject ||
        eligible.length < targetProject.eligible.length ||
        (eligible.length === targetProject.eligible.length &&
          (coverage < targetProject.coverage ||
            (coverage === targetProject.coverage &&
              project.id.localeCompare(targetProject.id) < 0)))
      ) {
        targetProject = {
          id: project.id,
          trackId: project.trackId,
          coverage,
          eligible,
        };
      }
    }

    if (!targetProject) break;

    const bestJudge = targetProject.eligible.reduce((best, candidate) => {
      const bestRemaining = remainingLoad(best.id);
      const candRemaining = remainingLoad(candidate.id);
      if (candRemaining !== bestRemaining) {
        return candRemaining < bestRemaining ? candidate : best;
      }
      const bestTotal = totalLoad(best.id);
      const candTotal = totalLoad(candidate.id);
      if (candTotal !== bestTotal) {
        return candTotal < bestTotal ? candidate : best;
      }
      const bestTrack = trackLoad(best.id, targetProject!.trackId);
      const candTrack = trackLoad(candidate.id, targetProject!.trackId);
      if (candTrack !== bestTrack) {
        return candTrack < bestTrack ? candidate : best;
      }
      return candidate.id.localeCompare(best.id) < 0 ? candidate : best;
    });

    assignments.push({
      judgeId: bestJudge.id,
      submissionId: targetProject.id,
      started: false,
      viewing: false,
      complete: false,
    });
    added.push({ judgeId: bestJudge.id, submissionId: targetProject.id });
  }

  const undercovered = input.projects
    .filter(project => coverageOf(project.id) < input.judgesPerProject)
    .map(project => project.id);
  const overTarget = input.projects
    .filter(project => coverageOf(project.id) > input.judgesPerProject)
    .map(project => project.id);

  return { added, removed, undercovered, overTarget };
}
