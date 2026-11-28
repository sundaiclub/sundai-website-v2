import {
  loadRecipientPreferences,
  parsePreferenceChanges,
  updateRecipientPreferences,
} from '@/lib/emailPreferences';
import { parseRecipientToken } from '@/lib/messageRecipients';
import { privateJson } from '@/lib/publicData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ token: string }> };

const notFound = () =>
  privateJson(
    { message: 'This preferences link is not valid.' },
    { status: 404 }
  );

// Saves notification choices from the link in an email. The recipient token
// is the only credential, so this route never returns contact details.
export async function PATCH(request: Request, props: Context) {
  const ref = parseRecipientToken((await props.params).token);
  if (!ref) return notFound();
  const changes = parsePreferenceChanges(
    await request.json().catch(() => null)
  );
  if (!changes)
    return privateJson(
      { message: 'Send a choice for each chapter.' },
      { status: 400 }
    );
  const result = await updateRecipientPreferences(ref, changes);
  if (result.status === 404) return notFound();
  if (result.status === 400)
    return privateJson(
      { message: 'Sign in to turn on text messages.' },
      { status: 400 }
    );
  return privateJson(await loadRecipientPreferences(ref));
}
