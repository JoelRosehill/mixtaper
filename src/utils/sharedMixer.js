export const serializeMixerState = ({ tracks, tapeSettings, trackPause, trimSilence, manualOrder }) => ({
  tracks: tracks.map(track => ({
    id: track.id,
    audioUrl: track.audioUrl || (track.sourcePlaylistId && track.sourceTrackId
      ? `/api/playlists/${encodeURIComponent(track.sourcePlaylistId)}/tracks/by-id/${encodeURIComponent(track.sourceTrackId)}/audio`
      : undefined),
    title: track.title,
    artist: track.artist,
    duration: track.duration ?? track.buffer?.duration ?? 0,
    waveformPeaks: Array.from(track.waveformPeaks?.[0] || []),
    bpm: track.bpm,
    trimStart: track.trimStart,
    trimEnd: track.trimEnd,
    detectedTrimStart: track.detectedTrimStart,
    detectedTrimEnd: track.detectedTrimEnd,
    levelRms: track.levelRms,
    levelPeak: track.levelPeak,
    levelLoudRms: track.levelLoudRms,
    levelAnalysisVersion: track.levelAnalysisVersion,
    sourceOrder: track.sourceOrder,
    sourcePlaylistId: track.sourcePlaylistId,
    sourceTrackId: track.sourceTrackId,
    offset: track.offset,
    cassetteSide: track.cassetteSide,
    cassettePosition: track.cassettePosition,
    volume: track.volume,
    autoGainDb: track.autoGainDb,
    levelMode: track.levelMode,
    pan: track.pan,
    speed: track.speed,
    fadeIn: track.fadeIn,
    fadeOut: track.fadeOut,
  })),
  tapeSettings,
  trackPause,
  trimSilence,
  manualOrder,
});

export const restoreMixerTracks = (savedTracks, currentTracks = []) => {
  const byId = new Map(currentTracks.map(track => [track.id, track]));
  return savedTracks.map(saved => {
    const current = byId.get(saved.id);
    const sameAudio = current && (current.audioUrl === saved.audioUrl ||
      (current.sourcePlaylistId && current.sourcePlaylistId === saved.sourcePlaylistId && current.sourceTrackId === saved.sourceTrackId));
    return {
      ...saved,
      waveformPeaks: [Float32Array.from(saved.waveformPeaks || [])],
      file: sameAudio ? current.file : null,
      buffer: sameAudio ? current.buffer : null,
    };
  });
};
