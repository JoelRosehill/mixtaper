import { analyzeBufferLevel, matchTrackLevels } from './levelMatching';

const fakeBuffer = (samples, sampleRate = 10) => ({
  duration: samples.length / sampleRate,
  length: samples.length,
  numberOfChannels: 1,
  sampleRate,
  getChannelData: () => Float32Array.from(samples),
});

test('measures the active buffer level and peak', () => {
  const result = analyzeBufferLevel(fakeBuffer([0, 0.25, -0.5, 0.25, 0]), 0, 0.5);

  expect(result.peak).toBeCloseTo(0.5);
  expect(result.rms).toBeGreaterThan(0);
});

test('matches average levels and lifts the whole program to the peak ceiling', () => {
  const matched = matchTrackLevels([
    { id: 'quiet', levelRms: 0.08, levelPeak: 0.4 },
    { id: 'middle', levelRms: 0.16, levelPeak: 0.8 },
    { id: 'loud', levelRms: 0.32, levelPeak: 0.95 },
  ]);

  expect(matched[0].volume).toBeCloseTo(2.5);
  expect(matched[1].volume).toBeCloseTo(1.25);
  expect(matched[2].volume).toBeCloseTo(0.625);
  matched.forEach(track => expect(track.volume * track.levelRms).toBeCloseTo(0.2, 10));
  expect(Math.max(...matched.map(track => track.volume * track.levelPeak))).toBeCloseTo(1);
  expect(matched.every(track => track.volume * track.levelPeak <= 1)).toBe(true);
});

test('the most dynamic source limits the lift, not the highest raw average', () => {
  const matched = matchTrackLevels([
    { id: 'dynamic', levelRms: 0.05, levelPeak: 1 },
    { id: 'dense', levelRms: 0.4, levelPeak: 0.8 },
  ]);
  expect(matched[0].volume).toBe(1);
  expect(matched[1].volume).toBeCloseTo(0.125);
  expect(matched[1].volume * matched[1].levelRms).toBeCloseTo(0.05);
});

test('recording loudness targets do not turn every song down for one dynamic source', () => {
  const targetDb = -12;
  const matched = matchTrackLevels([
    { id: 'dynamic', levelLoudRms: 0.05, levelPeak: 1 },
    { id: 'dense', levelLoudRms: 0.4, levelPeak: 0.8 },
  ], { targetLoudnessDb: targetDb });
  const target = Math.pow(10, targetDb / 20);
  matched.forEach(track => expect(track.volume * track.levelLoudRms).toBeCloseTo(target));
  expect(matched[0].volume * matched[0].levelPeak).toBeGreaterThan(1);
  expect(matched[1].volume).toBeGreaterThan(0.6);
});

test('rebalance resets manual levels deterministically and preserves arrangement', () => {
  const source = [
    { id: 'one', levelRms: 0.03, levelPeak: 0.25, volume: 0.1, levelMode: 'manual', cassetteSide: 'B', offset: 123 },
    { id: 'two', levelRms: 0.1, levelPeak: 0.5, volume: 10, levelMode: 'manual' },
  ];
  const matched = matchTrackLevels(source);
  expect(matched[0].volume).toBeCloseTo(4);
  expect(matched[0].autoGainDb).toBeCloseTo(12);
  expect(matched[0].levelMode).toBe('matched');
  expect(matched[0].cassetteSide).toBe('B');
  expect(matched[0].offset).toBe(123);
  expect(matchTrackLevels(matched)).toEqual(matched);
  expect(source[0].volume).toBe(0.1);
});

test('silent and invalid measurements cannot determine the program gain', () => {
  const matched = matchTrackLevels([
    { id: 'song', levelRms: 0.1, levelPeak: 0.5 },
    { id: 'silence', levelRms: 0, levelPeak: 0 },
    { id: 'unknown', levelRms: NaN, levelPeak: Infinity },
  ]);
  expect(matched[0].volume).toBeCloseTo(2);
  expect(matched[1].volume).toBe(1);
  expect(matched[2].levelMode).toBe('unmeasured');
  expect(matchTrackLevels([])).toEqual([]);
});

test('loud passages ignore a long quiet intro and match songs with different quiet sections', () => {
  const intro = analyzeBufferLevel(fakeBuffer([...Array(240).fill(0.15), ...Array(120).fill(0.6)]));
  const dense = analyzeBufferLevel(fakeBuffer(Array(360).fill(0.3)));
  expect(intro.loudRms).toBeCloseTo(0.6);
  expect(intro.rms).toBeLessThan(intro.loudRms);
  const balanced = matchTrackLevels([
    { levelRms: intro.rms, levelLoudRms: intro.loudRms, levelPeak: intro.peak },
    { levelRms: dense.rms, levelLoudRms: dense.loudRms, levelPeak: dense.peak },
  ]);
  expect(balanced[0].volume * intro.loudRms).toBeCloseTo(balanced[1].volume * dense.loudRms);
  expect(Math.max(balanced[0].volume * intro.peak, balanced[1].volume * dense.peak)).toBeCloseTo(1);
});

test('all samples contribute to loudness and parked songs cannot attenuate the tape program', () => {
  const alternating = analyzeBufferLevel(fakeBuffer([1, 0, 0, 0, 1, 0, 0, 0], 48000));
  expect(alternating.loudRms).toBeCloseTo(0.5);
  const parked = { cassetteSide: 'tray', levelLoudRms: 0.001, levelPeak: 1, volume: 0.2 };
  const result = matchTrackLevels([{ cassetteSide: 'A', levelLoudRms: 0.2, levelPeak: 0.5 }, parked]);
  expect(result[0].volume).toBe(2);
  expect(result[1]).toBe(parked);
});
