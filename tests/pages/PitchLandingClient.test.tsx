import { render, screen } from '@testing-library/react';
import PitchLandingClient from '@/app/pitch/PitchLandingClient';
import { ThemeProvider } from '@/app/contexts/ThemeContext';

describe('PitchLandingClient', () => {
  it('links minimal event cards directly to the event pitch page', () => {
    render(
      <ThemeProvider>
        <PitchLandingClient
          events={[
            {
              id: 'event-1',
              title: 'Boston Build Night',
              chapterName: 'Sundai Boston',
              chapterSlug: 'boston',
              slug: 'build-night',
              image: null,
            },
          ]}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByRole('link', { name: /boston build night/i })
    ).toHaveAttribute('href', '/events/boston/build-night?tab=pitch');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Boston Build Night event' })
    ).toHaveAttribute(
      'src',
      expect.stringMatching(
        /\/images\/logos\/sundai_logo_(?:dark|light)_horizontal\.svg/
      )
    );
  });

  it('uses the event image when one is available', () => {
    render(
      <ThemeProvider>
        <PitchLandingClient
          events={[
            {
              id: 'event-1',
              title: 'Boston Build Night',
              chapterName: 'Sundai Boston',
              chapterSlug: 'boston',
              slug: 'build-night',
              image: {
                url: 'https://example.com/build-night.png',
                alt: 'People building projects',
              },
            },
          ]}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByRole('img', { name: 'People building projects' })
    ).toHaveAttribute('src', 'https://example.com/build-night.png');
  });

  it('shows the agreed empty state', () => {
    render(
      <ThemeProvider>
        <PitchLandingClient events={[]} />
      </ThemeProvider>
    );

    expect(
      screen.getByText('You are not a part of any active events right now.')
    ).toBeInTheDocument();
  });
});
