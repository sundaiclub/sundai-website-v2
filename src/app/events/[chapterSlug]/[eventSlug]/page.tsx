import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { auth } from '@clerk/nextjs/server';
import {
  AddToCalendarAction,
  EventMaterialsSection,
  EventNarrativeColumn,
  EventPitchSection,
  EventRegistrationAction,
  type PublicEventMaterialLink,
} from '@/app/components/EventDetailSections';
import { PublicEventHero } from '@/app/components/EventHeroImage';
import { EventProjectGrid } from '@/app/components/EventProjectGrid';
import { EventCheckInTicket } from '@/app/components/EventCheckInTicket';
import PitchEventPage from '@/app/components/PitchEventPage';
import EventJudgingPanel from '@/app/components/EventJudgingPanel';
import { EventGuidePanel } from '@/app/components/EventGuidePanel';
import {
  EventIdeasBoard,
  EventIdeasSignInPrompt,
} from '@/app/components/EventIdeasBoard';
import {
  ManagementAlert,
  ManagementLinkButton,
  ManagementPage,
} from '@/app/components/ManagementSurface';
import {
  PublicEventStatusBadge,
  ViewerRegistrationStatusBadge,
} from '@/app/components/PublicEventCard';
import { listVisibleEventMaterials } from '@/lib/eventMaterials';
import {
  CHECK_IN_ORGANIZERS_ONLY_NOTICE,
  checkInQrImageUrl,
  getViewerCheckInTicket,
} from '@/lib/eventCheckIn';
import { listPublicEventProjects } from '@/lib/publicEventProjects';
import { getEventIdeasViewer, listEventIdeas } from '@/lib/eventIdeas';
import { guideEmbedUrl } from '@/lib/eventGuide';
import { isEventPitchEnabled } from '@/lib/judging';
import { findViewerJudgedEvent } from '@/lib/judgingAccess';
import { JUDGE_TOKEN_PARAM } from '@/types/judging';
import { getPublicEventBySlug } from '@/lib/publicEvents';
import { getPublicEventSocialMetadata } from '@/lib/eventSocialMetadata';
import { DEFAULT_SOCIAL_IMAGE_URL, publicUrl } from '@/lib/siteUrl';

const DEFAULT_SOCIAL_IMAGE = {
  url: DEFAULT_SOCIAL_IMAGE_URL,
  width: 1200,
  height: 630,
  type: 'image/png',
  alt: 'Sundai Club Logo',
};

type EventPageProps = {
  params: Promise<{ chapterSlug: string; eventSlug: string }>;
  searchParams?: Promise<{
    tab?: string | string[];
    notice?: string | string[];
    judge?: string | string[];
  }>;
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

type EventTab =
  | 'info'
  | 'guide'
  | 'ideas'
  | 'ticket'
  | 'projects'
  | 'pitch'
  | 'judging';

const eventTabs: Array<{ id: EventTab; label: string }> = [
  { id: 'info', label: 'Info' },
  { id: 'guide', label: 'Guide' },
  { id: 'ideas', label: 'Ideas' },
  { id: 'ticket', label: 'Ticket' },
  { id: 'projects', label: 'Projects' },
  { id: 'pitch', label: 'Pitch' },
  { id: 'judging', label: 'Judging' },
];

export async function generateMetadata(
  props: EventPageProps
): Promise<Metadata> {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const judgeToken = firstParam(searchParams?.judge);
  // Keep a judge's magic-link token out of Referer headers sent to other sites.
  const judgeLinkMetadata: Metadata = judgeToken
    ? { referrer: 'no-referrer' }
    : {};
  const event = await getPublicEventSocialMetadata({
    chapterSlug: params.chapterSlug,
    eventSlug: params.eventSlug,
  });

  if (!event) {
    const judgedEvent = await findViewerJudgedEvent(
      params.chapterSlug,
      params.eventSlug,
      judgeToken
    );
    return judgedEvent
      ? {
          ...judgeLinkMetadata,
          title: `Judging: ${judgedEvent.title} | Sundai Club`,
          robots: { index: false, follow: false },
        }
      : { title: 'Event Not Found | Sundai Club' };
  }

  const title = `${event.title} | Sundai Club`;
  const description =
    event.description || `Join ${event.chapterName} for ${event.title}.`;
  const image = event.image?.url
    ? { url: event.image.url, alt: event.image.alt || event.title }
    : DEFAULT_SOCIAL_IMAGE;
  const pageUrl = publicUrl(
    `/events/${encodeURIComponent(params.chapterSlug)}/${encodeURIComponent(params.eventSlug)}`
  );

  return {
    ...judgeLinkMetadata,
    title,
    description,
    alternates: { canonical: pageUrl },
    openGraph: {
      type: 'website',
      url: pageUrl,
      siteName: 'Sundai Club',
      title,
      description,
      images: [image],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image.url],
    },
  };
}

