import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type {
  PublicEventDetail,
  PublicViewerRegistrationState,
  RegistrationStatus,
  TemplateFieldDefinition,
} from '../../src/types/event-management';
import { publicCalendarPayloadFixture } from '../utils/event-rsvp-fixtures';
import { getPublicEventBySlug } from '@/lib/publicEvents';
import { listVisibleEventMaterials } from '@/lib/eventMaterials';
import { listPublicEventProjects } from '@/lib/publicEventProjects';
import { getPublicEventSocialMetadata } from '@/lib/eventSocialMetadata';
import { getViewerCheckInTicket } from '@/lib/eventCheckIn';
import { findViewerJudgedEvent } from '@/lib/judgingAccess';
import { getEventIdeasViewer, listEventIdeas } from '@/lib/eventIdeas';
import { DEFAULT_SOCIAL_IMAGE_URL, publicUrl } from '@/lib/siteUrl';
import { mockProject } from '../utils/test-utils';

const mockUseTheme = jest.fn();
const mockUseUserContext = jest.fn();
const mockUseParams = jest.fn();
const mockUseUser = jest.fn();
const mockUseAuth = jest.fn();
const mockServerAuth = jest.fn();
const mockCurrentUser = jest.fn();
const mockNotFound = jest.fn();
const mockRouterRefresh = jest.fn();

jest.mock('../../src/app/contexts/ThemeContext', () => ({
  useTheme: () => mockUseTheme(),
}));

jest.mock('../../src/app/contexts/UserContext', () => ({
  useUserContext: () => mockUseUserContext(),
}));

jest.mock('next/navigation', () => ({
  useParams: () => mockUseParams(),
  usePathname: () => '/events/boston/ai-build-night',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    prefetch: jest.fn(),
    back: jest.fn(),
    forward: jest.fn(),
    refresh: mockRouterRefresh,
  }),
  notFound: () => mockNotFound(),
}));

jest.mock('@clerk/nextjs', () => ({
  useUser: () => mockUseUser(),
  useAuth: () => mockUseAuth(),
  useClerk: () => ({ openSignIn: jest.fn() }),
  UserButton: () => <div>User Button</div>,
}));

jest.mock('@clerk/nextjs/server', () => ({
  auth: () => mockServerAuth(),
  currentUser: () => mockCurrentUser(),
}));

jest.mock('@/lib/publicEvents', () => ({
  getPublicEventBySlug: jest.fn(),
}));

jest.mock('@/lib/eventSocialMetadata', () => ({
  getPublicEventSocialMetadata: jest.fn(),
}));

jest.mock('@/lib/eventMaterials', () => ({
  listVisibleEventMaterials: jest.fn(),
}));

jest.mock('@/lib/publicEventProjects', () => ({
  listPublicEventProjects: jest.fn(),
}));

jest.mock('@/lib/eventCheckIn', () => ({
  CHECK_IN_ORGANIZERS_ONLY_NOTICE: 'check-in-organizers-only',
  checkInQrImageUrl: (token: string) => `/api/qr/check-in/${token}`,
  getViewerCheckInTicket: jest.fn(),
}));

jest.mock('@/lib/judgingAccess', () => ({
  findViewerJudgedEvent: jest.fn(),
}));

jest.mock('@/lib/eventIdeas', () => ({
  getEventIdeasViewer: jest.fn(),
  listEventIdeas: jest.fn(),
}));

jest.mock('@/app/components/EventIdeasBoard', () => ({
  EventIdeasBoard: ({
    eventId,
    initialIdeas,
    viewerName,
  }: {
    eventId: string;
    initialIdeas: Array<{ id: string; idea: string }>;
    viewerName: string | null;
  }) => (
    <div data-testid="event-ideas-board">
      Ideas board {eventId} viewer {viewerName}{' '}
      {initialIdeas.map(idea => idea.idea).join(', ')}
    </div>
  ),
  EventIdeasSignInPrompt: () => (
    <div data-testid="event-ideas-sign-in">Sign in to see ideas</div>
  ),
}));

jest.mock('@/app/components/EventJudgingPanel', () => ({
  __esModule: true,
  default: ({
    eventId,
    judgeToken,
  }: {
    eventId: string;
    judgeToken: string | null;
  }) => (
    <div data-testid="event-judging-panel">
      Judging panel {eventId} token {judgeToken ?? 'none'}
    </div>
  ),
}));

jest.mock('@/app/components/PitchEventPage', () => ({
  __esModule: true,
  default: ({ eventId }: { eventId: string }) => (
    <div data-testid="event-pitch-controller">Pitch controller {eventId}</div>
  ),
}));

type PageComponent = React.ComponentType<{
  params?: { chapterSlug: string; eventSlug: string };
  searchParams?: { tab?: string };
}>;

const mockGetPublicEventBySlug = getPublicEventBySlug as jest.Mock;
const mockGetPublicEventSocialMetadata =
  getPublicEventSocialMetadata as jest.Mock;
const mockListVisibleEventMaterials = listVisibleEventMaterials as jest.Mock;
const mockListPublicEventProjects = listPublicEventProjects as jest.Mock;
const mockGetViewerCheckInTicket = getViewerCheckInTicket as jest.Mock;
const mockFindViewerJudgedEvent = findViewerJudgedEvent as jest.Mock;
const mockListEventIdeas = listEventIdeas as jest.Mock;
const mockGetEventIdeasViewer = getEventIdeasViewer as jest.Mock;
const routeParams = { chapterSlug: 'boston', eventSlug: 'ai-build-night' };
const eventFixture = publicCalendarPayloadFixture.event;
const approvedOnlyDetails = {
  address: '42 Private Lane',
  arrivalInstructions: 'Use the loading dock entrance.',
  calendarDescription:
    'Approved attendees should enter through the side door and check in with the host.',
  doorCode: 'retired access value',
  toolkitUrl: 'https://example.com/retired-resource',
};

const publicMaterial = {
  id: 'material-public-guide',
  eventId: eventFixture.id,
  kind: 'LINK',
  visibility: 'PUBLIC',
  title: 'Public build night guide',
  description: 'What to bring and how the event works.',
  externalUrl: 'https://example.com/public-guide',
  originalFilename: null,
  mimeType: null,
  size: null,
  position: 10,
  isAvailable: true,
  availableFrom: null,
  availableUntil: null,
  createdById: 'hacker-organizer',
  createdAt: '2026-07-01T12:00:00.000Z',
  updatedAt: '2026-07-01T12:00:00.000Z',
};

const approvedMaterial = {
  ...publicMaterial,
  id: 'material-approved-brief',
  kind: 'FILE',
  visibility: 'APPROVED_ATTENDEES',
  title: 'Approved attendee brief',
  description: 'Arrival and workshop preparation.',
  externalUrl: null,
  originalFilename: 'attendee-brief.pdf',
  mimeType: 'application/pdf',
  size: 481_230,
  position: 20,
  contentUrl: `/api/events/${eventFixture.id}/materials/material-approved-brief/content`,
};

const organizerMaterialWithPrivateMetadata = {
  ...approvedMaterial,
  id: 'material-organizer-runbook',
  visibility: 'ORGANIZERS_ONLY',
  title: 'Organizer incident runbook',
  description: 'Private escalation instructions.',
  originalFilename: 'incident-runbook.pdf',
  objectKey: 'events/private/opaque-object-key',
  bucket: 'private-event-materials',
  uploadToken: 'private-upload-token',
  contentUrl: `/api/events/${eventFixture.id}/materials/material-organizer-runbook/content`,
};

const signedOutUser = null;

const signedInUser = {
  id: 'hacker-current',
  clerkId: 'clerk-current',
  name: 'Current Hacker',
  email: 'current@example.com',
  role: 'HACKER',
  roles: ['HACKER'],
  chapterMemberships: [],
};

function applicationField(
  id: string,
  overrides: Partial<TemplateFieldDefinition> = {}
): TemplateFieldDefinition {
  return {
    id,
    label: id,
    type: 'TEXT',
    required: false,
    ...overrides,
  };
}

