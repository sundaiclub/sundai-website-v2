import { NextResponse } from 'next/server';
import { privateJson } from '@/lib/publicData';
import {
  requireEventSettingsManager,
  requireEventWorkspaceAccess,
} from '@/lib/eventManagementApi';
import { getLumaConfig } from '@/lib/lumaClient';
import { loadLumaEventStatus, reconcileLumaEvent } from '@/lib/lumaGuests';

/** The event's Luma sync state, for the organizer workspace. */
export async function GET(
  _request: Request,
  props: { params: Promise<{ eventId: string }> }
) {
  const params = await props.params;
  try {
    const access = await requireEventWorkspaceAccess(params.eventId);
    if (access.response) return access.response;

    const status = await loadLumaEventStatus(params.eventId);
    if (!status) return new NextResponse('Not Found', { status: 404 });
    return privateJson(status);
  } catch (error) {
    console.error('[EVENT_LUMA_GET]', error);
    return new NextResponse('Internal Error', { status: 500 });
  }
}

/**
 * Syncs the event with Luma now: event details, missed guests, and guest
 * statuses. Event settings managers can run it.
 */
export async function POST(
  _request: Request,
  props: { params: Promise<{ eventId: string }> }
) {
  const params = await props.params;
  try {
    const access = await requireEventSettingsManager(params.eventId);
    if (access.response) return access.response;

    const config = getLumaConfig();
    if (!config) {
      return NextResponse.json(
        { message: 'Luma is not configured for this site.' },
        { status: 409 }
      );
    }
    if (!config.chapterIds.has(access.event!.chapterId)) {
      return NextResponse.json(
        { message: 'Luma is not turned on for this chapter.' },
        { status: 409 }
      );
    }

    const result = await reconcileLumaEvent(params.eventId, { config });
    const status = await loadLumaEventStatus(params.eventId, config);
    return privateJson({ result, status });
  } catch (error) {
    console.error('[EVENT_LUMA_POST]', error);
    return new NextResponse('Internal Error', { status: 500 });
  }
}
