import type { EntityId } from './event-management';

export const JUDGING_SCORE_MIN = 1;
export const JUDGING_SCORE_MAX = 10;
export const ADDITIONAL_INFO_KEY = 'additionalInfo';
/** Query parameter that carries a judge's magic-link token. */
export const JUDGE_TOKEN_PARAM = 'judge';
/** Header the judging panel uses to send the token to the judging API. */
export const JUDGE_TOKEN_HEADER = 'x-judge-token';

export interface JudgingQuestion {
  id: string;
  prompt: string;
  required: boolean;
}

/** Answers keyed by question id, plus the always-present additional info. */
export type JudgingAnswers = Record<string, string>;

/** Per-track answers keyed by track id. */
export type JudgingAnswersByTrack = Record<EntityId, JudgingAnswers>;

export interface JudgingCriterionConfig {
  id: EntityId;
  trackId: EntityId | null;
  name: string;
  description: string | null;
  weight: number;
}

export interface JudgingTrackConfig {
  id: EntityId;
  name: string;
  description: string | null;
  questions: JudgingQuestion[];
  criteria: JudgingCriterionConfig[];
  submissionCount: number;
}

export interface JudgingSettings {
  judgingEnabled: boolean;
  judgingPitchEnabled: boolean;
  projectsHidden: boolean;
  judgingOpen: boolean;
  judgesPerProject: number;
  judgingSubmissionsOpenAt: string | null;
  judgingSubmissionsCloseAt: string | null;
}

export interface EventJudgeSummary {
  id: EntityId;
  email: string;
  name: string | null;
  hackerId: EntityId | null;
  trackIds: EntityId[];
  invitedAt: string;
  lastSentAt: string | null;
  lastSeenAt: string | null;
  revokedAt: string | null;
  reviewCount: number;
}

/** How a change to the judge pool during scoring moved assignments. */
export interface JudgeRebalanceResult {
  /** Unfinished projects handed from the changed judge to other judges. */
  reassigned: number;
  /** Projects the changed judge picked up. */
  pulled: number;
  /** Titles of released projects no other eligible judge could take. */
  uncoveredProjects: string[];
}

/** How changing judges per project during scoring adjusted live assignments. */
export interface JudgingTargetRebalanceResult {
  added: number;
  removed: number;
  /** Titles of projects still below the target because no more eligible judges exist. */
  undercoveredProjects: string[];
  /** Titles of projects still above the target because remaining assignments are started or open. */
  overTargetProjects: string[];
}

export interface EventJudgingConfig extends JudgingSettings {
  judgingAssignmentsPublishedAt: string | null;
  eventStartTime: string;
  eventEndTime: string | null;
  timezone: string;
  /** Criteria that apply to every track. */
  criteria: JudgingCriterionConfig[];
  tracks: JudgingTrackConfig[];
  judges: EventJudgeSummary[];
}

/** Body accepted by PUT /api/events/[eventId]/judging. Ids are omitted for new rows. */
export interface JudgingConfigInput extends JudgingSettings {
  criteria: Array<
    Omit<JudgingCriterionConfig, 'id' | 'trackId'> & { id?: string }
  >;
  tracks: Array<{
    id?: string;
    name: string;
    description: string | null;
    questions: JudgingQuestion[];
    criteria: Array<
      Omit<JudgingCriterionConfig, 'id' | 'trackId'> & { id?: string }
    >;
  }>;
}

/** Shown to participants when they submit a project to a judging event. */
export interface ProjectJudgingOption {
  tracks: Array<{
    id: EntityId;
    name: string;
    description: string | null;
    questions: JudgingQuestion[];
  }>;
  submission: {
    trackIds: EntityId[];
    answersByTrack: JudgingAnswersByTrack;
    additionalInfo: string;
  } | null;
}

export interface JudgeProjectView {
  submissionId: EntityId;
  projectId: EntityId;
  trackId: EntityId;
  title: string;
  preview: string;
  thumbnailUrl: string | null;
  githubUrl: string | null;
  demoUrl: string | null;
  blogUrl: string | null;
  team: string[];
  answers: Array<{ prompt: string; answer: string }>;
  review: {
    scores: Record<EntityId, number>;
    comment: string;
    updatedAt: string;
  } | null;
}

export interface JudgePanelPayload {
  judge: { id: EntityId; name: string | null; email: string };
  judgingOpen: boolean;
  assignmentsPublished: boolean;
  requireGithubUrl: boolean;
  scoreMin: number;
  scoreMax: number;
  tracks: Array<{
    id: EntityId;
    name: string;
    description: string | null;
    criteria: JudgingCriterionConfig[];
    projects: JudgeProjectView[];
  }>;
}

export interface JudgingLeaderboardRow {
  submissionId: EntityId;
  projectId: EntityId;
  title: string;
  trackId: EntityId;
  trackName: string;
  judgeCount: number;
  assignedJudgeCount: number;
  requiredJudgeCount: number;
  rawScore: number | null;
  normalizedScore: number | null;
  criterionAverages: Record<EntityId, number>;
  reviews: Array<{
    judgeId: EntityId;
    judgeName: string;
    score: number | null;
    scores: Record<EntityId, number>;
    comment: string | null;
  }>;
}

export interface JudgingAssignmentPreview {
  published: boolean;
  judgesPerProject: number;
  tracks: Array<{ id: string; name: string }>;
  judges: Array<{
    id: string;
    name: string;
    total: number;
    trackCounts: Record<string, number>;
  }>;
  projects: Array<{
    id: string;
    title: string;
    trackId: string;
    assigned: number;
    completed: number;
  }>;
  shortages: Array<{
    trackId: string;
    trackName: string;
    eligible: number;
    required: number;
  }>;
}

export interface JudgingResults {
  scoreMin: number;
  scoreMax: number;
  overall: JudgingLeaderboardRow[];
  tracks: Array<{
    id: EntityId;
    name: string;
    criteria: JudgingCriterionConfig[];
    rows: JudgingLeaderboardRow[];
  }>;
}
