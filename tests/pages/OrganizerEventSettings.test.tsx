import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockUseTheme = jest.fn();
const mockPush = jest.fn();
const mockRefresh = jest.fn();

jest.mock('../../src/app/contexts/ThemeContext', () => ({
  useTheme: () => mockUseTheme(),
}));

jest.mock('next/navigation', () => ({
  useParams: () => ({ eventId: 'event-ai-build-night' }),
  usePathname: () => '/organizer/events/event-ai-build-night/settings',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({
    push: mockPush,
    replace: jest.fn(),
    prefetch: jest.fn(),
    back: jest.fn(),
    forward: jest.fn(),
    refresh: mockRefresh,
  }),
}));

type PageComponent = React.ComponentType;

const eventSettings = {
  id: 'event-ai-build-night',
  title: 'AI Build Night',
  slug: 'ai-build-night',
  visibility: 'PUBLIC',
  status: 'PUBLISHED',
  timezone: 'America/New_York',
  publicStatus: 'OPEN',
  chapter: {
    id: 'chapter-boston',
    name: 'Sundai Boston',
    slug: 'boston',
    timezone: 'America/New_York',
  },
  description: 'Public builder night description.',
  publicLocation: 'Boston, MA',
  startTime: '2026-07-12T14:00:00.000Z',
  endTime: '2026-07-13T02:00:00.000Z',
  publicProgramLabel: 'Prototype sprint',
  publicSponsorText: 'Hosted with public sponsor copy.',
  publicExpertText: 'Public expert context.',
  approvedDetailsJson: {
    address: '123 Private Lab Street',
    details: 'Bring a laptop and use the side entrance.',
    doorCode: 'Blue door code 2468',
    toolkitUrl: 'https://example.com/private-toolkit',
  },
  applicationQuestionsJson: [
    {
      id: 'project-plan',
      label: 'What are you planning to build?',
      type: 'TEXTAREA',
      required: true,
      order: 0,
    },
  ],
  capacity: 40,
  approvedCount: 32,
  applicationMode: 'REQUIRES_APPROVAL',
  applicationsOpen: true,
  requireGithubUrl: false,
  applicationsClosedAt: null,
  applicationsCloseReason: null,
  autoPromoteWaitlist: false,
  confirmationMessage: 'You are approved for AI Build Night.',
  waitlistMessage: 'You are on the waitlist for AI Build Night.',
  declineMessage: 'We cannot accommodate this application.',
  staff: [
    {
      id: 'staff-mc',
      role: 'MC',
      hacker: {
        id: 'hacker-mc',
        name: 'Morgan MC',
      },
    },
  ],
};

const closedEventSettings = {
  ...eventSettings,
  applicationsOpen: false,
  applicationsClosedAt: '2026-07-01T18:30:00.000Z',
  applicationsCloseReason: 'Capacity reached for this format',
  autoPromoteWaitlist: true,
  publicStatus: 'CLOSED',
};

const draftEventSettings = {
  ...eventSettings,
  status: 'DRAFT',
  canDelete: true,
};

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

function mockEventFetch(event = eventSettings) {
  global.fetch = jest.fn((input: RequestInfo | URL) => {
    const url = requestUrl(input);
    if (url.endsWith('/locations'))
      return jsonResponse({ config: null, questions: [] });

    if (url === `/api/events/${event.id}/workspace`) {
      return jsonResponse({
        capabilities: { administerEvent: true, editEventSettings: true },
      });
    }

    if (url === `/api/events/${event.id}?management=true`) {
      return jsonResponse(event);
    }

    return jsonResponse({});
  }) as jest.Mock;
}

function mockForbiddenFetch() {
  global.fetch = jest.fn(() =>
    jsonResponse(
      { error: 'You do not have permission to view this page.' },
      403
    )
  ) as jest.Mock;
}

