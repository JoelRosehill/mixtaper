import { maximizeRenderedProgram } from './exportLevels';
import { bufferToWav, exportTapeSides } from './audioEngine';
import { RECORDING_PEAK_CEILING } from './recordingLoudness';
import { analyzePerceivedLoudness } from './perceivedLoudness';

const buffer = samples => {
  const channel = Float32Array.from(samples);
  return { numberOfChannels: 1, length: channel.length, duration: channel.length / 44100, sampleRate: 44100, getChannelData: () => channel };
};
const readBlob = blob => new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsArrayBuffer(blob); });

test('quiet post-master WAVs are raised together to full scale, not independently by side', async () => {
  const a = buffer([0, 0.125, -0.25]);
  const b = buffer([0, 0.5, -0.125]);
  const report = await maximizeRenderedProgram([a, b]);
  expect(report.gain).toBe(2);
  expect(report.peak).toBe(1);
  expect(Array.from(a.getChannelData())).toEqual([0, 0.25, -0.5]);
  expect(Array.from(b.getChannelData())).toEqual([0, 1, -0.25]);
});

test('balanced WAV export measures loudness after EQ before setting each track gain', async () => {
  const rendered = [buffer([0.1, -0.1]), buffer([0.2, -0.2]), buffer([0.25, -0.25]), buffer([0.5, -0.5])];
  const inputLufs = await Promise.all(rendered.slice(0, 2).map(analyzePerceivedLoudness));
  const gains = [];
  const parameter = () => ({ value: 0, setValueAtTime: jest.fn(), linearRampToValueAtTime: jest.fn() });
  const node = () => ({ connect: jest.fn(), frequency: parameter(), Q: parameter(), pan: parameter() });
  const old = global.OfflineAudioContext;
  global.OfflineAudioContext = jest.fn(() => ({ destination: {},
    createGain: () => { const gain = parameter(); gains.push(gain); return { ...node(), gain }; },
    createBiquadFilter: () => ({ ...node(), gain: parameter() }), createStereoPanner: node,
    createBufferSource: () => ({ connect: jest.fn(), playbackRate: parameter(), start: jest.fn() }), startRendering: async () => rendered.shift() }));
  try {
    const base = { title: 'Song', trimStart: 0, trimEnd: 1, speed: 1, volume: 0.1, pan: 0, fadeIn: 0, buffer: buffer([0.5, -0.5]) };
    const wavs = await exportTapeSides([{ ...base, cassetteSide: 'A', offset: 0 }, { ...base, cassetteSide: 'B', offset: 900 }], 30, { outputGain: -3, eq60: 6 });
    expect(global.OfflineAudioContext).toHaveBeenCalledTimes(4);
    const scheduledLevels = gains.flatMap(gain => gain.setValueAtTime.mock.calls.map(call => call[0]));
    inputLufs.forEach(input => expect(scheduledLevels.some(level => Math.abs(level - Math.pow(10, (-9 - input.integratedLufs) / 20)) < 0.00001)).toBe(true));
    expect(wavs.normalization.mode).toBe('loudness');
    expect(wavs.normalization.peak).toBeLessThanOrEqual(RECORDING_PEAK_CEILING);
    expect(wavs.trackLevels.every(track => Math.abs(track.loudnessDb + 9) < 0.1)).toBe(true);
    expect(wavs.sideA.size).toBeGreaterThan(44);
  } finally { global.OfflineAudioContext = old; }
});

test('preserving a loudness target does not peak-normalize quiet material back up', async () => {
  const output = buffer([0, 0.1, -0.2]);
  const report = await maximizeRenderedProgram([output], () => {}, { ceiling: RECORDING_PEAK_CEILING, allowBoost: false });
  expect(report.gain).toBe(1);
  expect(report.peak).toBeCloseTo(0.2);
});

test('EQ overs are attenuated before PCM conversion, never clipped during serialization', async () => {
  const a = buffer([2, -1]);
  const b = buffer([0.5, -2]);
  const report = await maximizeRenderedProgram([a, b]);
  expect(report.gain).toBe(0.5);
  const pcmA = new DataView(await readBlob(await bufferToWav(a)));
  const pcmB = new DataView(await readBlob(await bufferToWav(b)));
  expect(pcmA.getInt16(44, true)).toBe(32767);
  expect(pcmA.getInt16(46, true)).toBe(-16384);
  expect(pcmB.getInt16(44, true)).toBe(8192);
  expect(pcmB.getInt16(46, true)).toBe(-32768);
  expect(pcmA.getUint32(40, true)).toBe(4);
});

test('silence stays silent and invalid rendered samples stop export', async () => {
  expect(await maximizeRenderedProgram([null, buffer([0, 0])])).toMatchObject({ peak: 0, gain: 1 });
  await expect(maximizeRenderedProgram([buffer([NaN])])).rejects.toThrow('invalid samples');
});

test('the real WAV export entry point maximizes the two post-EQ renders with one shared gain', async () => {
  const outputA = buffer([0.1, -0.25]);
  const outputB = buffer([0.5, -0.1]);
  const parameter = () => ({ value: 0, setValueAtTime: jest.fn(), linearRampToValueAtTime: jest.fn() });
  const node = () => ({ connect: jest.fn(), gain: parameter(), frequency: parameter(), Q: parameter(), pan: parameter() });
  const old = global.OfflineAudioContext;
  const renders = [outputA, outputB];
  global.OfflineAudioContext = jest.fn(() => ({ destination: {}, createGain: node, createBiquadFilter: node, createStereoPanner: node,
    createBufferSource: () => ({ connect: jest.fn(), playbackRate: parameter(), start: jest.fn() }), startRendering: async () => renders.shift() }));
  try {
    const base = { title: 'Song', trimStart: 0, trimEnd: 1, speed: 1, volume: 1, pan: 0, fadeIn: 0, buffer: buffer([0.5, -0.5]) };
    const wavs = await exportTapeSides([{ ...base, cassetteSide: 'A', offset: 0 }, { ...base, cassetteSide: 'B', offset: 900 }], 30, { outputGain: -18, eq60: 6, balanceWav: false });
    expect(wavs.normalization.gain).toBe(2);
    const a = new DataView(await readBlob(wavs.sideA));
    const b = new DataView(await readBlob(wavs.sideB));
    expect(a.getInt16(46, true)).toBe(-16384);
    expect(b.getInt16(44, true)).toBe(32767);
  } finally { global.OfflineAudioContext = old; }
});
