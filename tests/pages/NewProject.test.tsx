import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { useUser } from '@clerk/nextjs';
import { useRouter, useSearchParams } from 'next/navigation';
import NewProject from '../../src/app/projects/new/page';
import { ThemeProvider } from '../../src/app/contexts/ThemeContext';
import toast from 'react-hot-toast';

jest.mock('@clerk/nextjs', () => ({
  useUser: jest.fn(),
}));

jest.mock('next/navigation', () => ({
  useRouter: jest.fn(),
  useSearchParams: jest.fn(),
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: {
    success: jest.fn(),
    error: jest.fn(),
  },
}));

const mockUseUser = useUser as jest.MockedFunction<typeof useUser>;
const mockUseRouter = useRouter as jest.MockedFunction<typeof useRouter>;
const mockUseSearchParams = useSearchParams as jest.MockedFunction<
  typeof useSearchParams
>;
const mockToast = toast as jest.Mocked<typeof toast>;
const builders = [
  { id: 'hacker-1', name: 'John Doe' },
  { id: 'hacker-2', name: 'Jane Smith' },
];

const defaultProps = {
  user: {
    id: 'current-user-id',
    primaryEmailAddress: {
      emailAddress: 'test@example.com',
    },
  },
  isLoaded: true,
};

const defaultRouter = {
  push: jest.fn(),
  back: jest.fn(),
  forward: jest.fn(),
  refresh: jest.fn(),
  replace: jest.fn(),
  prefetch: jest.fn(),
};

const renderWithTheme = (component: React.ReactElement) => {
  return render(<ThemeProvider>{component}</ThemeProvider>);
};