function renderSettingsPage(eventId = eventSettings.id) {
  const OrganizerEventSettingsPage = loadPage(
    '/organizer/events/[eventId]/settings',
    '../../src/app/organizer/events/[eventId]/settings/page'
  );

  render(<OrganizerEventSettingsPage />);
}

function patchBodyForEvent(eventId = eventSettings.id) {
  const patchCall = (global.fetch as jest.Mock).mock.calls.find(
    ([input, init]: [RequestInfo | URL, RequestInit | undefined]) =>
      requestUrl(input) === `/api/events/${eventId}` && init?.method === 'PATCH'
  );

  if (!patchCall) return null;

  const body = patchCall[1]?.body;
  return typeof body === 'string' ? JSON.parse(body) : null;
}

function topSaveSettingsButton() {
  return screen
    .getAllByRole('button', { name: /save settings/i })
    .find(button => button.getAttribute('form') === 'event-settings-form');
}

async function expectSomeText(...patterns: RegExp[]) {
  await waitFor(() => {
    expect(
      patterns.some(pattern => screen.queryAllByText(pattern).length > 0)
    ).toBe(true);
  });
}

describe('/organizer/events/[eventId]/settings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseTheme.mockReturnValue({ isDarkMode: false });
    mockEventFetch();
  });

  it('loads and saves the Sundai Survival Guide URL', async () => {
    mockEventFetch({
      ...eventSettings,
      guideUrl: 'https://docs.google.com/presentation/d/existing/edit',
    } as typeof eventSettings);
    renderSettingsPage();
    const input = await screen.findByLabelText('Sundai Survival Guide URL');
    expect(input).toHaveValue(
      'https://docs.google.com/presentation/d/existing/edit'
    );
    fireEvent.change(input, {
      target: {
        value: 'https://docs.google.com/presentation/d/updated/edit',
      },
    });
    fireEvent.click(topSaveSettingsButton()!);
    await waitFor(() =>
      expect(patchBodyForEvent(eventSettings.id)).toEqual(
        expect.objectContaining({
          guideUrl: 'https://docs.google.com/presentation/d/updated/edit',
        })
      )
    );
  });

  it.each([false, true])(
    'loads and changes the GitHub requirement from %s',
    async requireGithubUrl => {
      mockEventFetch({ ...eventSettings, requireGithubUrl });
      renderSettingsPage();
      const toggle = await screen.findByRole('checkbox', {
        name: 'Require GitHub URL',
      });
      expect(toggle).toHaveProperty('checked', requireGithubUrl);
      fireEvent.click(toggle);
      fireEvent.click(topSaveSettingsButton()!);
      await waitFor(() =>
        expect(patchBodyForEvent(eventSettings.id)).toEqual(
          expect.objectContaining({ requireGithubUrl: !requireGithubUrl })
        )
      );
    }
  );

  it.each(['admin', 'MC'])(
    'lets an %s add options to a saved checkbox group without changing its ID',
    async role => {
      const field = {
        id: 'interests',
        label: 'Interests',
        type: 'MULTI_SELECT',
        required: false,
        order: 0,
        options: [{ label: 'Design', value: 'design' }],
      };
      global.fetch = jest.fn((input: RequestInfo | URL) => {
        const url = requestUrl(input);
        if (url.endsWith('/locations'))
          return jsonResponse({ config: null, questions: [] });
        if (url.endsWith('/workspace')) {
          return jsonResponse({
            capabilities: {
              administerEvent: role === 'admin',
              editEventSettings: true,
            },
          });
        }
        if (url.endsWith('?management=true')) {
          return jsonResponse({
            ...eventSettings,
            canAdminister: role === 'admin',
            applicationQuestionsJson: [field],
          });
        }
        // A saved event copy must take precedence over its chapter template.
        if (url.includes('/api/application-templates')) {
          return jsonResponse([
            {
              id: 'chapter-template',
              name: 'Chapter',
              scope: 'CHAPTER',
              isActive: true,
              fields: [field],
            },
          ]);
        }
        return jsonResponse({});
      }) as jest.Mock;
      renderSettingsPage();
      fireEvent.click(
        await screen.findByRole('button', {
          name: 'Edit application question Interests',
        })
      );
      expect(screen.getByLabelText('Edit question options')).toHaveValue(
        'design=Design'
      );
      fireEvent.change(screen.getByLabelText('Edit question options'), {
        target: { value: 'design=Design\ncode=Code' },
      });
      expect(screen.getByText('You have unsaved changes')).toBeInTheDocument();
      fireEvent.click(topSaveSettingsButton()!);
      await screen.findByText('Event settings saved');
      expect(patchBodyForEvent()?.applicationQuestionsJson).toEqual([
        {
          ...field,
          helpText: null,
          placeholder: null,
          options: [
            { label: 'Design', value: 'design' },
            { label: 'Code', value: 'code' },
          ],
        },
      ]);
      if (role === 'MC')
        expect(patchBodyForEvent()).not.toHaveProperty('staff');
      expect(
        screen.queryByText('You have unsaved changes')
      ).not.toBeInTheDocument();
      fireEvent.click(
        screen.getByRole('button', {
          name: 'Edit application question Interests',
        })
      );
      fireEvent.click(
        screen.getByRole('button', {
          name: 'Edit application question Interests',
        })
      );
      expect(screen.getByLabelText('Edit question options')).toHaveValue(
        'design=Design\ncode=Code'
      );
    }
  );

  it('blocks invalid options in a saved checkbox group and keeps the edit', async () => {
    mockEventFetch({
      ...eventSettings,
      applicationQuestionsJson: [
        {
          id: 'interests',
          label: 'Interests',
          type: 'MULTI_SELECT',
          required: false,
          order: 0,
          options: [{ label: 'Design', value: 'design' }],
        },
      ],
    } as typeof eventSettings);
    renderSettingsPage();
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Edit application question Interests',
      })
    );
    fireEvent.change(screen.getByLabelText('Edit question options'), {
      target: { value: '' },
    });
    fireEvent.click(topSaveSettingsButton()!);
    expect(
      await screen.findByText(
        /Unable to save event settings.*Enter at least one option/
      )
    ).toBeInTheDocument();
    expect(patchBodyForEvent()).toBeNull();
    expect(screen.getByLabelText('Edit question options')).toHaveValue('');
  });

  it.each(['SELECT', 'MULTI_SELECT'])(
    'adds and saves a %s choice group from event settings',
    async type => {
      renderSettingsPage();
      const label = await screen.findByLabelText('Custom question label');
      fireEvent.change(label, { target: { value: 'Interests' } });
      fireEvent.change(screen.getByLabelText('Custom question type'), {
        target: { value: type },
      });
      fireEvent.change(screen.getByLabelText('Custom question options'), {
        target: { value: 'design=Design\ncode=Code' },
      });
      fireEvent.click(
        screen.getByRole('button', { name: /add custom question/i })
      );
      fireEvent.click(topSaveSettingsButton()!);
      await waitFor(() =>
        expect(patchBodyForEvent()?.applicationQuestionsJson).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              label: 'Interests',
              type,
              options: [
                { label: 'Design', value: 'design' },
                { label: 'Code', value: 'code' },
              ],
            }),
          ])
        )
      );
    }
  );

  it.each(['top', 'bottom'])(
    'saves a completed checkbox draft with the %s Save settings button',
    async position => {
      renderSettingsPage();
      fireEvent.change(await screen.findByLabelText('Custom question label'), {
        target: { value: 'Interests' },
      });
      fireEvent.change(screen.getByLabelText('Custom question type'), {
        target: { value: 'MULTI_SELECT' },
      });
      fireEvent.change(screen.getByLabelText('Custom question options'), {
        target: { value: 'Design\nCode' },
      });
      expect(screen.getByText('You have unsaved changes')).toBeInTheDocument();
      const save = screen.getAllByRole('button', { name: /save settings/i })[
        position === 'top' ? 0 : 1
      ];
      fireEvent.click(save);
      await screen.findByText('Event settings saved');
      expect(patchBodyForEvent()?.applicationQuestionsJson).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            label: 'Interests',
            type: 'MULTI_SELECT',
            options: [
              { label: 'Design', value: 'Design' },
              { label: 'Code', value: 'Code' },
            ],
          }),
        ])
      );
      expect(screen.getByLabelText('Custom question label')).toHaveValue('');
      expect(
        screen.getByLabelText('Drag application question Interests')
      ).toBeInTheDocument();
      expect(
        screen.queryByText('You have unsaved changes')
      ).not.toBeInTheDocument();
      fireEvent.click(save);
      await waitFor(() => {
        const patches = (global.fetch as jest.Mock).mock.calls.filter(
          ([, init]) => init?.method === 'PATCH'
        );
        expect(patches).toHaveLength(2);
        expect(
          JSON.parse(patches[1][1].body).applicationQuestionsJson.filter(
            (field: { label: string }) => field.label === 'Interests'
          )
        ).toHaveLength(1);
      });
    }
  );

  it('blocks an incomplete checkbox draft without discarding it', async () => {
    renderSettingsPage();
    fireEvent.change(await screen.findByLabelText('Custom question label'), {
      target: { value: 'Interests' },
    });
    fireEvent.change(screen.getByLabelText('Custom question type'), {
      target: { value: 'MULTI_SELECT' },
    });
    fireEvent.click(
      screen.getAllByRole('button', { name: /save settings/i })[1]
    );
    expect(
      await screen.findByText(
        /Unable to save event settings.*Enter at least one option/
      )
    ).toBeInTheDocument();
    expect(patchBodyForEvent()).toBeNull();
    expect(screen.getByLabelText('Custom question label')).toHaveValue(
      'Interests'
    );
  });

  it('shows application mode, capacity, waitlist toggle state, and public status for authorized organizers', async () => {
    renderSettingsPage();

    await expectSomeText(/ai build night/i);
    await expectSomeText(/requires approval/i, /approval required/i);
    await expectSomeText(/applications? open/i, /open for applications/i);
    expect(await screen.findByLabelText(/^capacity$/i)).toHaveValue(40);
    expect(screen.queryByText(/capacity 40/i)).not.toBeInTheDocument();
    await expectSomeText(/auto-promote waitlist/i, /waitlist auto-promotion/i);

    const waitlistToggle = screen.getByRole('checkbox', {
      name: /auto-promote waitlist|waitlist auto-promotion/i,
    });
    expect(waitlistToggle).not.toBeChecked();
  });

  it('shows closed application state and close reason separately from published visibility', async () => {
    mockEventFetch(closedEventSettings);

    renderSettingsPage();

    await expectSomeText(/published/i, /public/i);
    await expectSomeText(/applications? closed/i, /closed for applications/i);
    await expectSomeText(/capacity reached for this format/i);

    const waitlistToggle = screen.getByRole('checkbox', {
      name: /auto-promote waitlist|waitlist auto-promotion/i,
    });
    expect(waitlistToggle).toBeChecked();
  });

  it('deletes draft events and returns to the organizer event list', async () => {
    window.confirm = jest.fn().mockReturnValue(true);
    global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      if (url.endsWith('/locations'))
        return jsonResponse({ config: null, questions: [] });

      if (url === `/api/events/${draftEventSettings.id}/workspace`) {
        return jsonResponse({
          capabilities: { administerEvent: true, editEventSettings: true },
        });
      }

      if (url === `/api/events/${draftEventSettings.id}?management=true`) {
        return jsonResponse(draftEventSettings);
      }
      if (
        url === `/api/events/${draftEventSettings.id}` &&
        init?.method === 'DELETE'
      ) {
        return jsonResponse({}, 204);
      }

      return jsonResponse({});
    }) as jest.Mock;

    renderSettingsPage(draftEventSettings.id);

    await screen.findByRole('heading', { name: /ai build night/i });

    fireEvent.click(screen.getByRole('button', { name: /delete draft/i }));

    expect(window.confirm).toHaveBeenCalledWith(
      'Delete this draft event? This cannot be undone.'
    );
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        `/api/events/${draftEventSettings.id}`,
        { method: 'DELETE' }
      );
      expect(mockPush).toHaveBeenCalledWith('/events');
      expect(mockRefresh).toHaveBeenCalled();
    });
  });

  it('does not show delete draft for published events', async () => {
    renderSettingsPage();

    await screen.findByRole('heading', { name: /ai build night/i });
    expect(
      screen.queryByRole('button', { name: /delete draft/i })
    ).not.toBeInTheDocument();
  });

  it('shows a header save action and only flags settings after they change', async () => {
    renderSettingsPage();

    const titleInput = await screen.findByLabelText(/title/i);
    expect(screen.getByLabelText(/timezone/i)).toHaveValue('America/New_York');
    expect(topSaveSettingsButton()).toBeInTheDocument();
    expect(
      screen.queryByText(/you have unsaved changes/i)
    ).not.toBeInTheDocument();

    fireEvent.change(titleInput, {
      target: { value: 'Updated AI Build Night' },
    });

    expect(screen.getByText(/you have unsaved changes/i)).toBeInTheDocument();

    fireEvent.change(titleInput, {
      target: { value: eventSettings.title },
    });
    expect(
      screen.queryByText(/you have unsaved changes/i)
    ).not.toBeInTheDocument();

    fireEvent.change(titleInput, {
      target: { value: 'Updated AI Build Night' },
    });
    fireEvent.click(topSaveSettingsButton()!);

    await waitFor(() => {
      expect(
        screen.queryByText(/you have unsaved changes/i)
      ).not.toBeInTheDocument();
    });
  });

  it('saves close controls and auto-promote waitlist toggle changes from organizer settings', async () => {
    global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      if (url.endsWith('/locations'))
        return jsonResponse({ config: null, questions: [] });

      if (url === `/api/events/${eventSettings.id}/workspace`) {
        return jsonResponse({
          capabilities: { administerEvent: true, editEventSettings: true },
        });
      }

      if (url === `/api/events/${eventSettings.id}?management=true`) {
        return jsonResponse(eventSettings);
      }

      if (
        url === `/api/events/${eventSettings.id}` &&
        init?.method === 'PATCH'
      ) {
        return jsonResponse({
          ...eventSettings,
          applicationsOpen: false,
          autoPromoteWaitlist: true,
        });
      }

      return jsonResponse({});
    }) as jest.Mock;

    renderSettingsPage();

    const applicationsOpenToggle = await screen.findByRole('checkbox', {
      name: /applications open/i,
    });
    expect(applicationsOpenToggle).toBeChecked();

    fireEvent.click(applicationsOpenToggle);
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: /auto-promote waitlist|waitlist auto-promotion/i,
      })
    );
    fireEvent.click(topSaveSettingsButton()!);

    await waitFor(() => {
      expect(patchBodyForEvent()).toEqual(
        expect.objectContaining({
          applicationsOpen: false,
          autoPromoteWaitlist: true,
        })
      );
    });
  });

  it('shows close reason and saves reopen controls with auto-promote disabled', async () => {
    global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      if (url.endsWith('/locations'))
        return jsonResponse({ config: null, questions: [] });

      if (url === `/api/events/${closedEventSettings.id}/workspace`) {
        return jsonResponse({
          capabilities: { administerEvent: true, editEventSettings: true },
        });
      }

      if (url === `/api/events/${closedEventSettings.id}?management=true`) {
        return jsonResponse(closedEventSettings);
      }

      if (
        url === `/api/events/${closedEventSettings.id}` &&
        init?.method === 'PATCH'
      ) {
        return jsonResponse({
          ...closedEventSettings,
          applicationsOpen: true,
          autoPromoteWaitlist: false,
        });
      }

      return jsonResponse({});
    }) as jest.Mock;

    renderSettingsPage(closedEventSettings.id);

    const applicationsOpenToggle = await screen.findByRole('checkbox', {
      name: /applications open/i,
    });
    expect(applicationsOpenToggle).not.toBeChecked();
    expect(
      screen.getByText(/applications closed.*capacity reached for this format/i)
    ).toBeInTheDocument();

    fireEvent.click(applicationsOpenToggle);
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: /auto-promote waitlist|waitlist auto-promotion/i,
      })
    );
    fireEvent.click(topSaveSettingsButton()!);

    await waitFor(() => {
      expect(patchBodyForEvent(closedEventSettings.id)).toEqual(
        expect.objectContaining({
          applicationsOpen: true,
          autoPromoteWaitlist: false,
        })
      );
    });
  });

  it('renders public details and approved-only details as separate editable fields', async () => {
    renderSettingsPage();

    await expectSomeText(/public details/i, /public event details/i);
    await expectSomeText(/approved-only details/i, /approved attendees only/i);

    expect(
      screen.getByLabelText(
        /public description|description visible to everyone/i
      )
    ).toHaveValue('Public builder night description.');
    expect(screen.getByLabelText(/public location/i)).toHaveValue('Boston, MA');
    expect(
      screen.getByLabelText(/approved-only address|private address/i)
    ).toHaveValue('123 Private Lab Street');
    expect(screen.queryByLabelText(/door code/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/toolkit/i)).not.toBeInTheDocument();
  });

  it('uses the new-event form for event timing, capacity, staff, questions, and messages', async () => {
    renderSettingsPage();

    expect(await screen.findByLabelText(/event day/i)).toHaveValue(
      '2026-07-12'
    );
    expect(screen.getByText(/10:00 AM to 10:00 PM/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^capacity$/i)).toHaveValue(40);
    expect(screen.getByLabelText(/^mcs?$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/co[-\s]?mcs?/i)).toBeInTheDocument();
    expect(
      screen.getByText(/what are you planning to build/i)
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/approved-only details/i)).toHaveValue(
      'Bring a laptop and use the side entrance.'
    );
    expect(screen.getByLabelText(/confirmation message/i)).toHaveValue(
      'You are approved for AI Build Night.'
    );
    expect(screen.getByLabelText(/waitlist message/i)).toHaveValue(
      'You are on the waitlist for AI Build Night.'
    );
    expect(screen.getByLabelText(/decline message/i)).toHaveValue(
      'We cannot accommodate this application.'
    );
    expect(
      screen.queryByRole('heading', { name: /organizer notes/i })
    ).not.toBeInTheDocument();
  });

  it('keeps the end day when editing a multi-day event', async () => {
    mockEventFetch({
      ...eventSettings,
      // Sun Jul 12, 10:00 AM - Tue Jul 14, 4:00 PM in America/New_York.
      endTime: '2026-07-14T20:00:00.000Z',
    });
    renderSettingsPage();

    expect(await screen.findByLabelText(/start day/i)).toHaveValue(
      '2026-07-12'
    );
    expect(screen.getByLabelText(/multi-day event/i)).toBeChecked();
    expect(screen.getByLabelText(/end day/i)).toHaveValue('2026-07-14');
    expect(
      screen.getByText(/10:00 AM to 4:00 PM on Tue, Jul 14/)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/you have unsaved changes/i)
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^title$/i), {
      target: { value: 'AI Build Weekend' },
    });
    fireEvent.click(topSaveSettingsButton()!);

    await waitFor(() =>
      expect(patchBodyForEvent()).toEqual(
        expect.objectContaining({
          startTime: '2026-07-12T10:00',
          endTime: '2026-07-14T16:00',
        })
      )
    );
  });

  it('keeps a single-day event on one day', async () => {
    renderSettingsPage();

    expect(await screen.findByLabelText(/event day/i)).toHaveValue(
      '2026-07-12'
    );
    expect(screen.getByLabelText(/multi-day event/i)).not.toBeChecked();
    expect(screen.queryByLabelText(/end day/i)).not.toBeInTheDocument();
  });

  it('prefills the same message defaults as the new-event form when messages are unset', async () => {
    mockEventFetch({
      ...eventSettings,
      confirmationMessage: null,
      waitlistMessage: null,
      declineMessage: null,
    } as unknown as typeof eventSettings);

    renderSettingsPage();

    expect(await screen.findByLabelText(/confirmation message/i)).toHaveValue(
      'Your registration is confirmed. We look forward to seeing you at the event.'
    );
    expect(screen.getByLabelText(/waitlist message/i)).toHaveValue(
      'You are on the waitlist. We will let you know if a spot opens up.'
    );
    expect(screen.getByLabelText(/decline message/i)).toHaveValue(
      'Thank you for your interest. Unfortunately, we are unable to offer you a spot at this event. Please apply for the next one.'
    );
  });

  it('saves authorized edits to application mode, waitlist, public details, and approved-only details', async () => {
    global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      if (url.endsWith('/locations'))
        return jsonResponse({ config: null, questions: [] });

      if (url === `/api/events/${eventSettings.id}/workspace`) {
        return jsonResponse({
          capabilities: { administerEvent: true, editEventSettings: true },
        });
      }

      if (url === `/api/events/${eventSettings.id}?management=true`) {
        return jsonResponse(eventSettings);
      }

      if (
        url === `/api/events/${eventSettings.id}` &&
        init?.method === 'PATCH'
      ) {
        return jsonResponse({
          ...eventSettings,
          title: 'Updated AI Build Night',
        });
      }

      return jsonResponse({});
    }) as jest.Mock;

    renderSettingsPage();

    const titleInput = await screen.findByLabelText(/title/i);
    fireEvent.change(titleInput, {
      target: { value: 'Updated AI Build Night' },
    });
    fireEvent.change(
      screen.getByLabelText(/application mode|registration mode/i),
      { target: { value: 'OPEN_RSVP' } }
    );
    fireEvent.click(
      screen.getByRole('checkbox', { name: /require application form/i })
    );
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: /auto-promote waitlist|waitlist auto-promotion/i,
      })
    );
    expect(
      screen.getByText(
        'Approved attendees get a check-in QR code. Turning this on sends codes to everyone already approved.'
      )
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Use QR code check-in' })
    );
    fireEvent.change(screen.getByLabelText(/public location/i), {
      target: { value: 'Cambridge, MA' },
    });
    fireEvent.change(screen.getByLabelText(/timezone/i), {
      target: { value: 'Europe/Berlin' },
    });
    fireEvent.change(
      screen.getByLabelText(/approved-only address|private address/i),
      {
        target: { value: '456 Approved Attendee Way' },
      }
    );

    fireEvent.click(topSaveSettingsButton()!);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        `/api/events/${eventSettings.id}`,
        expect.objectContaining({
          method: 'PATCH',
          body: expect.stringContaining('"applicationMode":"OPEN_RSVP"'),
        })
      );
    });
    expect(global.fetch).toHaveBeenCalledWith(
      `/api/events/${eventSettings.id}`,
      expect.objectContaining({
        body: expect.stringContaining('"autoPromoteWaitlist":true'),
      })
    );
    expect(patchBodyForEvent()).toEqual(
      expect.objectContaining({ trackAttendance: true })
    );
    expect(global.fetch).toHaveBeenCalledWith(
      `/api/events/${eventSettings.id}`,
      expect.objectContaining({
        body: expect.stringContaining('"applicationRequired":false'),
      })
    );
    expect(global.fetch).toHaveBeenCalledWith(
      `/api/events/${eventSettings.id}`,
      expect.objectContaining({
        body: expect.stringContaining('"publicLocation":"Cambridge, MA"'),
      })
    );
    expect(patchBodyForEvent()).toEqual(
      expect.objectContaining({ timezone: 'Europe/Berlin' })
    );
    expect(global.fetch).toHaveBeenCalledWith(
      `/api/events/${eventSettings.id}`,
      expect.objectContaining({
        body: expect.stringContaining('"approvedDetailsJson"'),
      })
    );

    expect(patchBodyForEvent()).toEqual(
      expect.objectContaining({
        startTime: '2026-07-12T10:00',
        endTime: '2026-07-12T22:00',
        capacity: 40,
        approvedDetailsJson: {
          address: '456 Approved Attendee Way',
          details: 'Bring a laptop and use the side entrance.',
        },
        staff: [{ hackerId: 'hacker-mc', role: 'MC' }],
        applicationQuestionsJson: [
          expect.objectContaining({
            id: 'project-plan',
            type: 'TEXTAREA',
            required: true,
          }),
        ],
        confirmationMessage: 'You are approved for AI Build Night.',
        waitlistMessage: 'You are on the waitlist for AI Build Night.',
        declineMessage: 'We cannot accommodate this application.',
      })
    );
    expect(patchBodyForEvent()).not.toHaveProperty('visibility');
  });

  it('lets an MC save event details without staff or lifecycle authority', async () => {
    global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      if (url.endsWith('/locations'))
        return jsonResponse({ config: null, questions: [] });

      if (url === `/api/events/${eventSettings.id}/workspace`) {
        return jsonResponse({
          capabilities: {
            administerEvent: false,
            editEventSettings: true,
          },
        });
      }
      if (url === `/api/events/${eventSettings.id}?management=true`) {
        return jsonResponse({
          ...eventSettings,
          canAdminister: false,
          canDelete: false,
        });
      }
      if (
        url === `/api/events/${eventSettings.id}` &&
        init?.method === 'PATCH'
      ) {
        return jsonResponse({ ...eventSettings, title: 'MC updated title' });
      }
      return jsonResponse({});
    }) as jest.Mock;

    renderSettingsPage();

    fireEvent.change(await screen.findByLabelText(/title/i), {
      target: { value: 'MC updated title' },
    });
    expect(
      screen.queryByRole('checkbox', { name: /applications open/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^mcs$/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^co-mcs$/i })
    ).not.toBeInTheDocument();

    fireEvent.click(topSaveSettingsButton()!);

    await waitFor(() => expect(patchBodyForEvent()).not.toBeNull());
    expect(patchBodyForEvent()).toEqual(
      expect.objectContaining({ title: 'MC updated title' })
    );
    expect(patchBodyForEvent()).not.toHaveProperty('staff');
    expect(patchBodyForEvent()).not.toHaveProperty('applicationsOpen');
    expect(patchBodyForEvent()).not.toHaveProperty('applicationsCloseReason');
    expect(patchBodyForEvent()).not.toHaveProperty('status');
  });

  it('loads and toggles the 2-hour location reminder setting', async () => {
    mockEventFetch({
      ...eventSettings,
      sendLocationReminder: true,
      locationReminderSentAt: '2026-07-12T12:00:00.000Z',
    } as typeof eventSettings);
    renderSettingsPage();

    const toggle = await screen.findByRole('checkbox', {
      name: 'Send 2-hour location reminder',
    });
    expect(toggle).toBeChecked();
    expect(screen.getByText(/location reminder sent on/i)).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    fireEvent.click(topSaveSettingsButton()!);

    await waitFor(() =>
      expect(patchBodyForEvent(eventSettings.id)).toEqual(
        expect.objectContaining({ sendLocationReminder: false })
      )
    );
  });

  it('denies event settings controls when the management read is forbidden', async () => {
    mockForbiddenFetch();

    renderSettingsPage();

    await expectSomeText(/you do not have permission/i, /forbidden/i);
    expect(screen.queryByLabelText(/title/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('checkbox', {
        name: /auto-promote waitlist|waitlist auto-promotion/i,
      })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /save settings/i })
    ).not.toBeInTheDocument();
  });
});
