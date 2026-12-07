const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));
export const LEVEL_ANALYSIS_VERSION = 2;

export const analyzeBufferLevel = (buffer, trimStart = 0, trimEnd = buffer.duration) => {
  const startFrame = clamp(Math.floor(trimStart * buffer.sampleRate), 0, buffer.length);
  const endFrame = clamp(Math.ceil(trimEnd * buffer.sampleRate), startFrame, buffer.length);
  const blockSize = Math.max(1, Math.floor(buffer.sampleRate * 0.4));
  const blockCount = Math.ceil((endFrame - startFrame) / blockSize);
  const energies = new Float64Array(blockCount);
  const counts = new Uint32Array(blockCount);
  let peak = 0;

  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let frame = startFrame; frame < endFrame; frame += 1) {
      peak = Math.max(peak, Math.abs(data[frame]));
      const block = Math.floor((frame - startFrame) / blockSize);
      energies[block] += data[frame] * data[frame];
      counts[block] += 1;
    }
  }

  const blockEnergies = Array.from(energies, (energy, index) => energy / counts[index]);

  const audibleBlocks = blockEnergies.filter(energy => Math.sqrt(energy) >= 0.01);
  const candidates = audibleBlocks.length ? audibleBlocks : blockEnergies;
  const preliminaryEnergy = candidates.length
    ? candidates.reduce((sum, energy) => sum + energy, 0) / candidates.length
    : 0;
  const relativeGate = Math.sqrt(preliminaryEnergy) * Math.pow(10, -10 / 20);
  const gatedBlocks = candidates.filter(energy => Math.sqrt(energy) >= Math.max(0.01, relativeGate));
  const finalBlocks = gatedBlocks.length ? gatedBlocks : candidates;
  const meanEnergy = finalBlocks.length
    ? finalBlocks.reduce((sum, energy) => sum + energy, 0) / finalBlocks.length
    : 0;

  // Match sustained loud passages, not quiet intros, breaks or whole-song
  // averages. Use the loudest fifth of ~3-second windows, not single spikes.
  const windowBlocks = Math.min(blockCount, Math.max(1, Math.round(3 / 0.4)));
  const sectionEnergies = [];
  let windowEnergy = 0;
  let windowCount = 0;
  for (let index = 0; index < blockCount; index += 1) {
    windowEnergy += energies[index];
    windowCount += counts[index];
    if (index >= windowBlocks) {
      windowEnergy -= energies[index - windowBlocks];
      windowCount -= counts[index - windowBlocks];
    }
    if (index >= windowBlocks - 1 && windowCount) sectionEnergies.push(windowEnergy / windowCount);
  }
  sectionEnergies.sort((a, b) => b - a);
  const loudSections = sectionEnergies.slice(0, Math.max(1, Math.ceil(sectionEnergies.length * 0.2)));
  const loudEnergy = loudSections.length ? loudSections.reduce((sum, energy) => sum + energy, 0) / loudSections.length : 0;
  return { rms: Math.sqrt(meanEnergy), loudRms: Math.sqrt(loudEnergy), peak };
};

export const withTrackLevelAnalysis = track => {
  if (!track.buffer) throw new Error(`Audio is missing for ${track.title || 'a song'}.`);
  const level = analyzeBufferLevel(track.buffer, track.trimStart, track.trimEnd);
  return { ...track, levelRms: level.rms, levelLoudRms: level.loudRms, levelPeak: level.peak,
    levelAnalysisVersion: LEVEL_ANALYSIS_VERSION };
};

export const matchTrackLevels = (tracks, { targetLoudnessDb } = {}) => {
  const loudness = track => track.levelLoudRms ?? track.levelRms;
  const measured = tracks.filter(track => track.cassetteSide !== 'tray' && Number.isFinite(loudness(track)) && loudness(track) > 0
    && Number.isFinite(track.levelPeak) && track.levelPeak > 0);
  if (!measured.length) return tracks;

  // Equal loud-section RMS, then one common lift until the largest resulting
  // sample peak reaches unity (0 dBFS). The most dynamic song sets the limit;
  // normalizing each song's peak separately would undo the loudness balance.
  // This is static gain, not compression, and is measured before master/EQ.
  // A recording export can instead request a sustained loudness target. It
  // must then control peaks downstream; do not let one transient attenuate
  // every other song. Live/unprocessed callers retain the peak-safe mode.
  const useLoudnessTarget = Number.isFinite(targetLoudnessDb);
  const targetRms = useLoudnessTarget
    ? Math.pow(10, targetLoudnessDb / 20)
    : Math.min(...measured.map(track => loudness(track) / track.levelPeak));
  const measuredTracks = new Set(measured);

  return tracks.map(track => {
    if (track.cassetteSide === 'tray') return track;
    if (!measuredTracks.has(track)) return { ...track, volume: 1, autoGainDb: 0, levelMode: 'unmeasured' };
    const gain = useLoudnessTarget ? targetRms / loudness(track) : Math.min(targetRms / loudness(track), 1 / track.levelPeak);
    return {
      ...track,
      volume: gain,
      autoGainDb: Number((20 * Math.log10(gain)).toFixed(1)),
      levelMode: 'matched',
    };
  });
};
