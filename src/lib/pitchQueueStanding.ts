import type {
  PitchProjectStatus,
  PitchSessionPhase,
} from '@/types/event-management';

export type PitchQueueStanding = {
  status: PitchProjectStatus;
  /** 1-based place among projects still waiting to pitch, once the order is set. */
  place: number | null;
};

const WAITING_STATUSES = new Set<PitchProjectStatus>(['QUEUED', 'APPROVED']);

export function isWaitingToPitch(status: PitchProjectStatus) {
  return WAITING_STATUSES.has(status);
}

/**
 * Returns each waiting entry's place in line. The order is only set once
 * voting ends, so there are no places during the voting phase.
 */
export function waitingPlaces<
  T extends { id: string; status: PitchProjectStatus; position: number },
>(entries: T[], phase: PitchSessionPhase): Map<string, number> {
  const places = new Map<string, number>();
  if (phase !== 'PITCHING') return places;
  [...entries]
    .filter(entry => isWaitingToPitch(entry.status))
    .sort((a, b) => a.position - b.position)
    .forEach((entry, index) => places.set(entry.id, index + 1));
  return places;
}

export function pitchStandingLabel({ status, place }: PitchQueueStanding) {
  switch (status) {
    case 'CURRENT':
      return 'Pitching now';
    case 'DONE':
      return 'Already pitched';
    case 'SKIPPED':
      return 'Skipped';
    default:
      if (place === 1) return 'Up next';
      if (place) return `#${place} in line`;
      return 'In the pitch queue';
  }
}