type PublicMaterial = {
  id: string;
  kind: 'LINK' | 'FILE';
  visibility: 'PUBLIC' | 'APPROVED_ATTENDEES' | 'ORGANIZERS_ONLY';
  title: string;
  description?: string | null;
  externalUrl?: string | null;
  isAvailable: boolean;
  availableFrom?: string | Date | null;
  availableUntil?: string | Date | null;
};

function currentlyAvailable(material: PublicMaterial, now: Date) {
  if (!material.isAvailable) return false;
  const from = material.availableFrom ? new Date(material.availableFrom) : null;
  const until = material.availableUntil
    ? new Date(material.availableUntil)
    : null;
  if (from && Number.isNaN(from.getTime())) return false;
  if (until && Number.isNaN(until.getTime())) return false;
  if (from && until && until <= from) return false;
  if (from && now < from) return false;
  if (until && now >= until) return false;
  return true;
}

function publicMaterials(
  materials: PublicMaterial[],
  approved: boolean,
  now = new Date()
) {
  return materials.filter(material => {
    if (!currentlyAvailable(material, now)) return false;
    if (material.kind === 'FILE' && !approved) return false;
    if (material.visibility === 'PUBLIC') return true;
    return material.visibility === 'APPROVED_ATTENDEES' && approved;
  });
}

function approvedAddress(event: {
  approvedDetailsVisible: boolean;
  approvedDetailsJson?: Record<string, unknown> | null;
}) {
  if (!event.approvedDetailsVisible || !event.approvedDetailsJson) return null;

  const address = Object.entries(event.approvedDetailsJson).find(
    ([key, value]) =>
      key.replace(/[^a-z0-9]/gi, '').toLowerCase() === 'address' &&
      typeof value === 'string' &&
      value.trim()
  )?.[1];

  return typeof address === 'string' ? address.trim() : null;
}

