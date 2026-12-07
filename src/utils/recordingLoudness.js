import { maximizeRenderedProgram } from './exportLevels.js';
import { analyzePerceivedLoudness } from './perceivedLoudness.js';
import { yieldAudioWork } from './audioWorkYield.js';

export const DEFAULT_RECORDING_LOUDNESS_DB = -9;
export const RECORDING_PEAK_DB = -2;
export const RECORDING_PEAK_CEILING = Math.pow(10, RECORDING_PEAK_DB / 20);

export const getRecordingLoudnessDb = (settings = {}) => {
  // Old recordingLoudnessDb was unweighted loud-section RMS, not LUFS.
  // Do not reinterpret a legacy numeric setting as the new measurement.
  const value = Number(settings.recordingTargetLufs ?? DEFAULT_RECORDING_LOUDNESS_DB);
  return Number.isFinite(value) ? Math.max(-18, Math.min(-9, value)) : DEFAULT_RECORDING_LOUDNESS_DB;
};

export const withRecordingDefaults = (settings = {}) => ({ ...settings,
  balanceWav: settings.balanceWav !== false, recordingTargetLufs: getRecordingLoudnessDb(settings) });

// Stereo-linked look-ahead gain control, not clipping/saturation. A short
// attack sees transients 5 ms before they occur; a smooth 60 ms release lets
// normal music stay loud. Only a tiny rolling peak queue is allocated.
export const protectRecordingPeaks = async (buffers, onProgress = () => {}, inputGain = 1) => {
  if (!Number.isFinite(inputGain) || inputGain <= 0) throw new Error('Invalid recording gain.');
  let inputPeak = 0;
  let outputPeak = 0;
  let minimumGain = 1;
  let affectedFrames = 0;
  let totalFrames = 0;
  onProgress('Controlling isolated peaks without turning the whole playlist down…');
  for (const buffer of buffers.filter(Boolean)) {
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel));
    const lookAhead = Math.max(1, Math.ceil(buffer.sampleRate * 0.005));
    const queueSize = lookAhead + 2;
    const indices = new Float64Array(queueSize);
    const peaks = new Float32Array(queueSize);
    const attack = Math.exp(-1 / (buffer.sampleRate * 0.0002));
    const release = Math.exp(-1 / (buffer.sampleRate * 0.06));
    let head = 0;
    let tail = 0;
    let nextFrame = 0;
    let gain = 1;
    for (let frame = 0; frame < buffer.length; frame += 1) {
      while (head !== tail && indices[head] < frame) head = (head + 1) % queueSize;
      const lastFrame = Math.min(buffer.length - 1, frame + lookAhead);
      while (nextFrame <= lastFrame) {
        let peak = 0;
        for (const channel of channels) {
          const sample = channel[nextFrame] * inputGain;
          if (!Number.isFinite(sample)) throw new Error('The rendered audio contains invalid samples. No WAV was exported.');
          peak = Math.max(peak, Math.abs(sample));
        }
        inputPeak = Math.max(inputPeak, peak);
        while (head !== tail && peaks[(tail + queueSize - 1) % queueSize] <= peak) tail = (tail + queueSize - 1) % queueSize;
        indices[tail] = nextFrame;
        peaks[tail] = peak;
        tail = (tail + 1) % queueSize;
        nextFrame += 1;
      }
      const requiredGain = peaks[head] > RECORDING_PEAK_CEILING ? RECORDING_PEAK_CEILING / peaks[head] : 1;
      gain = requiredGain + (gain - requiredGain) * (requiredGain < gain ? attack : release);
      let currentPeak = 0;
      for (const channel of channels) currentPeak = Math.max(currentPeak, Math.abs(channel[frame] * inputGain));
      // Exact sample safety, including a peak right at the first frame. Both
      // channels receive the same gain, preserving the stereo image.
      if (currentPeak * gain > RECORDING_PEAK_CEILING) gain = RECORDING_PEAK_CEILING / currentPeak;
      minimumGain = Math.min(minimumGain, gain);
      if (gain < 0.999) affectedFrames += 1;
      for (const channel of channels) {
        channel[frame] *= gain * inputGain;
        outputPeak = Math.max(outputPeak, Math.abs(channel[frame]));
      }
      if ((frame + 1) % 65536 === 0) await yieldAudioWork();
    }
    totalFrames += buffer.length;
  }
  return { inputPeak, outputPeak, peakReductionDb: -20 * Math.log10(minimumGain), affectedFrames, totalFrames };
};

