'use client';
import React, { useRef, useState } from 'react';
import { useEffect } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import {
  GITHUB_URL_REQUIRED_MESSAGE,
  meetsGithubUrlRequirement,
} from '@/lib/projectSubmissionRequirements';
import Image from 'next/image';
import Link from 'next/link';

import { useTheme } from '../../../contexts/ThemeContext';
import { useUserContext } from '../../../contexts/UserContext';
import type { Project } from '@/types/project';
import PermissionDenied from '../../../components/PermissionDenied';
import TagSelector from '../../../components/TagSelector';
import {
  XMarkIcon,
  PlusIcon,
  ArrowLeftIcon,
  SparklesIcon,
} from '@heroicons/react/24/outline';
import {
  HackerSelector,
  ProjectRoles,
} from '../../../components/HackerSelector';
import type { HackerSelectionOption } from '@/types/hacker';
import { swapFirstLetters } from '../../../utils/nameUtils';
import ImageGenerationModal from '../../../components/ImageGenerationModal';
import MarkdownEditor from '../../../components/MarkdownEditor';
import JudgingSubmissionFields from '../../../components/JudgingSubmissionFields';
import GithubRepoStatus from '../../../components/GithubRepoStatus';
import {
  composeMultiTrackJudgingDescription,
  PROJECT_JUDGING_LOCK_MESSAGE,
  limitToOneJudgingEvent,
  missingRequiredJudgingAnswers,
  selectProjectEvent,
} from '@/lib/judging';
import type {
  JudgingAnswersByTrack,
  ProjectJudgingOption,
} from '@/types/judging';
import {
  getImageUploadError,
  uploadImageFile,
  validateImageUploadSize,
} from '@/lib/imageUploads';

const MAX_TITLE_LENGTH = 32;
const MAX_PREVIEW_LENGTH = 100;

type ProjectRouteParams = {
  projectId: string;
};

type AppRouter = ReturnType<typeof useRouter>;

type ProjectEventOption = {
  requireGithubUrl: boolean;
  id: string;
  title: string;
  chapterName: string;
  image: { url: string; alt?: string | null } | null;
  selectedByDefault: boolean;
  alreadyAdded: boolean;
  pitchQueueOpen: boolean;
  pitchAdded: boolean;
  pitchRequested: boolean;
  judging: ProjectJudgingOption | null;
};

function ButtonPanel({
  params,
  router,
  isDarkMode,
  handleSave,
  handlePublish,
  saving,
  publishing,
  eventsReady,
  isDraft,
  contextual,
}: {
  params: ProjectRouteParams;
  router: AppRouter;
  isDarkMode: boolean;
  handleSave: () => void;
  handlePublish: () => void;
  saving: boolean;
  publishing: boolean;
  eventsReady: boolean;
  isDraft: boolean;
  contextual: boolean;
}) {
  return (
    <div className="flex items-center space-x-4 mt-4">
      <button
        onClick={() => router.push(`/projects/${params.projectId}`)}
        className={`flex items-center gap-2 px-4 py-2 transition-colors ${
          isDarkMode
            ? 'bg-gray-700 hover:bg-gray-600 text-gray-100'
            : 'bg-gray-200 hover:bg-gray-300 text-gray-900'
        } shadow-sm focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-gray-500`}
      >
        <ArrowLeftIcon className="h-5 w-5" /> Back to Project
      </button>
      {!contextual && (
        <button
          onClick={handleSave}
          disabled={saving || publishing || !eventsReady}
          className={`px-4 py-2 ${
            isDraft
              ? isDarkMode
                ? 'bg-gray-600 hover:bg-gray-500'
                : 'bg-gray-500 hover:bg-gray-600'
              : isDarkMode
                ? 'bg-purple-600 hover:bg-purple-700'
                : 'bg-indigo-600 hover:bg-indigo-700'
          } text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 flex items-center space-x-2`}
        >
          {saving ? (
            <>
              <div className="animate-spin rounded-full h-4 w-4 border-t-2 border-b-2 border-white"></div>
              <span>Saving...</span>
            </>
          ) : (
            <span>{isDraft ? 'Save Draft' : 'Save Changes'}</span>
          )}
        </button>
      )}
      {isDraft && (
        <button
          onClick={handlePublish}
          disabled={saving || publishing || !eventsReady}
          className={`px-4 py-2 ${
            isDarkMode
              ? 'bg-green-600 hover:bg-green-700'
              : 'bg-green-600 hover:bg-green-700'
          } text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-500 flex items-center space-x-2`}
        >
          {publishing ? (
            <>
              <div className="animate-spin rounded-full h-4 w-4 border-t-2 border-b-2 border-white"></div>
              <span>Publishing...</span>
            </>
          ) : (
            <span>Publish</span>
          )}
        </button>
      )}
    </div>
  );
}

function getImageNameFromUrl(url: string): string {
  try {
    const filename = url.split('/').pop() || '';
    return decodeURIComponent(filename.replace(/^[a-f0-9-]+-/, ''));
  } catch {
    return 'image';
  }
}

