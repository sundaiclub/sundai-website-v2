import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getCurrentHacker, unauthorized } from '@/lib/eventManagementApi';
import { isEventPitchEnabled } from '@/lib/judging';
import { loadProjectJudgingOptions } from '@/lib/judgingData';
import {
  projectEventAccessWhere,
  projectEventWindowWhere,
} from '@/lib/projectEvents';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const hacker = await getCurrentHacker();
    if (!hacker) return unauthorized();

    const now = new Date();
    const isSiteAdmin = hacker.role === 'SITE_ADMIN';
    const projectId = new URL(request.url).searchParams.get('projectId');

    if (projectId) {
      const project = await prisma.project.findUnique({
        where: { id: projectId },
        select: {
          launchLeadId: true,
          participants: { select: { hackerId: true } },
        },
      });
      const canEditProject =
        project &&
        (isSiteAdmin ||
          project.launchLeadId === hacker.id ||
          project.participants.some(member => member.hackerId === hacker.id));
      if (!canEditProject) {
        return new NextResponse('Forbidden', { status: 403 });
      }
    }

    const events = await prisma.event.findMany({
      where: {
        ...projectEventAccessWhere(hacker),
        AND: [projectEventWindowWhere(now)],
      },
      select: {
        id: true,
        title: true,
        requireGithubUrl: true,
        judgingEnabled: true,
        judgingPitchEnabled: true,
        startTime: true,
        endTime: true,
        image: { select: { url: true, alt: true } },
        chapter: { select: { id: true, name: true, slug: true } },
        pitchSessions: {
          select: {
            phase: true,
            ...(projectId
              ? {
                  projects: {
                    where: { projectId },
                    select: { id: true },
                    take: 1,
                  },
                }
              : {}),
          },
          orderBy: { createdAt: 'asc' },
          take: 1,
        },
        ...(projectId
          ? {
              projects: {
                where: { projectId },
                select: { id: true, pitchRequested: true },
                take: 1,
              },
            }
          : {}),
      },
      orderBy: [{ startTime: 'asc' }, { title: 'asc' }],
    });

    const judgingOptions = await loadProjectJudgingOptions(
      events.map(event => event.id),
      projectId
    );

    return NextResponse.json(
      events.map(({ pitchSessions, ...event }) => {
        const eventProject =
          projectId && 'projects' in event ? event.projects[0] : undefined;
        const alreadyAdded = Boolean(eventProject);
        const pitch = pitchSessions[0];
        const pitchAdded = Boolean(
          pitch && 'projects' in pitch && pitch.projects.length > 0
        );

        return {
          ...event,
          pitchQueueOpen: Boolean(
            isEventPitchEnabled(event) &&
              pitch &&
              pitch.phase !== 'FINISHED' &&
              event.startTime <= now &&
              event.endTime &&
              event.endTime >= now
          ),
          pitchAdded,
          pitchRequested: eventProject?.pitchRequested ?? false,
          chapterName: event.chapter.name,
          chapterSlug: event.chapter.slug,
          alreadyAdded,
          selectedByDefault: projectId ? alreadyAdded : !isSiteAdmin,
          judging: judgingOptions.get(event.id) ?? null,
        };
      })
    );
  } catch (error) {
    console.error('[PROJECT_EVENT_OPTIONS_GET]', error);
    return new NextResponse('Internal Error', { status: 500 });
  }
}
