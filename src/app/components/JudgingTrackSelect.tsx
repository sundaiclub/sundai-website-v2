'use client';

import type { ProjectJudgingOption } from '@/types/judging';

export default function JudgingTrackSelect({
  judging,
  trackIds,
  onTracksChange,
  isDarkMode,
}: {
  judging: ProjectJudgingOption;
  trackIds: string[];
  onTracksChange: (trackIds: string[]) => void;
  isDarkMode: boolean;
}) {
  const toggleTrack = (id: string, checked: boolean) => {
    const next = new Set(trackIds);
    if (checked) next.add(id);
    else next.delete(id);
    onTracksChange(
      judging.tracks.map(track => track.id).filter(trackId => next.has(trackId))
    );
  };

  return (
    <fieldset className="space-y-2">
      <legend
        className={`block font-medium ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`}
      >
        Tracks *
      </legend>
      <p
        className={`text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`}
      >
        {judging.tracks.length > 1
          ? 'Select one or more tracks for this project.'
          : 'Select a track for this project.'}
      </p>
      <div className="space-y-2">
        {judging.tracks.map(item => {
          const selected = trackIds.includes(item.id);
          return (
            <label
              key={item.id}
              className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors ${
                selected
                  ? isDarkMode
                    ? 'border-indigo-400 bg-indigo-950/40 text-gray-100'
                    : 'border-indigo-500 bg-indigo-50/70 text-gray-900'
                  : isDarkMode
                    ? 'border-gray-600 bg-gray-900 text-gray-100 hover:border-gray-500'
                    : 'border-gray-300 bg-white text-gray-900 hover:border-gray-400'
              }`}
            >
              <input
                type="checkbox"
                checked={selected}
                onChange={event => toggleTrack(item.id, event.target.checked)}
                className="mt-1 h-4 w-4 shrink-0 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span className="min-w-0">
                <span className="block font-medium">{item.name}</span>
                {item.description && (
                  <span
                    className={`mt-0.5 block text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`}
                  >
                    {item.description}
                  </span>
                )}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