describe('NewProject', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseUser.mockReturnValue(defaultProps);
    mockUseRouter.mockReturnValue(defaultRouter);
    mockUseSearchParams.mockReturnValue(new URLSearchParams() as any);
    global.fetch = jest.fn().mockImplementation((input: RequestInfo | URL) => {
      if (input === '/api/hackers') {
        return Promise.resolve({
          ok: true,
          json: async () => builders,
        });
      }
      if (input === '/api/events/project-options') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ id: 'new-project-id' }),
      });
    });

    mockToast.success.mockClear();
    mockToast.error.mockClear();
  });

  it('should render new project form', () => {
    renderWithTheme(<NewProject />);

    expect(screen.getByText('Initialize New Project')).toBeInTheDocument();
    expect(screen.queryByText(/launch lead/i)).not.toBeInTheDocument();
    expect(screen.getByText('Project Title *')).toBeInTheDocument();
    expect(screen.getByText('Brief Description *')).toBeInTheDocument();
    expect(screen.getByText('Team Members')).toBeInTheDocument();
    expect(screen.getByText('Create Project')).toBeInTheDocument();
  });

  it('should render all form fields', () => {
    renderWithTheme(<NewProject />);

    expect(screen.getByLabelText('Project Title *')).toBeInTheDocument();
    expect(screen.getByLabelText('Brief Description *')).toBeInTheDocument();
    expect(screen.getByText('+ Add Team Members')).toBeInTheDocument();
  });

  it('should render team management section', () => {
    renderWithTheme(<NewProject />);

    expect(screen.getByText('Team Members')).toBeInTheDocument();
    expect(screen.getByText('+ Add Team Members')).toBeInTheDocument();
  });

  it('creates a project without submitting a launch lead', async () => {
    renderWithTheme(<NewProject />);

    fireEvent.change(screen.getByLabelText('Project Title *'), {
      target: { value: 'New Project' },
    });
    fireEvent.change(screen.getByLabelText('Brief Description *'), {
      target: { value: 'New project description' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Create Project' }));

    await waitFor(() => {
      expect(defaultRouter.push).toHaveBeenCalledWith(
        '/projects/new-project-id/edit'
      );
    });
    const createCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url]) => url === '/api/projects'
    );
    expect(createCall?.[1].method).toBe('POST');
    expect(createCall?.[1].body.get('title')).toBe('New Project');
    expect(createCall?.[1].body.get('preview')).toBe('New project description');
    expect(createCall?.[1].body.has('launchLeadId')).toBe(false);
  });

  it('should handle unauthenticated user', () => {
    mockUseUser.mockReturnValue({
      user: null,
      isLoaded: true,
    });

    renderWithTheme(<NewProject />);

    fireEvent.click(screen.getByRole('button', { name: 'Create Project' }));
    expect(mockToast.error).toHaveBeenCalledWith(
      'Please sign in to create a project'
    );
    expect(global.fetch).not.toHaveBeenCalledWith(
      '/api/projects',
      expect.anything()
    );
  });

  it('should update form state when inputs change', () => {
    renderWithTheme(<NewProject />);

    const titleInput = screen.getByLabelText('Project Title *');
    const descriptionInput = screen.getByLabelText('Brief Description *');

    fireEvent.change(titleInput, { target: { value: 'Test Project' } });
    fireEvent.change(descriptionInput, {
      target: { value: 'Test Description' },
    });

    expect(titleInput).toHaveValue('Test Project');
    expect(descriptionInput).toHaveValue('Test Description');
  });

  it('selects the source event and carries it to the detailed editor', async () => {
    mockUseSearchParams.mockReturnValue(
      new URLSearchParams({
        sourceEventId: 'event-1',
        returnTo: '/pitch/event-1',
      }) as any
    );
    (global.fetch as jest.Mock).mockImplementation(
      (input: RequestInfo | URL) => {
        if (input === '/api/hackers') {
          return Promise.resolve({
            ok: true,
            json: async () => builders,
          });
        }
        if (input === '/api/events/project-options') {
          return Promise.resolve({
            ok: true,
            json: async () => [
              {
                id: 'event-1',
                title: 'Boston Build Night',
                chapterName: 'Sundai Boston',
                image: null,
                selectedByDefault: false,
                pitchQueueOpen: true,
              },
            ],
          });
        }
        return Promise.resolve({
          ok: true,
          json: async () => ({ id: 'new-project-id' }),
        });
      }
    );

    renderWithTheme(<NewProject />);
    const eventChoice = await screen.findByRole('checkbox', {
      name: /boston build night/i,
    });
    expect(eventChoice).toBeChecked();
    expect(
      screen.getByRole('checkbox', { name: 'Add to pitch queue' })
    ).toBeChecked();
    expect(
      screen.getByRole('img', { name: 'Boston Build Night event' })
    ).toHaveAttribute('src', expect.stringContaining('sundai_logo'));

    fireEvent.change(screen.getByLabelText('Project Title *'), {
      target: { value: 'New Project' },
    });
    fireEvent.change(screen.getByLabelText('Brief Description *'), {
      target: { value: 'New project description' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Project' }));

    await waitFor(() =>
      expect(defaultRouter.push).toHaveBeenCalledWith(
        expect.stringContaining(
          '/projects/new-project-id/edit?eventId=event-1&sourceEventId=event-1'
        )
      )
    );
    const createCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url]) => url === '/api/projects'
    );
    expect(createCall[1].body.getAll('eventIds[]')).toEqual(['event-1']);
    expect(createCall[1].body.getAll('pitchEventIds[]')).toEqual(['event-1']);
  });

  it('leaves the pitch queue unchecked without a source event until chosen', async () => {
    (global.fetch as jest.Mock).mockImplementation(
      (input: RequestInfo | URL) => {
        if (input === '/api/hackers') {
          return Promise.resolve({
            ok: true,
            json: async () => builders,
          });
        }
        if (input === '/api/events/project-options') {
          return Promise.resolve({
            ok: true,
            json: async () => [
              {
                id: 'event-1',
                title: 'Boston Build Night',
                chapterName: 'Sundai Boston',
                image: null,
                selectedByDefault: true,
                pitchQueueOpen: true,
              },
              {
                id: 'event-2',
                title: 'Closed Pitch Night',
                chapterName: 'Sundai Boston',
                image: null,
                selectedByDefault: true,
                pitchQueueOpen: false,
              },
            ],
          });
        }
        return Promise.resolve({
          ok: true,
          json: async () => ({ id: 'new-project-id' }),
        });
      }
    );

    renderWithTheme(<NewProject />);
    const pitchChoices = await screen.findAllByRole('checkbox', {
      name: 'Add to pitch queue',
    });
    expect(pitchChoices).toHaveLength(1);
    expect(pitchChoices[0]).not.toBeChecked();

    fireEvent.click(pitchChoices[0]);
    fireEvent.change(screen.getByLabelText('Project Title *'), {
      target: { value: 'New Project' },
    });
    fireEvent.change(screen.getByLabelText('Brief Description *'), {
      target: { value: 'New project description' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Project' }));

    await waitFor(() =>
      expect(defaultRouter.push).toHaveBeenCalledWith(
        '/projects/new-project-id/edit?eventId=event-1&eventId=event-2'
      )
    );
    const createCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url]) => url === '/api/projects'
    );
    // The pitch choice is saved with the project instead of in the URL.
    expect(createCall[1].body.getAll('pitchEventIds[]')).toEqual(['event-1']);
  });

  it('requires at least one track and carries multiple selected tracks to the editor', async () => {
    (global.fetch as jest.Mock).mockImplementation((input: RequestInfo | URL) =>
      Promise.resolve({
        ok: true,
        json: async () =>
          input === '/api/hackers'
            ? builders
            : input === '/api/events/project-options'
              ? [
                  {
                    id: 'event-1',
                    title: 'Judged Event',
                    chapterName: 'Boston',
                    selectedByDefault: false,
                    judging: {
                      tracks: [
                        {
                          id: 'track-1',
                          name: 'AI',
                          description: 'Build with AI',
                          questions: [],
                        },
                        {
                          id: 'track-hw',
                          name: 'Hardware',
                          description: 'Build physical things',
                          questions: [],
                        },
                      ],
                      submission: null,
                    },
                  },
                  {
                    id: 'event-2',
                    title: 'Other Judged Event',
                    chapterName: 'Boston',
                    selectedByDefault: false,
                    judging: {
                      tracks: [
                        {
                          id: 'track-2',
                          name: 'Tools',
                          description: null,
                          questions: [],
                        },
                      ],
                      submission: null,
                    },
                  },
                ]
              : { id: 'new-project-id' },
      })
    );
    renderWithTheme(<NewProject />);
    fireEvent.click(
      await screen.findByRole('checkbox', { name: /^judged event/i })
    );
    expect(screen.getByText('Build with AI')).toBeInTheDocument();
    expect(screen.getByText('Build physical things')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create Project' }));
    expect(mockToast.error).toHaveBeenCalledWith(
      'Choose at least one track for Judged Event'
    );
    expect(global.fetch).not.toHaveBeenCalledWith(
      '/api/projects',
      expect.anything()
    );

    fireEvent.click(screen.getByRole('checkbox', { name: /^AI/i }));
    fireEvent.click(screen.getByRole('checkbox', { name: /^Hardware/i }));
    expect(screen.getByRole('checkbox', { name: /^AI/i })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Hardware/i })).toBeChecked();

    fireEvent.click(
      screen.getByRole('checkbox', { name: /other judged event/i })
    );
    expect(screen.getByRole('checkbox', { name: /^Tools/i })).not.toBeChecked();

    fireEvent.click(screen.getByRole('checkbox', { name: /^judged event/i }));
    fireEvent.click(screen.getByRole('checkbox', { name: /^Hardware/i }));
    fireEvent.click(screen.getByRole('checkbox', { name: /^AI/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Create Project' }));
    await waitFor(() =>
      expect(defaultRouter.push).toHaveBeenCalledWith(
        '/projects/new-project-id/edit?eventId=event-1&judgingEventId=event-1&judgingTrackId=track-1&judgingTrackId=track-hw'
      )
    );
  });

  it('constrains long event names to the event card', async () => {
    const longTitle =
      'A very long current event title that must stay inside its project form card';
    (global.fetch as jest.Mock).mockImplementation(
      (input: RequestInfo | URL) => {
        if (input === '/api/events/project-options') {
          return Promise.resolve({
            ok: true,
            json: async () => [
              {
                id: 'event-long-title',
                title: longTitle,
                chapterName: 'Sundai Boston',
                image: null,
                selectedByDefault: false,
              },
            ],
          });
        }
        return Promise.resolve({ ok: true, json: async () => [] });
      }
    );

    renderWithTheme(<NewProject />);

    const title = await screen.findByText(longTitle);
    expect(title).toHaveClass('truncate');
    expect(title.parentElement).toHaveClass('min-w-0', 'flex-1');
    expect(title.closest('label')).toHaveClass('max-w-full', 'overflow-hidden');
    expect(title.closest('fieldset')).toHaveClass('min-w-0');
  });
});
