import type { Prisma } from '@prisma/client';

type HackerEmailClient = Pick<Prisma.TransactionClient, 'hacker' | '$queryRaw'>;

export class AmbiguousHackerEmailError extends Error {
  constructor() {
    super('More than one profile uses this email address.');
    this.name = 'AmbiguousHackerEmailError';
  }
}

export function normalizeProfileEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Finds the one profile that uses an email address, or creates a profile with
 * no account for it. The signup webhook links that profile to an account once
 * the account's primary email is verified.
 *
 * Hacker emails are not unique, so this takes a transaction-scoped advisory
 * lock on the address. Call it inside a transaction. Throws
 * AmbiguousHackerEmailError when several profiles use the address.
 */
export async function findOrCreateHackerByEmail(
  tx: HackerEmailClient,
  rawEmail: string,
  profile: { name?: string | null; phoneNumber?: string | null } = {}
): Promise<{ id: string; created: boolean }> {
  const email = normalizeProfileEmail(rawEmail);
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${email}))`;
  const matches = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "Hacker" WHERE LOWER(BTRIM(email)) = ${email}
    ORDER BY "createdAt" ASC LIMIT 2
  `;
  if (matches.length > 1) throw new AmbiguousHackerEmailError();
  if (matches[0]) return { id: matches[0].id, created: false };

  const created = await tx.hacker.create({
    data: {
      email,
      name: profile.name?.trim() || email.split('@')[0],
      ...(profile.phoneNumber ? { phoneNumber: profile.phoneNumber } : {}),
      role: 'HACKER',
    },
    select: { id: true },
  });
  return { id: created.id, created: true };
}
