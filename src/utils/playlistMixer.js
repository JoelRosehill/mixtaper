export const getPendingPlaylistTracks = (project, mixerTracks) => {
  const loadedIds = new Set(mixerTracks
    .filter(track => track.sourcePlaylistId === project.id && track.sourceTrackId)
    .map(track => track.sourceTrackId));

  return project.tracks.filter(track => track.audioUrl && !loadedIds.has(track.id));
};
