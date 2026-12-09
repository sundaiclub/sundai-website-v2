'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ManagementAlert,
  ManagementBadge,
  ManagementSection,
  useManagementClasses,
} from '../../../components/ManagementSurface';

type LumaEventStatus = {
  configured: boolean;
  chapterEnabled: boolean;
  publishable: boolean;
  ended: boolean;
  forcePrivate: boolean;
  lumaEvent: {
    url: string | null;
    syncedAt: string | null;
    syncError: string | null;
    creating: boolean;
    createFailed: boolean;
  } | null;
  guests: { linked: number; statusErrors: number };
  webhookProblems: number;
};

function formatSyncedAt(value: string | null) {
  if (!value) return 'Not synced yet';
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? 'Not synced yet'
    : `Last synced ${date.toLocaleString()}`;
}

/**
 * Shows the event's Luma page and sync health. Registrations from Luma appear
 * in the RSVP queue; organizers decide them on Sundai as usual.
 */
export default function LumaSyncPanel({
  eventId,
  canSync,
}: {
  eventId: string;
  canSync: boolean;
}) {
  const classes = useManagementClasses();
  const [status, setStatus] = useState<LumaEventStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<{
    tone: 'success' | 'danger';
    text: string;
  } | null>(null);

  const load = useCallback(async () => {
    const response = await fetch(`/api/events/${eventId}/luma`);
    if (!response.ok) throw new Error('Unable to load Luma status');
    setStatus((await response.json()) as LumaEventStatus);
  }, [eventId]);

  useEffect(() => {
    load().catch(() => setStatus(null));
  }, [load]);

  async function syncNow() {
    setSyncing(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/events/${eventId}/luma`, {
        method: 'POST',
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.message ?? 'Luma sync failed.');
      }
      setStatus(payload.status as LumaEventStatus);
      const imported =
        (payload.result?.guests?.CREATED ?? 0) +
        (payload.result?.guests?.LINKED ?? 0);
      setNotice(
        payload.result?.error || payload.result?.event?.status === 'failed'
          ? {
              tone: 'danger',
              text:
                payload.result.error ??
                payload.result.event.error ??
                'Luma sync failed.',
            }
          : {
              tone: 'success',
              text:
                imported > 0
                  ? `Synced with Luma. ${imported} new registrations were added.`
                  : 'Synced with Luma.',
            }
      );
    } catch (error) {
      setNotice({
        tone: 'danger',
        text: error instanceof Error ? error.message : 'Luma sync failed.',
      });
    } finally {
      setSyncing(false);
    }
  }

  // Hide the panel where the integration is off, so other chapters see no change.
  if (!status?.configured || !status.chapterEnabled) return null;

  const lumaEvent = status.lumaEvent;
  const listed = !!lumaEvent && !lumaEvent.creating && !lumaEvent.createFailed;
  // An event that is over and was never on Luma has nothing to show or sync.
  if (!lumaEvent && status.ended) return null;

  // The hourly job keeps a listed event in sync, so the button shows only when
  // a sync has something to do: create the Luma event, or retry a failure.
  const needsSync = listed
    ? !!lumaEvent.syncError ||
      status.guests.statusErrors > 0 ||
      status.webhookProblems > 0
    : !!lumaEvent?.createFailed ||
      (!lumaEvent && status.publishable && !status.ended);
  const showSync = canSync && (needsSync || !!notice);

  return (
    <ManagementSection
      title="Luma"
      description={
        listed
          ? 'This event is listed on Luma. People who register there appear in the RSVP queue, and you decide them here as usual. Sundai updates their Luma status and email.'
          : 'This event is not on Luma yet. After it is listed, people who register there appear in the RSVP queue, and you decide them here as usual.'
      }
      actions={
        showSync && (
          <button
            className={classes.secondaryButton}
            type="button"
            onClick={syncNow}
            disabled={syncing}
          >
            {syncing ? 'Syncing…' : 'Sync with Luma now'}
          </button>
        )
      }
    >
      <div className="space-y-3">
        {notice && (
          <ManagementAlert tone={notice.tone}>{notice.text}</ManagementAlert>
        )}
        {lumaEvent?.createFailed ? (
          <ManagementAlert tone="warning">
            The Luma event could not be created, so this event is not on Luma.
            {lumaEvent.syncError ? ` ${lumaEvent.syncError}` : ''}
          </ManagementAlert>
        ) : !lumaEvent || lumaEvent.creating ? (
          <p className={`text-sm ${classes.mutedText}`}>
            {lumaEvent?.creating
              ? 'Creating the Luma event…'
              : status.publishable
                ? 'The Luma event has not been created yet. Sync with Luma to create it.'
                : 'A Luma event is created when this event is published and public.'}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {lumaEvent.syncError ? (
                <ManagementBadge tone="warning">
                  Needs attention
                </ManagementBadge>
              ) : (
                <ManagementBadge tone="success">Synced</ManagementBadge>
              )}
              {status.forcePrivate && (
                <ManagementBadge tone="warning">
                  Private (unlisted)
                </ManagementBadge>
              )}
              <span className={classes.mutedText}>
                {formatSyncedAt(lumaEvent.syncedAt)}
              </span>
              {lumaEvent.url && (
                <a
                  className="font-semibold underline"
                  href={lumaEvent.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open Luma page
                </a>
              )}
            </div>
            {status.forcePrivate && status.publishable && (
              <p className={`text-sm ${classes.mutedText}`}>
                Luma private mode is on, so this Luma event stays unlisted and
                is accessible only by its direct link.
              </p>
            )}
            {!status.publishable && (
              <p className={`text-sm ${classes.mutedText}`}>
                This event is not published and public, so Luma registration is
                closed and the Luma page is private.
              </p>
            )}
            {lumaEvent.syncError && (
              <ManagementAlert tone="warning">
                {lumaEvent.syncError}
              </ManagementAlert>
            )}
            <p className={`text-sm ${classes.mutedText}`}>
              {status.guests.linked} registrations came from Luma.
            </p>
            {status.guests.statusErrors > 0 && (
              <ManagementAlert tone="warning">
                {status.guests.statusErrors} Luma guests could not be updated to
                their Sundai status. Sync with Luma to try again.
              </ManagementAlert>
            )}
            {status.webhookProblems > 0 && (
              <ManagementAlert tone="warning">
                {status.webhookProblems} Luma registrations could not be added
                automatically, usually because their email address matches more
                than one Sundai profile. Check the Luma guest list and add them
                from the RSVP queue.
              </ManagementAlert>
            )}
          </>
        )}
      </div>
    </ManagementSection>
  );
}
