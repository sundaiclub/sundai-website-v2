import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Luma retries a failed delivery after 1, 2, and 4 minutes, and a retry may
 * keep its original timestamp. Ten minutes covers every retry while still
 * rejecting old replays. Webhook-Id deduplication covers repeats inside it.
 */
export const LUMA_WEBHOOK_TOLERANCE_SECONDS = 10 * 60;

/**
 * Verifies a Luma `Webhook-Signature` header (`t=<unix seconds>,v1=<hex>`).
 * The signature is a hex HMAC-SHA256 of `${t}.${rawBody}`, keyed with the
 * whole `whsec_` secret.
 */
export function verifyLumaWebhookSignature(input: {
  rawBody: string;
  signatureHeader: string | null;
  secret: string;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): boolean {
  if (!input.signatureHeader || !input.secret) return false;

  let timestamp: string | null = null;
  const signatures: string[] = [];
  for (const part of input.signatureHeader.split(',')) {
    const separator = part.indexOf('=');
    if (separator < 1) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key === 't') timestamp = value;
    if (key === 'v1' && value) signatures.push(value);
  }
  if (!timestamp || !/^\d+$/.test(timestamp) || signatures.length === 0) {
    return false;
  }

  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = input.toleranceSeconds ?? LUMA_WEBHOOK_TOLERANCE_SECONDS;
  if (Math.abs(nowSeconds - Number(timestamp)) > tolerance) return false;

  const expected = Buffer.from(
    createHmac('sha256', input.secret)
      .update(`${timestamp}.${input.rawBody}`)
      .digest('hex'),
    'utf8'
  );
  return signatures.some(signature => {
    const candidate = Buffer.from(signature, 'utf8');
    return (
      candidate.length === expected.length &&
      timingSafeEqual(candidate, expected)
    );
  });
}
