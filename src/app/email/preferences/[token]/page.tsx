import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  ManagementHeader,
  ManagementPage,
} from '../../../components/ManagementSurface';
import { loadPreferences } from '@/lib/emailPreferences';
import EmailPreferencesForm from './EmailPreferencesForm';

export const dynamic = 'force-dynamic';

// The token in the address is the only credential. Keep the page out of
// search results and keep the address out of Referer headers.
export const metadata: Metadata = {
  title: 'Notification preferences | Sundai',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function EmailPreferencesPage(props: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await props.params;
  const preferences = await loadPreferences(token);
  if (!preferences) notFound();

  return (
    <ManagementPage maxWidth="max-w-2xl">
      <ManagementHeader
        eyebrow="Sundai Club"
        title="Notification preferences"
        description="Choose which chapters can contact you. You do not need to sign in to change these settings."
      />
      <EmailPreferencesForm token={token} chapters={preferences.chapters} />
    </ManagementPage>
  );
}
