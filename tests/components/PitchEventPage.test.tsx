import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import PitchEventPage from '@/app/components/PitchEventPage';

const mockUseTheme = jest.fn();
const mockUseUser = jest.fn();
const mockUseUserContext = jest.fn();

jest.mock('@/app/contexts/ThemeContext', () => ({
  useTheme: () => mockUseTheme(),
}));

jest.mock('@/app/contexts/UserContext', () => ({
  useUserContext: () => mockUseUserContext(),
}));

jest.mock('@clerk/nextjs', () => ({
  useUser: () => mockUseUser(),
}));

jest.mock('next/image', () => ({
  __esModule: true,
  default: (props: React.ImgHTMLAttributes<HTMLImageElement>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img {...props} alt={props.alt ?? ''} />
  ),
}));

describe('PitchEventPage viewer states', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseTheme.mockReturnValue({ isDarkMode: false });
    mockUseUserContext.mockReturnValue({
      isAdmin: false,
      userInfo: { id: 'h-viewer', name: 'Viewer' },
    });
  });

  it('only asks signed-out viewers to log in', async () => {
    mockUseUser.mockReturnValue({ isLoaded: true, isSignedIn: false });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'evt-1',
        title: 'Demo Night',
        canViewPitch: false,
        pitchPhase: 'VOTING',
      }),
    });

    render(<PitchEventPage eventId="evt-1" />);

    expect(
      await screen.findByText('You need to log in to view the pitch.')
    ).toBeInTheDocument();
    expect(screen.queryByText('Demo Night')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /join meeting/i })
    ).not.toBeInTheDocument();
  });

  it.each([false, true])('shows voting status (%s)', async hasPitchProjects => {
    mockUseUser.mockReturnValue({ isLoaded: true, isSignedIn: true });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'evt-1',
        title: 'Demo Night',
        canViewPitch: false,
        pitchPhase: 'VOTING',
        hasPitchProjects,
      }),
    });

    render(<PitchEventPage eventId="evt-1" />);

    expect(
      await screen.findByText(
        hasPitchProjects
          ? 'Voting is currently happening.'
          : 'No projects to vote on yet.'
      )
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText('Demo Night')).not.toBeInTheDocument();
    });
  });

  it('uses prominent header actions without a voting-open badge', async () => {
    mockUseUser.mockReturnValue({ isLoaded: true, isSignedIn: true });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'evt-1',
        slug: 'demo-night',
        title: 'Demo Night',
        startTime: '2026-08-30T18:00:00.000Z',
        endTime: '2026-08-30T21:00:00.000Z',
        timezone: 'America/New_York',
        chapter: { slug: 'boston', timezone: 'America/New_York' },
        meetingUrl: 'https://example.com/meeting',
        canViewPitch: true,
        canManagePitch: true,
        pitchPhase: 'VOTING',
        staff: [],
        pitchSessions: [
          {
            audienceCanReorder: false,
            votingEndTime: null,
            phase: 'VOTING',
            topProjectCount: 5,
            projects: [],
          },
        ],
      }),
    });

    render(<PitchEventPage eventId="evt-1" />);

    const joinMeeting = await screen.findByRole('link', {
      name: 'Join meeting',
    });
    const editEvent = screen.getByRole('button', { name: 'Edit Event' });
    const eventHeading = screen.getByRole('heading', {
      level: 1,
      name: 'Demo Night',
    });
    expect(joinMeeting).toHaveClass('px-4', 'py-2', 'text-sm');
    expect(editEvent).toHaveClass('px-4', 'py-2', 'text-sm');
    expect(eventHeading).toHaveClass('min-w-0', '[overflow-wrap:anywhere]');
    expect(eventHeading.parentElement).toHaveClass('min-w-0', 'lg:col-span-2');
    expect(eventHeading.parentElement?.parentElement).toHaveClass(
      'lg:grid-cols-3',
      'lg:gap-6'
    );
    expect(
      screen.queryByRole('link', { name: 'Demo Night' })
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Voting Open')).not.toBeInTheDocument();
  });
  function pitchEntry(
    id: string,
    position: number,
    status: string,
    launchLeadId: string
  ) {
    return {
      id,
      position,
      status,
      approved: true,
      isTopProject: false,
      addedById: launchLeadId,
      pitchVotes: [],
      project: {
        id: `project-${id}`,
        title: `Project ${id}`,
        launchLead: { id: launchLeadId, name: 'Lead' },
        participants: [],
        techTags: [],
        domainTags: [],
        likes: [],
      },
    };
  }

  function pitchingEvent(projects: unknown[], phase = 'PITCHING') {
    return {
      id: 'evt-1',
      slug: 'demo-night',
      title: 'Demo Night',
      startTime: '2026-08-30T18:00:00.000Z',
      endTime: '2026-08-30T21:00:00.000Z',
      timezone: 'America/New_York',
      chapter: { slug: 'boston', timezone: 'America/New_York' },
      canViewPitch: true,
      pitchPhase: phase,
      staff: [],
      pitchSessions: [
        {
          audienceCanReorder: false,
          votingEndTime: null,
          phase,
          topProjectCount: 0,
          projects,
        },
      ],
    };
  }

  it('tells the viewer their project is in the queue during voting', async () => {
    mockUseUser.mockReturnValue({ isLoaded: true, isSignedIn: true });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () =>
        pitchingEvent(
          [
            pitchEntry('a', 0, 'QUEUED', 'h-other'),
            pitchEntry('b', 1, 'QUEUED', 'h-viewer'),
          ],
          'VOTING'
        ),
    });

    render(<PitchEventPage eventId="evt-1" />);

    expect(
      await screen.findByText('Your project is in the pitch queue.')
    ).toBeInTheDocument();
  });

  it('tells the viewer when they present once voting ends', async () => {
    mockUseUser.mockReturnValue({ isLoaded: true, isSignedIn: true });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () =>
        pitchingEvent([
          pitchEntry('a', 0, 'CURRENT', 'h-other'),
          pitchEntry('b', 1, 'QUEUED', 'h-other'),
          pitchEntry('c', 2, 'QUEUED', 'h-viewer'),
        ]),
    });

    render(<PitchEventPage eventId="evt-1" />);

    expect(
      await screen.findByText('You are presenting 3rd.')
    ).toBeInTheDocument();
  });

  it('shows no banner when none of the viewer projects are queued', async () => {
    mockUseUser.mockReturnValue({ isLoaded: true, isSignedIn: true });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () =>
        pitchingEvent([pitchEntry('a', 0, 'QUEUED', 'h-other')]),
    });

    render(<PitchEventPage eventId="evt-1" />);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Demo Night' })
    ).toBeInTheDocument();
    expect(screen.queryByText(/pitch queue\.|You are presenting/)).toBeNull();
  });

  it('lets an MC add a Zoom meeting link without sending mcIds', async () => {
    mockUseUser.mockReturnValue({ isLoaded: true, isSignedIn: true });
    const baseEvent = {
      id: 'evt-1',
      slug: 'demo-night',
      title: 'Demo Night',
      startTime: '2026-08-30T18:00:00.000Z',
      endTime: '2026-08-30T21:00:00.000Z',
      timezone: 'America/New_York',
      chapter: { slug: 'boston', timezone: 'America/New_York' },
      meetingUrl: null,
      canViewPitch: true,
      canManagePitch: true,
      canManageEventSettings: true,
      canAdminister: false,
      pitchPhase: 'VOTING',
      staff: [
        { id: 's-1', role: 'MC', hacker: { id: 'h-viewer', name: 'MC' } },
      ],
      pitchSessions: [
        {
          audienceCanReorder: false,
          votingEndTime: null,
          phase: 'VOTING',
          topProjectCount: 5,
          projects: [],
        },
      ],
    };

    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => baseEvent })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'evt-1' }) })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ...baseEvent,
          meetingUrl: 'https://zoom.us/j/123456789',
        }),
      });
    global.fetch = fetchMock;

    render(<PitchEventPage eventId="evt-1" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Event' }));

    expect(
      screen.queryByPlaceholderText('Search hackers to add as MC...')
    ).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/hackers');

    fireEvent.change(screen.getByPlaceholderText('zoom.us/j/...'), {
      target: { value: 'zoom.us/j/123456789' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/events/evt-1',
        expect.objectContaining({ method: 'PATCH' })
      );
    });

    const patchCall = fetchMock.mock.calls.find(
      call => call[0] === '/api/events/evt-1' && call[1]?.method === 'PATCH'
    );
    const patchBody = JSON.parse(patchCall[1].body);
    expect(patchBody.meetingUrl).toBe('zoom.us/j/123456789');
    expect(patchBody).not.toHaveProperty('mcIds');

    const joinMeeting = await screen.findByRole('link', {
      name: 'Join meeting',
    });
    expect(joinMeeting).toHaveAttribute('href', 'https://zoom.us/j/123456789');
  });

  it('lets an administrator edit MCs and includes mcIds when saving', async () => {
    mockUseUser.mockReturnValue({ isLoaded: true, isSignedIn: true });
    const adminEvent = {
      id: 'evt-1',
      slug: 'demo-night',
      title: 'Demo Night',
      startTime: '2026-08-30T18:00:00.000Z',
      endTime: '2026-08-30T21:00:00.000Z',
      timezone: 'America/New_York',
      chapter: { slug: 'boston', timezone: 'America/New_York' },
      meetingUrl: null,
      canViewPitch: true,
      canManagePitch: true,
      canManageEventSettings: true,
      canAdminister: true,
      pitchPhase: 'VOTING',
      staff: [
        { id: 's-1', role: 'MC', hacker: { id: 'h-mc', name: 'MC One' } },
      ],
      pitchSessions: [
        {
          audienceCanReorder: false,
          votingEndTime: null,
          phase: 'VOTING',
          topProjectCount: 5,
          projects: [],
        },
      ],
    };

    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => adminEvent })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [{ id: 'h-mc', name: 'MC One' }],
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'evt-1' }) })
      .mockResolvedValueOnce({ ok: true, json: async () => adminEvent });
    global.fetch = fetchMock;

    render(<PitchEventPage eventId="evt-1" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Event' }));

    expect(
      await screen.findByPlaceholderText('Search hackers to add as MC...')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/events/evt-1',
        expect.objectContaining({ method: 'PATCH' })
      );
    });

    const patchCall = fetchMock.mock.calls.find(
      call => call[0] === '/api/events/evt-1' && call[1]?.method === 'PATCH'
    );
    expect(JSON.parse(patchCall[1].body).mcIds).toEqual(['h-mc']);
  });

  it('shows only pitch phase controls to a co-MC without event settings fields', async () => {
    mockUseUser.mockReturnValue({ isLoaded: true, isSignedIn: true });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'evt-1',
        slug: 'demo-night',
        title: 'Demo Night',
        startTime: '2026-08-30T18:00:00.000Z',
        endTime: '2026-08-30T21:00:00.000Z',
        timezone: 'America/New_York',
        chapter: { slug: 'boston', timezone: 'America/New_York' },
        canViewPitch: true,
        canManagePitch: true,
        canManageEventSettings: false,
        canAdminister: false,
        pitchPhase: 'VOTING',
        staff: [],
        pitchSessions: [
          {
            audienceCanReorder: false,
            votingEndTime: null,
            phase: 'VOTING',
            topProjectCount: 5,
            projects: [],
          },
        ],
      }),
    });

    render(<PitchEventPage eventId="evt-1" />);

    expect(
      screen.queryByRole('button', { name: 'Edit Event' })
    ).not.toBeInTheDocument();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Manage Pitch' })
    );

    expect(
      screen.queryByPlaceholderText('zoom.us/j/...')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save' })
    ).not.toBeInTheDocument();
    expect(screen.getByText('Phase')).toBeInTheDocument();
  });
});
