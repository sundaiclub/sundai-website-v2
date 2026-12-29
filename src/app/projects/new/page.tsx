'use client';
import MarkdownEditor from '@/app/components/MarkdownEditor';
import React, { Suspense, useState, useEffect } from 'react';
import { useUser } from '@clerk/nextjs';
import { useRouter, useSearchParams } from 'next/navigation';
import Image from 'next/image';
import { XMarkIcon } from '@heroicons/react/24/solid';
import toast from 'react-hot-toast';
import { useTheme } from '../../contexts/ThemeContext';
import { HackerSelector, ProjectRoles } from '../../components/HackerSelector';
import type { HackerSelectionOption, HackerTeamMember } from '@/types/hacker';
import { limitToOneJudgingEvent, selectProjectEvent } from '@/lib/judging';
import type { ProjectJudgingOption } from '@/types/judging';
import JudgingTrackSelect from '@/app/components/JudgingTrackSelect';

const MAX_PREVIEW_LENGTH = 100;
const MAX_TITLE_LENGTH = 32;

type ProjectEventOption = {
  id: string;
  title: string;
  chapterName: string;
  image?: { url: string; alt?: string | null } | null;
  selectedByDefault: boolean;
  pitchQueueOpen: boolean;
  judging: ProjectJudgingOption | null;
};

