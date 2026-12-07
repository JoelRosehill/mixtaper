import { analyzeBufferLevel } from './levelMatching';
import { analyzePerceivedLoudness } from './perceivedLoudness';
import { calibrateRecordingTrack, finalizeRecordingLevels, getRecordingLoudnessDb, matchRenderedSongLoudness, protectRecordingPeaks, RECORDING_PEAK_CEILING } from './recordingLoudness';

const buffer = (channels, rate = 1000) => {
  const data = channels.map(channel => Float32Array.from(channel));
  return { length: data[0].length, duration: data[0].length / rate, sampleRate: rate,
    numberOfChannels: data.length, getChannelData: channel => data[channel] };
};

test('isolated spikes are controlled without lowering normal music for an entire side', async () => {
  const samples = Array(3000).fill(0.25);
  samples[1500] = 2;
  const audio = buffer([samples]);
  const report = await protectRecordingPeaks([audio]);
  const output = audio.getChannelData(0);
  expect(report.peakReductionDb).toBeGreaterThan(6);
  expect(Math.max(...output)).toBeLessThanOrEqual(RECORDING_PEAK_CEILING + 1e-7);
  expect(output[1000]).toBeCloseTo(0.25);
  expect(output[2500]).toBeCloseTo(0.25);
  expect(output[1500]).toBeCloseTo(RECORDING_PEAK_CEILING);
  expect(analyzeBufferLevel(audio).loudRms).toBeGreaterThan(0.24);
});

test('stereo-linked gain preserves channel balance and silence at both ends', async () => {
  const left = Array(1000).fill(0.3);
  left[400] = -3;
  left[0] = left[999] = 0;
  const audio = buffer([left, left.map(sample => sample * 0.5)]);
  await protectRecordingPeaks([audio]);
  const a = audio.getChannelData(0), b = audio.getChannelData(1);
  for (let frame = 0; frame < a.length; frame += 1) expect(b[frame]).toBeCloseTo(a[frame] * 0.5, 6);
  expect(a[0]).toBe(0);
  expect(a[999]).toBe(0);
  expect(Math.max(...a.map(Math.abs))).toBeLessThanOrEqual(RECORDING_PEAK_CEILING + 1e-7);
});

test('spikes at the first and last frame are safe and invalid samples fail export', async () => {
  const audio = buffer([[4, 0, 0, -5]]);
  await finalizeRecordingLevels([audio]);
  expect(Math.max(...audio.getChannelData(0).map(Math.abs))).toBeLessThanOrEqual(RECORDING_PEAK_CEILING + 1e-7);
  await expect(protectRecordingPeaks([buffer([[NaN]])])).rejects.toThrow('invalid samples');
  await expect(protectRecordingPeaks([buffer([[0.1]])], () => {}, Infinity)).rejects.toThrow('Invalid recording gain');
});

test('calibration checks sustained loudness after limiting and leaves the original untouched', async () => {
  const samples = Array.from({ length: 40000 }, (_, frame) => 0.12 * Math.sin(frame * 0.18));
  for (let frame = 400; frame < samples.length; frame += 1600) samples[frame] = 0.9;
  const audio = buffer([samples], 8000);
  const before = await analyzePerceivedLoudness(audio);
  const initial = Math.pow(10, (-12 - before.integratedLufs) / 20);
  const result = await calibrateRecordingTrack(audio, -12, initial);
  const verify = buffer([samples], 8000);
  await protectRecordingPeaks([verify], () => {}, result.gain);
  expect((await analyzePerceivedLoudness(verify)).integratedLufs).toBeCloseTo(-12, 0);
  expect(analyzeBufferLevel(verify).peak).toBeLessThanOrEqual(RECORDING_PEAK_CEILING + 1e-7);
  expect(audio.getChannelData(0)[400]).toBeCloseTo(0.9);
  expect(result.peakReductionDb).toBeGreaterThan(6);
});

test('a silence gap stays silent and a manual original-dynamics export remains available', async () => {
  const silent = buffer([[0, 0, 0]]);
  expect(await finalizeRecordingLevels([silent])).toMatchObject({ peak: 0, mode: 'loudness', loudnessTargetDb: -9 });
  const original = buffer([[0.1, -0.5]]);
  expect(await finalizeRecordingLevels([original], { balanceWav: false })).toMatchObject({ peak: 1, mode: 'original', gain: 2 });
  expect(getRecordingLoudnessDb({})).toBe(-9);
  expect(getRecordingLoudnessDb({ recordingTargetLufs: -3 })).toBe(-9);
  expect(getRecordingLoudnessDb({ recordingTargetLufs: 'invalid' })).toBe(-9);
  expect(getRecordingLoudnessDb({ recordingLoudnessDb: -12 })).toBe(-9);
});

test('perceptual matching fixes equal-RMS tracks with different frequency content', async () => {
  const sources = [80, 2000].map(frequency => buffer([Array.from({ length: 32000 }, (_, frame) => 0.2 * Math.sin(2 * Math.PI * frequency * frame / 8000))], 8000));
  expect(analyzeBufferLevel(sources[0]).rms).toBeCloseTo(analyzeBufferLevel(sources[1]).rms, 3);
  const before = await Promise.all(sources.map(analyzePerceivedLoudness));
  expect(Math.abs(before[0].integratedLufs - before[1].integratedLufs)).toBeGreaterThan(3);
  const outputs = [];
  for (const [index, source] of sources.entries()) {
    const result = await calibrateRecordingTrack(source, -14, Math.pow(10, (-14 - before[index].integratedLufs) / 20));
    const copy = buffer([source.getChannelData(0)], 8000);
    await protectRecordingPeaks([copy], () => {}, result.gain);
    outputs.push((await analyzePerceivedLoudness(copy)).integratedLufs);
  }
  expect(Math.abs(outputs[0] - outputs[1])).toBeLessThan(0.1);
});

test('final rendered verification picks a common achieved level and never boosts or fills silence', async () => {
  const song = amplitude => buffer([Array.from({ length: 16000 }, (_, frame) => frame < 1000 ? 0 : amplitude * Math.sin(2 * Math.PI * 997 * frame / 8000))], 8000);
  const loud = song(0.2), quiet = song(0.05), silent = buffer([Array(16000).fill(0)], 8000);
  const quietBefore = await analyzePerceivedLoudness(quiet);
  const result = await matchRenderedSongLoudness([{ title: 'Loud', buffer: loud }, { title: 'Quiet', buffer: quiet }, { title: 'Silence', buffer: silent }], -9);
  expect(result.targetLufs).toBeCloseTo(quietBefore.integratedLufs, 5);
  expect((await analyzePerceivedLoudness(loud)).integratedLufs).toBeCloseTo((await analyzePerceivedLoudness(quiet)).integratedLufs, 4);
  expect(result.trackLevels.every(track => track.correctionDb <= 0)).toBe(true);
  expect(result.trackLevels[2].loudnessDb).toBeNull();
  expect(Array.from(loud.getChannelData(0).subarray(0, 1000)).every(sample => sample === 0)).toBe(true);
});
