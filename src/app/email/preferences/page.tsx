import type { Metadata } from 'next';
import {
  ManagementEmptyState,
  ManagementHeader,
  ManagementLinkButton,
  ManagementPage,
} from '../../components/ManagementSurface';

export const metadata: Metadata = {
  title: 'Notification preferences | Sundai',
  robots: { index: false, follow: false },
};

// Test sends and old links have no recipient token.
export default function EmailPreferencesHelpPage() {
  return (
    <ManagementPage maxWidth="max-w-2xl">
      <ManagementHeader
        eyebrow="Sundai Club"
        title="Notification preferences"
      />
      <div className="grid gap-4">
        <ManagementEmptyState>
          Open the preferences link at the bottom of a Sundai email to change
          your settings without signing in. You can also sign in and choose your
          settings on each chapter page.
        </ManagementEmptyState>
        <div className="flex justify-end">
          <ManagementLinkButton href="/chapters">
            Your chapters
          </ManagementLinkButton>
        </div>
      </div>
    </ManagementPage>
  );
}