const applicationQuestionSet = {
  siteFields: [
    applicationField('name', {
      label: 'Full name',
      required: true,
      siteRequired: true,
    }),
    applicationField('email', {
      label: 'Email',
      type: 'EMAIL',
      required: true,
      siteRequired: true,
    }),
    applicationField('phoneNumber', {
      label: 'Phone number',
      type: 'PHONE',
      required: true,
      siteRequired: true,
      helpText:
        'Enter a mobile number in international format, including country code.',
    }),
  ],
  chapterFields: [
    applicationField('chapterGoals', {
      label: 'Chapter goals',
      type: 'TEXTAREA',
      required: false,
    }),
  ],
  eventFields: [
    applicationField('project', {
      label: 'Project idea',
      type: 'TEXTAREA',
      required: true,
      placeholder: 'What do you want to build?',
    }),
  ],
  composedFields: [
    applicationField('name', {
      label: 'Full name',
      required: true,
      siteRequired: true,
      order: 0,
    }),
    applicationField('email', {
      label: 'Email',
      type: 'EMAIL',
      required: true,
      siteRequired: true,
      order: 1,
    }),
    applicationField('phoneNumber', {
      label: 'Phone number',
      type: 'PHONE',
      required: true,
      siteRequired: true,
      helpText:
        'Enter a mobile number in international format, including country code.',
      order: 2,
    }),
    applicationField('chapterGoals', {
      label: 'Chapter goals',
      type: 'TEXTAREA',
      required: false,
      order: 2,
    }),
    applicationField('project', {
      label: 'Project idea',
      type: 'TEXTAREA',
      required: true,
      placeholder: 'What do you want to build?',
      order: 3,
    }),
  ],
  eventId: eventFixture.id,
};

function registrationState(
  status: RegistrationStatus,
  overrides: Partial<PublicViewerRegistrationState> = {}
): PublicViewerRegistrationState {
  const canCancel =
    status === 'PENDING' || status === 'APPROVED' || status === 'WAITLISTED';

  return {
    id: `registration-${status.toLowerCase()}`,
    status,
    submittedAt: '2026-06-18T15:00:00.000Z',
    cancelledAt: status === 'CANCELLED' ? '2026-06-19T15:00:00.000Z' : null,
    publicSafeMessage: null,
    canEditAnswers: status === 'PENDING',
    canCancel,
    answersJson: {
      name: signedInUser.name,
      email: signedInUser.email,
      chapterGoals: 'Meet other Boston builders.',
      project: 'Scheduler prototype',
    },
    ...overrides,
  };
}

function buildEventDetail(
  overrides: Partial<PublicEventDetail> = {}
): PublicEventDetail {
  return {
    id: eventFixture.id,
    slug: eventFixture.slug,
    chapterSlug: eventFixture.chapter.slug,
    chapterName: eventFixture.chapter.name,
    chapter: eventFixture.chapter,
    title: eventFixture.title,
    publicLocation: eventFixture.publicLocation,
    timezone: eventFixture.chapter.timezone,
    startTime: eventFixture.startTime,
    endTime: eventFixture.endTime,
    judgingEnabled: false,
    projectsHidden: false,
    judgingSubmissionsCloseAt: null,
    publicStatus: 'OPEN',
    viewerRegistrationStatus: null,
    description: publicCalendarPayloadFixture.publicDescription,
    publicProgramLabel: 'Builder sprint',
    publicSponsorText: 'Community dinner sponsored by Sundai partners.',
    publicExpertText:
      'Expert mentors will be available for AI product feedback.',
    approvedDetailsJson: null,
    approvedDetailsVisible: false,
    hasGuide: false,
    guideUrl: null,
    applicationControls: {
      applicationMode: 'REQUIRES_APPROVAL',
      applicationsOpen: true,
      capacity: 40,
      approvedCount: 12,
      autoPromoteWaitlist: false,
      publicStatus: 'OPEN',
      canSubmit: false,
      canEditAnswers: false,
      canCancelRegistration: false,
      signInRequired: true,
      publicMessage: 'Sign in to apply for this event.',
    },
    applicationQuestionSet: {
      siteFields: [],
      chapterFields: [],
      eventFields: [],
      composedFields: [],
      eventId: eventFixture.id,
    },
    viewerRegistration: null,
    addToCalendar: publicCalendarPayloadFixture.publicPayload,
    ...overrides,
  };
}

function buildApplicationEvent(
  overrides: Partial<PublicEventDetail> = {}
): PublicEventDetail {
  return buildEventDetail({
    viewerProfile: {
      name: null,
      email: signedInUser.email,
      phoneNumber: '+15551234567',
      username: 'currenthacker',
    },
    applicationQuestionSet,
    applicationControls: {
      ...buildEventDetail().applicationControls,
      canSubmit: true,
      signInRequired: false,
      publicMessage: null,
    },
    ...overrides,
  });
}

function jsonResponse(data: unknown, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn().mockResolvedValue(data),
    text: jest
      .fn()
      .mockResolvedValue(
        typeof data === 'string' ? data : JSON.stringify(data)
      ),
  });
}

function requestUrl(input: RequestInfo | URL) {
  if (typeof input === 'string') return input;
  if ('url' in input) return input.url;
  return input.toString();
}

