import { analyze } from 'web-audio-beat-detector';
import { scheduleSongGain } from './songEnvelope';
import { calibrateRecordingTrack, finalizeRecordingLevels, getRecordingLoudnessDb, matchRenderedSongLoudness } from './recordingLoudness';
import { analyzePerceivedLoudness } from './perceivedLoudness';
import { yieldAudioWork } from './audioWorkYield';

export const decodeFileToBuffer = async (file, audioContext) => {
  const arrayBuffer = await file.arrayBuffer();
  return await audioContext.decodeAudioData(arrayBuffer);
};

export const detectBPM = async (audioBuffer) => {
  try {
    // The detector renders and transfers the selected audio to a worker. A full
    // playlist should not send every minute of every song across that boundary.
    const tempo = await analyze(audioBuffer, 0, Math.min(30, audioBuffer.duration));
    return Math.round(tempo);
  } catch (err) {
    console.error("BPM Detection failed", err);
    return 120; // Fallback
  }
};

// Compact display peaks from a buffer we have already decoded for the mixer.
// WaveSurfer can render these without decoding every complete file again.
export const createWaveformPeaks = (buffer, pointCount = 720) => {
  const count = Math.min(pointCount, buffer.length);
  const peaks = new Float32Array(count);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  for (let point = 0; point < count; point += 1) {
    const start = Math.floor(point * buffer.length / count);
    const end = Math.max(start + 1, Math.floor((point + 1) * buffer.length / count));
    const stride = Math.max(1, Math.floor((end - start) / 96));
    let peak = 0;
    for (let frame = start; frame < end; frame += stride) {
      for (const channel of channels) peak = Math.max(peak, Math.abs(channel[frame]));
    }
    peaks[point] = peak;
  }
  return [peaks];
};

export const detectActiveAudio = (buffer, threshold = 0.02) => {
  const channelData = buffer.getChannelData(0);
  let startSample = 0;
  let endSample = channelData.length;

  for (let i = 0; i < channelData.length; i++) {
    if (Math.abs(channelData[i]) > threshold) {
      startSample = i; break;
    }
  }

  for (let i = channelData.length - 1; i >= 0; i--) {
    if (Math.abs(channelData[i]) > threshold) {
      endSample = i; break;
    }
  }

  return {
    trimStart: startSample / buffer.sampleRate,
    trimEnd: endSample / buffer.sampleRate
  };
};

export const getMixDuration = (tracks) => tracks.reduce((duration, track) => {
  if (track.cassetteSide === 'tray') return duration;
  const activeDuration = track.trimEnd - track.trimStart;
  const actualPlaybackTime = activeDuration / track.speed;
  return Math.max(duration, track.offset + actualPlaybackTime);
}, 0);

export const EQ_BANDS = [
  { key: 'eq60', label: '60 Hz', frequency: 60, type: 'lowshelf' },
  { key: 'eq150', label: '150 Hz', frequency: 150, type: 'peaking', q: 1.05 },
  { key: 'eq400', label: '400 Hz', frequency: 400, type: 'peaking', q: 1.05 },
  { key: 'eq1k', label: '1 kHz', frequency: 1000, type: 'peaking', q: 1.05 },
  { key: 'eq2k4', label: '2.4 kHz', frequency: 2400, type: 'peaking', q: 1.05 },
  { key: 'eq6k', label: '6 kHz', frequency: 6000, type: 'peaking', q: 1.05 },
  { key: 'eq15k', label: '15 kHz', frequency: 15000, type: 'highshelf' },
];

export const flatEqSettings = (settings = {}) => EQ_BANDS.reduce(
  (next, band) => ({ ...next, [band.key]: 0 }),
  { ...settings }
);

export const createRealtimeEqualizer = (audioContext, destination, settings = {}) => {
  const input = audioContext.createGain();
  const filters = EQ_BANDS.map((band) => {
    const filter = audioContext.createBiquadFilter();
    filter.type = band.type;
    filter.frequency.value = band.frequency;
    if (band.q) filter.Q.value = band.q;
    filter.gain.value = settings.enabled === false ? 0 : (settings[band.key] || 0);
    return filter;
  });

  filters.reduce((previous, filter) => {
    previous.connect(filter);
    return filter;
  }, input).connect(destination);

  return {
    input,
    update(nextSettings) {
      const now = audioContext.currentTime;
      filters.forEach((filter, index) => {
        const value = nextSettings.enabled === false ? 0 : (nextSettings[EQ_BANDS[index].key] || 0);
        filter.gain.cancelScheduledValues(now);
        filter.gain.setTargetAtTime(value, now, 0.015);
      });
    },
    disconnect() {
      input.disconnect();
      filters.forEach(filter => filter.disconnect());
    },
  };
};

