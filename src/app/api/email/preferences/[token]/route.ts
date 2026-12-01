import {
  parsePreferenceChanges,
  updatePreferences,
} from '@/lib/emailPreferences';
import { privateJson } from '@/lib/publicData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ token: string }> };

// Saves notification choices from the link in an email. The token is the
// only credential, so this route never returns contact details.
export async function PATCH(request: Request, props: Context) {
  const { token } = await props.params;
  const changes = parsePreferenceChanges(
    await request.json().catch(() => null)
  );
  if (!changes)
    return privateJson(
      { message: 'Send a choice for each chapter.' },
      { status: 400 }
    );
  const result = await updatePreferences(token, changes);
  if (result.status === 404)
    return privateJson(
      { message: 'This preferences link is not valid.' },
      { status: 404 }
    );
  if (result.status === 400)
    return privateJson(
      { message: 'Sign in to turn on text messages.' },
      { status: 400 }
    );
  return privateJson({ chapters: result.chapters });
}
