# Luma integration

Sundai events can be listed on Luma. People can register on either site, and
organizers review every registration on Sundai. Sundai is the source of truth
for event details and decisions; Luma is a second sign-up form.

## How it works

1. **Event created on Luma.** When an event in a Luma-enabled chapter is
   published and public, Sundai creates a Luma event with a free ticket that
   requires approval (no approval for open-RSVP events). Later edits to the
   title, time, location, description, image, messages, and application
   questions are sent to Luma. When the event stops being published and public,
   Luma registration closes and the Luma page becomes private.
2. **Guest registers on Luma.** Luma sends a webhook. Sundai finds the profile
   with that email address, or creates a profile with no account, and creates
   a pending registration (source `LUMA`). The registration shows in the RSVP
   queue with a "Luma" badge. Luma answers are matched to the event's
   application questions.
3. **Organizer decides on Sundai.** Approve, waitlist, and decline work as
   usual. Sundai sets the Luma guest status to match. The applicant gets one
   email: from Sundai if their Sundai notification settings allow it,
   otherwise from Luma (Luma's email uses the event's confirmation and decline
   messages).
4. **Guest signs in on Sundai.** When someone creates a Sundai account with the
   same email, and verifies it, the existing Clerk webhook links the account to
   the profile, and the registration becomes theirs. They can then see their
   status and complete their application.

Other rules:

- A guest who marks themselves "Not Going" on Luma has their Sundai
  registration cancelled. If they register on Luma again, it reopens.
- A status changed in Luma's dashboard is set back to the Sundai status.
  Make decisions on Sundai.
- Banned members who register on Luma are blocked, as on the website.
- Luma events are never cancelled automatically. Luma cancellation emails
  every guest and cannot be undone. Deleting a draft Sundai event closes its
  Luma registration and hides the Luma page.
- Approved-only details are never sent to Luma. A private address is shown to
  approved Luma guests only. The Luma guest list is hidden.
- Capacity and the waitlist are managed on Sundai; the Luma event has no
  capacity limit.

## Setup

1. Use a Luma calendar with **Luma Plus** (needed for the API and webhooks).
2. Create an API key at `luma.com/calendar/manage/api-keys`. Set
   `LUMA_API_KEY`.
3. Set `LUMA_CHAPTER_IDS` to the chapter IDs that publish to this calendar,
   for example `boston`. Other chapters are not affected.
4. In Luma, **Settings > Developer**, add a webhook to
   `https://<site>/api/webhooks/luma` for `guest.registered` and
   `guest.updated`. Set `LUMA_WEBHOOK_SECRET` to its `whsec_...` secret.
5. Set `CRON_SECRET` to a random value. Vercel Cron calls
   `/api/cron/luma-sync` daily to import guests whose webhooks failed and to
   fix Luma statuses. On a Vercel Pro plan, the schedule in `vercel.json` can
   run more often (for example `*/15 * * * *`).
6. Run the migration `20261201120000_luma_integration`.

Organizers see the Luma link and sync health on the event workspace overview.
**Sync with Luma now** runs the same reconciliation as the cron job for one
event.

## Data

| Table                 | Purpose                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------- |
| `LumaEvent`           | Links a Sundai event to its Luma event: Luma ID, URL, last sync, last error.                         |
| `LumaGuest`           | Links a registration to its Luma guest and stores the last known Luma status.                        |
| `LumaWebhookDelivery` | One row per webhook (`Webhook-Id`) for deduplication. Stores type and outcome only, not the payload. |

Profiles created from Luma have no Clerk account (`clerkId` is null), the Luma
name and phone number, and no SMS consent. An existing profile is never changed
by Luma data, because Luma does not verify email addresses.

## Before going live

These were not verifiable from Luma's documentation and should be checked with
a test event on the real calendar:

- Luma accepts Sundai's application questions in `registration_questions`,
  including Sundai's question IDs. If Luma rejects the questions, the Luma
  event is not created (or not updated) and the workspace shows the error.
  Sundai never lists an event on Luma without its application questions.
- What Luma sends when a guest cancels their own registration. Sundai treats a
  Luma status of `declined` (Not Going) as a cancellation.
- Setting a guest to `waitlist` works on an event without a Luma capacity
  limit. A failure shows as a warning in the workspace.
- The image upload (`/v1/images/create-upload-url`) accepts Sundai's event
  images. A failure shows as a warning; the event is still created.
