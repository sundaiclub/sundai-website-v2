import { createHmac } from 'crypto';
import { verifyLumaWebhookSignature } from '@/lib/lumaWebhookSignature';

const secret = 'whsec_test_secret';
const rawBody = JSON.stringify({
  type: 'guest.registered',
  data: { id: 'gst-1' },
});
const now = 1_800_000_000;

function sign(timestamp: number, body = rawBody, key = secret) {
  return createHmac('sha256', key).update(`${timestamp}.${body}`).digest('hex');
}

describe('verifyLumaWebhookSignature', () => {
  it('accepts a signature made with the whole whsec_ secret', () => {
    expect(
      verifyLumaWebhookSignature({
        rawBody,
        signatureHeader: `t=${now},v1=${sign(now)}`,
        secret,
        nowSeconds: now,
      })
    ).toBe(true);
  });

  it('accepts any matching v1 value when several are sent', () => {
    expect(
      verifyLumaWebhookSignature({
        rawBody,
        signatureHeader: `t=${now},v1=${'0'.repeat(64)},v1=${sign(now)}`,
        secret,
        nowSeconds: now,
      })
    ).toBe(true);
  });

  it('rejects a changed body, a wrong secret, and a missing header', () => {
    const header = `t=${now},v1=${sign(now)}`;
    expect(
      verifyLumaWebhookSignature({
        rawBody: rawBody.replace('gst-1', 'gst-2'),
        signatureHeader: header,
        secret,
        nowSeconds: now,
      })
    ).toBe(false);
    expect(
      verifyLumaWebhookSignature({
        rawBody,
        signatureHeader: `t=${now},v1=${sign(now, rawBody, 'whsec_other')}`,
        secret,
        nowSeconds: now,
      })
    ).toBe(false);
    expect(
      verifyLumaWebhookSignature({
        rawBody,
        signatureHeader: null,
        secret,
        nowSeconds: now,
      })
    ).toBe(false);
  });

  it('rejects timestamps outside the replay window', () => {
    const old = now - 11 * 60;
    expect(
      verifyLumaWebhookSignature({
        rawBody,
        signatureHeader: `t=${old},v1=${sign(old)}`,
        secret,
        nowSeconds: now,
      })
    ).toBe(false);

    const retry = now - 8 * 60;
    expect(
      verifyLumaWebhookSignature({
        rawBody,
        signatureHeader: `t=${retry},v1=${sign(retry)}`,
        secret,
        nowSeconds: now,
      })
    ).toBe(true);
  });

  it('rejects malformed headers', () => {
    for (const header of ['v1=abc', `t=abc,v1=${sign(now)}`, `t=${now}`, '']) {
      expect(
        verifyLumaWebhookSignature({
          rawBody,
          signatureHeader: header,
          secret,
          nowSeconds: now,
        })
      ).toBe(false);
    }
  });
});