// Match the perceived average of the whole audible song, not its loudest fifth.
// Re-measure after limiting: different crest factors must not undo the match.
// One static song gain preserves intentional quiet passages; no fast AGC.
export const calibrateRecordingTrack = async (source, targetDb, initialGain, onProgress = () => {}) => {
  const original = Array.from({ length: source.numberOfChannels }, (_, channel) => source.getChannelData(channel));
  const samples = original.map(channel => new Float32Array(channel.length));
  const scratch = { length: source.length, duration: source.duration, sampleRate: source.sampleRate,
    numberOfChannels: source.numberOfChannels, getChannelData: channel => samples[channel] };
  let gain = initialGain;
  let level;
  let protection;
  for (let pass = 0; pass < 8; pass += 1) {
    samples.forEach((channel, index) => channel.set(original[index]));
    protection = await protectRecordingPeaks([scratch], onProgress, gain);
    level = await analyzePerceivedLoudness(scratch);
    if (level.integratedLufs === null) break;
    const errorDb = targetDb - level.integratedLufs;
    if (Math.abs(errorDb) <= 0.1 || pass === 7) break;
    gain *= Math.pow(10, Math.max(-3, Math.min(3, errorDb)) / 20);
    onProgress('Verifying whole-song perceived loudness after peak control…');
  }
  return { gain, achievedLoudnessDb: level.integratedLufs,
    peakReductionDb: protection.peakReductionDb };
};

// Final, actual-render verification. If one unusually dynamic song cannot
// reach the requested target, use the strongest common achieved level, not
// an unbalanced "matched" file. Small down-only corrections cannot clip or
// raise silence, and views avoid allocating another decoded playlist.
export const matchRenderedSongLoudness = async (entries, requestedTarget, onProgress = () => {}) => {
  const measured = [];
  for (const { title, buffer } of entries) {
    onProgress(`Verifying final recording level: ${title || 'song'}…`);
    measured.push({ title, buffer, ...await analyzePerceivedLoudness(buffer) });
  }
  const audible = measured.filter(song => song.integratedLufs !== null);
  const targetLufs = audible.length ? Math.min(requestedTarget, ...audible.map(song => song.integratedLufs)) : requestedTarget;
  let peak = 0;
  const trackLevels = [];
  for (const song of measured) {
    const correctionDb = song.integratedLufs === null ? 0 : Math.min(0, targetLufs - song.integratedLufs);
    const gain = Math.pow(10, correctionDb / 20);
    for (let channel = 0; channel < song.buffer.numberOfChannels; channel += 1) {
      const data = song.buffer.getChannelData(channel);
      for (let start = 0; start < data.length; start += 1048576) {
        const end = Math.min(data.length, start + 1048576);
        for (let frame = start; frame < end; frame += 1) { data[frame] *= gain; peak = Math.max(peak, Math.abs(data[frame])); }
        await yieldAudioWork();
      }
    }
    trackLevels.push({ title: song.title, loudnessDb: song.integratedLufs === null ? null : targetLufs,
      beforeCorrectionLufs: song.integratedLufs, correctionDb });
  }
  return { targetLufs, requestedTargetLufs: requestedTarget, trackLevels, peak };
};

export const finalizeRecordingLevels = async (buffers, settings = {}, onProgress = () => {}) => {
  if (settings.balanceWav === false) return { ...await maximizeRenderedProgram(buffers, onProgress), mode: 'original' };
  const protection = await protectRecordingPeaks(buffers, onProgress);
  // Never peak-normalize the matched average back down to accommodate the
  // original spikes, or lift quiet material beyond the requested loudness.
  const normalization = await maximizeRenderedProgram(buffers, onProgress, { ceiling: RECORDING_PEAK_CEILING, allowBoost: false });
  return { ...normalization, ...protection, mode: 'loudness', loudnessTargetDb: getRecordingLoudnessDb(settings) };
};