function NewProjectForm() {
  const { user } = useUser();
  const router = useRouter();
  const searchParams = useSearchParams();
  const sourceEventId = searchParams.get('sourceEventId');
  const returnTo = searchParams.get('returnTo');
  const [loading, setLoading] = useState(false);
  const [hackers, setHackers] = useState<HackerSelectionOption[]>([]);
  const [showModal, setShowModal] = useState(false);
  const [selectedMembers, setSelectedMembers] = useState<HackerTeamMember[]>(
    []
  );
  const [project, setProject] = useState({
    title: '',
    preview: '',
  });
  const { isDarkMode } = useTheme();
  const defaultEventImage = isDarkMode
    ? '/images/logos/sundai_logo_dark_horizontal.svg'
    : '/images/logos/sundai_logo_light_horizontal.svg';
  const [teamSearchTerm, setTeamSearchTerm] = useState('');
  const [eventOptions, setEventOptions] = useState<ProjectEventOption[]>([]);
  const [selectedEventIds, setSelectedEventIds] = useState<string[]>([]);
  const [pitchEventIds, setPitchEventIds] = useState<string[]>([]);
  const [judgingTrackIds, setJudgingTrackIds] = useState<string[]>([]);
  const judgingEvent = eventOptions.find(
    event => event.judging && selectedEventIds.includes(event.id)
  );

  useEffect(() => {
    fetch('/api/hackers')
      .then(res => res.json())
      .then(data => setHackers(data))
      .catch(error => console.error('Error fetching hackers:', error));
  }, []);

  useEffect(() => {
    fetch('/api/events/project-options')
      .then(async response => {
        if (!response.ok) throw new Error('Unable to load current events');
        return response.json() as Promise<ProjectEventOption[]>;
      })
      .then(events => {
        setEventOptions(events);
        setSelectedEventIds(
          limitToOneJudgingEvent(
            events
              .filter(event =>
                sourceEventId
                  ? event.id === sourceEventId
                  : event.selectedByDefault
              )
              .map(event => event.id),
            events
          )
        );
        setPitchEventIds(
          events
            .filter(event => event.id === sourceEventId && event.pitchQueueOpen)
            .map(event => event.id)
        );
      })
      .catch(error => console.error('Error fetching project events:', error));
  }, [sourceEventId]);

  const filteredTeamHackers = hackers.filter(
    hacker =>
      hacker.name.toLowerCase().includes(teamSearchTerm.toLowerCase()) ||
      hacker.email?.toLowerCase().includes(teamSearchTerm.toLowerCase())
  );

  const handleAddMember = (hacker: HackerSelectionOption, role: string) => {
    if (selectedMembers.some(member => member.id === hacker.id)) {
      toast.error('This team member has already been added');
      return;
    }

    setSelectedMembers([...selectedMembers, { ...hacker, role }]);
    setTeamSearchTerm('');
  };

  const handleRemoveMember = (hackerId: string) => {
    setSelectedMembers(
      selectedMembers.filter(member => member.id !== hackerId)
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      toast.error('Please sign in to create a project');
      return;
    }

    const validJudgingTrackIds = judgingEvent
      ? judgingTrackIds.filter(trackId =>
          judgingEvent.judging?.tracks.some(track => track.id === trackId)
        )
      : [];
    if (judgingEvent && validJudgingTrackIds.length === 0) {
      toast.error(`Choose at least one track for ${judgingEvent.title}`);
      return;
    }

    setLoading(true);
    try {
      const formData = new FormData();
      formData.append('title', project.title);
      formData.append('preview', project.preview);
      selectedEventIds.forEach(eventId =>
        formData.append('eventIds[]', eventId)
      );
      pitchEventIds
        .filter(eventId => selectedEventIds.includes(eventId))
        .forEach(eventId => formData.append('pitchEventIds[]', eventId));
      formData.append(
        'members',
        JSON.stringify(
          selectedMembers.map(member => ({
            id: member.id,
            role: member.role,
          }))
        )
      );

      const response = await fetch('/api/projects', {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);
        console.error('Failed to create project', {
          status: response.status,
          statusText: response.statusText,
          error: errorData,
        });
        toast.error(errorData?.message || 'Failed to create project');
        return;
      }

      const projectData = await response.json();
      toast.success('Project created successfully');
      const editParams = new URLSearchParams();
      selectedEventIds.forEach(eventId =>
        editParams.append('eventId', eventId)
      );
      if (judgingEvent) {
        editParams.set('judgingEventId', judgingEvent.id);
        validJudgingTrackIds.forEach(trackId =>
          editParams.append('judgingTrackId', trackId)
        );
      }
      if (sourceEventId) editParams.set('sourceEventId', sourceEventId);
      if (returnTo) editParams.set('returnTo', returnTo);
      const query = editParams.toString();
      router.push(
        `/projects/${projectData.id}/edit${query ? `?${query}` : ''}`
      );
    } catch (error) {
      console.error('Error creating project:', error);
      toast.error('Error creating project');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (
    e: React.ChangeEvent<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >
  ) => {
    const { name, value } = e.target;
    setProject(prev => ({ ...prev, [name]: value }));
  };

  return (
    <div
      className={`min-h-screen py-16 ${
        isDarkMode
          ? 'bg-gradient-to-b from-gray-900 to-black text-gray-100'
          : 'bg-gradient-to-b from-[#E5E5E5] to-[#F0F0F0] text-gray-800'
      } font-space-mono`}
    >
      <div
        className={`max-w-2xl mx-auto p-6 ${
          isDarkMode ? 'bg-gray-800 shadow-lg' : 'bg-white shadow-sm'
        } rounded-lg`}
      >
        <h1
          className={`text-3xl font-bold mb-8 font-space-mono ${
            isDarkMode ? 'text-gray-100' : 'text-gray-900'
          }`}
        >
          Initialize New Project
        </h1>

        <form onSubmit={handleSubmit} noValidate className="space-y-6">
          <div>
            <label
              htmlFor="title"
              className={`block text-sm font-medium mb-1 ${
                isDarkMode ? 'text-gray-300' : 'text-gray-700'
              } font-fira-code`}
            >
              Project Title *
            </label>
            <input
              type="text"
              id="title"
              name="title"
              required
              maxLength={MAX_TITLE_LENGTH}
              value={project.title}
              onChange={handleChange}
              className={`mt-1 block w-full px-3 py-2 rounded-md shadow-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 ${
                isDarkMode
                  ? 'bg-gray-700 border-gray-600 text-gray-100'
                  : 'bg-white border-2 border-gray-200 text-gray-900 hover:border-gray-300'
              } font-fira-code`}
              placeholder="Enter project title"
            />
            <span
              className={` text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`}
            >
              {project.title.length}/{MAX_TITLE_LENGTH} characters
            </span>
          </div>

          <div>
            <label
              htmlFor="preview"
              className={`block text-sm font-medium mb-1 ${
                isDarkMode ? 'text-gray-300' : 'text-gray-700'
              } font-fira-code`}
            >
              Brief Description *
            </label>
            <div className="relative">
              <MarkdownEditor
                id="preview"
                label="Brief Description *"
                required
                maxLength={MAX_PREVIEW_LENGTH}
                rows={2}
                value={project.preview}
                onChange={preview =>
                  setProject(current => ({ ...current, preview }))
                }
                placeholder="Brief description of your project"
              />
            </div>
            <span
              className={` text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`}
            >
              {project.preview.length}/{MAX_PREVIEW_LENGTH} characters
            </span>
          </div>

          <div>
            <label
              className={`block text-sm font-medium mb-1 ${
                isDarkMode ? 'text-gray-300' : 'text-gray-700'
              } font-fira-code`}
            >
              Team Members
            </label>
            <div className="flex flex-wrap gap-2 mb-2">
              {selectedMembers.map(member => (
                <div
                  key={member.id}
                  className={`flex items-center px-3 py-1 rounded-full text-sm ${
                    isDarkMode
                      ? 'bg-gray-700 text-gray-100'
                      : 'bg-indigo-100 text-indigo-800'
                  }`}
                >
                  <span>{member.name}</span>
                  <span
                    className={`mx-1 ${isDarkMode ? 'text-gray-400' : 'text-indigo-400'}`}
                  >
                    •
                  </span>
                  <span
                    className={isDarkMode ? 'text-gray-300' : 'text-indigo-600'}
                  >
                    {ProjectRoles.find(r => r.id === member.role)?.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveMember(member.id)}
                    className={`ml-2 ${
                      isDarkMode
                        ? 'text-gray-400 hover:text-gray-200'
                        : 'text-indigo-600 hover:text-indigo-800'
                    }`}
                  >
                    <XMarkIcon className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowModal(true)}
              className={`text-sm font-medium ${
                isDarkMode
                  ? 'text-indigo-400 hover:text-indigo-300'
                  : 'text-indigo-600 hover:text-indigo-800'
              }`}
            >
              + Add Team Members
            </button>
          </div>

          <fieldset className="min-w-0">
            <legend
              className={`block text-sm font-medium mb-2 ${
                isDarkMode ? 'text-gray-300' : 'text-gray-700'
              } font-fira-code`}
            >
              Add to current events
            </legend>
            {eventOptions.length === 0 ? (
              <p
                className={`text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`}
              >
                You have no current events available.
              </p>
            ) : (
              <div className="space-y-2">
                {eventOptions.map(event => (
                  <div
                    className={`min-w-0 max-w-full overflow-hidden rounded-md border ${
                      isDarkMode
                        ? 'border-gray-700 bg-gray-900'
                        : 'border-gray-200 bg-gray-50'
                    }`}
                    key={event.id}
                  >
                    <label className="flex min-w-0 max-w-full cursor-pointer items-center gap-3 overflow-hidden p-3">
                      <input
                        checked={selectedEventIds.includes(event.id)}
                        onChange={change => {
                          if (event.judging) setJudgingTrackIds([]);
                          setSelectedEventIds(current =>
                            selectProjectEvent(
                              current,
                              eventOptions,
                              event.id,
                              change.target.checked
                            )
                          );
                        }}
                        type="checkbox"
                        className="shrink-0"
                      />
                      {event.image?.url ? (
                        <Image
                          alt={event.image.alt || event.title}
                          className="h-12 w-16 shrink-0 rounded object-cover"
                          height={48}
                          src={event.image.url}
                          unoptimized
                          width={64}
                        />
                      ) : (
                        <Image
                          alt={`${event.title} event`}
                          className="h-12 w-16 shrink-0 rounded bg-black object-contain p-1"
                          height={48}
                          src={defaultEventImage}
                          width={64}
                        />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">
                          {event.title}
                        </span>
                        <span
                          className={`block truncate text-xs ${
                            isDarkMode ? 'text-gray-400' : 'text-gray-600'
                          }`}
                        >
                          {event.chapterName}
                          {event.judging ? ' · Judged' : ''}
                        </span>
                      </span>
                    </label>
                    {event.pitchQueueOpen &&
                      selectedEventIds.includes(event.id) && (
                        <label
                          className={`flex cursor-pointer items-center gap-2 border-t px-3 py-2 text-sm ${
                            isDarkMode
                              ? 'border-gray-700 text-gray-300'
                              : 'border-gray-200 text-gray-700'
                          }`}
                        >
                          <input
                            checked={pitchEventIds.includes(event.id)}
                            onChange={change =>
                              setPitchEventIds(current =>
                                change.target.checked
                                  ? [...current, event.id]
                                  : current.filter(id => id !== event.id)
                              )
                            }
                            type="checkbox"
                            className="shrink-0"
                          />
                          Add to pitch queue
                        </label>
                      )}
                  </div>
                ))}
              </div>
            )}
          </fieldset>

          {judgingEvent?.judging && (
            <JudgingTrackSelect
              judging={judgingEvent.judging}
              trackIds={judgingTrackIds}
              onTracksChange={setJudgingTrackIds}
              isDarkMode={isDarkMode}
            />
          )}

          <div className="flex justify-end pt-4">
            <button
              type="submit"
              disabled={loading}
              className={`${
                loading ? 'bg-indigo-400' : 'bg-indigo-600 hover:bg-indigo-700'
              } text-white px-6 py-2 rounded-md focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 flex items-center space-x-2`}
            >
              {loading ? (
                <>
                  <div className="animate-spin rounded-full h-4 w-4 border-t-2 border-b-2 border-white"></div>
                  <span>Creating...</span>
                </>
              ) : (
                <span>Create Project</span>
              )}
            </button>
          </div>
        </form>
      </div>

      <HackerSelector
        showModal={showModal}
        setShowModal={setShowModal}
        isDarkMode={isDarkMode}
        searchTerm={teamSearchTerm}
        setSearchTerm={setTeamSearchTerm}
        filteredHackers={filteredTeamHackers.filter(
          hacker => !selectedMembers.some(m => m.id === hacker.id)
        )}
        title="Add Team Members"
        selectedIds={selectedMembers.map(m => m.id)}
        showRoleSelector={true}
        onAddMemberWithRole={handleAddMember}
      />
    </div>
  );
}

export default function NewProject() {
  return (
    <Suspense fallback={<p role="status">Loading project form...</p>}>
      <NewProjectForm />
    </Suspense>
  );
}
