import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useUser } from '@clerk/nextjs';
import ProjectEdit from '../../src/app/projects/[projectId]/edit/page';
import { ThemeProvider } from '../../src/app/contexts/ThemeContext';

const mockUseUserContext = jest.fn();

// Mock UserContext to allow editing in tests
jest.mock('../../src/app/contexts/UserContext', () => ({
  useUserContext: () => mockUseUserContext(),
}));

// Mock Clerk
jest.mock('@clerk/nextjs', () => ({
  useUser: jest.fn(),
}));

// Mock Next.js router
const mockPush = jest.fn();
const mockRouter = { push: mockPush, back: jest.fn() };
const mockSearchParams = jest.fn(() => new URLSearchParams());
jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useParams: () => ({
    projectId: 'test-project-id',
  }),
  useSearchParams: () => mockSearchParams(),
}));

// The page now fetches directly via fetch; remove lib/api mocks

// Mock fetch
global.fetch = jest.fn();

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: {
    success: jest.fn(),
    error: jest.fn(),
    loading: jest.fn(() => 'toast-id'),
    dismiss: jest.fn(),
  },
}));

const mockUseUser = useUser as jest.MockedFunction<typeof useUser>;
const mockToast = require('react-hot-toast').default;

describe('ProjectEdit', () => {
  const mockProject = {
    id: 'test-project-id',
    title: 'Test Project',
    description: 'Test project description',
    status: 'ACTIVE',
    isStarred: false,
    thumbnail: { url: 'https://example.com/thumbnail.jpg' },
    githubUrl: 'https://github.com/test/project',
    demoUrl: 'https://demo.test.com',
    figmaUrl: 'https://figma.com/test',
    techTags: [
      { id: 'tech1', name: 'React' },
      { id: 'tech2', name: 'TypeScript' },
      { id: 'tech3', name: 'Node.js' },
    ],
    domainTags: [
      { id: 'dom1', name: 'Web Development' },
      { id: 'dom2', name: 'AI' },
    ],
    launchLead: {
      id: 'launch-lead-id',
      name: 'Launch Lead',
      email: 'lead@example.com',
    },
    participants: [
      {
        hacker: {
          id: 'participant-1',
          name: 'Participant 1',
          email: 'participant1@example.com',
        },
      },
    ],
    createdAt: '2023-01-01T00:00:00Z',
    updatedAt: '2023-01-01T00:00:00Z',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseUserContext.mockReturnValue({
      isAdmin: true,
      userInfo: {
        id: 'current-user-id',
        name: 'Current User',
        email: 'current@example.com',
        role: 'SITE_ADMIN',
      },
      loading: false,
    });
    mockSearchParams.mockReturnValue(new URLSearchParams());
    mockUseUser.mockReturnValue({
      isLoaded: true,
      isSignedIn: true,
      user: {
        id: 'current-user-id',
        emailAddresses: [{ emailAddress: 'current@example.com' }],
      },
    } as any);

    // Mock fetch for APIs
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: () => Promise.resolve([]),
    });
  });

  it.each([false, true])(
    'shows the judging lock to hackers and retains admin edits (admin=%s)',
    async isAdmin => {
      mockUseUserContext.mockReturnValue({
        isAdmin,
        userInfo: {
          id: 'launch-lead-id',
          role: isAdmin ? 'SITE_ADMIN' : 'HACKER',
        },
        loading: false,
      });
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ...mockProject, editLockedForJudging: true }),
      });
      render(
        <ThemeProvider>
          <ProjectEdit />
        </ThemeProvider>
      );
      if (isAdmin) {
        expect(
          await screen.findByDisplayValue('Test Project')
        ).toBeInTheDocument();
      } else {
        expect(
          await screen.findByText(
            'This project is locked for judging. You can edit it after judging ends.'
          )
        ).toBeInTheDocument();
        expect(
          screen.queryByDisplayValue('Test Project')
        ).not.toBeInTheDocument();
        expect(
          screen.getByRole('link', { name: 'View project' })
        ).toHaveAttribute('href', '/projects/test-project-id');
      }
    }
  );

  it('should render loading state initially', () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(new Promise(() => {}));

    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );

    // Spinner without role; assert presence by class
    expect(document.querySelector('.animate-spin')).toBeInTheDocument();
  });

  it.each([
    ['DRAFT', 'Publish', '', true],
    ['DRAFT', 'Publish', 'https://gitlab.com/team/project', true],
    ['APPROVED', 'Save Changes', '', true],
    ['DRAFT', 'Save Draft', '', false],
    ['DRAFT', 'Publish', 'github.com/team', false],
  ])(
    'validates the GitHub link when %s uses %s with %s',
    async (status, action, githubUrl, blocked) => {
      const project = { ...mockProject, status, githubUrl };
      (global.fetch as jest.Mock).mockImplementation(
        (input: RequestInfo | URL) => {
          const url = input.toString();
          return Promise.resolve({
            ok: true,
            json: async () =>
              url === '/api/projects/test-project-id'
                ? project
                : url.startsWith('/api/events/project-options')
                  ? [
                      {
                        id: 'event-required',
                        title: 'Required Event',
                        chapterName: 'Boston',
                        image: null,
                        selectedByDefault: true,
                        alreadyAdded: status === 'APPROVED',
                        requireGithubUrl: true,
                        judging: null,
                      },
                    ]
                  : url.endsWith('/edit')
                    ? project
                    : [],
          });
        }
      );
      render(
        <ThemeProvider>
          <ProjectEdit />
        </ThemeProvider>
      );
      await screen.findByRole('checkbox', { name: /Required Event/ });
      expect(
        screen.getByRole('textbox', { name: 'GitHub URL' })
      ).toHaveAttribute('aria-required', 'true');
      fireEvent.click(screen.getAllByRole('button', { name: action })[0]);
      if (blocked) {
        expect(mockToast.error).toHaveBeenCalledWith(
          'GitHub link is required. Enter a URL that contains github.com.'
        );
        expect(
          (global.fetch as jest.Mock).mock.calls.filter(
            ([, init]) => init?.method
          )
        ).toEqual([]);
        expect(mockPush).not.toHaveBeenCalled();
      } else {
        await waitFor(() => expect(mockPush).toHaveBeenCalled());
        expect(mockToast.error).not.toHaveBeenCalled();
      }
    }
  );

  it('should render project edit form when loaded', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockProject),
      }) // project
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) }) // tech tags
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) }) // domain tags
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) }); // hackers

    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );

    await screen.findByDisplayValue('Test Project');

    // Inputs are controlled; assert placeholders exist rather than exact values
    expect(screen.getByPlaceholderText('GitHub URL')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Demo URL')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Blog URL')).toBeInTheDocument();
  });

  it('should render form fields', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockProject),
      })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) });

    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );

    await waitFor(() => {
      // New UI uses placeholders instead of labels
      expect(screen.getByText('Title')).toBeInTheDocument();
    });

    expect(screen.getByPlaceholderText('GitHub URL')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Demo URL')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Blog URL')).toBeInTheDocument();
  });

  it('should render tech tags selector', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockProject),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockProject.techTags),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockProject.domainTags),
      })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) });

    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Tech Tags')).toBeInTheDocument();
    });
  });

  it('should render domain tags selector', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockProject),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockProject.techTags),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockProject.domainTags),
      })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) });

    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Domain Tags')).toBeInTheDocument();
    });
  });

  it('should render team management section', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockProject),
      })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) });

    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Team Members')).toBeInTheDocument();
    });

    // There may be multiple badges; at least one should exist
    expect(screen.getAllByText('Launch Lead').length).toBeGreaterThan(0);
  });

  it('should handle form submission', async () => {
    (global.fetch as jest.Mock).mockImplementation((input: RequestInfo | URL) =>
      Promise.resolve({
        ok: true,
        json: async () =>
          input.toString().startsWith('/api/projects/test-project-id')
            ? mockProject
            : [],
      })
    );

    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );

    await screen.findByDisplayValue('Test Project');

    const submitButton = screen.getAllByRole('button', {
      name: /save changes/i,
    })[0];
    fireEvent.click(submitButton);

    await waitFor(() => {
      const calls = (global.fetch as jest.Mock).mock.calls as any[];
      const hasPatch = calls.some(
        ([url, init]) =>
          /\/api\/projects\/.*\/edit/.test(url) && init?.method === 'PATCH'
      );
      expect(hasPatch).toBe(true);
    });
  });

  it('still saves when the GitHub link warning is showing', async () => {
    (global.fetch as jest.Mock).mockImplementation(
      (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url.startsWith('https://api.github.com/')) {
          return Promise.resolve({
            ok: false,
            status: 404,
            json: async () => ({}),
          });
        }
        return Promise.resolve({
          ok: true,
          json: async () =>
            url.startsWith('/api/projects/test-project-id') ? mockProject : [],
        });
      }
    );

    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );

    await screen.findByDisplayValue('Test Project');
    fireEvent.change(screen.getByLabelText('GitHub URL'), {
      target: { value: 'https://github.com/example/private-repo' },
    });
    expect(
      await screen.findByText(/cannot be found or is private/i, undefined, {
        timeout: 2000,
      })
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getAllByRole('button', { name: /save changes/i })[0]
    );

    await waitFor(() => {
      const calls = (global.fetch as jest.Mock).mock.calls as any[];
      expect(
        calls.some(
          ([url, init]) =>
            /\/api\/projects\/.*\/edit/.test(url) && init?.method === 'PATCH'
        )
      ).toBe(true);
    });
  });

  it('should handle error state', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      text: () => Promise.resolve('error'),
    });

    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/projects');
    });
  });

  it('shows only Publish and returns to pitch for contextual drafts', async () => {
    mockSearchParams.mockReturnValue(
      new URLSearchParams(
        'eventId=event-1&sourceEventId=event-1&returnTo=%2Fevents%2Fboston%2Fbuild-night%3Ftab%3Dpitch'
      )
    );
    const draftProject = { ...mockProject, status: 'DRAFT' };
    (global.fetch as jest.Mock).mockImplementation(
      (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url === '/api/projects/test-project-id') {
          return Promise.resolve({ ok: true, json: async () => draftProject });
        }
        if (url === '/api/events/project-options?projectId=test-project-id') {
          return Promise.resolve({
            ok: true,
            // The source can stop being current before the user publishes.
            json: async () => [],
          });
        }
        if (url === '/api/projects/test-project-id/submit') {
          return Promise.resolve({
            ok: true,
            json: async () => ({ ...draftProject, status: 'APPROVED' }),
          });
        }
        if (url === '/api/projects/test-project-id/edit') {
          return Promise.resolve({ ok: true, json: async () => draftProject });
        }
        return Promise.resolve({ ok: true, json: async () => [] });
      }
    );

    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );

    const publishButtons = await screen.findAllByRole('button', {
      name: 'Publish',
    });
    await screen.findByDisplayValue('Test Project');
    expect(
      screen.queryByRole('button', { name: 'Save Draft' })
    ).not.toBeInTheDocument();
    fireEvent.click(publishButtons[0]);

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(
        '/events/boston/build-night?tab=pitch'
      )
    );
    const submitCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url]) => url === '/api/projects/test-project-id/submit'
    );
    expect(JSON.parse(submitCall[1].body)).toEqual({
      status: 'APPROVED',
      eventIds: [],
      removedEventIds: [],
      pitchEventIds: [],
    });
  });

  it('checks the saved pitch queue choice for a contextual draft', async () => {
    mockSearchParams.mockReturnValue(
      new URLSearchParams('eventId=event-1&sourceEventId=event-1')
    );
    const draftProject = { ...mockProject, status: 'DRAFT' };
    (global.fetch as jest.Mock).mockImplementation(
      (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url === '/api/projects/test-project-id') {
          return Promise.resolve({ ok: true, json: async () => draftProject });
        }
        if (url === '/api/events/project-options?projectId=test-project-id') {
          return Promise.resolve({
            ok: true,
            json: async () => [
              {
                id: 'event-1',
                title: 'Boston Build Night',
                chapterName: 'Sundai Boston',
                image: null,
                alreadyAdded: true,
                selectedByDefault: true,
                pitchQueueOpen: true,
                pitchAdded: false,
                pitchRequested: true,
              },
            ],
          });
        }
        if (url === '/api/projects/test-project-id/submit') {
          return Promise.resolve({
            ok: true,
            json: async () => ({ ...draftProject, status: 'APPROVED' }),
          });
        }
        if (url === '/api/projects/test-project-id/edit') {
          return Promise.resolve({ ok: true, json: async () => draftProject });
        }
        return Promise.resolve({ ok: true, json: async () => [] });
      }
    );

    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );

    expect(
      await screen.findByRole('checkbox', { name: 'Add to pitch queue' })
    ).toBeChecked();
    await screen.findByDisplayValue('Test Project');
    fireEvent.click(screen.getAllByRole('button', { name: 'Publish' })[0]);

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith('/pitch/event-1')
    );
    const submitCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url]) => url === '/api/projects/test-project-id/submit'
    );
    expect(JSON.parse(submitCall[1].body)).toEqual({
      status: 'APPROVED',
      eventIds: ['event-1'],
      removedEventIds: [],
      pitchEventIds: ['event-1'],
    });
  });

  it('saves a new draft whose long description is still empty', async () => {
    const draftProject = { ...mockProject, status: 'DRAFT', description: null };
    (global.fetch as jest.Mock).mockImplementation(
      (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url === '/api/projects/test-project-id') {
          return Promise.resolve({ ok: true, json: async () => draftProject });
        }
        if (url === '/api/projects/test-project-id/edit') {
          return Promise.resolve({ ok: true, json: async () => draftProject });
        }
        return Promise.resolve({ ok: true, json: async () => [] });
      }
    );

    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );

    await screen.findByDisplayValue('Test Project');
    fireEvent.click(screen.getAllByRole('button', { name: 'Save Draft' })[0]);

    await waitFor(() => {
      const editCall = (global.fetch as jest.Mock).mock.calls.find(
        ([url, init]) =>
          url === '/api/projects/test-project-id/edit' &&
          init?.method === 'PATCH'
      );
      expect(editCall).toBeDefined();
      expect(editCall[1].body.get('description')).toBe('');
    });
  });

  it.each([false, true])(
    'keeps a saved draft event selected when reopened and published (judged=%s)',
    async judged => {
      const draft = { ...mockProject, status: 'DRAFT' };
      let stored = false;
      const option = () => ({
        id: 'event-draft',
        title: 'Draft Event',
        chapterName: 'Boston',
        image: null,
        selectedByDefault: stored,
        alreadyAdded: stored,
        judging: judged
          ? {
              tracks: [
                { id: 'track-1', name: 'AI', questions: [], description: null },
              ],
              submission: {
                trackIds: ['track-1'],
                answersByTrack: { 'track-1': {} },
                additionalInfo: 'Saved details',
              },
            }
          : null,
      });
      mockSearchParams.mockReturnValue(
        new URLSearchParams('eventId=event-draft')
      );
      (global.fetch as jest.Mock).mockImplementation(
        (input: RequestInfo | URL, init?: RequestInit) => {
          const url = input.toString();
          if (url.endsWith('/submit'))
            stored = JSON.parse(init!.body as string).eventIds.includes(
              'event-draft'
            );
          return Promise.resolve({
            ok: true,
            json: async () =>
              url.startsWith('/api/events/project-options')
                ? [option()]
                : url.startsWith('/api/projects/test-project-id')
                  ? draft
                  : [],
          });
        }
      );
      const first = render(
        <ThemeProvider>
          <ProjectEdit />
        </ThemeProvider>
      );
      expect(
        await screen.findByRole('checkbox', { name: /Draft Event/ })
      ).toBeChecked();
      fireEvent.click(screen.getAllByRole('button', { name: 'Save Draft' })[0]);
      await waitFor(() =>
        expect(mockPush).toHaveBeenCalledWith('/projects/test-project-id')
      );
      const saveCall = (global.fetch as jest.Mock).mock.calls.find(([url]) =>
        url.endsWith('/submit')
      );
      expect(JSON.parse(saveCall[1].body)).toEqual({
        status: 'DRAFT',
        eventIds: ['event-draft'],
        removedEventIds: [],
        pitchEventIds: [],
      });
      first.unmount();
      mockSearchParams.mockReturnValue(new URLSearchParams());
      mockPush.mockClear();
      render(
        <ThemeProvider>
          <ProjectEdit />
        </ThemeProvider>
      );
      expect(
        await screen.findByRole('checkbox', { name: /Draft Event/ })
      ).toBeChecked();
      if (judged)
        expect(screen.getByRole('checkbox', { name: /^AI$/i })).toBeChecked();
      fireEvent.click(screen.getAllByRole('button', { name: 'Publish' })[0]);
      await waitFor(() =>
        expect(mockPush).toHaveBeenCalledWith('/projects/test-project-id')
      );
      const calls = (global.fetch as jest.Mock).mock.calls.filter(([url]) =>
        url.endsWith('/submit')
      );
      expect(JSON.parse(calls[calls.length - 1][1].body)).toMatchObject({
        status: 'APPROVED',
        eventIds: ['event-draft'],
      });
    }
  );

  it('blocks draft save and publish if saved event selections cannot be loaded', async () => {
    let failEvents!: (reason: Error) => void;
    const eventRequest = new Promise((_resolve, reject) => {
      failEvents = reject;
    });
    (global.fetch as jest.Mock).mockImplementation(
      (input: RequestInfo | URL) =>
        input.toString().startsWith('/api/events/project-options')
          ? eventRequest
          : Promise.resolve({
              ok: true,
              json: async () =>
                input === '/api/projects/test-project-id'
                  ? { ...mockProject, status: 'DRAFT' }
                  : [],
            })
    );
    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );
    await screen.findByDisplayValue('Test Project');
    for (const button of screen.getAllByRole('button', {
      name: /^(Save Draft|Publish)$/,
    })) {
      expect(button).toBeDisabled();
    }
    failEvents(new Error('Event request failed'));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(
        'Unable to load events. Reload the page before saving.'
      )
    );
    for (const button of screen.getAllByRole('button', {
      name: /^(Save Draft|Publish)$/,
    })) {
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(
      (global.fetch as jest.Mock).mock.calls.filter(([, init]) => init?.method)
    ).toEqual([]);
  });

  it('shows current events and adds an approved project to a new event', async () => {
    const approvedProject = { ...mockProject, status: 'APPROVED' };
    const fetchMock = global.fetch as jest.Mock;
    fetchMock.mockImplementation(
      (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input.toString();
        if (url === '/api/projects/test-project-id') {
          return Promise.resolve({
            ok: true,
            json: async () => approvedProject,
          });
        }
        if (url === '/api/events/project-options?projectId=test-project-id') {
          return Promise.resolve({
            ok: true,
            json: async () => [
              {
                id: 'event-added',
                title: 'Boston Build Night',
                chapterName: 'Sundai Boston',
                image: null,
                alreadyAdded: true,
                selectedByDefault: true,
                pitchQueueOpen: true,
                pitchAdded: true,
              },
              {
                id: 'event-new',
                title: 'Cambridge Build Night',
                chapterName: 'Sundai Cambridge',
                image: null,
                alreadyAdded: false,
                selectedByDefault: false,
                pitchQueueOpen: true,
                pitchAdded: false,
              },
            ],
          });
        }
        if (
          url === '/api/projects/test-project-id/edit' &&
          init?.method === 'PATCH'
        ) {
          return Promise.resolve({
            ok: true,
            json: async () => approvedProject,
          });
        }
        if (
          url === '/api/projects/test-project-id/submit' &&
          init?.method === 'PATCH'
        ) {
          return Promise.resolve({
            ok: true,
            json: async () => approvedProject,
          });
        }
        return Promise.resolve({ ok: true, json: async () => [] });
      }
    );

    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );

    const existingEvent = await screen.findByRole('checkbox', {
      name: /boston build night/i,
    });
    const newEvent = screen.getByRole('checkbox', {
      name: /cambridge build night/i,
    });
    expect(existingEvent).toBeChecked();
    expect(existingEvent).toBeEnabled();
    expect(newEvent).not.toBeChecked();
    expect(
      screen.getByRole('img', { name: 'Cambridge Build Night event' })
    ).toHaveAttribute('src', expect.stringContaining('sundai_logo'));

    expect(
      screen.queryByRole('checkbox', { name: 'Add to pitch queue' })
    ).not.toBeInTheDocument();
    await userEvent.click(newEvent);
    const pitchChoice = screen.getByRole('checkbox', {
      name: 'Add to pitch queue',
    });
    expect(pitchChoice).not.toBeChecked();
    await userEvent.click(pitchChoice);
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Save Changes' })[0]
    );

    await waitFor(() => {
      const submitCall = fetchMock.mock.calls.find(
        ([url, options]) =>
          url === '/api/projects/test-project-id/submit' &&
          options?.method === 'PATCH'
      );
      expect(JSON.parse(submitCall[1].body)).toEqual({
        status: 'APPROVED',
        eventIds: ['event-added', 'event-new'],
        removedEventIds: [],
        pitchEventIds: ['event-new'],
      });
    });
  });

  it('removes an approved project from an existing event', async () => {
    const approvedProject = { ...mockProject, status: 'APPROVED' };
    const fetchMock = global.fetch as jest.Mock;
    fetchMock.mockImplementation(
      (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input.toString();
        if (url === '/api/projects/test-project-id') {
          return Promise.resolve({
            ok: true,
            json: async () => approvedProject,
          });
        }
        if (url === '/api/events/project-options?projectId=test-project-id') {
          return Promise.resolve({
            ok: true,
            json: async () => [
              {
                id: 'event-added',
                title: 'Boston Build Night',
                chapterName: 'Sundai Boston',
                image: null,
                alreadyAdded: true,
                selectedByDefault: true,
              },
            ],
          });
        }
        if (
          url === '/api/projects/test-project-id/edit' ||
          (url === '/api/projects/test-project-id/submit' &&
            init?.method === 'PATCH')
        ) {
          return Promise.resolve({
            ok: true,
            json: async () => approvedProject,
          });
        }
        return Promise.resolve({ ok: true, json: async () => [] });
      }
    );

    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );

    const existingEvent = await screen.findByRole('checkbox', {
      name: /boston build night/i,
    });
    await userEvent.click(existingEvent);
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Save Changes' })[0]
    );

    await waitFor(() => {
      const submitCall = fetchMock.mock.calls.find(
        ([url, options]) =>
          url === '/api/projects/test-project-id/submit' &&
          options?.method === 'PATCH'
      );
      expect(JSON.parse(submitCall[1].body)).toEqual({
        status: 'APPROVED',
        eventIds: [],
        removedEventIds: ['event-added'],
        pitchEventIds: [],
      });
    });
  });

  it('carries multiple initial tracks to the editor, saves multi-track answers, and blocks saving or publishing when none are selected', async () => {
    mockSearchParams.mockReturnValue(
      new URLSearchParams(
        'eventId=event-1&judgingEventId=event-1&judgingTrackId=track-1&judgingTrackId=track-2'
      )
    );
    (global.fetch as jest.Mock).mockImplementation((input: RequestInfo | URL) =>
      Promise.resolve({
        ok: true,
        json: async () =>
          input === '/api/projects/test-project-id'
            ? { ...mockProject, status: 'DRAFT' }
            : input === '/api/events/project-options?projectId=test-project-id'
              ? [
                  {
                    id: 'event-1',
                    title: 'Judged Event',
                    chapterName: 'Boston',
                    selectedByDefault: false,
                    judging: {
                      submission: null,
                      tracks: [
                        {
                          id: 'track-1',
                          name: 'AI',
                          description: 'AI description',
                          questions: [
                            {
                              id: 'q1',
                              prompt: 'How did you use AI?',
                              required: true,
                            },
                          ],
                        },
                        {
                          id: 'track-2',
                          name: 'Tools',
                          description: 'Tools description',
                          questions: [
                            {
                              id: 'q1',
                              prompt: 'Who is this tool for?',
                              required: true,
                            },
                          ],
                        },
                      ],
                    },
                  },
                ]
              : [],
      })
    );
    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );
    const aiTrack = await screen.findByRole('checkbox', { name: /^AI/i });
    const toolsTrack = screen.getByRole('checkbox', { name: /^Tools/i });
    expect(aiTrack).toBeChecked();
    expect(toolsTrack).toBeChecked();
    expect(screen.getByText('AI questions')).toBeInTheDocument();
    expect(screen.getByText('Tools questions')).toBeInTheDocument();

    fireEvent.click(aiTrack);
    fireEvent.click(toolsTrack);
    fireEvent.click(screen.getAllByRole('button', { name: 'Save Draft' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Publish' })[0]);
    expect(
      (global.fetch as jest.Mock).mock.calls.filter(([, init]) => init?.method)
    ).toEqual([]);
    expect(mockPush).not.toHaveBeenCalled();

    fireEvent.click(aiTrack);
    fireEvent.click(toolsTrack);
    fireEvent.change(
      screen.getByRole('textbox', { name: 'AI: How did you use AI?' }),
      { target: { value: 'Fine-tuned model' } }
    );
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Tools: Who is this tool for?' }),
      { target: { value: 'Developers' } }
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Additional info' }), {
      target: { value: 'Open source' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save Draft' })[0]);

    await waitFor(() => {
      const judgingCall = (global.fetch as jest.Mock).mock.calls.find(
        ([url, init]) =>
          url === '/api/projects/test-project-id/judging' &&
          init?.method === 'PUT'
      );
      expect(judgingCall).toBeDefined();
      expect(JSON.parse(judgingCall[1].body)).toEqual({
        eventId: 'event-1',
        trackIds: ['track-1', 'track-2'],
        answersByTrack: {
          'track-1': { q1: 'Fine-tuned model' },
          'track-2': { q1: 'Developers' },
        },
        additionalInfo: 'Open source',
      });
    });
  });

  it('should handle missing optional fields gracefully', async () => {
    const projectWithMissingFields = {
      ...mockProject,
      description: null,
      githubUrl: null,
      demoUrl: null,
      figmaUrl: null,
      techTags: [],
      domainTags: [],
      participants: [],
    };

    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(projectWithMissingFields),
      })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) });

    render(
      <ThemeProvider>
        <ProjectEdit />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('Test Project')).toBeInTheDocument();
    });

    // Should not crash and should render basic form
    expect(screen.getByText('Title')).toBeInTheDocument();
  });
});
