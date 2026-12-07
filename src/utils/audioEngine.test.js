import { createWaveformPeaks, generateMixBuffer, getMixDuration } from './audioEngine';

test('creates a bounded waveform from an already decoded buffer', () => {
  const left = new Float32Array([0, 0.5, -0.25, 0, 0, -0.8, 0, 0]);
  const right = new Float32Array([0, 0, 0, 0, 0.3, 0, 0, 0]);
  const buffer = {
    length: left.length,
    numberOfChannels: 2,
    getChannelData: index => [left, right][index],
  };

  const [peaks] = createWaveformPeaks(buffer, 4);
  expect(Array.from(peaks)).toEqual([0.5, 0.25, Math.fround(0.8), 0]);
  expect(peaks.length).toBe(4);
});

test('parked tracks are excluded from master duration and an all-parked mixer renders no audio', async () => {
  const parked = { cassetteSide: 'tray', offset: 0, trimStart: 0, trimEnd: 800, speed: 1 };
  expect(getMixDuration([parked, { ...parked, cassetteSide: 'A', trimEnd: 10 }])).toBe(10);
  expect(await generateMixBuffer([parked])).toBeNull();
});

test('a parked waveform cannot overlap the recorded audio even when its offset is zero', async () => {
  const parameter = () => ({ value: 0, setValueAtTime: jest.fn(), linearRampToValueAtTime: jest.fn() });
  const node = () => ({ connect: jest.fn(), gain: parameter(), frequency: parameter(), Q: parameter(), pan: parameter() });
  const source = { connect: jest.fn(), playbackRate: parameter(), start: jest.fn() };
  const context = { destination: {}, createGain: node, createBiquadFilter: node, createStereoPanner: node,
    createBufferSource: jest.fn(() => source), startRendering: jest.fn(async () => 'rendered') };
  const original = global.OfflineAudioContext;
  global.OfflineAudioContext = jest.fn(() => context);
  try {
    const active = { cassetteSide: 'A', offset: 0, trimStart: 0, trimEnd: 10, speed: 1, volume: 1, pan: 0, fadeIn: 0, fadeOut: 0, buffer: { id: 'active' } };
    const parked = { ...active, cassetteSide: 'tray', buffer: { id: 'parked' } };
    expect(await generateMixBuffer([parked, active])).toBe('rendered');
    expect(context.createBufferSource).toHaveBeenCalledTimes(1);
    expect(source.buffer).toBe(active.buffer);
    expect(source.start).toHaveBeenCalledWith(0, 0);
  } finally {
    global.OfflineAudioContext = original;
  }
});
