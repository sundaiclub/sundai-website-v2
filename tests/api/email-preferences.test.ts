jest.mock('@/lib/emailPreferences', () => ({
  ...jest.requireActual('@/lib/emailPreferences'),
  updatePreferences: jest.fn(),
}));
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }));

import { updatePreferences } from '@/lib/emailPreferences';
import { createJsonRequest } from '../utils/api-auth';
import { PATCH } from '@/app/api/email/preferences/[token]/route';

const token = '0b6d7c1e-4f3a-4b2c-9d8e-1a2b3c4d5e6f';
const context = (value: string) => ({
  params: Promise.resolve({ token: value }),
});
const request = (body: unknown) =>
  createJsonRequest('/api/email/preferences/x', { method: 'PATCH', body });
const choices = {
  chapters: [{ chapterId: 'boston', email: false, sms: false }],
};
const chapters = [
  { id: 'boston', name: 'Boston', slug: 'boston', email: false, sms: false },
];

describe('PATCH /api/email/preferences/[token]', () => {
  beforeEach(() => jest.clearAllMocks());

  it('saves choices with the token and returns private data only', async () => {
    (updatePreferences as jest.Mock).mockResolvedValue({
      status: 200,
      chapters,
    });
    const response = await PATCH(request(choices), context(token));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(updatePreferences).toHaveBeenCalledWith(token, choices.chapters);
    expect(await response.json()).toEqual({ chapters });
  });

  it('returns 404 for an unknown token', async () => {
    (updatePreferences as jest.Mock).mockResolvedValue({ status: 404 });
    const response = await PATCH(request(choices), context(token));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      message: 'This preferences link is not valid.',
    });
  });

  it('rejects a request to turn SMS on', async () => {
    (updatePreferences as jest.Mock).mockResolvedValue({ status: 400 });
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
    expect(updatePreferences).not.toHaveBeenCalled();
  });
});
