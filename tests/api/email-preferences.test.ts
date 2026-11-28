jest.mock('@/lib/emailPreferences', () => ({
  ...jest.requireActual('@/lib/emailPreferences'),
  loadRecipientPreferences: jest.fn(),
  updateRecipientPreferences: jest.fn(),
}));
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }));

import {
  loadRecipientPreferences,
  updateRecipientPreferences,
} from '@/lib/emailPreferences';
import { createJsonRequest } from '../utils/api-auth';
import { PATCH } from '@/app/api/email/preferences/[token]/route';

const recipientId = '0b6d7c1e-4f3a-4b2c-9d8e-1a2b3c4d5e6f';
const token = `weekly-${recipientId}`;
const context = (value: string) => ({
  params: Promise.resolve({ token: value }),
});
const request = (body: unknown) =>
  createJsonRequest('/api/email/preferences/x', { method: 'PATCH', body });
const choices = {
  chapters: [{ chapterId: 'boston', email: false, sms: false }],
};

describe('PATCH /api/email/preferences/[token]', () => {
  beforeEach(() => jest.clearAllMocks());

  it('saves choices with the recipient token and returns private data only', async () => {
    (updateRecipientPreferences as jest.Mock).mockResolvedValue({
      status: 200,
    });
    (loadRecipientPreferences as jest.Mock).mockResolvedValue({
      chapters: [
        {
          id: 'boston',
          name: 'Boston',
          slug: 'boston',
          email: false,
          sms: false,
        },
      ],
    });
    const response = await PATCH(request(choices), context(token));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(updateRecipientPreferences).toHaveBeenCalledWith(
      { kind: 'weekly', id: recipientId },
      choices.chapters
    );
    expect(await response.json()).toEqual({
      chapters: [
        {
          id: 'boston',
          name: 'Boston',
          slug: 'boston',
          email: false,
          sms: false,
        },
      ],
    });
  });

  it('rejects a malformed token without a lookup', async () => {
    const response = await PATCH(request(choices), context('weekly-nope'));
    expect(response.status).toBe(404);
    expect(updateRecipientPreferences).not.toHaveBeenCalled();
  });

  it('returns 404 for a token with no recipient', async () => {
    (updateRecipientPreferences as jest.Mock).mockResolvedValue({
      status: 404,
    });
    expect((await PATCH(request(choices), context(token))).status).toBe(404);
    expect(loadRecipientPreferences).not.toHaveBeenCalled();
  });

  it('rejects a request to turn SMS on', async () => {
    (updateRecipientPreferences as jest.Mock).mockResolvedValue({
      status: 400,
    });
    const response = await PATCH(
      request({ chapters: [{ chapterId: 'boston', email: true, sms: true }] }),
      context(token)
    );
    expect(response.status).toBe(400);
    expect((await response.json()).message).toMatch(/sign in/i);
  });

  it('rejects an invalid body', async () => {
    const response = await PATCH(request({ chapters: 'all' }), context(token));
    expect(response.status).toBe(400);
    expect(updateRecipientPreferences).not.toHaveBeenCalled();
  });
});
