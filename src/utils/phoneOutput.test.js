import { calculatePhoneOutput } from './phoneOutput';

test('raises a quiet matched track without exceeding the digital headroom', () => {
  const result = calculatePhoneOutput({ volume: 0.3, levelPeak: 0.9 }, { outputGain: -3 });
  expect(result.gain).toBeGreaterThan(0.3);
  expect(result.predictedPeak).toBeGreaterThan(0.7);
  expect(result.predictedPeak).toBeLessThanOrEqual(0.88);
});

test('caps makeup for exceptionally quiet tracks', () => {
  const result = calculatePhoneOutput({ volume: 0.1, levelPeak: 1 }, { outputGain: -3 });
  expect(result.gain).toBeCloseTo(0.4);
});

test('reserves headroom for positive EQ and respects output strength', () => {
  const full = calculatePhoneOutput({ volume: 0.8, levelPeak: 1 }, { outputGain: 0, eq60: 6 });
  const half = calculatePhoneOutput({ volume: 0.8, levelPeak: 1 }, { outputGain: 0, eq60: 6 }, 0.5);
  expect(full.predictedPeak).toBeLessThanOrEqual(0.88);
  expect(half.gain).toBeCloseTo(full.gain / 2);
});

test('uses the same cassette makeup for every track without undoing the balance', () => {
  const tracks = [{ volume: 2.5, levelPeak: 0.4 }, { volume: 0.625, levelPeak: 0.95 }];
  const first = calculatePhoneOutput(tracks[0], { outputGain: -3 }, 1, tracks);
  const second = calculatePhoneOutput(tracks[1], { outputGain: -3 }, 1, tracks);
  expect(first.makeupDb).toBeCloseTo(second.makeupDb);
  expect(first.gain / second.gain).toBeCloseTo(4);
  expect(first.predictedPeak).toBeCloseTo(0.88);
  expect(second.predictedPeak).toBeLessThan(first.predictedPeak);
});