const createMasterChain = (audioContext, destination, settings = {}) => {
  const input = audioContext.createGain();
  const equalizer = EQ_BANDS.map((band) => {
    const filter = audioContext.createBiquadFilter();
    filter.type = band.type;
    filter.frequency.value = band.frequency;
    if (band.q) filter.Q.value = band.q;
    filter.gain.value = settings.enabled === false ? 0 : (settings[band.key] || 0);
    return filter;
  });
  const output = audioContext.createGain();
  output.gain.value = Math.pow(10, (settings.outputGain || 0) / 20);

  equalizer.reduce((previous, filter) => {
    previous.connect(filter);
    return filter;
  }, input).connect(output);
  output.connect(destination);
  return input;
};

// Core Engine: Generates an AudioBuffer for playback OR exporting.
// If startOffset and targetDuration are provided, it only renders that specific time slice (for previews or tape sides).
export const generateMixBuffer = async (tracks, startOffset = 0, targetDuration = null, masterSettings = {}) => {
  if (tracks.length === 0) return null;

  const mixDuration = getMixDuration(tracks);

  if (mixDuration === 0) return null;

  // Calculate how much audio we are actually rendering
  const renderDuration = targetDuration ? Math.min(targetDuration, mixDuration - startOffset) : (mixDuration - startOffset);
  if (renderDuration <= 0) return null;

  const offlineCtx = new OfflineAudioContext(2, 44100 * renderDuration, 44100);
  const masterInput = createMasterChain(offlineCtx, offlineCtx.destination, masterSettings);

  tracks.forEach(track => {
    if (track.cassetteSide === 'tray') return;
    const activeDuration = track.trimEnd - track.trimStart;
    const actualPlaybackTime = activeDuration / track.speed;
    const trackAbsStart = track.offset;
    const trackAbsEnd = trackAbsStart + actualPlaybackTime;

    // Skip tracks that don't overlap with our render window
    if (trackAbsEnd <= startOffset || trackAbsStart >= startOffset + renderDuration) return;

    const source = offlineCtx.createBufferSource();
    source.buffer = track.buffer;
    source.playbackRate.value = track.speed;

    const panner = offlineCtx.createStereoPanner();
    panner.pan.value = track.pan;

    const gainNode = offlineCtx.createGain();
    gainNode.gain.setValueAtTime(0, 0);

    scheduleSongGain(gainNode.gain, trackAbsStart - startOffset, trackAbsEnd - startOffset, track.volume, track.fadeIn || 0);

    source.connect(panner);
    panner.connect(gainNode);
    gainNode.connect(masterInput);

    // Calculate precise start time and buffer skips for cropped preview windows
    let startInCtx = Math.max(0, trackAbsStart - startOffset);
    let skipInBuffer = track.trimStart;

    if (trackAbsStart < startOffset) {
      skipInBuffer += (startOffset - trackAbsStart) * track.speed;
    }

    source.start(startInCtx, skipInBuffer);
  });

  return await offlineCtx.startRendering();
};

const prepareWavProgram = async (tracks, masterSettings, onProgress) => {
  if (masterSettings.balanceWav === false) return tracks;
  const measured = [];
  for (const track of tracks) {
    onProgress(`Measuring whole-song perceived loudness after EQ: ${track.title || 'song'}…`);
    await yieldAudioWork();
    // Measure the signal the WAV will actually contain, including pan, EQ and
    // the ending fade. Source averages alone cannot predict post-EQ loudness.
    const calibrated = await generateMixBuffer([{ ...track, offset: 0, volume: 1 }], 0, null, masterSettings);
    if (!calibrated) throw new Error(`${track.title || 'A song'} has no playable audio range.`);
    const targetDb = getRecordingLoudnessDb(masterSettings);
    const perceptual = await analyzePerceivedLoudness(calibrated);
    const initialGain = perceptual.integratedLufs === null ? 1 : Math.pow(10, (targetDb - perceptual.integratedLufs) / 20);
    const result = await calibrateRecordingTrack(calibrated, targetDb, initialGain,
      message => onProgress(`${track.title || 'Song'}: ${message}`));
    measured.push({ ...track, volume: result.gain, exportLevelReport: { title: track.title, gainDb: 20 * Math.log10(result.gain),
        loudnessDb: result.achievedLoudnessDb, peakReductionDb: result.peakReductionDb } });
  }
  return measured;
};

