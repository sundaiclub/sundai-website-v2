'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  ManagementAlert,
  ManagementEmptyState,
  ManagementSection,
  useManagementClasses,
} from '../../../components/ManagementSurface';
import type { EmailPreferenceChapter } from '@/lib/emailPreferences';

type Status =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; message: string }
  | { kind: 'error'; message: string };

export default function EmailPreferencesForm({
  token,
  chapters: initialChapters,
}: {
  token: string;
  chapters: EmailPreferenceChapter[];
}) {
  const classes = useManagementClasses();
  const [saved, setSaved] = useState(initialChapters);
  const [chapters, setChapters] = useState(initialChapters);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const saving = status.kind === 'saving';

  if (!chapters.length)
    return (
      <ManagementEmptyState>
        You are not a member of any chapter, so no chapter emails are sent to
        you.
      </ManagementEmptyState>
    );

  function setChoice(id: string, field: 'email' | 'sms', value: boolean) {
    setChapters(current =>
      current.map(chapter =>
        chapter.id === id ? { ...chapter, [field]: value } : chapter
      )
    );
    setStatus({ kind: 'idle' });
  }

  async function save(next: EmailPreferenceChapter[], message: string) {
    setChapters(next);
    setStatus({ kind: 'saving' });
    try {
      const response = await fetch(
        `/api/email/preferences/${encodeURIComponent(token)}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            chapters: next.map(({ id, email, sms }) => ({
              chapterId: id,
              email,
              sms,
            })),
          }),
        }
      );
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setStatus({
          kind: 'error',
          message: body?.message ?? 'Unable to save your preferences.',
        });
        return;
      }
      setSaved(body.chapters);
      setChapters(body.chapters);
      setStatus({ kind: 'saved', message });
    } catch {
      setStatus({ kind: 'error', message: 'Unable to save your preferences.' });
    }
  }

  const allEmailOff = chapters.every(chapter => !chapter.email);

  return (
    <div className="grid gap-4">
      {status.kind === 'saved' && (
        <ManagementAlert tone="success">{status.message}</ManagementAlert>
      )}
      {status.kind === 'error' && (
        <ManagementAlert tone="danger">{status.message}</ManagementAlert>
      )}
      {chapters.map(chapter => {
        const smsWasOn = saved.find(item => item.id === chapter.id)?.sms;
        return (
          <ManagementSection
            key={chapter.id}
            title={
              <Link
                className="underline-offset-4 hover:underline"
                href={`/chapters/${encodeURIComponent(chapter.slug)}`}
              >
                {chapter.name}
              </Link>
            }
          >
            <div className="grid gap-3">
              <label className="flex items-center gap-3 text-sm font-semibold">
                <input
                  className={classes.checkbox}
                  checked={chapter.email}
                  disabled={saving}
                  onChange={event =>
                    setChoice(chapter.id, 'email', event.target.checked)
                  }
                  type="checkbox"
                />
                Email
              </label>
              <label className="flex items-center gap-3 text-sm font-semibold">
                <input
                  className={classes.checkbox}
                  checked={chapter.sms}
                  disabled={saving || !smsWasOn}
                  onChange={event =>
                    setChoice(chapter.id, 'sms', event.target.checked)
                  }
                  type="checkbox"
                />
                Text messages
              </label>
              {!smsWasOn && (
                <p className={`text-xs ${classes.mutedText}`}>
                  To turn on text messages, sign in and open the{' '}
                  <Link
                    className="underline underline-offset-4"
                    href={`/chapters/${encodeURIComponent(chapter.slug)}?tab=preferences`}
                  >
                    chapter preferences
                  </Link>
                  .
                </p>
              )}
            </div>
          </ManagementSection>
        );
      })}
      <div className="flex flex-wrap justify-end gap-3">
        <button
          className={classes.secondaryButton}
          disabled={saving || allEmailOff}
          onClick={() =>
            save(
              chapters.map(chapter => ({ ...chapter, email: false })),
              'You are unsubscribed from all chapter emails.'
            )
          }
          type="button"
        >
          Unsubscribe from all email
        </button>
        <button
          className={classes.primaryButton}
          disabled={saving}
          onClick={() => save(chapters, 'Preferences saved.')}
          type="button"
        >
          {saving ? 'Saving...' : 'Save preferences'}
        </button>
      </div>
    </div>
  );
}