export default function ProjectEditPage() {
  const params = useParams<ProjectRouteParams>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const contextualEventIds = searchParams.getAll('eventId');
  const contextualEventIdsKey = contextualEventIds.join(',');
  const contextualJudgingEventId = searchParams.get('judgingEventId');
  const contextualJudgingTrackIds = searchParams.getAll('judgingTrackId');
  const contextualJudgingTrackIdsKey = contextualJudgingTrackIds.join(',');
  const sourceEventId = searchParams.get('sourceEventId');
  const requestedReturnTo = searchParams.get('returnTo');
  const returnTo =
    requestedReturnTo?.startsWith('/') && !requestedReturnTo.startsWith('//')
      ? requestedReturnTo
      : null;
  const contextual = Boolean(sourceEventId);
  const [loading, setLoading] = useState(true);
  const { isAdmin, userInfo } = useUserContext();
  const { isDarkMode } = useTheme();
  const [project, setProject] = useState<Project | null>(null);
  const [eventsReady, setEventsReady] = useState(false);
  const [eventOptions, setEventOptions] = useState<ProjectEventOption[]>([]);
  const [selectedEventIds, setSelectedEventIds] =
    useState<string[]>(contextualEventIds);
  const [pitchEventIds, setPitchEventIds] = useState<string[]>([]);
  const defaultEventImage = isDarkMode
    ? '/images/logos/sundai_logo_dark_horizontal.svg'
    : '/images/logos/sundai_logo_light_horizontal.svg';

  const [editableTitle, setEditableTitle] = useState('');
  const [editablePreview, setEditablePreview] = useState('');
  const [editableDescription, setEditableDescription] = useState('');
  const [editableStartDate, setEditableStartDate] = useState<Date>(new Date());
  const [editableGithubUrl, setEditableGithubUrl] = useState('');
  const [editableDemoUrl, setEditableDemoUrl] = useState('');
  const [editableBlogUrl, setEditableBlogUrl] = useState('');
  const [judgingTrackIds, setJudgingTrackIds] = useState<string[]>([]);
  const [judgingAnswersByTrack, setJudgingAnswersByTrack] =
    useState<JudgingAnswersByTrack>({});
  const [judgingAdditionalInfo, setJudgingAdditionalInfo] = useState('');

  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [availableTechTags, setAvailableTechTags] = useState<
    Project['techTags']
  >([]);
  const [availableDomainTags, setAvailableDomainTags] = useState<
    Project['domainTags']
  >([]);
  const [showTechTagModal, setShowTechTagModal] = useState(false);
  const [showDomainTagModal, setShowDomainTagModal] = useState(false);

  const [thumbnail, setThumbnail] = useState<File | null>(null);
  const [thumbnailPreview, setThumbnailPreview] = useState<string | null>(null);
  const [thumbnailPrompt, setThumbnailPrompt] = useState<string | null>(null);

  const formRef = useRef<HTMLFormElement>(null);

  const [hackers, setHackers] = useState<HackerSelectionOption[]>([]);
  const [showTeamModal, setShowTeamModal] = useState(false);
  const [showLaunchLeadModal, setShowLaunchLeadModal] = useState(false);
  const [showImageGenerationModal, setShowImageGenerationModal] =
    useState(false);
  const [teamSearchTerm, setTeamSearchTerm] = useState('');
  const [leadSearchTerm, setLeadSearchTerm] = useState('');

  const filteredTeamHackers = hackers.filter(
    hacker =>
      hacker.name.toLowerCase().includes(teamSearchTerm.toLowerCase()) ||
      hacker.email?.toLowerCase().includes(teamSearchTerm.toLowerCase())
  );

  const filteredLeadHackers = hackers.filter(
    hacker =>
      hacker.name.toLowerCase().includes(leadSearchTerm.toLowerCase()) ||
      hacker.email?.toLowerCase().includes(leadSearchTerm.toLowerCase())
  );

  useEffect(() => {
    const fetchProject = async () => {
      try {
        const response = await fetch(`/api/projects/${params?.projectId}`);
        if (!response.ok) {
          throw new Error('Project not found');
        }
        const data = await response.json();
        setProject(data);
      } catch (error) {
        console.error('Error fetching project:', error);
        router.push('/projects');
      } finally {
        setLoading(false);
      }
    };

    if (params?.projectId) {
      fetchProject();
    }
  }, [params?.projectId, router]);

  useEffect(() => {
    if (project) {
      setEditableTitle(project.title);
      setEditableDescription(project.description ?? '');
      setEditablePreview(project.preview);
      setEditableStartDate(
        project.startDate ? new Date(project.startDate) : new Date()
      );
      setEditableGithubUrl(project.githubUrl || '');
      setEditableDemoUrl(project.demoUrl || '');
      setEditableBlogUrl(project.blogUrl || '');
      setThumbnailPreview(project.thumbnail?.url || null);
      setThumbnailPrompt(project.thumbnail?.prompt || null);
    }
  }, [project]);

  useEffect(() => {
    const fetchTags = async () => {
      try {
        const [techResponse, domainResponse] = await Promise.all([
          fetch('/api/tags/tech'),
          fetch('/api/tags/domain'),
        ]);
        const techData = await techResponse.json();
        const domainData = await domainResponse.json();
        setAvailableTechTags(techData);
        setAvailableDomainTags(domainData);
      } catch (error) {
        console.error('Error fetching tags:', error);
      }
    };
    fetchTags();
  }, []);

  useEffect(() => {
    fetch('/api/hackers')
      .then(res => res.json())
      .then(data => setHackers(data))
      .catch(error => console.error('Error fetching hackers:', error));
  }, []);

  useEffect(() => {
    if (!params?.projectId) return;

    setEventsReady(false);
    fetch(
      `/api/events/project-options?projectId=${encodeURIComponent(params.projectId)}`
    )
      .then(async response => {
        if (!response.ok) throw new Error('Failed to load current events');
        return response.json() as Promise<ProjectEventOption[]>;
      })
      .then(events => {
        setEventOptions(events);
        const contextualIds = new Set(
          contextualEventIdsKey ? contextualEventIdsKey.split(',') : []
        );
        const selectedIds = limitToOneJudgingEvent(
          Array.from(
            new Set([
              ...Array.from(contextualIds),
              ...events
                .filter(event => event.selectedByDefault)
                .map(event => event.id),
            ])
          ).filter(id => events.some(event => event.id === id)),
          events
        );
        setSelectedEventIds(selectedIds);
        setPitchEventIds(
          events
            .filter(
              event =>
                event.pitchRequested &&
                event.pitchQueueOpen &&
                !event.pitchAdded
            )
            .map(event => event.id)
        );
        setEventsReady(true);
        const submission = events.find(
          event => selectedIds.includes(event.id) && event.judging?.submission
        )?.judging?.submission;
        if (submission) {
          setJudgingTrackIds(submission.trackIds);
          setJudgingAnswersByTrack(submission.answersByTrack);
          setJudgingAdditionalInfo(submission.additionalInfo);
        } else {
          const requestedTracks = new Set(
            contextualJudgingTrackIdsKey
              ? contextualJudgingTrackIdsKey.split(',')
              : []
          );
          const contextualTracks =
            events
              .find(
                event =>
                  event.id === contextualJudgingEventId &&
                  selectedIds.includes(event.id)
              )
              ?.judging?.tracks.filter(track => requestedTracks.has(track.id))
              .map(track => track.id) ?? [];
          setJudgingTrackIds(contextualTracks);
          setJudgingAnswersByTrack({});
          setJudgingAdditionalInfo('');
        }
      })
      .catch(error => {
        console.error('Error fetching current events:', error);
        toast.error('Unable to load events. Reload the page before saving.');
      });
  }, [
    contextualEventIdsKey,
    contextualJudgingEventId,
    contextualJudgingTrackIdsKey,
    params?.projectId,
  ]);

  const handleEventSelection = (eventId: string, selected: boolean) => {
    setSelectedEventIds(current =>
      selectProjectEvent(current, eventOptions, eventId, selected)
    );
    const judging = eventOptions.find(event => event.id === eventId)?.judging;
    if (selected && judging) {
      setJudgingTrackIds(judging.submission?.trackIds ?? []);
      setJudgingAnswersByTrack(judging.submission?.answersByTrack ?? {});
      setJudgingAdditionalInfo(judging.submission?.additionalInfo ?? '');
    }
  };

  const judgingEvent = eventOptions.find(
    event => event.judging && selectedEventIds.includes(event.id)
  );
  const selectedPitchEventIds = pitchEventIds.filter(eventId =>
    selectedEventIds.includes(eventId)
  );
  const selectedJudgingTracks =
    judgingEvent?.judging?.tracks.filter(track =>
      judgingTrackIds.includes(track.id)
    ) ?? [];

  /** Validates judging answers and returns the description to save, or null to abort. */
  const descriptionForSave = (): string | null => {
    if (!judgingEvent) return editableDescription;
    if (selectedJudgingTracks.length === 0) {
      toast.error(`Choose at least one track for ${judgingEvent.title}`);
      return null;
    }
    for (const track of selectedJudgingTracks) {
      const missing = missingRequiredJudgingAnswers(
        track.questions,
        judgingAnswersByTrack[track.id] ?? {}
      );
      if (missing.length > 0) {
        toast.error(`Answer "${missing[0].prompt}"`);
        return null;
      }
    }
    return composeMultiTrackJudgingDescription(
      selectedJudgingTracks,
      judgingAnswersByTrack,
      judgingAdditionalInfo
    );
  };

  const saveJudgingSubmission = async () => {
    if (!judgingEvent) return;
    const answersByTrack = Object.fromEntries(
      selectedJudgingTracks.map(track => [
        track.id,
        judgingAnswersByTrack[track.id] ?? {},
      ])
    );
    const response = await fetch(`/api/projects/${params?.projectId}/judging`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: judgingEvent.id,
        trackIds: selectedJudgingTracks.map(track => track.id),
        answersByTrack,
        additionalInfo: judgingAdditionalInfo,
      }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(
        body?.message ??
          'The project was saved, but its judging answers were not'
      );
    }
  };

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const sizeError = validateImageUploadSize(file);
      if (sizeError) {
        e.target.value = '';
        toast.error(sizeError);
        return;
      }
      setThumbnail(file);
      setThumbnailPrompt(null);
      const reader = new FileReader();
      reader.onloadend = () => {
        setThumbnailPreview(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleThumbnailDelete = () => {
    setThumbnail(null);
    setThumbnailPreview(null);
    setThumbnailPrompt(null);
    if (project?.thumbnail) {
      setProject({ ...project, thumbnail: null });
    }
  };

  const handleAIGeneratedImageSelect = async ({
    url,
    prompt,
  }: {
    url: string;
    prompt: string;
  }) => {
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      const file = new File([blob], 'ai-generated-thumbnail.webp', {
        type: 'image/webp',
      });
      const sizeError = validateImageUploadSize(file);
      if (sizeError) throw new Error(sizeError);

      setThumbnail(file);
      setThumbnailPreview(url);
      setThumbnailPrompt(prompt);
      toast.success('AI-generated image selected!');
    } catch (error) {
      console.error('Error processing AI-generated image:', error);
      toast.error(
        error instanceof Error
          ? error.message
          : 'Failed to process AI-generated image'
      );
    }
  };

  const githubUrlRequired = eventOptions.some(
    event => selectedEventIds.includes(event.id) && event.requireGithubUrl
  );

  function validateGithubUrl() {
    if (githubUrlRequired && !meetsGithubUrlRequirement(editableGithubUrl)) {
      toast.error(GITHUB_URL_REQUIRED_MESSAGE);
      return false;
    }
    return true;
  }

  const handleSave = async () => {
    if (!project) return;
    if (project.status === 'APPROVED' && !validateGithubUrl()) return;

    if (formRef.current && !formRef.current.checkValidity()) {
      formRef.current.reportValidity();
      return;
    }
    const description = descriptionForSave();
    if (description === null) return;

    setSaving(true);
    try {
      const formData = new FormData();
      formData.append('title', editableTitle);
      if (thumbnail) {
        formData.append(
          'thumbnailUploadToken',
          await uploadImageFile(thumbnail, 'projects')
        );
      }
      if (thumbnailPrompt) {
        formData.append('thumbnailPrompt', thumbnailPrompt);
      }
      formData.append('description', description);
      formData.append('preview', editablePreview);
      formData.append('startDate', editableStartDate.toISOString());
      project.techTags.forEach(tag => {
        formData.append('techTags[]', tag.id);
      });
      project.domainTags.forEach(tag => {
        formData.append('domainTags[]', tag.id);
      });
      formData.append('githubUrl', editableGithubUrl);
      formData.append('demoUrl', editableDemoUrl);
      formData.append('blogUrl', editableBlogUrl);

      formData.append('participants', JSON.stringify(project.participants));
      formData.append('launchLead', project.launchLead.id);

      formData.append(
        'deleteThumbnail',
        (!thumbnail && thumbnailPreview === null).toString()
      );

      const response = await fetch(`/api/projects/${params?.projectId}/edit`, {
        method: 'PATCH',
        body: formData,
      });

      if (!response.ok) {
        throw new Error(
          await getImageUploadError(response, 'Failed to update project')
        );
      }

      const updatedProject = await response.json();
      setProject(updatedProject);

      const removedEventIds = eventOptions
        .filter(
          event => event.alreadyAdded && !selectedEventIds.includes(event.id)
        )
        .map(event => event.id);

      if (
        project.status === 'DRAFT' ||
        (project.status === 'APPROVED' &&
          (selectedEventIds.length > 0 || removedEventIds.length > 0))
      ) {
        const eventResponse = await fetch(
          `/api/projects/${params?.projectId}/submit`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              status: project.status,
              eventIds: selectedEventIds,
              removedEventIds,
              pitchEventIds: selectedPitchEventIds,
            }),
          }
        );
        if (!eventResponse.ok) {
          throw new Error(
            await getImageUploadError(
              eventResponse,
              'The project was saved, but it was not added to the event'
            )
          );
        }
      }
      await saveJudgingSubmission();

      toast.success('Changes saved successfully!');
      router.push(`/projects/${params?.projectId}`);
    } catch (error) {
      console.error('Error updating project:', error);
      toast.error(
        error instanceof Error ? error.message : 'Failed to save changes'
      );
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    if (!project) return;
    if (!validateGithubUrl()) return;

    if (formRef.current && !formRef.current.checkValidity()) {
      formRef.current.reportValidity();
      return;
    }
    const description = descriptionForSave();
    if (description === null) return;

    setPublishing(true);
    try {
      const formData = new FormData();
      formData.append('title', editableTitle);
      if (thumbnail) {
        formData.append(
          'thumbnailUploadToken',
          await uploadImageFile(thumbnail, 'projects')
        );
      }
      if (thumbnailPrompt) {
        formData.append('thumbnailPrompt', thumbnailPrompt);
      }
      formData.append('description', description);
      formData.append('preview', editablePreview);
      formData.append('startDate', editableStartDate.toISOString());
      project.techTags.forEach(tag => {
        formData.append('techTags[]', tag.id);
      });
      project.domainTags.forEach(tag => {
        formData.append('domainTags[]', tag.id);
      });
      formData.append('githubUrl', editableGithubUrl);
      formData.append('demoUrl', editableDemoUrl);
      formData.append('blogUrl', editableBlogUrl);
      formData.append('participants', JSON.stringify(project.participants));
      formData.append('launchLead', project.launchLead.id);
      formData.append(
        'deleteThumbnail',
        (!thumbnail && thumbnailPreview === null).toString()
      );

      const saveResponse = await fetch(
        `/api/projects/${params?.projectId}/edit`,
        {
          method: 'PATCH',
          body: formData,
        }
      );

      if (!saveResponse.ok) {
        throw new Error(
          await getImageUploadError(saveResponse, 'Failed to save project')
        );
      }

      const publishResponse = await fetch(
        `/api/projects/${params?.projectId}/submit`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: 'APPROVED',
            eventIds: selectedEventIds,
            removedEventIds: eventOptions
              .filter(
                event =>
                  event.alreadyAdded && !selectedEventIds.includes(event.id)
              )
              .map(event => event.id),
            pitchEventIds: selectedPitchEventIds,
          }),
        }
      );

      if (!publishResponse.ok) {
        throw new Error(
          await getImageUploadError(
            publishResponse,
            'Failed to publish project'
          )
        );
      }
      await saveJudgingSubmission();

      toast.success('Project published!');
      router.push(
        sourceEventId
          ? (returnTo ?? `/pitch/${sourceEventId}`)
          : `/projects/${params?.projectId}`
      );
    } catch (error) {
      console.error('Error publishing project:', error);
      toast.error(
        error instanceof Error ? error.message : 'Failed to publish project'
      );
    } finally {
      setPublishing(false);
    }
  };

  const handleRemoveTag = (tagId: string, type: 'tech' | 'domain') => {
    if (!project) return;
    const updatedProject = {
      ...project,
      title: editableTitle,
      preview: editablePreview,
      description: editableDescription,
      startDate: editableStartDate,
      githubUrl: editableGithubUrl,
      demoUrl: editableDemoUrl,
      blogUrl: editableBlogUrl,
      techTags:
        type === 'tech'
          ? project.techTags.filter(tag => tag.id !== tagId)
          : project.techTags,
      domainTags:
        type === 'domain'
          ? project.domainTags.filter(tag => tag.id !== tagId)
          : project.domainTags,
    };

    setProject(updatedProject);
  };

  const handleAddTag = (tagId: string, type: 'tech' | 'domain') => {
    if (!project) return;

    const tagToAdd =
      type === 'tech'
        ? availableTechTags.find(tag => tag.id === tagId)
        : availableDomainTags.find(tag => tag.id === tagId);

    if (!tagToAdd) {
      const fetchTags = async () => {
        try {
          const response = await fetch(`/api/tags/${type}`);
          const data = (await response.json()) as Project['techTags'];
          if (type === 'tech') {
            setAvailableTechTags(data);
            const newTag = data.find(tag => tag.id === tagId);
            if (newTag) {
              setProject({
                ...project,
                title: editableTitle,
                preview: editablePreview,
                description: editableDescription,
                startDate: editableStartDate,
                githubUrl: editableGithubUrl,
                demoUrl: editableDemoUrl,
                blogUrl: editableBlogUrl,
                techTags: [...project.techTags, newTag],
              });
            }
          } else {
            setAvailableDomainTags(data);
            const newTag = data.find(tag => tag.id === tagId);
            if (newTag) {
              setProject({
                ...project,
                title: editableTitle,
                preview: editablePreview,
                description: editableDescription,
                startDate: editableStartDate,
                githubUrl: editableGithubUrl,
                demoUrl: editableDemoUrl,
                blogUrl: editableBlogUrl,
                domainTags: [...project.domainTags, newTag],
              });
            }
          }
        } catch (error) {
          console.error('Error fetching updated tags:', error);
        }
      };
      fetchTags();
      return;
    }

    setProject({
      ...project,
      title: editableTitle,
      preview: editablePreview,
      description: editableDescription,
      startDate: editableStartDate,
      githubUrl: editableGithubUrl,
      demoUrl: editableDemoUrl,
      blogUrl: editableBlogUrl,
      techTags:
        type === 'tech' ? [...project.techTags, tagToAdd] : project.techTags,
      domainTags:
        type === 'domain'
          ? [...project.domainTags, tagToAdd]
          : project.domainTags,
    });
  };

  const handleAddMember = (hacker: HackerSelectionOption, role: string) => {
    if (!project) return;
    setProject({
      ...project,
      participants: [...project.participants, { role, hacker }],
    });
  };

  const handleRemoveMember = (hackerId: string) => {
    if (!project) return;
    setProject({
      ...project,
      participants: project.participants.filter(
        participant => participant.hacker.id !== hackerId
      ),
    });
  };

  const handleChangeLaunchLead = (hacker: HackerSelectionOption) => {
    if (!project || !userInfo) return;
    if (project.launchLead.id === userInfo.id && hacker.id !== userInfo.id) {
      if (
        !confirm(
          'Warning: If you change the launch lead from yourself, you will lose access to managing team members after saving. Continue?'
        )
      ) {
        return;
      }
    }
    const updatedProject = {
      ...project,
      launchLead: hacker,
      participants: [
        ...project.participants.filter(p => p.hacker.id !== hacker.id),
        ...(!project.participants.some(
          p => p.hacker.id === project.launchLead.id
        ) && project.launchLead.id !== hacker.id
          ? [
              {
                role: 'hacker',
                hacker: project.launchLead,
              },
            ]
          : []),
      ],
    };
    setProject(updatedProject);
    setShowLaunchLeadModal(false);
  };

  const allowedEdit =
    !!project &&
    ((project.participants?.some(
      participant => participant.hacker.id === userInfo?.id
    ) ??
      false) ||
      project.launchLead?.id === userInfo?.id ||
      isAdmin);

  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.value.length <= MAX_TITLE_LENGTH) {
      setEditableTitle(e.target.value);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-screen">
        <div
          className={`animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 ${isDarkMode ? 'border-purple-400' : 'border-indigo-600'}`}
          role="status"
          aria-label="Loading"
        ></div>
      </div>
    );
  }

  if (!allowedEdit) {
    return <PermissionDenied />;
  }

  if (project?.editLockedForJudging && !isAdmin) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-20">
        <p role="status">{PROJECT_JUDGING_LOCK_MESSAGE}</p>
        <Link href={`/projects/${params?.projectId}`} className="underline">
          View project
        </Link>
      </div>
    );
  }

  return (
    <div
      className={`justify-center items-center min-h-screen ${isDarkMode ? 'bg-gray-900 text-gray-100' : 'bg-white text-gray-900'} font-space-mono`}
    >
      <div className="max-w-7xl mx-auto px-2 sm:px-4 lg:px-8 py-20">
        <div className="space-y-4">
          <ButtonPanel
            params={params}
            router={router}
            isDarkMode={isDarkMode}
            handleSave={handleSave}
            handlePublish={handlePublish}
            saving={saving}
            publishing={publishing}
            eventsReady={eventsReady}
            isDraft={project?.status === 'DRAFT'}
            contextual={contextual}
          />
          <div>
            <label
              className={`block font-medium ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`}
            >
              Title
            </label>
            <input
              type="text"
              value={editableTitle}
              onChange={handleTitleChange}
              maxLength={MAX_TITLE_LENGTH}
              className={`mt-1 block w-3/4 border ${isDarkMode ? 'border-gray-600 bg-gray-800 text-gray-100' : 'border-gray-300 bg-white text-gray-900'} rounded-md shadow-sm focus:ring-indigo-500 focus:border-indigo-500 p-2`}
            />
            <span
              className={`text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`}
            >
              {(editableTitle || '').length}/{MAX_TITLE_LENGTH} characters
            </span>
          </div>
          <section
            className={`w-3/4 rounded-lg border p-4 ${
              isDarkMode
                ? 'border-gray-700 bg-gray-800'
                : 'border-gray-200 bg-gray-50'
            }`}
            aria-labelledby="project-events-heading"
          >
            <h2 id="project-events-heading" className="font-medium">
              Current events
            </h2>
            <p
              className={`mt-1 text-sm ${
                isDarkMode ? 'text-gray-400' : 'text-gray-600'
              }`}
            >
              Select the events this project belongs to. Clear an event to
              remove the project and its pitch entry from that event.
            </p>
            {eventOptions.length > 0 ? (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {eventOptions.map(event => (
                  <div
                    key={event.id}
                    className={`rounded-md border ${
                      isDarkMode
                        ? 'border-gray-600 bg-gray-900'
                        : 'border-gray-200 bg-white'
                    }`}
                  >
                    <label className="flex cursor-pointer items-center gap-3 p-3">
                      <input
                        type="checkbox"
                        checked={selectedEventIds.includes(event.id)}
                        onChange={eventSelection =>
                          handleEventSelection(
                            event.id,
                            eventSelection.target.checked
                          )
                        }
                        className="h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <Image
                        src={event.image?.url || defaultEventImage}
                        alt={event.image?.alt || `${event.title} event`}
                        width={64}
                        height={48}
                        className="h-12 w-16 rounded bg-black object-contain p-1"
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">
                          {event.title}
                        </span>
                        <span
                          className={`block truncate text-xs ${
                            isDarkMode ? 'text-gray-400' : 'text-gray-600'
                          }`}
                        >
                          {event.chapterName}
                          {event.judging ? ' · Judged' : ''}
                          {event.alreadyAdded ? ' · Already added' : ''}
                          {event.pitchAdded ? ' · In pitch queue' : ''}
                        </span>
                      </span>
                    </label>
                    {event.pitchQueueOpen &&
                      !event.pitchAdded &&
                      selectedEventIds.includes(event.id) && (
                        <label
                          className={`flex cursor-pointer items-center gap-2 border-t px-3 py-2 text-sm ${
                            isDarkMode
                              ? 'border-gray-600 text-gray-300'
                              : 'border-gray-200 text-gray-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={pitchEventIds.includes(event.id)}
                            onChange={pitchSelection =>
                              setPitchEventIds(current =>
                                pitchSelection.target.checked
                                  ? [...current, event.id]
                                  : current.filter(id => id !== event.id)
                              )
                            }
                            className="h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          Add to pitch queue
                        </label>
                      )}
                  </div>
                ))}
              </div>
            ) : (
              <p
                className={`mt-3 text-sm ${
                  isDarkMode ? 'text-gray-400' : 'text-gray-600'
                }`}
              >
                You have no current events available.
              </p>
            )}
          </section>
          <div>
            <label
              className={`block font-medium ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`}
            >
              Tech Tags
            </label>
            <div className="flex flex-wrap gap-2 mt-2">
              {project?.techTags?.map(tag => (
                <span
                  key={tag.id}
                  className={`px-2 py-1 rounded-full text-sm flex items-center gap-2 ${isDarkMode ? 'bg-purple-900/50 text-purple-300' : 'bg-indigo-100 text-indigo-700'}`}
                >
                  {tag.name}
                  <XMarkIcon
                    className="h-4 w-4 cursor-pointer"
                    onClick={() => handleRemoveTag(tag.id, 'tech')}
                  />
                </span>
              ))}
              <button
                onClick={() => setShowTechTagModal(true)}
                className={`px-2 py-1 rounded-full text-sm flex items-center ${isDarkMode ? 'bg-purple-900/50 text-purple-300' : 'bg-indigo-100 text-indigo-700'}`}
              >
                <PlusIcon className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div>
            <label
              className={`block font-medium ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`}
            >
              Domain Tags
            </label>
            <div className="flex flex-wrap gap-2 mt-2">
              {project?.domainTags?.map(tag => (
                <span
                  key={tag.id}
                  className={`px-2 py-1 rounded-full text-sm flex items-center gap-2 ${isDarkMode ? 'bg-gray-700 text-gray-300' : 'bg-gray-100 text-gray-700'}`}
                >
                  {tag.name}
                  <XMarkIcon
                    className="h-4 w-4 cursor-pointer"
                    onClick={() => handleRemoveTag(tag.id, 'domain')}
                  />
                </span>
              ))}
              <button
                onClick={() => setShowDomainTagModal(true)}
                className={`px-2 py-1 rounded-full text-sm flex items-center ${isDarkMode ? 'bg-gray-700 text-gray-300' : 'bg-gray-100 text-gray-700'}`}
              >
                <PlusIcon className="h-4 w-4" />
              </button>
            </div>
          </div>
          <TagSelector
            show={showTechTagModal}
            onClose={() => setShowTechTagModal(false)}
            tags={availableTechTags}
            selectedTags={project?.techTags || []}
            onSelect={handleAddTag}
            type="tech"
          />
          <TagSelector
            show={showDomainTagModal}
            onClose={() => setShowDomainTagModal(false)}
            tags={availableDomainTags}
            selectedTags={project?.domainTags || []}
            onSelect={handleAddTag}
            type="domain"
          />
          <div>
            <label
              className={`block font-medium ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`}
            >
              Project URLs
            </label>
            <form
              ref={formRef}
              onSubmit={e => {
                e.preventDefault();
                handleSave();
              }}
              className="space-y-4 mt-2"
            >
              <div className="space-y-1">
                <input
                  type="text"
                  inputMode="url"
                  placeholder="GitHub URL"
                  aria-label="GitHub URL"
                  aria-required={githubUrlRequired}
                  value={editableGithubUrl}
                  onChange={e => setEditableGithubUrl(e.target.value)}
                  className={`block w-3/4 border ${isDarkMode ? 'border-gray-600 bg-gray-800 text-gray-100' : 'border-gray-300 bg-white text-gray-900'} rounded-md shadow-sm focus:ring-indigo-500 focus:border-indigo-500 p-2`}
                />
                <GithubRepoStatus
                  url={editableGithubUrl}
                  isDarkMode={isDarkMode}
                />
                {githubUrlRequired && (
                  <p
                    className={`text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`}
                  >
                    GitHub link is required for the selected event. Enter a URL
                    that contains github.com.
                  </p>
                )}
              </div>
              <input
                type="text"
                inputMode="url"
                placeholder="Demo URL"
                value={editableDemoUrl}
                onChange={e => setEditableDemoUrl(e.target.value)}
                className={`block w-3/4 border ${isDarkMode ? 'border-gray-600 bg-gray-800 text-gray-100' : 'border-gray-300 bg-white text-gray-900'} rounded-md shadow-sm focus:ring-indigo-500 focus:border-indigo-500 p-2`}
              />
              <input
                type="text"
                inputMode="url"
                placeholder="Blog URL"
                value={editableBlogUrl}
                onChange={e => setEditableBlogUrl(e.target.value)}
                className={`block w-3/4 border ${isDarkMode ? 'border-gray-600 bg-gray-800 text-gray-100' : 'border-gray-300 bg-white text-gray-900'} rounded-md shadow-sm focus:ring-indigo-500 focus:border-indigo-500 p-2`}
              />
            </form>
          </div>
          <div>
            <label
              className={`block font-medium ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`}
            >
              One Sentence Description
            </label>
            <MarkdownEditor
              label="One Sentence Description"
              value={editablePreview}
              onChange={setEditablePreview}
              maxLength={MAX_PREVIEW_LENGTH}
              rows={2}
            />
            <span
              className={`text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`}
            >
              {(editablePreview || '').length}/{MAX_PREVIEW_LENGTH} characters
            </span>
          </div>
          <div>
            <label
              className={`block font-medium ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`}
            >
              Team Members
            </label>
            {project?.launchLead?.id === userInfo?.id || isAdmin ? (
              <>
                <div className="mt-2">
                  <div
                    className={`inline-flex items-center px-3 py-1 rounded-full text-sm cursor-pointer transition-colors ${isDarkMode ? 'bg-purple-900/50 text-purple-100 hover:bg-purple-800/50' : 'bg-purple-100 text-purple-800 hover:bg-purple-200'}`}
                    onClick={() => setShowLaunchLeadModal(true)}
                  >
                    <span>
                      {swapFirstLetters(project?.launchLead?.name || '')}
                    </span>
                    <span
                      className={`mx-1 ${isDarkMode ? 'text-purple-400' : 'text-purple-400'}`}
                    >
                      •
                    </span>
                    <span
                      className={
                        isDarkMode ? 'text-purple-300' : 'text-purple-600'
                      }
                    >
                      Launch Lead
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 mt-2">
                  {(project?.participants || []).map(participant => (
                    <div
                      key={participant.hacker.id}
                      className={`flex items-center px-3 py-1 rounded-full text-sm ${isDarkMode ? 'bg-gray-700 text-gray-100' : 'bg-indigo-100 text-indigo-800'}`}
                    >
                      <span>{swapFirstLetters(participant.hacker.name)}</span>
                      <span
                        className={`mx-1 ${isDarkMode ? 'text-gray-400' : 'text-indigo-400'}`}
                      >
                        •
                      </span>
                      <span
                        className={
                          isDarkMode ? 'text-gray-300' : 'text-indigo-600'
                        }
                      >
                        {
                          ProjectRoles.find(r => r.id === participant.role)
                            ?.label
                        }
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleRemoveMember(participant.hacker.id)
                        }
                        className={`ml-2 ${isDarkMode ? 'text-gray-400 hover:text-gray-200' : 'text-indigo-600 hover:text-indigo-800'}`}
                      >
                        <XMarkIcon className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setShowTeamModal(true)}
                    className={`text-sm font-medium ${isDarkMode ? 'text-indigo-400 hover:text-indigo-300' : 'text-indigo-600 hover:text-indigo-800'}`}
                  >
                    + Add Team Members
                  </button>
                </div>
              </>
            ) : (
              <p
                className={`mt-2 text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`}
              >
                Only the launch lead can add or delete team members. Contact{' '}
                <a
                  href={`/hacker/${project?.launchLead?.id || ''}`}
                  className={`${isDarkMode ? 'text-indigo-400 hover:text-indigo-300' : 'text-indigo-600 hover:text-indigo-700'}`}
                >
                  {swapFirstLetters(project?.launchLead?.name || '')}
                </a>{' '}
                with this.
              </p>
            )}

            <HackerSelector
              showModal={showLaunchLeadModal}
              setShowModal={setShowLaunchLeadModal}
              isDarkMode={isDarkMode}
              searchTerm={leadSearchTerm}
              setSearchTerm={setLeadSearchTerm}
              filteredHackers={filteredLeadHackers}
              handleAddMember={handleChangeLaunchLead}
              title="Change Launch Lead"
              singleSelect={true}
              selectedIds={
                project?.launchLead?.id ? [project.launchLead.id] : []
              }
              showRoleSelector={false}
            />

            <HackerSelector
              showModal={showTeamModal}
              setShowModal={setShowTeamModal}
              isDarkMode={isDarkMode}
              searchTerm={teamSearchTerm}
              setSearchTerm={setTeamSearchTerm}
              filteredHackers={filteredTeamHackers.filter(
                hacker =>
                  !project?.participants.some(p => p.hacker.id === hacker.id)
              )}
              title="Add Team Members"
              selectedIds={(project?.participants ?? []).map(p => p.hacker.id)}
              showRoleSelector={true}
              onAddMemberWithRole={handleAddMember}
            />

            <ImageGenerationModal
              showModal={showImageGenerationModal}
              setShowModal={setShowImageGenerationModal}
              generationEndpoint={`/api/projects/${params?.projectId as string}/generate-images`}
              generationBody={{
                prompt:
                  'Generate pixel-art thumbnails based on project description',
                title: editableTitle,
                preview: editablePreview,
                description: editableDescription,
                techTags: project?.techTags?.map(tag => tag.name) ?? [],
                domainTags: project?.domainTags?.map(tag => tag.name) ?? [],
              }}
              subjectLabel="Project"
              subjectTitle={editableTitle}
              subjectDescription={editableDescription || editablePreview}
              onImageSelect={handleAIGeneratedImageSelect}
              isDarkMode={isDarkMode}
            />
          </div>
          <div>
            <label
              className={`block font-medium ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`}
            >
              Start Date
            </label>
            <input
              type="date"
              value={
                editableStartDate ? format(editableStartDate, 'yyyy-MM-dd') : ''
              }
              onChange={e => {
                if (!e.target.value) {
                  setEditableStartDate(new Date());
                  return;
                }
                const [year, month, day] = e.target.value.split('-');
                const date = new Date(
                  Number(year),
                  Number(month) - 1,
                  Number(day)
                );
                setEditableStartDate(date);
              }}
              className={`mt-1 block w-64 border${
                isDarkMode
                  ? 'border-gray-600 bg-gray-800 text-gray-100 [color-scheme:dark] calendar-picker-indicator:filter-invert'
                  : 'border-gray-300 bg-white text-gray-900 [color-scheme:light]'
              } rounded-md shadow-sm focus:ring-indigo-500 focus:border-indigo-500 p-2`}
            />
          </div>
          <div>
            <label
              className={`block font-medium mb-1 ${isDarkMode ? 'text-gray-300' : 'text-gray-700'} font-fira-code`}
            >
              Project Thumbnail
            </label>
            <div className="mt-1 flex items-center space-x-4">
              {thumbnailPreview && (
                <div className="relative aspect-[3/2] w-32 bg-black">
                  <Image
                    src={thumbnailPreview}
                    alt="Thumbnail preview"
                    fill
                    className="rounded-lg object-contain"
                  />
                  <button
                    type="button"
                    onClick={handleThumbnailDelete}
                    className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1"
                  >
                    <XMarkIcon className="h-4 w-4" />
                  </button>
                </div>
              )}
              <div className="flex space-x-2">
                <label
                  className={`cursor-pointer px-4 py-2 rounded-md shadow-sm font-medium ${
                    isDarkMode
                      ? 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                      : 'bg-white text-gray-700 hover:bg-gray-50 border-2 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  {thumbnailPreview ? 'Change Image' : 'Upload Image'}
                  <input
                    type="file"
                    className="hidden"
                    accept="image/*"
                    onChange={handleImageChange}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setShowImageGenerationModal(true)}
                  className={`flex items-center gap-2 px-4 py-2 rounded-md shadow-sm font-medium ${
                    isDarkMode
                      ? 'bg-purple-600 hover:bg-purple-700'
                      : 'bg-purple-600 hover:bg-purple-700'
                  } text-white`}
                >
                  <SparklesIcon className="h-4 w-4" />
                  AI Generate
                </button>
              </div>
            </div>
            <p
              className={`mt-2 text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}
            >
              Recommended: 1200x800px or larger, 3:2 ratio
            </p>
          </div>
          {judgingEvent?.judging ? (
            <JudgingSubmissionFields
              eventTitle={judgingEvent.title}
              judging={judgingEvent.judging}
              trackIds={judgingTrackIds}
              answersByTrack={judgingAnswersByTrack}
              additionalInfo={judgingAdditionalInfo}
              onTracksChange={setJudgingTrackIds}
              onAnswerChange={(trackId, questionId, value) =>
                setJudgingAnswersByTrack(current => ({
                  ...current,
                  [trackId]: {
                    ...(current[trackId] ?? {}),
                    [questionId]: value,
                  },
                }))
              }
              onAdditionalInfoChange={setJudgingAdditionalInfo}
              isDarkMode={isDarkMode}
            />
          ) : (
            <div>
              <label
                className={`block font-medium ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`}
              >
                Full Description
              </label>
              <MarkdownEditor
                label="Full Description"
                value={editableDescription}
                onChange={setEditableDescription}
              />
            </div>
          )}
          <ButtonPanel
            params={params}
            router={router}
            isDarkMode={isDarkMode}
            handleSave={handleSave}
            handlePublish={handlePublish}
            saving={saving}
            publishing={publishing}
            eventsReady={eventsReady}
            isDraft={project?.status === 'DRAFT'}
            contextual={contextual}
          />
        </div>
      </div>
    </div>
  );
}
