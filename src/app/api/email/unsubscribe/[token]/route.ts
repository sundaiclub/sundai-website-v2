import {
  emailPreferencesUrl,
  preferenceToken,
  preferencesPageUrl,
} from '@/lib/emailPreferences';
import {
  disableRecipientEmail,
  parseRecipientToken,
  recipientOwner,
} from '@/lib/messageRecipients';
import prisma from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ token: string }> };

// RFC 8058 one-click unsubscribe. Mail providers POST here from the
// List-Unsubscribe header. The token is the recipient row ID from one email.
export async function POST(_request: Request, props: Context) {
  const ref = parseRecipientToken((await props.params).token);
  if (!ref) return new Response('Invalid unsubscribe link.', { status: 404 });
  const result = await disableRecipientEmail(ref, 'UNSUBSCRIBE');
  if (!result)
    return new Response('Invalid unsubscribe link.', { status: 404 });
  return new Response('You are unsubscribed from these emails.', {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

// A GET can come from a link scanner, so it never unsubscribes. It opens the
// recipient's preferences page, which works without sign-in.
export async function GET(_request: Request, props: Context) {
  const ref = parseRecipientToken((await props.params).token);
  const owner = ref ? await recipientOwner(ref) : null;
  return new Response(null, {
    status: 302,
    headers: {
      location: owner
        ? preferencesPageUrl(await preferenceToken(prisma, owner.hackerId))
        : emailPreferencesUrl(),
      'cache-control': 'private, no-store',
    },
  });
}