const verifyRecordingRender = async (program, renders, normalization, onProgress) => {
  if (normalization.mode !== 'loudness') return { normalization, trackLevels: [] };
  const entries = program.map(track => {
    const render = renders.find(({ start, buffer }) => buffer && track.offset >= start && track.offset < start + buffer.duration);
    if (!render) return null;
    const sampleRate = render.buffer.sampleRate;
    const start = Math.max(0, Math.round((track.offset - render.start) * sampleRate));
    const end = Math.min(render.buffer.length, start + Math.round((track.trimEnd - track.trimStart) / track.speed * sampleRate));
    if (end <= start) return null;
    const channels = Array.from({ length: render.buffer.numberOfChannels }, (_, channel) => render.buffer.getChannelData(channel).subarray(start, end));
    return { title: track.title, buffer: { sampleRate, numberOfChannels: channels.length, length: end - start,
      duration: (end - start) / sampleRate, getChannelData: channel => channels[channel] } };
  }).filter(Boolean);
  const verified = await matchRenderedSongLoudness(entries, normalization.loudnessTargetDb, onProgress);
  return { normalization: { ...normalization, loudnessTargetDb: verified.targetLufs,
    requestedLoudnessTargetDb: verified.requestedTargetLufs, peak: verified.peak }, trackLevels: verified.trackLevels };
};

export const exportMix = async (tracks, masterSettings = {}, onProgress = () => {}) => {
  const program = await prepareWavProgram(tracks.filter(track => track.cassetteSide !== 'tray'), masterSettings, onProgress);
  onProgress('Rendering the WAV master with EQ and one-second endings…');
  const renderedBuffer = await generateMixBuffer(program, 0, null, masterSettings);
  if (!renderedBuffer) return null;
  const normalization = await finalizeRecordingLevels([renderedBuffer], masterSettings, onProgress);
  const verified = await verifyRecordingRender(program, [{ start: 0, buffer: renderedBuffer }], normalization, onProgress);
  return { wav: await bufferToWav(renderedBuffer), ...verified };
};

export const exportTapeSides = async (tracks, tapeMinutes, masterSettings = {}, onProgress = () => {}) => {
  const sideDuration = Number(tapeMinutes) * 30;
  const program = await prepareWavProgram(tracks.filter(track => ['A', 'B'].includes(track.cassetteSide)), masterSettings, onProgress);
  const totalDuration = getMixDuration(program);
  onProgress('Rendering Side A…');
  const sideABuffer = await generateMixBuffer(program, 0, sideDuration, masterSettings);
  onProgress('Rendering Side B…');
  const sideBBuffer = totalDuration > sideDuration
    ? await generateMixBuffer(program, sideDuration, sideDuration, masterSettings)
    : null;
  const normalization = await finalizeRecordingLevels([sideABuffer, sideBBuffer], masterSettings, onProgress);
  const verified = await verifyRecordingRender(program, [{ start: 0, buffer: sideABuffer }, { start: sideDuration, buffer: sideBBuffer }], normalization, onProgress);

  return {
    sideA: sideABuffer ? await bufferToWav(sideABuffer) : null,
    sideB: sideBBuffer ? await bufferToWav(sideBBuffer) : null,
    ...verified,
    totalDuration,
    sideDuration,
    overflow: Math.max(0, totalDuration - sideDuration * 2),
  };
};

export async function bufferToWav(abuffer) {
  let numOfChan = abuffer.numberOfChannels,
      length = abuffer.length * numOfChan * 2 + 44,
      buffer = new ArrayBuffer(length),
      view = new DataView(buffer),
      channels = [], i, sample, offset = 0, pos = 0;

  setUint32(0x46464952); setUint32(length - 8); setUint32(0x45564157);
  setUint32(0x20746d66); setUint32(16); setUint16(1); setUint16(numOfChan);
  setUint32(abuffer.sampleRate); setUint32(abuffer.sampleRate * 2 * numOfChan);
  setUint16(numOfChan * 2); setUint16(16);
  setUint32(0x61746164); setUint32(length - pos - 4);

  for (i = 0; i < abuffer.numberOfChannels; i++) channels.push(abuffer.getChannelData(i));

  while (pos < length) {
    for (i = 0; i < numOfChan; i++) {
      sample = Math.max(-1, Math.min(1, channels[i][offset]));
      sample = Math.round(sample * (sample < 0 ? 32768 : 32767));
      view.setInt16(pos, sample, true); pos += 2;
    }
    offset++;
    if (offset % 1048576 === 0) await yieldAudioWork();
  }

  function setUint16(data) { view.setUint16(pos, data, true); pos += 2; }
  function setUint32(data) { view.setUint32(pos, data, true); pos += 4; }

  return new Blob([buffer], { type: "audio/wav" });
}
