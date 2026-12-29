jest.mock('@clerk/nextjs/server', () => ({
  clerkMiddleware: jest.fn((handler: unknown) => handler),
  createRouteMatcher: jest.fn(() => jest.fn(() => false)),
}));

describe('middleware', () => {
  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
  });

  it('keeps public project reads available for signed-out visitors', () => {
    require('../src/middleware');
    const { createRouteMatcher } = require('@clerk/nextjs/server');

    expect(createRouteMatcher).toHaveBeenCalledWith(
      expect.arrayContaining(['/projects(.*)', '/api/projects(.*)'])
    );
  });

  it('keeps the Clerk webhook public', () => {
    require('../src/middleware');
    const { createRouteMatcher } = require('@clerk/nextjs/server');

    expect(createRouteMatcher).toHaveBeenCalledWith(
      expect.arrayContaining(['/api/webhooks/clerk'])
    );
  });

  it('keeps verified Twilio webhooks public', () => {
    require('../src/middleware');
    const { createRouteMatcher } = require('@clerk/nextjs/server');

    expect(createRouteMatcher).toHaveBeenCalledWith(
      expect.arrayContaining(['/api/webhooks/twilio(.*)'])
    );
  });

  it('keeps the signed Luma webhook and cron routes public', () => {
    require('../src/middleware');
    const { createRouteMatcher } = require('@clerk/nextjs/server');

    expect(createRouteMatcher).toHaveBeenCalledWith(
      expect.arrayContaining([
        '/api/webhooks/luma/(.*)',
        '/api/cron/luma-sync',
        '/api/cron/event-location-reminders',
      ])
    );
  });

  it('requires sign-in for event ideas', () => {
    require('../src/middleware');
    const { createRouteMatcher } = require('@clerk/nextjs/server');
    const [publicRoutes] = createRouteMatcher.mock.calls[0];

    expect(publicRoutes).not.toContain('/ideas');
    expect(publicRoutes).not.toContain('/api/events/:eventId/ideas');
  });

  it('keeps the signed SES webhook and tracked email links public', () => {
    require('../src/middleware');
    const { createRouteMatcher } = require('@clerk/nextjs/server');

    expect(createRouteMatcher).toHaveBeenCalledWith(
      expect.arrayContaining([
        '/api/webhooks/ses',
        '/l/(.*)',
        '/s/(.*)',
        '/api/email/unsubscribe/(.*)',
        '/email/preferences(.*)',
        '/api/email/preferences/(.*)',
      ])
    );
  });

  it('keeps the legal pages public', () => {
    require('../src/middleware');
    const { createRouteMatcher } = require('@clerk/nextjs/server');

    expect(createRouteMatcher).toHaveBeenCalledWith(
      expect.arrayContaining(['/privacy', '/terms'])
    );
  });

  it('keeps the join page public', () => {
    require('../src/middleware');
    const { createRouteMatcher } = require('@clerk/nextjs/server');

    expect(createRouteMatcher).toHaveBeenCalledWith(
      expect.arrayContaining(['/join'])
    );
  });

  it('protects routes that are not public', async () => {
    const middleware = require('../src/middleware').default;
    const protect = jest.fn();
    const auth = Object.assign(jest.fn(), { protect });

    await middleware(auth, { nextUrl: { pathname: '/admin' } });

    expect(protect).toHaveBeenCalledTimes(1);
  });

  it('has the expected matcher configuration', () => {
    const middleware = require('../src/middleware');

    expect(middleware.config).toEqual({
      matcher: ['/((?!.+\\.[\\w]+$|_next).*)', '/', '/(api|trpc)(.*)'],
    });
  });
});
