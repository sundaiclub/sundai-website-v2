'use client';
import MarkdownEditor from '@/app/components/MarkdownEditor';
import EventLocationsPanel from './[eventId]/settings/EventLocationsPanel';

import { ApplicationQuestionEditor } from '../../components/ApplicationQuestionEditor';
import {
  applicationQuestionTypeLabel,
  applicationQuestionOptionsError,
} from '@/lib/applicationTemplates';

import { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { SparklesIcon } from '@heroicons/react/24/outline';
import {
  AuthStatusAlert,
  authStatusFromResponse,
  type AuthStatus,
} from '../../components/AuthStatusAlert';
import {
  ManagementAlert,
  ManagementBackButton,
  ManagementBadge,
  ManagementEmptyState,
  ManagementHeader,
  ManagementPage,
  ManagementSection,
  useManagementClasses,
} from '../../components/ManagementSurface';
import { HackerSelector } from '../../components/HackerSelector';
import ImageGenerationModal from '../../components/ImageGenerationModal';
import { useTheme } from '../../contexts/ThemeContext';
import type { HackerSelectionOption } from '@/types/hacker';
import type {
  ApplicationTemplateListItem,
  JsonValue,
  ManageableChapterListItem,
  OrganizerEventSettings,
  TemplateFieldDefinition,
} from '@/types/event-management';
import { DEFAULT_EVENT_MESSAGES } from '@/lib/eventMessageDefaults';
import { parseTemplateFieldsJson } from '@/lib/applicationTemplates';
import { CHAPTER_TIMEZONE_GROUPS } from '@/lib/chapterTimezones';
import {
  getImageUploadError,
  uploadImageFile,
  validateImageUploadSize,
} from '@/lib/imageUploads';

type ChapterListPayload = ManageableChapterListItem[] | null;
type StaffListPayload =
  | HackerSelectionOption[]
  | {
      hackers?: HackerSelectionOption[];
      items?: HackerSelectionOption[];
    }
  | null;
type ApplicationTemplatePayload =
  | ApplicationTemplateListItem[]
  | {
      templates?: ApplicationTemplateListItem[];
      items?: ApplicationTemplateListItem[];
    }
  | null;

const DEFAULT_START_TIME = '10:00';
const DEFAULT_END_TIME = '22:00';
const DEFAULT_CAPACITY = '100';

function chapterList(payload: ChapterListPayload): ManageableChapterListItem[] {
  return Array.isArray(payload) ? payload : [];
}

function staffList(payload: StaffListPayload): HackerSelectionOption[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    return payload.hackers ?? payload.items ?? [];
  }
  return [];
}

function applicationTemplateList(
  payload: ApplicationTemplatePayload
): ApplicationTemplateListItem[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    return payload.templates ?? payload.items ?? [];
  }
  return [];
}