function loadPage(route: string, modulePath: string): PageComponent {
  try {
    const mod = require(modulePath);
    if (!mod.default) {
      throw new Error('module did not export a default React component');
    }

    return mod.default;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Expected ${route} page module at ${modulePath}: ${message}`
    );
  }
}

function mockSignedOut() {
  mockUseUserContext.mockReturnValue({
    isAdmin: false,
    loading: false,
    userInfo: signedOutUser,
  });
  mockUseUser.mockReturnValue({
    isLoaded: true,
    isSignedIn: false,
    user: null,
  });
  mockUseAuth.mockReturnValue({
    isLoaded: true,
    isSignedIn: false,
    userId: null,
  });
  mockServerAuth.mockReturnValue({ userId: null });
  mockCurrentUser.mockResolvedValue(null);
}

function mockSignedIn() {
  mockUseUserContext.mockReturnValue({
    isAdmin: false,
    loading: false,
    userInfo: signedInUser,
  });
  mockUseUser.mockReturnValue({
    isLoaded: true,
    isSignedIn: true,
    user: {
      id: signedInUser.clerkId,
      fullName: signedInUser.name,
      emailAddresses: [{ emailAddress: signedInUser.email }],
    },
  });
  mockUseAuth.mockReturnValue({
    isLoaded: true,
    isSignedIn: true,
    userId: signedInUser.clerkId,
  });
  mockServerAuth.mockReturnValue({ userId: signedInUser.clerkId });
  mockCurrentUser.mockResolvedValue({
    id: signedInUser.clerkId,
    fullName: signedInUser.name,
    username: 'currenthacker',
    primaryEmailAddress: { emailAddress: signedInUser.email },
  });
}

let mockPitchProjectOptions: unknown[] = [];

function mockEventFetches(event: PublicEventDetail | null) {
  global.fetch = jest.fn((input: RequestInfo | URL) => {
    const url = requestUrl(input);

    if (url.includes('/pitch/project-options')) {
      return jsonResponse({ projects: mockPitchProjectOptions });
    }

    if (url.includes('/api/events')) {
      if (!event) return jsonResponse({ message: 'Not Found' }, 404);
      return jsonResponse({ ...event, event, item: event, data: event });
    }

    return jsonResponse({});
  }) as jest.Mock;
}

async function renderDetailPage(
  event: PublicEventDetail | null,
  tab?: 'guide' | 'ideas' | 'projects' | 'pitch' | 'ticket' | 'judging',
  extraSearchParams: { notice?: string; judge?: string } = {}
) {
  mockGetPublicEventBySlug.mockResolvedValue(event);
  mockListVisibleEventMaterials.mockResolvedValue(
    (event as (PublicEventDetail & { materials?: unknown[] }) | null)
      ?.materials ?? []
  );
  mockEventFetches(event);
  mockUseParams.mockReturnValue(routeParams);

  const EventDetailPage = loadPage(
    '/events/[chapterSlug]/[eventSlug]',
    '../../src/app/events/[chapterSlug]/[eventSlug]/page'
  );

  if (EventDetailPage.constructor.name === 'AsyncFunction') {
    const element = await (
      EventDetailPage as unknown as (props: {
        params: typeof routeParams;
        searchParams?: { tab?: string; notice?: string };
      }) => Promise<React.ReactElement>
    )({
      params: routeParams,
      searchParams: { ...(tab && { tab }), ...extraSearchParams },
    });
    render(element);
    return;
  }

  render(<EventDetailPage params={routeParams} />);
}

async function expectSomeText(...patterns: RegExp[]) {
  await waitFor(() => {
    expect(
      patterns.some(pattern => screen.queryAllByText(pattern).length > 0)
    ).toBe(true);
  });
}

async function findCalendarAction() {
  const link = screen.queryByRole('link', { name: /add.*calendar/i });
  if (link) return link;

  return screen.findByRole('button', { name: /add.*calendar/i });
}

async function openRegistrationForm() {
  const registerButton = await screen.findByRole('button', {
    name: /^register$/i,
  });
  fireEvent.click(registerButton);
}

describe('/events/[chapterSlug]/[eventSlug] public detail page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseTheme.mockReturnValue({ isDarkMode: false });
    mockListPublicEventProjects.mockResolvedValue([]);
    mockGetViewerCheckInTicket.mockResolvedValue(null);
    mockFindViewerJudgedEvent.mockResolvedValue(null);
    mockListEventIdeas.mockResolvedValue([]);
    mockGetEventIdeasViewer.mockResolvedValue(null);
    mockSignedOut();
  });

  it('hides the judging tab from viewers who are not judges', async () => {
    await renderDetailPage(buildEventDetail(), 'judging');

    expect(
      screen.queryByRole('link', { name: /^judging$/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('event-judging-panel')).not.toBeInTheDocument();
  });

  it('ignores an invalid judge token in the URL', async () => {
    await renderDetailPage(buildEventDetail(), 'judging', { judge: 'forged' });

    expect(mockFindViewerJudgedEvent).toHaveBeenCalledWith(
      'boston',
      'ai-build-night',
      'forged'
    );
    expect(
      screen.queryByRole('link', { name: /^judging$/i })
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Info' })).toHaveAttribute(
      'href',
      '/events/boston/ai-build-night'
    );
  });

  it('opens the judging panel for judges arriving from their invite link', async () => {
    mockFindViewerJudgedEvent.mockResolvedValue({
      id: eventFixture.id,
      title: eventFixture.title,
      chapter: { name: 'Boston' },
    });

    await renderDetailPage(buildEventDetail(), 'judging', { judge: 'secret' });

    expect(mockFindViewerJudgedEvent).toHaveBeenCalledWith(
      'boston',
      'ai-build-night',
      'secret'
    );
    expect(screen.getByRole('link', { name: /^judging$/i })).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(screen.getByTestId('event-judging-panel')).toHaveTextContent(
      `Judging panel ${eventFixture.id} token secret`
    );
    // Switching tabs keeps the magic-link token so the judge can come back.
    expect(screen.getByRole('link', { name: 'Info' })).toHaveAttribute(
      'href',
      '/events/boston/ai-build-night?judge=secret'
    );
    expect(screen.getByRole('link', { name: /^judging$/i })).toHaveAttribute(
      'href',
      '/events/boston/ai-build-night?tab=judging&judge=secret'
    );
  });

  it('shows the judging tab to invited accounts without a link token', async () => {
    mockSignedIn();
    mockFindViewerJudgedEvent.mockResolvedValue({
      id: eventFixture.id,
      title: eventFixture.title,
      chapter: { name: 'Boston' },
    });

    await renderDetailPage(buildEventDetail(), 'judging');

    expect(screen.getByRole('link', { name: /^judging$/i })).toHaveAttribute(
      'href',
      '/events/boston/ai-build-night?tab=judging'
    );
    expect(screen.getByTestId('event-judging-panel')).toHaveTextContent(
      'token none'
    );
  });

  it('shows judges only the judging panel for events they cannot otherwise view', async () => {
    mockFindViewerJudgedEvent.mockResolvedValue({
      id: 'private-event',
      title: 'Private Demo Day',
      chapter: { name: 'Boston' },
    });

    await renderDetailPage(null, undefined, { judge: 'secret' });

    expect(mockNotFound).not.toHaveBeenCalled();
    expect(
      screen.getByRole('heading', { name: 'Private Demo Day' })
    ).toBeInTheDocument();
    expect(screen.getByTestId('event-judging-panel')).toHaveTextContent(
      'Judging panel private-event token secret'
    );
    expect(
      screen.queryByRole('link', { name: 'Info' })
    ).not.toBeInTheDocument();
  });

  it('hides the ticket tab when the viewer has no check-in ticket', async () => {
    await renderDetailPage(buildEventDetail(), 'ticket');

    expect(
      screen.queryByRole('link', { name: /^ticket$/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByAltText(/check-in qr code/i)).not.toBeInTheDocument();
  });

  it('shows approved attendees their check-in QR code on the ticket tab', async () => {
    mockSignedIn();
    mockGetViewerCheckInTicket.mockResolvedValue({
      token: 'ticket-token',
      attendeeName: 'Ada Lovelace',
      checkedInAt: null,
    });

    await renderDetailPage(buildEventDetail(), 'ticket');

    const tabs = screen
      .getAllByRole('link')
      .map(link => link.textContent)
      .filter(label =>
        ['Info', 'Ideas', 'Ticket', 'Projects', 'Pitch'].includes(label!)
      );
    expect(tabs).toEqual(['Info', 'Ideas', 'Ticket', 'Projects', 'Pitch']);
    expect(screen.getByRole('link', { name: /^ticket$/i })).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(
      screen.getByAltText('Check-in QR code for Ada Lovelace')
    ).toHaveAttribute('src', '/api/qr/check-in/ticket-token');
  });

  it('tells non-organizers who scan a QR code that only organizers can check in', async () => {
    await renderDetailPage(buildEventDetail(), undefined, {
      notice: 'check-in-organizers-only',
    });

    expect(
      screen.getByText('Only event organizers can check attendees in.')
    ).toBeInTheDocument();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('uses the event image in link preview metadata', async () => {
    const event = buildEventDetail({
      image: {
        id: 'event-image',
        url: 'https://cdn.example.com/ai-build-night.webp',
        alt: 'AI Build Night artwork',
      },
    });
    mockGetPublicEventSocialMetadata.mockResolvedValue(event);
    const {
      generateMetadata,
    } = require('../../src/app/events/[chapterSlug]/[eventSlug]/page');

    const metadata = await generateMetadata({ params: routeParams });

    expect(mockGetPublicEventSocialMetadata).toHaveBeenCalledWith({
      ...routeParams,
    });
    expect(metadata.openGraph?.url).toBe(
      publicUrl('/events/boston/ai-build-night')
    );
    expect(metadata.alternates?.canonical).toBe(
      publicUrl('/events/boston/ai-build-night')
    );
    expect(metadata.openGraph?.images).toEqual([
      {
        url: event.image?.url,
        alt: event.image?.alt,
      },
    ]);
    expect(metadata.twitter?.images).toEqual([event.image?.url]);
  });

  it('uses the black-background Sundai image for event link previews without artwork', async () => {
    mockGetPublicEventSocialMetadata.mockResolvedValue(buildEventDetail());
    const {
      generateMetadata,
    } = require('../../src/app/events/[chapterSlug]/[eventSlug]/page');

    const metadata = await generateMetadata({ params: routeParams });

    expect(metadata.openGraph?.images).toEqual([
      {
        url: DEFAULT_SOCIAL_IMAGE_URL,
        width: 1200,
        height: 630,
        type: 'image/png',
        alt: 'Sundai Club Logo',
      },
    ]);
    expect(metadata.twitter?.images).toEqual([DEFAULT_SOCIAL_IMAGE_URL]);
  });

  it('titles unlisted events for judges without indexing them', async () => {
    mockGetPublicEventSocialMetadata.mockResolvedValue(null);
    mockFindViewerJudgedEvent.mockResolvedValue({
      id: 'private-event',
      title: 'Private Demo Day',
      chapter: { name: 'Boston' },
    });
    const {
      generateMetadata,
    } = require('../../src/app/events/[chapterSlug]/[eventSlug]/page');

    await expect(
      generateMetadata({
        params: routeParams,
        searchParams: { judge: 'secret' },
      })
    ).resolves.toEqual({
      referrer: 'no-referrer',
      title: 'Judging: Private Demo Day | Sundai Club',
      robots: { index: false, follow: false },
    });
    expect(mockFindViewerJudgedEvent).toHaveBeenCalledWith(
      'boston',
      'ai-build-night',
      'secret'
    );
  });

  it('renders published public event fields for anonymous visitors', async () => {
    await renderDetailPage(buildEventDetail());

    await expectSomeText(/ai build night/i);
    await expectSomeText(/sundai boston/i);
    await expectSomeText(/bring a laptop and a project idea/i);
    await expectSomeText(/boston, ma/i);
    await expectSomeText(/july 10, 2026/i);
    await expectSomeText(/6:00\s*pm\s*–\s*9:00\s*pm/i);
    expect(
      screen.getByRole('button', { name: /^register$/i })
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Sign in to apply for this event.')
    ).not.toBeInTheDocument();

    await openRegistrationForm();

    const registrationDialog = screen.getByRole('dialog', {
      name: /register for this event/i,
    });
    expect(registrationDialog).toBeInTheDocument();
    expect(registrationDialog.firstElementChild).toHaveStyle({
      backgroundColor: '#ffffff',
    });
    expect(
      screen.getByRole('button', { name: /sign in to register/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /back to sundai boston/i })
    ).toHaveAttribute('href', '/chapters/boston');
    expect(
      screen.queryByRole('link', { name: /^manage$/i })
    ).not.toBeInTheDocument();
    expect(screen.getByAltText(/ai build night event/i)).toHaveAttribute(
      'src',
      expect.stringContaining('sundai_logo_light_horizontal.svg')
    );
    expect(
      screen.queryByRole('heading', { name: /what to expect/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/builder sprint/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/community dinner sponsored/i)
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/expert mentors/i)).not.toBeInTheDocument();
  });

  it('shows Info, Ideas, Projects, and Pitch tabs when judging is disabled', async () => {
    await renderDetailPage(buildEventDetail());

    expect(screen.getByRole('link', { name: 'Info' })).toHaveAttribute(
      'href',
      '/events/boston/ai-build-night'
    );
    expect(screen.getByRole('link', { name: 'Ideas' })).toHaveAttribute(
      'href',
      '/events/boston/ai-build-night?tab=ideas'
    );
    expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute(
      'href',
      '/events/boston/ai-build-night?tab=projects'
    );
    expect(screen.getByRole('link', { name: 'Pitch' })).toHaveAttribute(
      'href',
      '/events/boston/ai-build-night?tab=pitch'
    );
  });

  it('shows the Guide tab after Info only when the event has a guide', async () => {
    await renderDetailPage(buildEventDetail(), 'guide');

    expect(
      screen.queryByRole('link', { name: 'Guide' })
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Info' })).toHaveAttribute(
      'aria-current',
      'page'
    );

    cleanup();
    await renderDetailPage(buildEventDetail({ hasGuide: true }));

    const tabs = screen
      .getByRole('navigation', { name: 'Event sections' })
      .querySelectorAll('a');
    expect(Array.from(tabs, tab => tab.textContent).slice(0, 2)).toEqual([
      'Info',
      'Guide',
    ]);
    expect(screen.getByRole('link', { name: 'Guide' })).toHaveAttribute(
      'href',
      '/events/boston/ai-build-night?tab=guide'
    );
  });

  it('asks signed-out visitors to sign in on the Guide tab', async () => {
    await renderDetailPage(buildEventDetail({ hasGuide: true }), 'guide');

    expect(
      screen.getByRole('button', { name: 'Sign in to view the guide' })
    ).toBeVisible();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('tells signed-in viewers who are not approved that the guide is for approved attendees', async () => {
    mockSignedIn();

    await renderDetailPage(
      buildEventDetail({ hasGuide: true, viewerRegistrationStatus: 'PENDING' }),
      'guide'
    );

    expect(screen.getByRole('status')).toHaveTextContent(
      'You are not able to view the material unless you are an approved attendee.'
    );
    expect(
      screen.queryByRole('button', { name: /sign in/i })
    ).not.toBeInTheDocument();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('shows approved attendees the guide slideshow', async () => {
    mockSignedIn();

    await renderDetailPage(
      buildEventDetail({
        hasGuide: true,
        guideUrl: 'https://docs.google.com/presentation/d/fake-guide/edit',
        viewerRegistrationStatus: 'APPROVED',
        approvedDetailsVisible: true,
      }),
      'guide'
    );

    expect(screen.getByTitle(`${eventFixture.title} guide`)).toHaveAttribute(
      'src',
      'https://docs.google.com/presentation/d/fake-guide/embed?start=false&loop=false&delayms=3000'
    );
    expect(
      screen.getByRole('link', { name: 'Open in new tab' })
    ).toHaveAttribute(
      'href',
      'https://docs.google.com/presentation/d/fake-guide/edit'
    );
  });

  it('asks signed-out visitors to sign in on the Ideas tab without loading ideas', async () => {
    await renderDetailPage(buildEventDetail());
    expect(mockGetEventIdeasViewer).not.toHaveBeenCalled();

    await renderDetailPage(buildEventDetail(), 'ideas');

    expect(mockGetEventIdeasViewer).toHaveBeenCalledWith(eventFixture.id);
    expect(mockListEventIdeas).not.toHaveBeenCalled();
    expect(screen.getByTestId('event-ideas-sign-in')).toBeVisible();
    expect(screen.queryByTestId('event-ideas-board')).not.toBeInTheDocument();
  });

  it('passes the signed-in viewer name to the ideas board', async () => {
    mockSignedIn();
    const viewer = {
      hackerId: 'hacker-1',
      name: 'Ada Lovelace',
      canModerate: true,
    };
    mockGetEventIdeasViewer.mockResolvedValue(viewer);

    await renderDetailPage(buildEventDetail(), 'ideas');

    expect(mockListEventIdeas).toHaveBeenCalledWith(eventFixture.id, viewer);
    expect(screen.getByTestId('event-ideas-board')).toHaveTextContent(
      'viewer Ada Lovelace'
    );
    expect(screen.getByRole('link', { name: 'Ideas' })).toHaveAttribute(
      'aria-current',
      'page'
    );
  });

  it('renders the pitch controller in the Pitch tab', async () => {
    await renderDetailPage(buildEventDetail(), 'pitch');

    expect(screen.getByTestId('event-pitch-controller')).toHaveTextContent(
      `Pitch controller ${eventFixture.id}`
    );
    expect(screen.getByRole('link', { name: 'Pitch' })).toHaveAttribute(
      'aria-current',
      'page'
    );
  });

  describe('when judging is enabled', () => {
    const deadline = '2026-10-23T18:00:00.000Z';

    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(new Date(deadline).getTime());
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it.each([
      '2026-10-23T17:59:59.999Z',
      deadline,
      '2026-10-23T18:00:00.001Z',
      null,
    ])(
      'hides Pitch with submission deadline %s and blocks its URL',
      async closesAt => {
        await renderDetailPage(
          buildEventDetail({
            judgingEnabled: true,
            judgingSubmissionsCloseAt: closesAt,
            viewerCanManageEvent: true,
          }),
          'pitch'
        );

        expect(
          screen.queryByRole('link', { name: 'Pitch' })
        ).not.toBeInTheDocument();
        expect(
          screen.queryByTestId('event-pitch-controller')
        ).not.toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Info' })).toHaveAttribute(
          'aria-current',
          'page'
        );
      }
    );

    it.each([
      ['before the deadline', '2026-10-23T18:00:00.001Z', null, false],
      ['at the deadline', deadline, null, false],
      ['after the deadline', '2026-10-23T17:59:59.999Z', null, true],
      [
        'before event end without a deadline',
        null,
        '2026-10-23T18:00:00.001Z',
        false,
      ],
      [
        'after event end without a deadline',
        null,
        '2026-10-23T17:59:59.999Z',
        true,
      ],
      ['without a deadline or event end', null, null, false],
      [
        'with a deadline after event end',
        '2026-10-23T18:00:00.001Z',
        '2026-10-23T17:00:00.000Z',
        false,
      ],
    ] as const)(
      'shows public Projects only after submissions close: %s',
      async (_label, closesAt, endTime, visible) => {
        await renderDetailPage(
          buildEventDetail({
            judgingEnabled: true,
            judgingSubmissionsCloseAt: closesAt,
            endTime,
            projectsHidden: false,
          }),
          'projects'
        );

        if (visible) {
          expect(
            screen.getByRole('link', { name: 'Projects' })
          ).toHaveAttribute('aria-current', 'page');
          expect(
            screen.getByRole('heading', { name: /projects from this event/i })
          ).toBeInTheDocument();
          expect(mockListPublicEventProjects).toHaveBeenCalled();
        } else {
          expect(
            screen.queryByRole('link', { name: 'Projects' })
          ).not.toBeInTheDocument();
          expect(
            screen.queryByRole('heading', { name: /projects from this event/i })
          ).not.toBeInTheDocument();
          expect(screen.getByRole('link', { name: 'Info' })).toHaveAttribute(
            'aria-current',
            'page'
          );
          expect(mockListPublicEventProjects).not.toHaveBeenCalled();
        }
      }
    );
  });

  it.each([
    {
      judgingEnabled: true,
      judgingSubmissionsCloseAt: '2026-01-01T00:00:00.000Z',
    },
    { judgingEnabled: true, judgingSubmissionsCloseAt: null },
    { judgingEnabled: false, judgingSubmissionsCloseAt: null },
  ])('hides private Projects and blocks their tab URL: %j', async settings => {
    await renderDetailPage(
      buildEventDetail({
        ...settings,
        endTime: '2026-01-01T00:00:00.000Z',
        projectsHidden: true,
      }),
      'projects'
    );

    expect(
      screen.queryByRole('link', { name: 'Projects' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: /projects from this event/i })
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Info' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(mockListPublicEventProjects).not.toHaveBeenCalled();
  });

  it('uses project Markdown spacing for the event description', async () => {
    await renderDetailPage(
      buildEventDetail({ description: 'First paragraph\n\nSecond paragraph' })
    );

    const description = screen
      .getByRole('heading', { name: 'About this event' })
      .closest('section')
      ?.querySelector('.prose');

    expect(description).toHaveTextContent('First paragraph Second paragraph');
    expect(description).toHaveClass('prose', 'prose-lg', 'max-w-none');
    expect(description).not.toHaveClass('whitespace-pre-wrap');
  });

  it('shows uploaded event artwork on the public event page', async () => {
    await renderDetailPage(
      buildEventDetail({
        image: {
          id: 'event-image',
          url: 'https://cdn.example.com/ai-build-night.webp',
          alt: 'AI Build Night artwork',
        },
      })
    );

    expect(
      await screen.findByAltText('AI Build Night artwork')
    ).toHaveAttribute('src', 'https://cdn.example.com/ai-build-night.webp');
  });

  it('shows event projects as a pitch-vote-ranked carousel without a lower registration section', async () => {
    mockListPublicEventProjects.mockResolvedValue([
      {
        ...mockProject,
        id: 'project-high',
        title: 'Top project',
        preview: 'Won the most pitch votes.',
        thumbnail: null,
        launchLead: { ...mockProject.launchLead, name: 'Ada Builder' },
        startDate: new Date('2026-07-01T00:00:00.000Z'),
        createdAt: '2026-07-01T00:00:00.000Z',
        updatedAt: '2026-07-01T00:00:00.000Z',
        pitchVoteCount: 8,
      },
      {
        ...mockProject,
        id: 'project-low',
        title: 'Second project',
        preview: 'Another event project.',
        thumbnail: null,
        launchLead: { ...mockProject.launchLead, name: 'Grace Builder' },
        startDate: new Date('2026-07-01T00:00:00.000Z'),
        createdAt: '2026-07-01T00:00:00.000Z',
        updatedAt: '2026-07-01T00:00:00.000Z',
        pitchVoteCount: 3,
      },
    ]);

    await renderDetailPage(buildEventDetail(), 'projects');

    const carouselHeading = screen.getByRole('heading', {
      name: /projects from this event/i,
    });
    const projectLinks = screen.getAllByRole('link', {
      name: /top project|second project/i,
    });

    expect(
      Array.from(new Set(projectLinks.map(link => link.getAttribute('href'))))
    ).toEqual(['/projects/project-high', '/projects/project-low']);
    expect(screen.getByText(/8 votes/)).toBeInTheDocument();
    expect(carouselHeading).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: /^registration$/i })
    ).not.toBeInTheDocument();
    expect(mockListPublicEventProjects).toHaveBeenCalledWith({
      clerkId: null,
      eventId: eventFixture.id,
    });
  });

  it('shows one event management action to admins', async () => {
    mockSignedIn();

    await renderDetailPage(
      buildEventDetail({
        viewerCanEditEvent: true,
        viewerCanManageEvent: true,
      })
    );

    const manageLink = screen.getByRole('link', { name: /^manage$/i });
    const backLink = screen.getByRole('link', {
      name: /back to sundai boston/i,
    });
    expect(manageLink).toHaveAttribute(
      'href',
      `/organizer/events/${eventFixture.id}`
    );
    expect(manageLink.parentElement).toBe(backLink.parentElement);
    expect(screen.getAllByRole('link', { name: /^manage$/i })).toHaveLength(1);
  });

  it('links MCs and co-MCs to event management', async () => {
    mockSignedIn();

    await renderDetailPage(
      buildEventDetail({
        viewerCanManageEvent: true,
      })
    );

    expect(screen.getByRole('link', { name: /^manage$/i })).toHaveAttribute(
      'href',
      `/organizer/events/${eventFixture.id}`
    );
  });

  it.each([
    ['MC', 'You are an MC'],
    ['CO_MC', 'You are an MC'],
  ] as const)(
    'shows the staff event status without registration cancellation for %s viewers',
    async (role, heading) => {
      mockSignedIn();

      await renderDetailPage(
        buildEventDetail({
          viewerCanManageEvent: true,
          viewerEventStaffRole: role,
          viewerRegistrationStatus: 'APPROVED',
          viewerRegistration: registrationState('APPROVED', {
            canCancel: false,
          }),
        })
      );

      expect(
        screen.getByRole('heading', { name: heading })
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          'Use the Manage button in the top right to approve users or make changes to the event.'
        )
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /cancel registration/i })
      ).not.toBeInTheDocument();
    }
  );

  it('loads signed-in viewer status instead of anonymous application controls', async () => {
    mockSignedIn();

    await renderDetailPage(buildApplicationEvent());

    expect(mockGetPublicEventBySlug).toHaveBeenCalledWith({
      chapterSlug: 'boston',
      eventSlug: 'ai-build-night',
      viewer: { clerkId: signedInUser.clerkId },
      includeApprovedCalendarDetails: true,
    });
    expect(
      screen.queryByText(/sign in to (?:register|apply) for this event/i)
    ).not.toBeInTheDocument();
  });

  it('registers directly when an open RSVP event does not require an application', async () => {
    mockSignedIn();
    const event = buildApplicationEvent({
      applicationControls: {
        ...buildApplicationEvent().applicationControls,
        applicationMode: 'OPEN_RSVP',
        applicationRequired: false,
        canSubmit: true,
        signInRequired: false,
      },
    });

    await renderDetailPage(event);
    fireEvent.click(screen.getByRole('button', { name: /^register$/i }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        `/api/events/${event.id}/registrations`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }
      );
    });
    expect(
      screen.queryByRole('dialog', { name: /register for this event/i })
    ).not.toBeInTheDocument();
    expect(mockRouterRefresh).toHaveBeenCalledTimes(1);
  });

  it('hides approved-only details until the viewer is approved', async () => {
    await renderDetailPage(
      buildEventDetail({
        approvedDetailsVisible: false,
        approvedDetailsJson: approvedOnlyDetails,
        viewerRegistrationStatus: 'PENDING',
        viewerRegistration: {
          id: 'registration-pending',
          status: 'PENDING',
          submittedAt: '2026-06-20T15:00:00.000Z',
          cancelledAt: null,
          publicSafeMessage: null,
          canEditAnswers: true,
          canCancel: true,
          answersJson: null,
        },
      })
    );

    await expectSomeText(/ai build night/i);
    expect(screen.queryByText(/42 private lane/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/loading dock entrance/i)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/enter through the side door/i)
    ).not.toBeInTheDocument();
  });

  it('shows a closed-applications state without opening the application form', async () => {
    mockSignedIn();

    await renderDetailPage(
      buildApplicationEvent({
        publicStatus: 'CLOSED',
        applicationControls: {
          ...buildApplicationEvent().applicationControls,
          applicationsOpen: false,
          applicationsClosedAt: '2026-06-22T15:00:00.000Z',
          applicationsCloseReason: 'Organizer capacity review',
          publicStatus: 'CLOSED',
          canSubmit: false,
          canEditAnswers: false,
          canCancelRegistration: false,
          signInRequired: false,
          publicMessage: 'Applications are closed for this event.',
        },
      })
    );

    await expectSomeText(/applications are closed for this event/i);
    expect(
      screen.queryByRole('button', {
        name: /register|submit application|apply|save.*changes|update application/i,
      })
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/full name/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/project idea/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/42 private lane/i)).not.toBeInTheDocument();
  });

  it('shows approved-only details and approved current-user status to approved viewers', async () => {
    mockSignedIn();

    await renderDetailPage(
      buildEventDetail({
        approvedDetailsVisible: true,
        approvedDetailsJson: approvedOnlyDetails,
        viewerRegistrationStatus: 'APPROVED',
        viewerRegistration: {
          id: 'registration-approved',
          status: 'APPROVED',
          submittedAt: '2026-06-18T15:00:00.000Z',
          cancelledAt: null,
          publicSafeMessage: 'You are approved for this event.',
          canEditAnswers: false,
          canCancel: true,
          answersJson: { project: 'Scheduler prototype' },
        },
        applicationControls: {
          ...buildEventDetail().applicationControls,
          canSubmit: false,
          canEditAnswers: false,
          canCancelRegistration: true,
          signInRequired: false,
          publicMessage: 'You are approved for this event.',
        },
        addToCalendar: publicCalendarPayloadFixture.approvedPayload,
      })
    );

    await expectSomeText(/approved/i);
    await expectSomeText(/42 private lane/i);
    await expectSomeText(/loading dock entrance/i);
    await expectSomeText(/you are approved for this event/i);
    expect(screen.queryByText(/retired access value/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/example\.com\/retired-resource/i)
    ).not.toBeInTheDocument();
  });

  it('hides the event-specific details section when no details are set', async () => {
    await renderDetailPage(
      buildEventDetail({
        approvedDetailsVisible: true,
        approvedDetailsJson: {
          address: '42 Private Lane',
          details: '   ',
        },
        viewerRegistrationStatus: 'APPROVED',
        viewerRegistration: registrationState('APPROVED'),
      })
    );

    expect(
      screen.queryByRole('heading', { name: /event-specific details/i })
    ).not.toBeInTheDocument();
  });

  it.each([null, 'PENDING', 'WAITLISTED', 'DECLINED', 'BLOCKED', 'CANCELLED'])(
    'hides uploaded materials from viewers with status %s',
    async status => {
      await renderDetailPage(
        buildEventDetail({
          viewerRegistrationStatus: status,
          materials: [
            publicMaterial,
            approvedMaterial,
            {
              ...approvedMaterial,
              id: 'public-file',
              visibility: 'PUBLIC',
              title: 'Uploaded file',
            },
          ],
        } as any)
      );

      expect(
        await screen.findByRole('heading', { name: /event materials/i })
      ).toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: /public build night guide/i })
      ).toHaveAttribute('href', publicMaterial.externalUrl);
      expect(
        screen.queryByText(/approved attendee brief/i)
      ).not.toBeInTheDocument();
      expect(screen.queryByText('Uploaded file')).not.toBeInTheDocument();
    }
  );

  it('renders public and approved-attendee materials for an approved viewer', async () => {
    mockSignedIn();

    await renderDetailPage(
      buildEventDetail({
        viewerRegistrationStatus: 'APPROVED',
        viewerRegistration: registrationState('APPROVED'),
        materials: [publicMaterial, approvedMaterial],
      } as any)
    );

    expect(
      await screen.findByRole('link', { name: /public build night guide/i })
    ).toHaveAttribute('href', publicMaterial.externalUrl);
    expect(
      screen.getByRole('link', { name: /approved attendee brief/i })
    ).toHaveAttribute('href', approvedMaterial.contentUrl);
    expect(mockListVisibleEventMaterials).toHaveBeenCalledWith({
      eventId: eventFixture.id,
      viewer: { registrationStatus: 'APPROVED' },
    });
  });

  it('shows active approved attendees the project chooser instead of a pitch link', async () => {
    mockSignedIn();
    const now = Date.now();

    await renderDetailPage(
      buildEventDetail({
        startTime: new Date(now - 60_000).toISOString(),
        endTime: new Date(now + 60_000).toISOString(),
        viewerRegistrationStatus: 'APPROVED',
        viewerRegistration: registrationState('APPROVED'),
        approvedDetailsVisible: true,
        pitchSession: { phase: 'VOTING' },
      }),
      'projects'
    );

    expect(
      await screen.findByRole('heading', { name: /pitch queue/i })
    ).toBeInTheDocument();
    expect(
      await screen.findByText(
        /None of your projects are in the pitch queue yet/
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /go to pitch/i })
    ).not.toBeInTheDocument();
  });

  it('tells attendees which of their projects are already in the pitch queue', async () => {
    mockSignedIn();
    const now = Date.now();
    mockPitchProjectOptions = [
      {
        id: 'project-queued',
        title: 'Queued project',
        startDate: new Date(now).toISOString(),
        eventAdded: true,
        pitch: { status: 'QUEUED', place: 1 },
      },
      {
        id: 'project-other',
        title: 'Other project',
        startDate: new Date(now).toISOString(),
        eventAdded: false,
        pitch: null,
      },
    ];

    try {
      await renderDetailPage(
        buildEventDetail({
          startTime: new Date(now - 60_000).toISOString(),
          endTime: new Date(now + 60_000).toISOString(),
          viewerRegistrationStatus: 'APPROVED',
          viewerRegistration: registrationState('APPROVED'),
          approvedDetailsVisible: true,
          pitchSession: { phase: 'PITCHING' },
        }),
        'projects'
      );

      const status = await screen.findByText(
        'Your project is in the pitch queue.'
      );
      expect(status.closest('[role="status"]')).toHaveTextContent(
        'Queued projectUp next'
      );
      expect(screen.queryByText('Other project')).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Add another project' })
      ).toBeInTheDocument();
    } finally {
      mockPitchProjectOptions = [];
    }
  });

  it('hides project entry before the event starts', async () => {
    const now = Date.now();
    await renderDetailPage(
      buildEventDetail({
        startTime: new Date(now + 60 * 60 * 1000).toISOString(),
        endTime: new Date(now + 3 * 60 * 60 * 1000).toISOString(),
        viewerRegistrationStatus: 'APPROVED',
        viewerRegistration: registrationState('APPROVED'),
        pitchSession: { phase: 'VOTING' },
      }),
      'projects'
    );

    expect(
      screen.queryByRole('heading', { name: /pitch queue/i })
    ).not.toBeInTheDocument();
  });

  it('hides project entry when the pitch is finished', async () => {
    const now = Date.now();
    await renderDetailPage(
      buildEventDetail({
        startTime: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
        endTime: new Date(now + 60 * 60 * 1000).toISOString(),
        viewerRegistrationStatus: 'APPROVED',
        viewerRegistration: registrationState('APPROVED'),
        pitchSession: { phase: 'FINISHED' },
      }),
      'projects'
    );

    expect(
      screen.queryByRole('heading', { name: /pitch queue/i })
    ).not.toBeInTheDocument();
  });

  it('shows project entry to a site admin without an RSVP', async () => {
    const now = Date.now();
    await renderDetailPage(
      buildEventDetail({
        startTime: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
        endTime: new Date(now + 60 * 60 * 1000).toISOString(),
        viewerIsSiteAdmin: true,
        approvedDetailsVisible: true,
        pitchSession: { phase: 'PITCHING' },
      }),
      'projects'
    );

    expect(
      await screen.findByRole('heading', { name: /pitch queue/i })
    ).toBeInTheDocument();
  });

  it('never renders organizer-only rows or private storage metadata on the public event surface', async () => {
    mockSignedIn();

    await renderDetailPage(
      buildEventDetail({
        viewerRegistrationStatus: 'APPROVED',
        viewerRegistration: registrationState('APPROVED'),
        materials: [
          publicMaterial,
          approvedMaterial,
          organizerMaterialWithPrivateMetadata,
        ],
      } as any)
    );

    expect(
      await screen.findByRole('heading', { name: /event materials/i })
    ).toBeInTheDocument();
    expect(
      screen.queryByText(organizerMaterialWithPrivateMetadata.title)
    ).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(
      organizerMaterialWithPrivateMetadata.objectKey
    );
    expect(document.body.textContent).not.toContain(
      organizerMaterialWithPrivateMetadata.bucket
    );
    expect(document.body.textContent).not.toContain(
      organizerMaterialWithPrivateMetadata.uploadToken
    );
    expect(
      screen.queryByRole('link', {
        name: /organizer incident runbook/i,
      })
    ).not.toBeInTheDocument();
  });

  it('shows waitlisted status without approved-only details', async () => {
    mockSignedIn();

    await renderDetailPage(
      buildApplicationEvent({
        approvedDetailsVisible: false,
        approvedDetailsJson: approvedOnlyDetails,
        viewerRegistrationStatus: 'WAITLISTED',
        viewerRegistration: {
          ...registrationState('WAITLISTED', {
            canEditAnswers: false,
            canCancel: true,
            publicSafeMessage: 'You are on the waitlist for this event.',
          }),
        } as PublicViewerRegistrationState,
        applicationControls: {
          ...buildApplicationEvent().applicationControls,
          canSubmit: false,
          canEditAnswers: false,
          canCancelRegistration: true,
          signInRequired: false,
          publicMessage: 'You are on the waitlist for this event.',
        },
      })
    );

    await expectSomeText(/waitlisted/i);
    await expectSomeText(/you are on the waitlist for this event/i);
    expect(screen.queryByText(/42 private lane/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/loading dock entrance/i)
    ).not.toBeInTheDocument();
  });

  it('reveals approved-only details after automatic waitlist promotion approves the viewer', async () => {
    mockSignedIn();

    await renderDetailPage(
      buildEventDetail({
        approvedDetailsVisible: true,
        approvedDetailsJson: approvedOnlyDetails,
        viewerRegistrationStatus: 'APPROVED',
        viewerRegistration: registrationState('APPROVED', {
          publicSafeMessage:
            'A spot opened and you are approved for this event.',
          canEditAnswers: false,
          canCancel: true,
        }),
        applicationControls: {
          ...buildEventDetail().applicationControls,
          approvedCount: 40,
          autoPromoteWaitlist: true,
          canSubmit: false,
          canEditAnswers: false,
          canCancelRegistration: true,
          signInRequired: false,
          publicMessage: 'A spot opened and you are approved for this event.',
        },
        addToCalendar: publicCalendarPayloadFixture.approvedPayload,
      })
    );

    await expectSomeText(/approved/i);
    await expectSomeText(/a spot opened and you are approved/i);
    await expectSomeText(/42 private lane/i);
    await expectSomeText(/loading dock entrance/i);
    await expectSomeText(/enter through the side door/i);
    expect(screen.queryByText(/waitlisted/i)).not.toBeInTheDocument();
  });

  it('shows pending current-user status with edit and cancellation controls', async () => {
    mockSignedIn();

    await renderDetailPage(
      buildEventDetail({
        viewerRegistrationStatus: 'PENDING',
        viewerRegistration: {
          id: 'registration-pending',
          status: 'PENDING',
          submittedAt: '2026-06-18T15:00:00.000Z',
          cancelledAt: null,
          publicSafeMessage: 'Your application is pending review.',
          canEditAnswers: true,
          canCancel: true,
          answersJson: { project: 'Scheduler prototype' },
        },
        applicationControls: {
          ...buildEventDetail().applicationControls,
          canSubmit: false,
          canEditAnswers: true,
          canCancelRegistration: true,
          signInRequired: false,
          publicMessage: 'Your application is pending review.',
        },
      })
    );

    await expectSomeText(/pending/i);
    await expectSomeText(/your application is pending review/i);
    expect(
      screen.getByRole('button', { name: /edit.*application|edit.*answers/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: /cancel.*registration|cancel.*application/i,
      })
    ).toBeInTheDocument();
    expect(screen.queryByText(/42 private lane/i)).not.toBeInTheDocument();
  });

  it('cancels the current user registration and refreshes the event detail', async () => {
    mockSignedIn();
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    const event = buildEventDetail({
      viewerRegistrationStatus: 'APPROVED',
      viewerRegistration: registrationState('APPROVED', {
        canEditAnswers: false,
        canCancel: true,
      }),
      applicationControls: {
        ...buildEventDetail().applicationControls,
        canSubmit: false,
        canEditAnswers: false,
        canCancelRegistration: true,
      },
    });

    await renderDetailPage(event);
    fireEvent.click(
      screen.getByRole('button', { name: /cancel registration/i })
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        `/api/events/${event.id}/registrations/me/cancel`,
        { method: 'POST' }
      );
    });
    expect(await screen.findByText(/registration cancelled/i)).toHaveAttribute(
      'role',
      'status'
    );
    expect(mockRouterRefresh).toHaveBeenCalledTimes(1);
  });

  it('provides an add-to-calendar action using the public calendar payload', async () => {
    await renderDetailPage(
      buildEventDetail({ viewerRegistrationStatus: 'APPROVED' })
    );

    const calendarAction = await findCalendarAction();
    expect(calendarAction).toBeInTheDocument();
    expect(
      screen.getAllByRole('link', { name: /add.*calendar/i })
    ).toHaveLength(1);

    if (calendarAction.tagName.toLowerCase() === 'a') {
      expect(calendarAction).toHaveAttribute(
        'href',
        expect.stringMatching(/calendar|\.ics|data:text\/calendar/i)
      );
      expect(
        decodeURIComponent(calendarAction.getAttribute('href') ?? '')
      ).toEqual(expect.stringMatching(/AI Build Night|20260710T220000Z/i));
      return;
    }

    fireEvent.click(calendarAction);
    await waitFor(() => {
      expect(calendarAction).toBeEnabled();
    });
  });

  describe('signed-in application loop', () => {
    beforeEach(() => {
      mockSignedIn();
    });

    it('reveals the composed registration form without Clerk name prefill', async () => {
      await renderDetailPage(buildApplicationEvent());

      expect(screen.queryByLabelText(/full name/i)).not.toBeInTheDocument();
      const registerButton = screen.getByRole('button', {
        name: /^register$/i,
      });
      const whenLabel = screen.getByText(/^when$/i);
      expect(registerButton).toBeEnabled();
      expect(
        registerButton.compareDocumentPosition(whenLabel) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();

      await openRegistrationForm();

      expect(
        screen.getByRole('dialog', { name: /register for this event/i })
      ).toBeInTheDocument();
      const nameInput = await screen.findByLabelText(/full name/i);
      const emailInput = screen.getByRole('textbox', { name: /email/i });
      const phoneInput = screen.getByLabelText(/phone number/i);
      const emailPreference = screen.getByRole('checkbox', {
        name: /email me about this event/i,
      });
      const smsPreference = screen.getByRole('checkbox', {
        name: /receive recurring automated text messages/i,
      });
      const chapterGoalsInput = screen.getByLabelText(/chapter goals/i);
      const projectInput = screen.getByLabelText(/project idea/i);

      expect(nameInput).toHaveValue('');
      expect(emailInput).toHaveValue(signedInUser.email);
      expect(phoneInput).toHaveValue('+15551234567');
      expect(
        screen.getByText(/message and data rates may apply/i)
      ).toBeInTheDocument();
      expect(smsPreference).not.toBeChecked();
      expect(
        screen.getByRole('link', { name: 'Terms of Service' })
      ).toHaveAttribute('href', '/terms');
      expect(
        screen.getByRole('link', { name: 'Privacy Policy' })
      ).toHaveAttribute('href', '/privacy');
      expect(
        nameInput.compareDocumentPosition(emailInput) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(
        emailInput.compareDocumentPosition(emailPreference) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(
        emailPreference.compareDocumentPosition(phoneInput) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(
        phoneInput.compareDocumentPosition(smsPreference) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(
        smsPreference.compareDocumentPosition(chapterGoalsInput) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(
        chapterGoalsInput.compareDocumentPosition(projectInput) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(
        screen.getByRole('button', {
          name: /submit application|apply/i,
        })
      ).toBeEnabled();
    });

    it('submits SMS consent only after the applicant checks the consent box', async () => {
      await renderDetailPage(buildApplicationEvent());

      await openRegistrationForm();
      fireEvent.change(await screen.findByLabelText(/full name/i), {
        target: { value: 'Signed In Applicant' },
      });
      fireEvent.change(screen.getByLabelText(/project idea/i), {
        target: { value: 'Build an event scheduler' },
      });
      fireEvent.click(
        screen.getByRole('checkbox', {
          name: /receive recurring automated text messages/i,
        })
      );
      fireEvent.click(
        screen.getByRole('button', { name: /submit application/i })
      );

      await waitFor(() => {
        expect(global.fetch).toHaveBeenCalledWith(
          `/api/events/${eventFixture.id}/registrations`,
          expect.objectContaining({
            method: 'POST',
            body: expect.any(String),
          })
        );
      });

      const registrationCall = (global.fetch as jest.Mock).mock.calls.find(
        ([url]) =>
          requestUrl(url).endsWith(
            `/api/events/${eventFixture.id}/registrations`
          )
      );
      expect(registrationCall).toBeDefined();
      const requestInit = registrationCall?.[1] as RequestInit;
      expect(JSON.parse(requestInit.body as string)).toEqual(
        expect.objectContaining({
          smsNotificationsEnabled: true,
          smsConsentGranted: true,
        })
      );
    });

    it('refreshes the event page after an application is submitted', async () => {
      await renderDetailPage(buildApplicationEvent());

      await openRegistrationForm();
      fireEvent.change(await screen.findByLabelText(/full name/i), {
        target: { value: 'Signed In Applicant' },
      });
      fireEvent.change(screen.getByLabelText(/project idea/i), {
        target: { value: 'Build an event scheduler' },
      });
      fireEvent.click(
        screen.getByRole('button', { name: /submit application/i })
      );

      await waitFor(() => {
        expect(mockRouterRefresh).toHaveBeenCalledTimes(1);
      });
    });

    it('uses saved chapter preferences as the application defaults', async () => {
      await renderDetailPage(
        buildApplicationEvent({
          viewerNotificationPreferences: {
            notificationsAllowed: true,
            emailNotificationsEnabled: true,
            smsNotificationsEnabled: true,
            smsConsentAt: '2026-08-05T12:00:00.000Z',
            smsConsentVersion: 'site-application-checkbox-2026-08-04',
          },
        })
      );

      await openRegistrationForm();

      expect(
        screen.getByRole('checkbox', {
          name: /email me about this event/i,
        })
      ).toBeChecked();
      expect(
        screen.getByRole('checkbox', {
          name: /receive recurring automated text messages/i,
        })
      ).toBeChecked();
    });

    it('prefills the prior site name and answers enabled for reuse', async () => {
      const event = buildApplicationEvent();
      const composedFields = event.applicationQuestionSet.composedFields.map(
        field => ({
          ...field,
          reusePreviousAnswer: field.id === 'project',
        })
      );

      await renderDetailPage({
        ...event,
        reusableAnswersJson: {
          name: 'Name from my previous application',
          project: 'Answer from my previous application',
          chapterGoals: 'This answer should not be reused',
        },
        applicationQuestionSet: {
          ...event.applicationQuestionSet,
          composedFields,
        },
      });

      await openRegistrationForm();

      expect(screen.getByLabelText(/full name/i)).toHaveValue(
        'Name from my previous application'
      );
      expect(screen.getByLabelText(/project idea/i)).toHaveValue(
        'Answer from my previous application'
      );
      expect(screen.getByLabelText(/chapter goals/i)).toHaveValue('');
    });

    it('renders boolean application questions as checkboxes', async () => {
      const event = buildApplicationEvent();
      const checkboxField = applicationField('eventGuidelines', {
        label: 'I agree to the event guidelines',
        type: 'CHECKBOX',
        required: true,
        order: event.applicationQuestionSet.composedFields.length,
      });

      await renderDetailPage({
        ...event,
        applicationQuestionSet: {
          ...event.applicationQuestionSet,
          eventFields: [
            ...event.applicationQuestionSet.eventFields,
            checkboxField,
          ],
          composedFields: [
            ...event.applicationQuestionSet.composedFields,
            checkboxField,
          ],
        },
      });

      await openRegistrationForm();

      expect(
        screen.getByRole('checkbox', {
          name: /i agree to the event guidelines/i,
        })
      ).not.toBeChecked();
    });

    it('shows required-field errors before submitting incomplete application answers', async () => {
      await renderDetailPage(buildApplicationEvent());

      await openRegistrationForm();

      fireEvent.change(await screen.findByLabelText(/project idea/i), {
        target: { value: '' },
      });
      fireEvent.click(
        screen.getByRole('button', {
          name: /submit application|apply/i,
        })
      );

      expect(
        await screen.findByText(/project idea is required/i)
      ).toBeInTheDocument();
    });

    it('opens pending edit mode with submitted answers and preserves the original submitted timestamp', async () => {
      await renderDetailPage(
        buildApplicationEvent({
          viewerRegistrationStatus: 'PENDING',
          viewerRegistration: registrationState('PENDING'),
          applicationControls: {
            ...buildApplicationEvent().applicationControls,
            canSubmit: false,
            canEditAnswers: true,
            canCancelRegistration: true,
            publicMessage: 'Your application is pending review.',
          },
        })
      );

      fireEvent.click(
        await screen.findByRole('button', {
          name: /edit.*application|edit.*answers/i,
        })
      );

      expect(
        screen.getByRole('dialog', { name: /edit your application/i })
      ).toBeInTheDocument();
      expect(
        screen.getByDisplayValue('Scheduler prototype')
      ).toBeInTheDocument();
      expect(
        screen.getByDisplayValue('Meet other Boston builders.')
      ).toBeInTheDocument();
      await expectSomeText(/submitted/i, /june 18, 2026|jun 18, 2026/i);
      expect(
        screen.getByRole('button', {
          name: /save.*changes|update application/i,
        })
      ).toBeEnabled();
    });

    it.each([
      {
        status: 'APPROVED' as const,
        message: 'You are approved for this event.',
        canCancel: true,
      },
      {
        status: 'WAITLISTED' as const,
        message: 'You are on the waitlist for this event.',
        canCancel: true,
      },
      {
        status: 'DECLINED' as const,
        message: 'We cannot accommodate this cohort size.',
        canCancel: false,
      },
      {
        status: 'CANCELLED' as const,
        message: 'Your registration has been cancelled.',
        canCancel: false,
      },
    ])(
      'locks application editing for $status registrations while rendering the correct cancellation controls',
      async ({ status, message, canCancel }) => {
        await renderDetailPage(
          buildApplicationEvent({
            viewerRegistrationStatus: status,
            viewerRegistration: registrationState(status, {
              canCancel,
              canEditAnswers: false,
              publicSafeMessage: message,
            }),
            applicationControls: {
              ...buildApplicationEvent().applicationControls,
              canSubmit: false,
              canEditAnswers: false,
              canCancelRegistration: canCancel,
              publicMessage: message,
            },
          })
        );

        await expectSomeText(new RegExp(message, 'i'));
        expect(
          screen.queryByRole('button', {
            name: /edit.*application|edit.*answers/i,
          })
        ).not.toBeInTheDocument();
        expect(
          screen.queryByRole('button', {
            name: /register|submit application|apply|save.*changes|update application/i,
          })
        ).not.toBeInTheDocument();

        const cancelAction = screen.queryByRole('button', {
          name: /cancel.*registration|cancel.*application/i,
        });
        if (canCancel) {
          expect(cancelAction).toBeEnabled();
        } else {
          expect(cancelAction).not.toBeInTheDocument();
        }
      }
    );

    it.each([
      {
        status: 'BLOCKED' as const,
        safeMessage: 'You are unable to register for this event at this time.',
        unsafeMessage: 'Blocked by global ban policy.',
      },
      {
        status: 'DECLINED' as const,
        safeMessage: 'We cannot accommodate this cohort size.',
        unsafeMessage: 'Organizer internal reason: no founder fit.',
      },
    ])(
      'renders only the public-safe message for $status viewers',
      async ({ status, safeMessage, unsafeMessage }) => {
        await renderDetailPage(
          buildApplicationEvent({
            viewerRegistrationStatus: status,
            viewerRegistration: registrationState(status, {
              canEditAnswers: false,
              canCancel: false,
              publicSafeMessage: unsafeMessage,
            }),
            applicationControls: {
              ...buildApplicationEvent().applicationControls,
              canSubmit: false,
              canEditAnswers: false,
              canCancelRegistration: false,
              publicMessage: safeMessage,
            },
          })
        );

        await expectSomeText(new RegExp(safeMessage, 'i'));
        expect(screen.queryByText(unsafeMessage)).not.toBeInTheDocument();
        expect(
          screen.queryByText(/global ban|internal reason/i)
        ).not.toBeInTheDocument();
        expect(
          screen.queryByRole('button', {
            name: /edit.*application|edit.*answers|cancel.*registration/i,
          })
        ).not.toBeInTheDocument();
      }
    );
  });
});