export default async function PublicEventDetailPage(props: EventPageProps) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const { userId } = await auth();
  const judgeToken = firstParam(searchParams?.judge) ?? null;
  const event = await getPublicEventBySlug({
    chapterSlug: params.chapterSlug,
    eventSlug: params.eventSlug,
    viewer: userId ? { clerkId: userId } : null,
    includeApprovedCalendarDetails: true,
  });

  if (!event) {
    const judgedEvent = await findViewerJudgedEvent(
      params.chapterSlug,
      params.eventSlug,
      judgeToken
    );
    if (!judgedEvent) notFound();
    return (
      <ManagementPage maxWidth="max-w-6xl">
        <header className="mb-5">
          <p className="text-sm font-semibold opacity-70">
            {judgedEvent.chapter.name}
          </p>
          <h1 className="text-2xl font-bold sm:text-3xl">
            {judgedEvent.title}
          </h1>
        </header>
        <EventJudgingPanel eventId={judgedEvent.id} judgeToken={judgeToken} />
      </ManagementPage>
    );
  }

  const [ticket, judgedEvent] = await Promise.all([
    getViewerCheckInTicket({ eventId: event.id, clerkId: userId }),
    findViewerJudgedEvent(event.chapterSlug, event.slug, judgeToken),
  ]);
  const submissionsCloseAt = event.judgingSubmissionsCloseAt ?? event.endTime;
  const showProjects =
    !event.projectsHidden &&
    (!event.judgingEnabled ||
      Boolean(
        submissionsCloseAt &&
          new Date(submissionsCloseAt).getTime() < Date.now()
      ));
  const visibleTabs = eventTabs.filter(
    tab =>
      (tab.id !== 'guide' || event.hasGuide) &&
      (tab.id !== 'ticket' || ticket) &&
      (tab.id !== 'judging' || judgedEvent) &&
      (tab.id !== 'pitch' || isEventPitchEnabled(event)) &&
      (tab.id !== 'projects' || showProjects)
  );
  const requestedTab = Array.isArray(searchParams?.tab)
    ? searchParams?.tab[0]
    : searchParams?.tab;
  const activeTab: EventTab = visibleTabs.some(tab => tab.id === requestedTab)
    ? (requestedTab as EventTab)
    : 'info';
  const notice = Array.isArray(searchParams?.notice)
    ? searchParams?.notice[0]
    : searchParams?.notice;
  const eventPath = `/events/${encodeURIComponent(event.chapterSlug)}/${encodeURIComponent(event.slug)}`;

  const ideasViewer =
    activeTab === 'ideas' ? await getEventIdeasViewer(event.id) : null;
  const [visibleMaterials, eventProjects, eventIdeas] = await Promise.all([
    listVisibleEventMaterials({
      eventId: event.id,
      viewer: {
        registrationStatus: event.viewerRegistrationStatus ?? null,
      },
    }) as Promise<PublicMaterial[]>,
    showProjects
      ? listPublicEventProjects({ eventId: event.id, clerkId: userId })
      : Promise.resolve([]),
    ideasViewer ? listEventIdeas(event.id, ideasViewer) : Promise.resolve([]),
  ]);
  const materials = publicMaterials(
    visibleMaterials.map(material => ({
      id: material.id,
      kind: material.kind,
      visibility: material.visibility,
      title: material.title,
      description: material.description,
      externalUrl: material.externalUrl,
      isAvailable: material.isAvailable,
      availableFrom: material.availableFrom,
      availableUntil: material.availableUntil,
    })),
    event.viewerRegistrationStatus === 'APPROVED'
  );
  const materialLinks = materials.flatMap<PublicEventMaterialLink>(material => {
    const href =
      material.kind === 'FILE'
        ? `/api/events/${event.id}/materials/${material.id}/content`
        : material.externalUrl;
    if (!href || (!href.startsWith('https://') && material.kind === 'LINK')) {
      return [];
    }
    return [
      {
        id: material.id,
        title: material.title,
        description: material.description,
        href,
        kind: material.kind,
      },
    ];
  });
  const privateAddress = approvedAddress(event);
  const heroEvent = privateAddress
    ? {
        ...event,
        publicLocation: privateAddress,
        addToCalendar: {
          ...event.addToCalendar,
          location: privateAddress,
        },
      }
    : event;

  return (
    <ManagementPage maxWidth="max-w-6xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <ManagementLinkButton
          href={`/chapters/${event.chapterSlug}`}
          variant="ghost"
        >
          <span aria-hidden="true">&larr;</span>
          Back to {event.chapterName}
        </ManagementLinkButton>
        {event.viewerCanManageEvent && (
          <ManagementLinkButton
            href={`/organizer/events/${event.id}`}
            variant="primary"
          >
            Manage
          </ManagementLinkButton>
        )}
      </div>

      {notice === CHECK_IN_ORGANIZERS_ONLY_NOTICE && (
        <div className="mb-4">
          <ManagementAlert tone="warning">
            <span role="status">
              Only event organizers can check attendees in.
            </span>
          </ManagementAlert>
        </div>
      )}

      <nav aria-label="Event sections" className="mb-5 overflow-x-auto">
        <ul className="flex min-w-max gap-1 border-b" role="list">
          {visibleTabs.map(tab => {
            const query = new URLSearchParams(
              tab.id === 'info' ? {} : { tab: tab.id }
            );
            // A judge who arrived by magic link keeps access while switching tabs.
            if (judgedEvent && judgeToken) {
              query.set(JUDGE_TOKEN_PARAM, judgeToken);
            }
            const queryString = query.toString();
            const href = queryString
              ? `${eventPath}?${queryString}`
              : eventPath;
            const isCurrent = activeTab === tab.id;
            return (
              <li key={tab.id}>
                <Link
                  aria-current={isCurrent ? 'page' : undefined}
                  className={`block border-b-2 px-4 py-3 text-sm font-semibold outline-none focus-visible:ring-2 ${
                    isCurrent
                      ? 'border-current'
                      : 'border-transparent hover:border-current'
                  }`}
                  href={href}
                >
                  {tab.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {activeTab === 'info' && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="grid min-w-0 gap-5">
            <PublicEventHero
              event={heroEvent}
              mapsAddress={privateAddress}
              chapterActions={
                <>
                  <PublicEventStatusBadge status={event.publicStatus} />
                  {event.viewerRegistrationStatus && (
                    <ViewerRegistrationStatusBadge
                      status={event.viewerRegistrationStatus}
                    />
                  )}
                </>
              }
              actions={
                <>
                  <EventRegistrationAction
                    event={event}
                    viewerProfile={event.viewerProfile}
                  />
                  <AddToCalendarAction payload={heroEvent.addToCalendar} />
                </>
              }
            />
            <EventMaterialsSection materials={materialLinks} />
          </div>
          <EventNarrativeColumn event={event} />
        </div>
      )}

      {activeTab === 'guide' && (
        <EventGuidePanel
          embedUrl={event.guideUrl ? guideEmbedUrl(event.guideUrl) : null}
          eventTitle={event.title}
          guideUrl={event.guideUrl}
          signedIn={Boolean(userId)}
        />
      )}

      {activeTab === 'ideas' &&
        (ideasViewer ? (
          <EventIdeasBoard
            eventId={event.id}
            initialIdeas={eventIdeas}
            viewerName={ideasViewer.name}
          />
        ) : (
          <EventIdeasSignInPrompt />
        ))}

      {activeTab === 'ticket' && ticket && (
        <div className="mx-auto max-w-md">
          <EventCheckInTicket
            attendeeName={ticket.attendeeName}
            checkedInAt={ticket.checkedInAt?.toISOString() ?? null}
            eventTitle={event.title}
            qrImageUrl={checkInQrImageUrl(ticket.token, '')}
            timezone={event.timezone}
          />
        </div>
      )}

      {activeTab === 'projects' && (
        <div className="grid min-w-0 gap-5">
          <EventPitchSection
            event={event}
            returnTo={`${eventPath}?tab=projects`}
          />
          <EventProjectGrid projects={eventProjects} />
        </div>
      )}

      {activeTab === 'pitch' && <PitchEventPage eventId={event.id} />}

      {activeTab === 'judging' && (
        <EventJudgingPanel eventId={event.id} judgeToken={judgeToken} />
      )}
    </ManagementPage>
  );
}