function slugify(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function templateFields(template: ApplicationTemplateListItem | null) {
  return (template?.fieldsJson ?? template?.fields ?? []).filter(
    (field): field is TemplateFieldDefinition =>
      Boolean(field?.id && field?.label && field?.type)
  );
}

function uniqueFields(fields: TemplateFieldDefinition[]) {
  const seen = new Set<string>();
  return fields.filter(field => {
    if (seen.has(field.id)) return false;
    seen.add(field.id);
    return true;
  });
}

function formatClock(value: string) {
  const [rawHour, minute = '00'] = value.split(':');
  const hour = Number(rawHour);
  if (Number.isNaN(hour)) return value;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  return `${hour % 12 || 12}:${minute} ${suffix}`;
}

function dateInputValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDaysToDateInput(value: string, days: number) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

function formatDateInput(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

function nextSundayInputValue(from = new Date()) {
  const daysUntilSunday = (7 - from.getDay()) % 7 || 7;
  const nextSunday = new Date(from);
  nextSunday.setDate(from.getDate() + daysUntilSunday);
  return dateInputValue(nextSunday);
}

function fieldsFromJson(
  value: JsonValue | null | undefined
): TemplateFieldDefinition[] {
  if (value === null || value === undefined) return [];
  return parseTemplateFieldsJson(value, 'applicationQuestionsJson');
}

function dateTimeParts(
  value: string | Date | null | undefined,
  timezone: string
) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone || 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find(item => item.type === type)?.value ?? '';

  return {
    date: `${part('year')}-${part('month')}-${part('day')}`,
    clock: `${part('hour')}:${part('minute')}`,
  };
}

function formatClosedAt(value?: string | Date | null) {
  if (!value) return null;
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

export function OrganizerEventForm({ eventId }: { eventId?: string }) {
  const classes = useManagementClasses();
  const { isDarkMode } = useTheme();
  const router = useRouter();
  const isEditing = Boolean(eventId);
  const [loadedEvent, setLoadedEvent] = useState<OrganizerEventSettings | null>(
    null
  );
  const canAdminister = !isEditing || loadedEvent?.canAdminister !== false;
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [chapterId, setChapterId] = useState('');
  const [timezone, setTimezone] = useState('');
  const [description, setDescription] = useState('');
  const [eventImageFile, setEventImageFile] = useState<File | null>(null);
  const [eventImagePrompt, setEventImagePrompt] = useState<string | null>(null);
  const [eventImagePreview, setEventImagePreview] = useState<string | null>(
    null
  );
  const [showImageGenerationModal, setShowImageGenerationModal] =
    useState(false);
  const [publicLocation, setPublicLocation] = useState('');
  const [eventDate, setEventDate] = useState(() => nextSundayInputValue());
  const [isMultiDay, setIsMultiDay] = useState(false);
  const [endDate, setEndDate] = useState(() => nextSundayInputValue());
  const [startClock, setStartClock] = useState(DEFAULT_START_TIME);
  const [endClock, setEndClock] = useState(DEFAULT_END_TIME);
  const [isTimeModalOpen, setIsTimeModalOpen] = useState(false);
  const [capacity, setCapacity] = useState(DEFAULT_CAPACITY);
  const [hasNoCapacityLimit, setHasNoCapacityLimit] = useState(false);
  const [applicationMode, setApplicationMode] = useState('REQUIRES_APPROVAL');
  const [applicationRequired, setApplicationRequired] = useState(true);
  const [requireGithubUrl, setRequireGithubUrl] = useState(false);
  const [autoPromoteWaitlist, setAutoPromoteWaitlist] = useState(false);
  const [trackAttendance, setTrackAttendance] = useState(false);
  const [sendLocationReminder, setSendLocationReminder] = useState(true);
  const [approvedAddress, setApprovedAddress] = useState('');
  const [approvedDetails, setApprovedDetails] = useState('');
  const [guideUrl, setGuideUrl] = useState('');
  const [applicationsOpen, setApplicationsOpen] = useState(true);
  const [applicationsCloseReason, setApplicationsCloseReason] = useState('');
  const [selectedMcs, setSelectedMcs] = useState<HackerSelectionOption[]>([]);
  const [selectedCoMcs, setSelectedCoMcs] = useState<HackerSelectionOption[]>(
    []
  );
  const [isMcModalOpen, setIsMcModalOpen] = useState(false);
  const [isCoMcModalOpen, setIsCoMcModalOpen] = useState(false);
  const [mcSearchTerm, setMcSearchTerm] = useState('');
  const [coMcSearchTerm, setCoMcSearchTerm] = useState('');
  const [questionDraft, setQuestionDraft] = useState<TemplateFieldDefinition>({
    id: 'custom-question',
    label: '',
    type: 'TEXT',
    required: false,
  });
  const questionOptionsError = applicationQuestionOptionsError(questionDraft);
  const hasQuestionDraft = Boolean(
    questionDraft.label.trim() ||
      questionDraft.type !== 'TEXT' ||
      questionDraft.required ||
      questionDraft.reusePreviousAnswer ||
      questionDraft.placeholder?.trim() ||
      questionDraft.helpText?.trim() ||
      questionDraft.options?.length
  );
  const [customQuestions, setCustomQuestions] = useState<
    TemplateFieldDefinition[]
  >([]);
  const [questionOrder, setQuestionOrder] = useState<string[]>([]);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(
    null
  );
  const [draggedQuestionId, setDraggedQuestionId] = useState<string | null>(
    null
  );
  const draggedQuestionIdRef = useRef<string | null>(null);
  const [templates, setTemplates] = useState<ApplicationTemplateListItem[]>([]);
  const [selectedChapterTemplateId, setSelectedChapterTemplateId] =
    useState('');
  const [templateLoadMessage, setTemplateLoadMessage] = useState('');
  const [confirmationMessage, setConfirmationMessage] = useState<string>(
    DEFAULT_EVENT_MESSAGES.confirmation
  );
  const [waitlistMessage, setWaitlistMessage] = useState<string>(
    DEFAULT_EVENT_MESSAGES.waitlist
  );
  const [declineMessage, setDeclineMessage] = useState<string>(
    DEFAULT_EVENT_MESSAGES.decline
  );
  const [chapters, setChapters] = useState<ManageableChapterListItem[]>([]);
  const [staffCandidates, setStaffCandidates] = useState<
    HackerSelectionOption[]
  >([]);
  const [message, setMessage] = useState('');
  const [savedEventId, setSavedEventId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [savingAction, setSavingAction] = useState<'draft' | 'publish' | null>(
    null
  );
  const isSaving = savingAction !== null;
  const [savedSettingsFingerprint, setSavedSettingsFingerprint] = useState<
    string | null
  >(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [isCheckingAccess, setIsCheckingAccess] = useState(true);

  useEffect(() => {
    let isCurrent = true;

    setIsCheckingAccess(true);
    setAuthStatus(null);

    async function loadFormData() {
      try {
        const [chaptersResponse, staffResponse, eventResponse] =
          await Promise.all([
            fetch('/api/chapters?manageable=true'),
            fetch('/api/hackers'),
            eventId
              ? fetch(`/api/events/${eventId}?management=true`)
              : Promise.resolve(null),
          ]);
        const accessResponse = eventResponse ?? chaptersResponse;
        const nextAuthStatus = authStatusFromResponse(accessResponse);
        if (nextAuthStatus) {
          if (isCurrent) setAuthStatus(nextAuthStatus);
          return;
        }

        if (!accessResponse.ok) {
          throw new Error(
            `Request failed with status ${accessResponse.status}`
          );
        }

        const nextChapters = chaptersResponse.ok
          ? chapterList((await chaptersResponse.json()) as ChapterListPayload)
          : [];
        const nextStaff = staffResponse.ok
          ? staffList((await staffResponse.json()) as StaffListPayload)
          : [];
        const eventPayload = eventResponse
          ? ((await eventResponse.json()) as OrganizerEventSettings)
          : null;
        if (!isCurrent) return;

        const eventChapter = eventPayload?.chapter
          ? (eventPayload.chapter as ManageableChapterListItem)
          : null;
        const availableChapters =
          eventChapter &&
          !nextChapters.some(chapter => chapter.id === eventChapter.id)
            ? [eventChapter, ...nextChapters]
            : nextChapters;
        const requestedChapterId =
          typeof window === 'undefined'
            ? null
            : new URLSearchParams(window.location.search).get('chapterId');
        setChapters(availableChapters);
        setStaffCandidates(nextStaff);

        if (eventPayload) {
          const eventTimezone = eventPayload.timezone;
          const start = dateTimeParts(eventPayload.startTime, eventTimezone);
          const end = dateTimeParts(eventPayload.endTime, eventTimezone);
          const questions = fieldsFromJson(
            eventPayload.applicationQuestionsJson
          );
          const approvedDetails = eventPayload.approvedDetailsJson;

          setLoadedEvent(eventPayload);
          setChapterId(eventPayload.chapter?.id ?? '');
          setTimezone(eventTimezone);
          setTitle(eventPayload.title);
          setSlug(eventPayload.slug ?? slugify(eventPayload.title));
          setDescription(eventPayload.description ?? '');
          setEventImagePreview(eventPayload.image?.url ?? null);
          setPublicLocation(eventPayload.publicLocation ?? '');
          if (start) {
            setEventDate(start.date);
            setStartClock(start.clock);
          }
          if (end) {
            setEndDate(end.date);
            setEndClock(end.clock);
            setIsMultiDay(Boolean(start && end.date !== start.date));
          }
          setCapacity(
            eventPayload.capacity === null
              ? DEFAULT_CAPACITY
              : String(eventPayload.capacity ?? DEFAULT_CAPACITY)
          );
          setHasNoCapacityLimit(eventPayload.capacity === null);
          setApplicationMode(
            eventPayload.applicationMode ?? 'REQUIRES_APPROVAL'
          );
          setApplicationRequired(eventPayload.applicationRequired !== false);
          setRequireGithubUrl(eventPayload.requireGithubUrl === true);
          setApplicationsOpen(eventPayload.applicationsOpen !== false);
          setApplicationsCloseReason(
            eventPayload.applicationsCloseReason ?? ''
          );
          setAutoPromoteWaitlist(Boolean(eventPayload.autoPromoteWaitlist));
          setTrackAttendance(Boolean(eventPayload.trackAttendance));
          setSendLocationReminder(eventPayload.sendLocationReminder !== false);
          setApprovedAddress(
            typeof approvedDetails?.address === 'string'
              ? approvedDetails.address
              : ''
          );
          setApprovedDetails(
            typeof approvedDetails?.details === 'string'
              ? approvedDetails.details
              : ''
          );
          setGuideUrl(eventPayload.guideUrl ?? '');
          setSelectedMcs(
            (eventPayload.staff ?? [])
              .filter(staff => staff.role === 'MC' && staff.hacker)
              .map(staff => ({
                id: staff.hacker!.id,
                name: staff.hacker!.name,
              }))
          );
          setSelectedCoMcs(
            (eventPayload.staff ?? [])
              .filter(staff => staff.role === 'CO_MC' && staff.hacker)
              .map(staff => ({
                id: staff.hacker!.id,
                name: staff.hacker!.name,
              }))
          );
          setCustomQuestions(questions);
          setQuestionOrder(questions.map(question => question.id));
          setConfirmationMessage(
            eventPayload.confirmationMessage ??
              DEFAULT_EVENT_MESSAGES.confirmation
          );
          setWaitlistMessage(
            eventPayload.waitlistMessage ?? DEFAULT_EVENT_MESSAGES.waitlist
          );
          setDeclineMessage(
            eventPayload.declineMessage ?? DEFAULT_EVENT_MESSAGES.decline
          );
          return;
        }

        const requestedChapter = requestedChapterId
          ? availableChapters.find(chapter => chapter.id === requestedChapterId)
          : null;
        setChapterId(
          current =>
            current || requestedChapter?.id || availableChapters[0]?.id || ''
        );
      } catch {
        if (isCurrent) {
          setMessage(
            eventId
              ? 'Unable to load event settings.'
              : 'Unable to verify event permissions.'
          );
        }
      } finally {
        if (isCurrent) setIsCheckingAccess(false);
      }
    }

    loadFormData();

    return () => {
      isCurrent = false;
    };
  }, [eventId]);

  useEffect(() => {
    return () => {
      if (eventImagePreview?.startsWith('blob:')) {
        URL.revokeObjectURL(eventImagePreview);
      }
    };
  }, [eventImagePreview]);

  const selectedChapter = useMemo(
    () => chapters.find(chapter => chapter.id === chapterId) ?? null,
    [chapterId, chapters]
  );
  const startTime = eventDate ? `${eventDate}T${startClock}` : '';
  const resolvedEndDate = isMultiDay ? endDate : eventDate;
  const endTime = resolvedEndDate ? `${resolvedEndDate}T${endClock}` : '';
  const scheduleError = !eventDate
    ? null
    : isMultiDay
      ? !endDate || endDate <= eventDate
        ? 'End day must be after the start day.'
        : null
      : endClock && startClock && endClock <= startClock
        ? 'End time must be after the start time. For an event that runs past midnight, turn on “Multi-day event”.'
        : null;
  const filteredMcCandidates = useMemo(
    () =>
      staffCandidates.filter(candidate => {
        if (selectedMcs.some(staff => staff.id === candidate.id)) {
          return false;
        }
        const query = mcSearchTerm.trim().toLowerCase();
        if (!query) return true;
        return (
          candidate.name.toLowerCase().includes(query) ||
          (candidate.email ?? '').toLowerCase().includes(query)
        );
      }),
    [mcSearchTerm, selectedMcs, staffCandidates]
  );
  const filteredCoMcCandidates = useMemo(
    () =>
      staffCandidates.filter(candidate => {
        if (selectedCoMcs.some(staff => staff.id === candidate.id)) {
          return false;
        }
        const query = coMcSearchTerm.trim().toLowerCase();
        if (!query) return true;
        return (
          candidate.name.toLowerCase().includes(query) ||
          (candidate.email ?? '').toLowerCase().includes(query)
        );
      }),
    [coMcSearchTerm, selectedCoMcs, staffCandidates]
  );
  const siteRequiredFields = useMemo(
    () =>
      templates
        .filter(template => template.scope === 'SITE' && template.isActive)
        .flatMap(template => templateFields(template))
        .filter(field => field.siteRequired),
    [templates]
  );
  const chapterTemplates = useMemo(
    () => templates.filter(template => template.scope === 'CHAPTER'),
    [templates]
  );
  const selectedChapterTemplate = useMemo(
    () =>
      chapterTemplates.find(
        template => template.id === selectedChapterTemplateId
      ) ?? null,
    [chapterTemplates, selectedChapterTemplateId]
  );
  const selectedChapterTemplateFields = useMemo(
    () => templateFields(selectedChapterTemplate),
    [selectedChapterTemplate]
  );
  const orderedApplicationQuestions = useMemo(() => {
    const fields = uniqueFields([
      ...selectedChapterTemplateFields.map(
        field =>
          customQuestions.find(question => question.id === field.id) ?? field
      ),
      ...customQuestions,
    ]);
    const fieldsById = new Map(fields.map(field => [field.id, field]));
    const orderedFields = questionOrder
      .map(fieldId => fieldsById.get(fieldId))
      .filter((field): field is TemplateFieldDefinition => Boolean(field));
    const orderedIds = new Set(orderedFields.map(field => field.id));
    const remainingFields = fields.filter(field => !orderedIds.has(field.id));

    return [...orderedFields, ...remainingFields];
  }, [customQuestions, questionOrder, selectedChapterTemplateFields]);
  const canSubmit = Boolean(
    title.trim() &&
      description.trim() &&
      publicLocation.trim() &&
      eventDate &&
      startClock &&
      endClock &&
      !scheduleError &&
      timezone &&
      (hasNoCapacityLimit || capacity.trim())
  );

  useEffect(() => {
    if (!isEditing && selectedChapter) {
      setTimezone(selectedChapter.timezone);
      setConfirmationMessage(
        selectedChapter.defaultApprovalMessage ??
          DEFAULT_EVENT_MESSAGES.confirmation
      );
      setWaitlistMessage(
        selectedChapter.defaultWaitlistMessage ??
          DEFAULT_EVENT_MESSAGES.waitlist
      );
      setDeclineMessage(
        selectedChapter.defaultRejectionMessage ??
          DEFAULT_EVENT_MESSAGES.decline
      );
    }
  }, [isEditing, selectedChapter]);

  useEffect(() => {
    if (!chapterId) {
      setTemplates([]);
      setSelectedChapterTemplateId('');
      return;
    }

    let isCurrent = true;
    setTemplateLoadMessage('');

    fetch(`/api/application-templates?chapterId=${chapterId}`)
      .then(response => {
        if (!response.ok) {
          throw new Error(`Request failed with status ${response.status}`);
        }
        return response.json() as Promise<ApplicationTemplatePayload>;
      })
      .then(payload => {
        if (!isCurrent) return;
        const nextTemplates = applicationTemplateList(payload);
        const firstChapterTemplate = nextTemplates.find(
          template => template.scope === 'CHAPTER'
        );
        setTemplates(nextTemplates);
        setSelectedChapterTemplateId(firstChapterTemplate?.id ?? '');
      })
      .catch(() => {
        if (!isCurrent) return;
        setTemplates([]);
        setSelectedChapterTemplateId('');
        setTemplateLoadMessage('Unable to load application templates.');
      });

    return () => {
      isCurrent = false;
    };
  }, [chapterId]);

  function updateTitle(value: string) {
    setTitle(value);
    if (!isEditing) setSlug(slugify(value));
  }

  function selectEventImage(file: File | null) {
    if (file) {
      const sizeError = validateImageUploadSize(file);
      if (sizeError) {
        setEventImageFile(null);
        setEventImagePrompt(null);
        setMessage(sizeError);
        return;
      }
    }
    setEventImageFile(file);
    setEventImagePrompt(null);
    if (file) setEventImagePreview(URL.createObjectURL(file));
  }

  async function selectGeneratedEventImage({
    url,
    prompt,
  }: {
    url: string;
    prompt: string;
  }) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Unable to download generated image');

      const blob = await response.blob();
      const generatedFile = new File([blob], 'ai-generated-event-image.webp', {
        type: 'image/webp',
      });
      const sizeError = validateImageUploadSize(generatedFile);
      if (sizeError) throw new Error(sizeError);
      setEventImageFile(generatedFile);
      setEventImagePrompt(prompt);
      setEventImagePreview(url);
      setMessage('AI-generated event image selected.');
    } catch (error) {
      console.error('Unable to process AI-generated event image', error);
      setMessage(
        error instanceof Error
          ? error.message
          : 'Unable to select the AI-generated event image.'
      );
    }
  }

  function addMc(hacker: HackerSelectionOption) {
    setSelectedMcs(current =>
      current.some(staff => staff.id === hacker.id)
        ? current
        : [...current, hacker]
    );
    setMcSearchTerm('');
  }

  function addCoMc(hacker: HackerSelectionOption) {
    setSelectedCoMcs(current =>
      current.some(staff => staff.id === hacker.id)
        ? current
        : [...current, hacker]
    );
    setCoMcSearchTerm('');
  }

  function removeMc(hackerId: string) {
    setSelectedMcs(current => current.filter(staff => staff.id !== hackerId));
  }

  function removeCoMc(hackerId: string) {
    setSelectedCoMcs(current => current.filter(staff => staff.id !== hackerId));
  }

  function removeCustomQuestion(questionId: string) {
    if (editingQuestionId === questionId) setEditingQuestionId(null);
    setCustomQuestions(current =>
      current.filter(question => question.id !== questionId)
    );
    setQuestionOrder(current =>
      current.filter(fieldId => fieldId !== questionId)
    );
  }

  function updateApplicationQuestion(
    field: TemplateFieldDefinition,
    updates: Partial<TemplateFieldDefinition>
  ) {
    setCustomQuestions(current => {
      const existing = current.find(question => question.id === field.id);
      const updated = { ...(existing ?? field), ...updates, id: field.id };
      return existing
        ? current.map(question =>
            question.id === field.id ? updated : question
          )
        : [...current, updated];
    });
  }

  function moveApplicationQuestion(targetQuestionId: string) {
    const activeDraggedQuestionId =
      draggedQuestionIdRef.current ?? draggedQuestionId;
    if (
      !activeDraggedQuestionId ||
      activeDraggedQuestionId === targetQuestionId
    ) {
      return;
    }

    const currentOrder = orderedApplicationQuestions.map(field => field.id);
    const fromIndex = currentOrder.indexOf(activeDraggedQuestionId);
    const toIndex = currentOrder.indexOf(targetQuestionId);
    if (fromIndex < 0 || toIndex < 0) return;

    const nextOrder = [...currentOrder];
    const [movedQuestionId] = nextOrder.splice(fromIndex, 1);
    nextOrder.splice(toIndex, 0, movedQuestionId);
    setQuestionOrder(nextOrder);
    draggedQuestionIdRef.current = null;
    setDraggedQuestionId(null);
  }

  function buildCustomQuestion(): TemplateFieldDefinition | null {
    const label = questionDraft.label.trim();
    if (!label || questionOptionsError) return null;

    const existingIds = new Set([
      ...siteRequiredFields.map(field => field.id),
      ...selectedChapterTemplateFields.map(field => field.id),
      ...customQuestions.map(field => field.id),
    ]);
    const baseId = slugify(label) || 'question';
    let id = baseId;
    let suffix = 2;
    while (existingIds.has(id)) {
      id = `${baseId}-${suffix}`;
      suffix += 1;
    }

    return { ...questionDraft, id, label };
  }

  function addCustomQuestion() {
    const field = buildCustomQuestion();
    if (!field) return;
    setCustomQuestions(current => [...current, field]);
    setQuestionDraft({
      id: 'custom-question',
      label: '',
      type: 'TEXT',
      required: false,
    });
  }

  function buildEventPayload(draftQuestion = buildCustomQuestion()) {
    const staff = [
      ...selectedMcs.map(staffMember => ({
        hackerId: staffMember.id,
        role: 'MC' as const,
      })),
      ...selectedCoMcs.map(staffMember => ({
        hackerId: staffMember.id,
        role: 'CO_MC' as const,
      })),
    ];
    const applicationQuestionsJson = [
      ...orderedApplicationQuestions,
      ...(draftQuestion ? [draftQuestion] : []),
    ].map((field, index) => ({
      ...field,
      order: index,
    }));

    return {
      chapterId,
      title,
      slug,
      description,
      publicLocation,
      startTime,
      endTime,
      timezone,
      capacity: hasNoCapacityLimit ? null : Number(capacity),
      applicationMode,
      requireGithubUrl,
      applicationRequired:
        applicationMode !== 'OPEN_RSVP' || applicationRequired,
      autoPromoteWaitlist,
      trackAttendance,
      sendLocationReminder,
      approvedDetailsJson: {
        address: approvedAddress,
        details: approvedDetails,
      },
      guideUrl: guideUrl.trim(),
      ...(canAdminister && { staff }),
      applicationQuestionsJson,
      hideChapterDefaultQuestions: true,
      confirmationMessage,
      waitlistMessage,
      declineMessage,
      ...(!isEditing && { visibility: 'PUBLIC' }),
      ...(isEditing &&
        canAdminister && {
          applicationsOpen,
          applicationsCloseReason,
        }),
    };
  }

  function settingsFingerprint(
    payload = buildEventPayload(),
    imageFile = eventImageFile
  ) {
    return JSON.stringify({
      payload,
      imageFile: imageFile
        ? {
            name: imageFile.name,
            size: imageFile.size,
            lastModified: imageFile.lastModified,
          }
        : null,
    });
  }

  const currentSettingsFingerprint = settingsFingerprint();
  const hasUnsavedChanges = Boolean(
    isEditing &&
      savedSettingsFingerprint &&
      (hasQuestionDraft ||
        currentSettingsFingerprint !== savedSettingsFingerprint)
  );

  useEffect(() => {
    if (isEditing && loadedEvent && savedSettingsFingerprint === null) {
      setSavedSettingsFingerprint(currentSettingsFingerprint);
    }
  }, [
    currentSettingsFingerprint,
    isEditing,
    loadedEvent,
    savedSettingsFingerprint,
  ]);

  async function saveEvent(shouldPublish: boolean) {
    setMessage('');
    setSavedEventId(null);
    for (const field of orderedApplicationQuestions) {
      const error = !field.label.trim()
        ? 'Enter a label for each application question.'
        : applicationQuestionOptionsError(field);
      if (error) {
        setMessage(`Unable to save event settings. ${error}`);
        return;
      }
    }
    if (
      hasQuestionDraft &&
      (!questionDraft.label.trim() || questionOptionsError)
    ) {
      setMessage(
        `Unable to save event settings. ${
          !questionDraft.label.trim()
            ? 'Enter a label for the custom question.'
            : questionOptionsError
        }`
      );
      return;
    }
    setSavingAction(shouldPublish ? 'publish' : 'draft');
    try {
      const draftQuestion = buildCustomQuestion();
      const eventPayload = buildEventPayload(draftQuestion);
      const savedFingerprint = settingsFingerprint(eventPayload, null);
      const response = await fetch(
        isEditing ? `/api/events/${eventId}` : '/api/events',
        {
          method: isEditing ? 'PATCH' : 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(eventPayload),
        }
      );
      const nextAuthStatus = authStatusFromResponse(response);
      if (nextAuthStatus) {
        setAuthStatus(nextAuthStatus);
        return;
      }

      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        setMessage(
          payload?.message ||
            (isEditing
              ? 'Unable to save event settings'
              : 'Unable to save event')
        );
        return;
      }

      const savedEvent = await response.json().catch(() => null);
      if (draftQuestion) {
        setCustomQuestions(current => [...current, draftQuestion]);
        setQuestionDraft(current =>
          current === questionDraft
            ? {
                id: 'custom-question',
                label: '',
                type: 'TEXT',
                required: false,
              }
            : current
        );
      }
      if (eventImageFile && savedEvent?.id) {
        let image: OrganizerEventSettings['image'] = null;
        let uploadError = 'Unable to upload the event image.';
        try {
          const uploadToken = await uploadImageFile(eventImageFile, 'events');
          const imageResponse = await fetch(
            `/api/events/${savedEvent.id}/image`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ uploadToken, prompt: eventImagePrompt }),
            }
          );
          if (imageResponse.ok) image = await imageResponse.json();
          else
            uploadError = await getImageUploadError(imageResponse, uploadError);
        } catch (error) {
          if (error instanceof Error) uploadError = error.message;
        }
        if (!image) {
          setSavedEventId(savedEvent.id);
          setMessage(`${uploadError} The event was saved.`);
          return;
        }
        setEventImageFile(null);
        setEventImagePrompt(null);
        setEventImagePreview(image.url);
        if (isEditing) {
          setLoadedEvent(current =>
            current ? { ...current, image } : current
          );
        }
      }
      if (isEditing) setSavedSettingsFingerprint(savedFingerprint);
      if (shouldPublish && savedEvent?.id) {
        const publishResponse = await fetch(
          `/api/events/${savedEvent.id}/publish`,
          {
            method: 'POST',
          }
        );
        if (!publishResponse.ok) {
          setMessage('Event saved, but publishing failed.');
          return;
        }
        setSavedEventId(savedEvent.id);
        setMessage('Event was successfully published.');
        if (isEditing) {
          setLoadedEvent(current =>
            current ? { ...current, status: 'PUBLISHED' } : current
          );
        } else {
          router.push(`/organizer/events/${savedEvent.id}/settings`);
        }
        return;
      }

      if (isEditing) {
        setMessage('Event settings saved');
        return;
      }

      if (savedEvent?.id) {
        setSavedEventId(savedEvent.id);
        setMessage('Event draft was successfully created.');
        router.push(`/organizer/events/${savedEvent.id}/settings`);
        return;
      }

      setMessage('Event was successfully created.');
    } catch {
      setMessage(
        isEditing ? 'Unable to save event settings' : 'Unable to save event'
      );
    } finally {
      setSavingAction(null);
    }
  }

  async function deleteDraft() {
    if (
      !eventId ||
      loadedEvent?.status !== 'DRAFT' ||
      !loadedEvent.canDelete ||
      !window.confirm('Delete this draft event? This cannot be undone.')
    ) {
      return;
    }

    setIsDeleting(true);
    setMessage('');

    try {
      const response = await fetch(`/api/events/${eventId}`, {
        method: 'DELETE',
      });
      const nextAuthStatus = authStatusFromResponse(response);
      if (nextAuthStatus) {
        setAuthStatus(nextAuthStatus);
        return;
      }
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        setMessage(
          payload?.message
            ? `Unable to delete draft: ${payload.message}`
            : 'Unable to delete draft.'
        );
        return;
      }

      router.push('/events');
      router.refresh();
    } catch {
      setMessage('Unable to delete draft.');
    } finally {
      setIsDeleting(false);
    }
  }

  if (isCheckingAccess) {
    return (
      <ManagementPage maxWidth="max-w-3xl">
        <ManagementAlert>Loading...</ManagementAlert>
      </ManagementPage>
    );
  }

  if (authStatus) {
    return (
      <ManagementPage maxWidth="max-w-3xl">
        <AuthStatusAlert status={authStatus} />
      </ManagementPage>
    );
  }

  if (isEditing && !loadedEvent) {
    return (
      <ManagementPage maxWidth="max-w-3xl">
        <ManagementAlert tone="danger">
          {message || 'Unable to load event settings.'}
        </ManagementAlert>
      </ManagementPage>
    );
  }

  return (
    <ManagementPage maxWidth="max-w-4xl">
      <div className="mb-4">
        <ManagementBackButton />
      </div>
      <ManagementHeader
        eyebrow="Organizer"
        title={isEditing ? loadedEvent?.title || 'Event settings' : 'New event'}
        description={
          isEditing
            ? 'Update this event with the same details available during event creation.'
            : 'Create a native RSVP-ready event for a chapter.'
        }
        actions={
          isEditing ? (
            <>
              <div className="flex items-center gap-2">
                <button
                  className={classes.primaryButton}
                  disabled={!canSubmit || isSaving}
                  form="event-settings-form"
                  type="submit"
                >
                  {isSaving ? 'Saving...' : 'Save settings'}
                </button>
                {hasUnsavedChanges && (
                  <span className={`text-sm ${classes.mutedText}`}>
                    You have unsaved changes
                  </span>
                )}
              </div>
              {loadedEvent?.status && (
                <ManagementBadge>{loadedEvent.status}</ManagementBadge>
              )}
              {loadedEvent?.visibility && (
                <ManagementBadge>{loadedEvent.visibility}</ManagementBadge>
              )}
            </>
          ) : undefined
        }
      />
      <form
        className="grid gap-5"
        id="event-settings-form"
        onSubmit={event => {
          event.preventDefault();
          void saveEvent(false);
        }}
      >
        <ManagementSection title="Public details">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-2">
              <span className="text-sm font-semibold">Chapter</span>
              <select
                aria-label="Chapter"
                className={classes.input}
                disabled={isEditing}
                onChange={event => setChapterId(event.target.value)}
                value={chapterId}
              >
                {chapters.map(chapter => (
                  <option key={chapter.id} value={chapter.id}>
                    {chapter.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-2">
              <span className="text-sm font-semibold">Timezone</span>
              <select
                aria-label="Timezone"
                className={classes.input}
                onChange={event => setTimezone(event.target.value)}
                value={timezone}
              >
                {CHAPTER_TIMEZONE_GROUPS.map(group => (
                  <optgroup key={group.label} label={group.label}>
                    {group.options.map(option => (
                      <option key={option.value} value={option.value}>
                        {option.label} ({option.value})
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <label className="grid gap-2 sm:col-span-2">
              <span className="text-sm font-semibold">Title</span>
              <input
                aria-label="Title"
                className={classes.input}
                onChange={event => updateTitle(event.target.value)}
                required
                value={title}
              />
            </label>
            <div className="grid gap-2 sm:col-span-2">
              <span className="text-sm font-semibold">Public description</span>
              <MarkdownEditor
                label="Public description"
                value={description}
                onChange={setDescription}
                required
                rows={8}
              />
            </div>
            <div className="grid gap-2 sm:col-span-2">
              <span className="text-sm font-semibold">Event image</span>
              <div className="grid gap-4 sm:grid-cols-[minmax(0,240px)_1fr] sm:items-center">
                <div
                  className={`${classes.subtlePanel} relative aspect-[3/2] overflow-hidden rounded-md !bg-black`}
                >
                  {eventImagePreview ? (
                    <Image
                      alt={`${title || 'Event'} preview`}
                      className="object-contain"
                      fill
                      src={eventImagePreview}
                      sizes="240px"
                      unoptimized
                    />
                  ) : (
                    <div
                      className={`flex h-full items-center justify-center px-4 text-center text-sm ${classes.mutedText}`}
                    >
                      The Sundai logo will be used when no image is uploaded.
                    </div>
                  )}
                </div>
                <div className="grid gap-3">
                  <span className={`text-sm ${classes.mutedText}`}>
                    JPEG, PNG, WebP, or GIF.
                  </span>
                  <label className="grid gap-2">
                    <span className="sr-only">Upload event image</span>
                    <input
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      aria-label="Event image"
                      className={classes.input}
                      onChange={event =>
                        selectEventImage(event.target.files?.[0] ?? null)
                      }
                      type="file"
                    />
                  </label>
                  <button
                    className="flex w-fit items-center gap-2 rounded-md bg-purple-600 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-700 disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={
                      !chapterId || !title.trim() || !description.trim()
                    }
                    onClick={() => setShowImageGenerationModal(true)}
                    type="button"
                  >
                    <SparklesIcon className="h-4 w-4" />
                    AI Generate
                  </button>
                  <span className={`text-xs ${classes.mutedText}`}>
                    Add a title and description before you generate an image.
                  </span>
                </div>
              </div>
              <ImageGenerationModal
                generationBody={{ chapterId, title, description }}
                generationEndpoint="/api/events/generate-images"
                isDarkMode={isDarkMode}
                onImageSelect={selectGeneratedEventImage}
                setShowModal={setShowImageGenerationModal}
                showModal={showImageGenerationModal}
                subjectDescription={description}
                subjectLabel="Event"
                subjectTitle={title}
              />
            </div>
            <label className="grid gap-2">
              <span className="text-sm font-semibold">Public location</span>
              <input
                aria-label="Public location"
                className={classes.input}
                onChange={event => setPublicLocation(event.target.value)}
                required
                value={publicLocation}
              />
            </label>
            <div className="grid content-start gap-2">
              <label className="grid gap-2">
                <span className="text-sm font-semibold">
                  {isMultiDay ? 'Start day' : 'Event day'}
                </span>
                <input
                  aria-label={isMultiDay ? 'Start day' : 'Event day'}
                  className={classes.input}
                  onChange={event => setEventDate(event.target.value)}
                  required
                  type="date"
                  value={eventDate}
                />
              </label>
              <label className="flex items-center gap-2">
                <input
                  checked={isMultiDay}
                  className={classes.checkbox}
                  onChange={event => {
                    const checked = event.target.checked;
                    setIsMultiDay(checked);
                    if (checked && eventDate) {
                      setEndDate(addDaysToDateInput(eventDate, 1));
                    }
                  }}
                  type="checkbox"
                />
                <span className="text-sm font-semibold">Multi-day event</span>
              </label>
            </div>
            {isMultiDay && (
              <label className="grid content-start gap-2">
                <span className="text-sm font-semibold">End day</span>
                <input
                  aria-label="End day"
                  className={classes.input}
                  min={eventDate ? addDaysToDateInput(eventDate, 1) : undefined}
                  onChange={event => setEndDate(event.target.value)}
                  required
                  type="date"
                  value={endDate}
                />
              </label>
            )}
            <div className="grid content-start gap-2">
              <span className="text-sm font-semibold">Time</span>
              <div
                className={`${classes.subtlePanel} flex min-h-11 flex-wrap items-center justify-between gap-3 px-3 py-2`}
              >
                <span className="text-sm">
                  {formatClock(startClock)} to {formatClock(endClock)}
                  {isMultiDay && endDate && ` on ${formatDateInput(endDate)}`}
                </span>
                <button
                  className={classes.secondaryButton}
                  onClick={() => setIsTimeModalOpen(true)}
                  type="button"
                >
                  Change time
                </button>
              </div>
              {scheduleError && (
                <p
                  className={`text-sm ${isDarkMode ? 'text-red-300' : 'text-red-700'}`}
                  role="alert"
                >
                  {scheduleError}
                </p>
              )}
            </div>
            <label className="grid gap-2">
              <span className="text-sm font-semibold">Capacity</span>
              <input
                aria-label="Capacity"
                className={classes.input}
                disabled={hasNoCapacityLimit}
                onChange={event => setCapacity(event.target.value)}
                required={!hasNoCapacityLimit}
                type="number"
                value={capacity}
              />
            </label>
            <label className="flex items-center gap-2 pt-7">
              <input
                aria-label="No capacity limit"
                checked={hasNoCapacityLimit}
                className={classes.checkbox}
                onChange={event => setHasNoCapacityLimit(event.target.checked)}
                type="checkbox"
              />
              <span className="text-sm font-semibold">No capacity limit</span>
            </label>
          </div>
        </ManagementSection>

        <ManagementSection title="Project submissions">
          <label className="flex items-center gap-2">
            <input
              checked={requireGithubUrl}
              className={classes.checkbox}
              onChange={event => setRequireGithubUrl(event.target.checked)}
              type="checkbox"
            />
            <span className="text-sm font-semibold">Require GitHub URL</span>
          </label>
          <p className={`mt-2 text-sm ${classes.mutedText}`}>
            Participants must add a URL that contains github.com before they can
            submit a project to this event.
          </p>
        </ManagementSection>

        <ManagementSection title="Approved-only details">
          <div className="grid gap-4">
            <label className="grid gap-2">
              <span className="text-sm font-semibold">
                Approved-only address
              </span>
              <input
                aria-label="Approved-only address"
                className={classes.input}
                onChange={event => setApprovedAddress(event.target.value)}
                value={approvedAddress}
              />
            </label>
            <label className="grid gap-2">
              <span className="text-sm font-semibold">
                Approved-only details
              </span>
              <textarea
                aria-label="Approved-only details"
                className={classes.textarea}
                onChange={event => setApprovedDetails(event.target.value)}
                value={approvedDetails}
              />
            </label>
            <label className="grid gap-2">
              <span className="text-sm font-semibold">
                Sundai Survival Guide URL
              </span>
              <input
                aria-label="Sundai Survival Guide URL"
                className={classes.input}
                onChange={event => setGuideUrl(event.target.value)}
                placeholder="https://docs.google.com/presentation/d/…"
                value={guideUrl}
              />
              <span className={`text-sm ${classes.mutedText}`}>
                Approved attendees see this slideshow on the event&apos;s Guide
                tab.
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input
                aria-label="Send 2-hour location reminder"
                checked={sendLocationReminder}
                className={`${classes.checkbox} mt-0.5`}
                onChange={event =>
                  setSendLocationReminder(event.target.checked)
                }
                type="checkbox"
              />
              <span className="grid gap-1">
                <span className="text-sm font-semibold">
                  Send 2-hour location reminder
                </span>
                <span className={`text-xs ${classes.mutedText}`}>
                  Automatically email and text all approved hackers the event
                  location and arrival instructions 2 hours before the event
                  starts.
                </span>
                {loadedEvent?.locationReminderSentAt && (
                  <span className={`text-xs ${classes.mutedText}`}>
                    Location reminder sent on{' '}
                    {formatClosedAt(loadedEvent.locationReminderSentAt)}.
                  </span>
                )}
              </span>
            </label>
          </div>
        </ManagementSection>

        <ManagementSection title="Registration">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-2">
              <span className="text-sm font-semibold">Application mode</span>
              <select
                aria-label="Application mode"
                className={classes.input}
                onChange={event => {
                  setApplicationMode(event.target.value);
                  if (event.target.value !== 'OPEN_RSVP') {
                    setApplicationRequired(true);
                  }
                }}
                value={applicationMode}
              >
                <option value="REQUIRES_APPROVAL">REQUIRES_APPROVAL</option>
                <option value="OPEN_RSVP">OPEN_RSVP</option>
              </select>
              {isEditing && (
                <span className={`text-xs ${classes.mutedText}`}>
                  {applicationMode === 'OPEN_RSVP'
                    ? 'Open RSVP'
                    : 'Requires approval'}
                </span>
              )}
            </label>
            {applicationMode === 'OPEN_RSVP' && (
              <label className="flex items-center gap-2 pt-7">
                <input
                  aria-label="Require application form"
                  checked={applicationRequired}
                  className={classes.checkbox}
                  onChange={event =>
                    setApplicationRequired(event.target.checked)
                  }
                  type="checkbox"
                />
                <span className="text-sm font-semibold">
                  Require application form
                </span>
              </label>
            )}
            <label className="flex items-center gap-2 pt-7">
              <input
                aria-label="Auto-promote waitlist"
                checked={autoPromoteWaitlist}
                className={classes.checkbox}
                onChange={event => setAutoPromoteWaitlist(event.target.checked)}
                type="checkbox"
              />
              <span className="text-sm font-semibold">
                Auto-promote waitlist
              </span>
            </label>
            <label className="flex items-start gap-2 pt-7">
              <input
                aria-label="Use QR code check-in"
                checked={trackAttendance}
                className={`${classes.checkbox} mt-0.5`}
                onChange={event => setTrackAttendance(event.target.checked)}
                type="checkbox"
              />
              <span className="grid gap-1">
                <span className="text-sm font-semibold">
                  Use QR code check-in
                </span>
                <span className={`text-xs ${classes.mutedText}`}>
                  Approved attendees get a check-in QR code. Turning this on
                  later sends codes to everyone already approved.
                </span>
              </span>
            </label>
            {isEditing && canAdminister && (
              <>
                <label className="flex items-center gap-2">
                  <input
                    aria-label="Applications open"
                    checked={applicationsOpen}
                    className={classes.checkbox}
                    onChange={event =>
                      setApplicationsOpen(event.target.checked)
                    }
                    type="checkbox"
                  />
                  <span className="text-sm font-semibold">
                    Applications open
                  </span>
                </label>
                <label className="grid gap-2">
                  <span className="text-sm font-semibold">
                    Application close reason
                  </span>
                  <input
                    aria-label="Application close reason"
                    className={classes.input}
                    disabled={applicationsOpen}
                    onChange={event =>
                      setApplicationsCloseReason(event.target.value)
                    }
                    value={applicationsCloseReason}
                  />
                </label>
                {!applicationsOpen && (
                  <div className={`text-sm ${classes.mutedText}`}>
                    Applications closed
                    {formatClosedAt(loadedEvent?.applicationsClosedAt)
                      ? ` ${formatClosedAt(loadedEvent?.applicationsClosedAt)}`
                      : ''}
                    {applicationsCloseReason
                      ? `: ${applicationsCloseReason}`
                      : ''}
                  </div>
                )}
              </>
            )}
            {canAdminister && (
              <div className="grid gap-2">
                <span className="text-sm font-semibold">MCs</span>
                <div className="flex min-h-8 flex-wrap items-center gap-2">
                  {selectedMcs.map(staff => (
                    <ManagementBadge key={staff.id}>
                      {staff.name}
                      <button
                        aria-label={`Remove ${staff.name} from MCs`}
                        className="ml-2"
                        onClick={() => removeMc(staff.id)}
                        type="button"
                      >
                        x
                      </button>
                    </ManagementBadge>
                  ))}
                  {selectedMcs.length === 0 && (
                    <span className={`text-sm ${classes.mutedText}`}>
                      No MCs selected
                    </span>
                  )}
                </div>
                <button
                  aria-label="MCs"
                  className={classes.secondaryButton}
                  onClick={() => setIsMcModalOpen(true)}
                  type="button"
                >
                  Add MCs
                </button>
              </div>
            )}
            {canAdminister && (
              <div className="grid gap-2">
                <span className="text-sm font-semibold">Co-MCs</span>
                <div className="flex min-h-8 flex-wrap items-center gap-2">
                  {selectedCoMcs.map(staff => (
                    <ManagementBadge key={staff.id}>
                      {staff.name}
                      <button
                        aria-label={`Remove ${staff.name} from Co-MCs`}
                        className="ml-2"
                        onClick={() => removeCoMc(staff.id)}
                        type="button"
                      >
                        x
                      </button>
                    </ManagementBadge>
                  ))}
                  {selectedCoMcs.length === 0 && (
                    <span className={`text-sm ${classes.mutedText}`}>
                      No co-MCs selected
                    </span>
                  )}
                </div>
                <button
                  aria-label="Co-MCs"
                  className={classes.secondaryButton}
                  onClick={() => setIsCoMcModalOpen(true)}
                  type="button"
                >
                  Add Co-MCs
                </button>
              </div>
            )}
          </div>
        </ManagementSection>

        <ManagementSection title="Application questions">
          <div className="grid gap-4">
            {templateLoadMessage && (
              <ManagementAlert tone="warning">
                {templateLoadMessage}
              </ManagementAlert>
            )}
            <label className="grid gap-2">
              <span className="text-sm font-semibold">
                Chapter application template
              </span>
              <select
                aria-label="Chapter application template"
                className={classes.input}
                onChange={event =>
                  setSelectedChapterTemplateId(event.target.value)
                }
                value={selectedChapterTemplateId}
              >
                <option value="">No chapter template</option>
                {chapterTemplates.map(template => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                    {template.isActive ? ' (active)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid gap-2">
              <span className="text-sm font-semibold">
                Required site questions
              </span>
              <div className={`${classes.subtlePanel} grid gap-2 p-3`}>
                {siteRequiredFields.map(field => (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 text-sm"
                    key={field.id}
                  >
                    <span>{field.label}</span>
                    <ManagementBadge>
                      {applicationQuestionTypeLabel(field.type)}
                    </ManagementBadge>
                  </div>
                ))}
                {siteRequiredFields.length === 0 && (
                  <ManagementEmptyState>
                    No active site-required questions loaded.
                  </ManagementEmptyState>
                )}
              </div>
            </div>
            <div className="grid gap-2">
              <span className="text-sm font-semibold">
                Application questions
              </span>
              <div className={`${classes.subtlePanel} grid gap-2 p-3`}>
                {orderedApplicationQuestions.map(field => (
                  <div
                    aria-label={`Drag application question ${field.label}`}
                    className={`grid gap-2 rounded-md border px-3 py-2 text-sm sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] sm:items-center ${
                      classes.isDarkMode ? 'border-gray-700' : 'border-gray-200'
                    }`}
                    draggable={editingQuestionId !== field.id}
                    key={field.id}
                    role="button"
                    tabIndex={0}
                    onDragOver={event => event.preventDefault()}
                    onDragStart={() => {
                      draggedQuestionIdRef.current = field.id;
                      setDraggedQuestionId(field.id);
                    }}
                    onDrop={event => {
                      event.preventDefault();
                      moveApplicationQuestion(field.id);
                    }}
                  >
                    <span className={classes.mutedText} aria-hidden="true">
                      ::
                    </span>
                    <span>{field.label}</span>
                    <span className="flex flex-wrap gap-2">
                      {selectedChapterTemplateFields.some(
                        templateField => templateField.id === field.id
                      ) ? (
                        <ManagementBadge>Chapter template</ManagementBadge>
                      ) : (
                        <>
                          <ManagementBadge>Custom</ManagementBadge>
                          <ManagementBadge>
                            {field.required ? 'Required' : 'Optional'}
                          </ManagementBadge>
                        </>
                      )}
                      <ManagementBadge>
                        {applicationQuestionTypeLabel(field.type)}
                      </ManagementBadge>
                    </span>
                    <div className="flex gap-2">
                      <button
                        aria-label={`Edit application question ${field.label}`}
                        aria-expanded={editingQuestionId === field.id}
                        className={classes.secondaryButton}
                        onClick={() =>
                          setEditingQuestionId(current =>
                            current === field.id ? null : field.id
                          )
                        }
                        type="button"
                      >
                        {editingQuestionId === field.id
                          ? 'Close editor'
                          : 'Edit'}
                      </button>
                      {customQuestions.some(
                        question => question.id === field.id
                      ) ? (
                        <button
                          aria-label={`Remove custom question ${field.label}`}
                          className={classes.ghostButton}
                          onClick={() => removeCustomQuestion(field.id)}
                          type="button"
                        >
                          x
                        </button>
                      ) : (
                        <span aria-hidden="true" />
                      )}
                    </div>
                    {editingQuestionId === field.id && (
                      <div className="sm:col-span-4">
                        <ApplicationQuestionEditor
                          field={field}
                          labelPrefix="Edit question"
                          onChange={updates =>
                            updateApplicationQuestion(field, updates)
                          }
                        />
                        <p className={`mt-2 text-sm ${classes.mutedText}`}>
                          Use Save settings to save these changes for this
                          event.
                        </p>
                      </div>
                    )}
                  </div>
                ))}
                {orderedApplicationQuestions.length === 0 && (
                  <ManagementEmptyState>
                    No application questions selected.
                  </ManagementEmptyState>
                )}
              </div>
            </div>
            <div className="grid gap-4">
              <ApplicationQuestionEditor
                field={questionDraft}
                labelPrefix="Custom question"
                onChange={updates =>
                  setQuestionDraft(current => ({ ...current, ...updates }))
                }
              />
              <div className="sm:col-span-2">
                <button
                  className={classes.secondaryButton}
                  disabled={
                    !questionDraft.label.trim() || Boolean(questionOptionsError)
                  }
                  onClick={addCustomQuestion}
                  type="button"
                >
                  Add custom question
                </button>
              </div>
            </div>
          </div>
        </ManagementSection>

        {eventId && <EventLocationsPanel eventId={eventId} />}

        <ManagementSection title="Messages">
          <div className="grid gap-4">
            <label className="grid gap-2">
              <span className="text-sm font-semibold">
                Confirmation message
              </span>
              <textarea
                aria-label="Confirmation message"
                className={classes.textarea}
                onChange={event => setConfirmationMessage(event.target.value)}
                value={confirmationMessage}
              />
            </label>
            <label className="grid gap-2">
              <span className="text-sm font-semibold">Waitlist message</span>
              <textarea
                aria-label="Waitlist message"
                className={classes.textarea}
                onChange={event => setWaitlistMessage(event.target.value)}
                value={waitlistMessage}
              />
            </label>
            <label className="grid gap-2">
              <span className="text-sm font-semibold">Decline message</span>
              <textarea
                aria-label="Decline message"
                className={classes.textarea}
                onChange={event => setDeclineMessage(event.target.value)}
                value={declineMessage}
              />
            </label>
          </div>
        </ManagementSection>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <button
            className={classes.primaryButton}
            disabled={!canSubmit || isSaving}
            type="submit"
          >
            {savingAction === 'draft'
              ? 'Saving...'
              : isEditing
                ? 'Save settings'
                : 'Save draft'}
          </button>
          {canAdminister && (!isEditing || loadedEvent?.status === 'DRAFT') && (
            <button
              className={classes.secondaryButton}
              disabled={!canSubmit || isSaving}
              onClick={() => void saveEvent(true)}
              type="button"
            >
              {savingAction === 'publish' ? 'Saving...' : 'Publish'}
            </button>
          )}
          {isEditing &&
            loadedEvent?.status === 'DRAFT' &&
            loadedEvent.canDelete && (
              <button
                className={`${classes.secondaryButton} !border-red-600 !text-red-600 hover:!bg-red-50`}
                disabled={isDeleting}
                onClick={() => void deleteDraft()}
                type="button"
              >
                {isDeleting ? 'Deleting...' : 'Delete draft'}
              </button>
            )}
          {message && (
            <ManagementAlert
              tone={message.startsWith('Unable') ? 'danger' : 'success'}
            >
              {message}
              {!isEditing && savedEventId && (
                <>
                  {' '}
                  Go to the{' '}
                  <Link
                    className="font-semibold underline"
                    href={`/organizer/events/${savedEventId}/settings`}
                  >
                    event settings page
                  </Link>{' '}
                  if you want to modify it.
                </>
              )}
            </ManagementAlert>
          )}
        </div>
      </form>
      {isTimeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            aria-modal="true"
            className={`${classes.panel} ${
              classes.isDarkMode ? '!bg-gray-900' : '!bg-white'
            } w-full max-w-md p-5`}
            role="dialog"
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-xl font-bold">Change time</h2>
              <button
                className={classes.ghostButton}
                onClick={() => setIsTimeModalOpen(false)}
                type="button"
              >
                Close
              </button>
            </div>
            <div className="grid gap-4">
              <label className="grid gap-2">
                <span className="text-sm font-semibold">Start time of day</span>
                <input
                  aria-label="Start time of day"
                  className={classes.input}
                  onChange={event => setStartClock(event.target.value)}
                  type="time"
                  value={startClock}
                />
              </label>
              <label className="grid gap-2">
                <span className="text-sm font-semibold">End time of day</span>
                <input
                  aria-label="End time of day"
                  className={classes.input}
                  onChange={event => setEndClock(event.target.value)}
                  type="time"
                  value={endClock}
                />
              </label>
              <button
                className={classes.primaryButton}
                onClick={() => setIsTimeModalOpen(false)}
                type="button"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
      <HackerSelector
        filteredHackers={filteredMcCandidates}
        handleAddMember={addMc}
        isDarkMode={classes.isDarkMode}
        searchTerm={mcSearchTerm}
        selectedIds={selectedMcs.map(staff => staff.id)}
        setSearchTerm={setMcSearchTerm}
        setShowModal={setIsMcModalOpen}
        showModal={isMcModalOpen}
        title="Select MCs"
      />
      <HackerSelector
        filteredHackers={filteredCoMcCandidates}
        handleAddMember={addCoMc}
        isDarkMode={classes.isDarkMode}
        searchTerm={coMcSearchTerm}
        selectedIds={selectedCoMcs.map(staff => staff.id)}
        setSearchTerm={setCoMcSearchTerm}
        setShowModal={setIsCoMcModalOpen}
        showModal={isCoMcModalOpen}
        title="Select Co-MCs"
      />
    </ManagementPage>
  );
}
