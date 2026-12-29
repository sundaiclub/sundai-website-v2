'use client';

import MarkdownEditor from './MarkdownEditor';
import JudgingTrackSelect from './JudgingTrackSelect';
import type {
  JudgingAnswersByTrack,
  ProjectJudgingOption,
} from '@/types/judging';

/**
 * Replaces the project's long description for judged events: participants
 * pick one or more tracks and answer their questions, and the answers become
 * the description.
 */
export default function JudgingSubmissionFields({
  eventTitle,
  judging,
  trackIds,
  answersByTrack,
  additionalInfo,
  onTracksChange,
  onAnswerChange,
  onAdditionalInfoChange,
  isDarkMode,
}: {
  eventTitle: string;
  judging: ProjectJudgingOption;
  trackIds: string[];
  answersByTrack: JudgingAnswersByTrack;
  additionalInfo: string;
  onTracksChange: (trackIds: string[]) => void;
  onAnswerChange: (trackId: string, questionId: string, value: string) => void;
  onAdditionalInfoChange: (value: string) => void;
  isDarkMode: boolean;
}) {
  const selectedTracks = judging.tracks.filter(item =>
    trackIds.includes(item.id)
  );
  const labelClass = `block font-medium ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`;
  const mutedClass = `text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`;

  return (
    <section
      aria-labelledby="judging-submission-heading"
      className={`space-y-4 rounded-lg border p-4 ${
        isDarkMode
          ? 'border-gray-700 bg-gray-800'
          : 'border-gray-200 bg-gray-50'
      }`}
    >
      <div>
        <h2 id="judging-submission-heading" className="font-medium">
          Judging submission for {eventTitle}
        </h2>
        <p className={`mt-1 ${mutedClass}`}>
          This event is judged. Your answers below become your project&apos;s
          full description.
        </p>
      </div>

      <JudgingTrackSelect
        judging={judging}
        trackIds={trackIds}
        onTracksChange={onTracksChange}
        isDarkMode={isDarkMode}
      />

      {selectedTracks.length > 0 && (
        <>
          {selectedTracks.map(track =>
            track.questions.length > 0 ? (
              <div key={track.id} className="space-y-4">
                {selectedTracks.length > 1 && (
                  <h3
                    className={`border-b pb-1 text-base font-semibold ${
                      isDarkMode
                        ? 'border-gray-700 text-gray-200'
                        : 'border-gray-200 text-gray-800'
                    }`}
                  >
                    {track.name} questions
                  </h3>
                )}
                {track.questions.map(question => (
                  <div key={`${track.id}:${question.id}`}>
                    <label className={labelClass}>
                      {question.prompt}
                      {question.required ? ' *' : ''}
                    </label>
                    <MarkdownEditor
                      label={
                        selectedTracks.length > 1
                          ? `${track.name}: ${question.prompt}`
                          : question.prompt
                      }
                      value={answersByTrack[track.id]?.[question.id] ?? ''}
                      onChange={value =>
                        onAnswerChange(track.id, question.id, value)
                      }
                      rows={5}
                      required={question.required}
                      placeholder="Write your answer in Markdown..."
                    />
                  </div>
                ))}
              </div>
            ) : null
          )}
          <div>
            <label className={labelClass}>Additional info</label>
            <p className={mutedClass}>Anything else the judges should know.</p>
            <MarkdownEditor
              label="Additional info"
              value={additionalInfo}
              onChange={onAdditionalInfoChange}
              rows={5}
            />
          </div>
        </>
      )}
    </section>
  );
}
