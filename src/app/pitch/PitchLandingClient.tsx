'use client';

import EventSummaryCard from '@/app/components/EventSummaryCard';
import {
  ManagementEmptyState,
  ManagementHeader,
  ManagementPage,
} from '@/app/components/ManagementSurface';
import { eventTabPath } from '@/lib/eventPicker';

export type PitchLandingEvent = {
  id: string;
  title: string;
  chapterName: string;
  chapterSlug: string;
  slug: string;
  image?: { url: string; alt?: string | null } | null;
};

export default function PitchLandingClient({
  events,
}: {
  events: PitchLandingEvent[];
}) {
  return (
    <ManagementPage maxWidth="max-w-4xl">
      <ManagementHeader
        title="Pitch"
        description="Choose an active event to open its pitch page."
      />

      {events.length === 0 ? (
        <ManagementEmptyState>
          You are not a part of any active events right now.
        </ManagementEmptyState>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {events.map(event => (
            <EventSummaryCard
              key={event.id}
              event={event}
              eyebrow={event.chapterName}
              href={eventTabPath(event, 'pitch')}
            />
          ))}
        </div>
      )}
    </ManagementPage>
  );
}
