import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import JudgingSetupEditor from '@/app/organizer/events/[eventId]/judging/JudgingSetupEditor';
import type { EventJudgingConfig } from '@/types/judging';

jest.mock('@/app/contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light' }),
}));

const config: EventJudgingConfig = {
  judgingEnabled: false,
  judgingPitchEnabled: false,
  projectsHidden: false,
  judgingOpen: false,
  judgesPerProject: 3,
  judgingAssignmentsPublishedAt: null,
  judgingSubmissionsOpenAt: null,
  judgingSubmissionsCloseAt: null,
  eventStartTime: '2026-10-22T14:00:00.000Z',
  eventEndTime: '2026-10-22T22:00:00.000Z',
  timezone: 'America/New_York',
  tracks: [],
  criteria: [],
  judges: [],
};

it('selects project hiding when judging is enabled, and saves an explicit public choice', async () => {
  const onSaved = jest.fn();
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ ...config, judgingEnabled: true }),
  });
  render(
    <JudgingSetupEditor eventId="event-1" config={config} onSaved={onSaved} />
  );

  const hide = screen.getByRole('checkbox', { name: /Hide event projects/ });
  expect(hide).not.toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', { name: /^Enable judging/ }));
  expect(hide).toBeChecked();
  fireEvent.click(hide);
  fireEvent.click(
    screen.getAllByRole('button', { name: 'Save judging setup' })[0]
  );

  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  const request = (global.fetch as jest.Mock).mock.calls[0][1];
  expect(JSON.parse(request.body)).toMatchObject({
    judgingEnabled: true,
    judgingPitchEnabled: false,
    projectsHidden: false,
    judgesPerProject: 3,
  });
  expect(hide).not.toBeChecked();
});

it('defaults pitch to off when judging is enabled and lets organizers opt in', async () => {
  const onSaved = jest.fn();
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      ...config,
      judgingEnabled: true,
      judgingPitchEnabled: true,
      projectsHidden: true,
    }),
  });
  render(
    <JudgingSetupEditor eventId="event-1" config={config} onSaved={onSaved} />
  );

  const pitch = screen.getByRole('checkbox', { name: /Enable pitch/ });
  expect(pitch).toBeDisabled();
  expect(pitch).not.toBeChecked();

  fireEvent.click(screen.getByRole('checkbox', { name: /^Enable judging/ }));
  expect(pitch).toBeEnabled();
  expect(pitch).not.toBeChecked();

  fireEvent.click(pitch);
  expect(pitch).toBeChecked();

  fireEvent.click(
    screen.getAllByRole('button', { name: 'Save judging setup' })[0]
  );

  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  const request = (global.fetch as jest.Mock).mock.calls[0][1];
  expect(JSON.parse(request.body)).toMatchObject({
    judgingEnabled: true,
    judgingPitchEnabled: true,
  });
});

it('disables and clears the judging pitch toggle when judging is turned off', () => {
  render(
    <JudgingSetupEditor
      eventId="event-1"
      config={{
        ...config,
        judgingEnabled: true,
        judgingPitchEnabled: true,
      }}
      onSaved={jest.fn()}
    />
  );

  const pitch = screen.getByRole('checkbox', { name: /Enable pitch/ });
  expect(pitch).toBeEnabled();
  expect(pitch).toBeChecked();

  fireEvent.click(screen.getByRole('checkbox', { name: /^Enable judging/ }));
  expect(pitch).toBeDisabled();
  expect(pitch).not.toBeChecked();
});

it('locks tracks and criteria after publication while allowing judges per project and scoring to change', async () => {
  const onSaved = jest.fn();
  const publishedConfig: EventJudgingConfig = {
    ...config,
    judgingEnabled: true,
    judgingOpen: true,
    judgingAssignmentsPublishedAt: '2026-10-22T12:00:00Z',
  };
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      ...publishedConfig,
      judgesPerProject: 2,
      rebalance: {
        added: 0,
        removed: 4,
        undercoveredProjects: [],
        overTargetProjects: ['Project Alpha'],
      },
    }),
  });
  render(
    <JudgingSetupEditor
      eventId="event-1"
      config={publishedConfig}
      onSaved={onSaved}
    />
  );
  const judgesPerProject = screen.getByRole('spinbutton', {
    name: /Judges per project/,
  });
  expect(judgesPerProject).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Add track' })).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: /Open scoring/ })).toBeEnabled();
  expect(screen.getByRole('checkbox', { name: /Enable pitch/ })).toBeEnabled();

  fireEvent.change(judgesPerProject, { target: { value: '2' } });
  fireEvent.click(
    screen.getAllByRole('button', { name: 'Save judging setup' })[0]
  );

  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  const request = (global.fetch as jest.Mock).mock.calls[0][1];
  expect(JSON.parse(request.body)).toMatchObject({ judgesPerProject: 2 });
  expect(onSaved).toHaveBeenCalledWith({
    ...publishedConfig,
    judgesPerProject: 2,
  });
  expect(screen.getByRole('status')).toHaveTextContent(
    'Judging setup saved. 4 assignments removed. Kept started or open reviews above the new target for: Project Alpha.'
  );
});

it('keeps projects hidden when scoring or judging is disabled until the visibility toggle is cleared', () => {
  render(
    <JudgingSetupEditor
      eventId="event-1"
      config={{ ...config, judgingEnabled: true, projectsHidden: true }}
      onSaved={jest.fn()}
    />
  );
  fireEvent.click(screen.getByRole('checkbox', { name: /Open scoring/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /^Enable judging/ }));
  const hide = screen.getByRole('checkbox', { name: /Hide event projects/ });
  expect(hide).toBeChecked();
  expect(hide).toBeEnabled();
});
