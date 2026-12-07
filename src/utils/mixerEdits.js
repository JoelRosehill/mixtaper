// The mixer keeps host URLs and small analysis data, not an entire playlist's
// decoded PCM. Playback/export may decode temporarily when needed.
export const releaseTrackAudio = track => ({
  ...track,
  duration: track.duration ?? track.buffer?.duration ?? 0,
  file: null,
  buffer: null,
});

export const mixerUndoSnapshot = (tracks, manualOrder, label) => ({
  tracks: tracks.map(releaseTrackAudio), manualOrder, label,
});
