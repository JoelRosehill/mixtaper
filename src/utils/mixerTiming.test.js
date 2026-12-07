import { getCassetteStats, layoutCassetteSides } from './cassettePlanner';
import { changeCassetteGap, consumeTimelineSkip, getGapBudget, repairMixerTiming } from './mixerTiming';

const songs = Array.from({ length: 10 }, (_, index) => ({ id: String(index), trimStart: 0, trimEnd: 7.55, speed: 1, volume: 0.8, autoGainDb: -1.9 }));
const program = gap => layoutCassetteSides({ sideA: songs }, 100, gap);

test('five seconds free is a whole-side budget, not five seconds per gap', () => {
  const budget = getGapBudget(program(2), 100, 2);
  expect(budget.sides[0].gaps).toBe(9);
  expect(budget.sides[0].silence).toBe(18);
  expect(budget.sides[0].free).toBeCloseTo(5);
  expect(budget.maxGap).toBe(2.5);
  const tooLong = changeCassetteGap(program(2), 100, 3);
  expect(tooLong.ok).toBe(false);
  expect(tooLong.blockedSide.free).toBeCloseTo(-4);
  expect(tooLong.tracks).toEqual(program(2));
});

test('changing gaps retimes only offsets and never reassigns or reorders songs', () => {
  const old = program(2);
  const result = changeCassetteGap(old, 100, 2.5);
  expect(result.ok).toBe(true);
  result.tracks.forEach((track, index) => {
    expect(track.id).toBe(old[index].id);
    expect(track.cassetteSide).toBe('A');
    expect(track.cassettePosition).toBe(index + 1);
    expect(track.volume).toBe(old[index].volume);
    if (index) expect(track.offset - result.tracks[index - 1].offset - 7.55).toBeCloseTo(2.5);
  });
  expect(100 - getCassetteStats(result.tracks, 100).sideAUsed).toBeCloseTo(0.5);
  const back = changeCassetteGap(result.tracks, 100, 2);
  expect(back.tracks).toEqual(old);
});

test('repairs mismatched saved offsets and retains a valid zero-gap setting', () => {
  const repaired = repairMixerTiming(program(2.5), 100, 2);
  expect(repaired.gap).toBe(2);
  expect(repaired.tracks).toEqual(program(2));
  const noGaps = repairMixerTiming(program(2.5), 100, 0);
  expect(noGaps.gap).toBe(0);
  expect(noGaps.tracks).toEqual(program(0));
  expect(repairMixerTiming(program(5), 100, 5).gap).toBe(2.5);
});

test('a stale sync skip is consumed even when settings do not match', () => {
  const skip = { current: 'gap-2' };
  expect(consumeTimelineSkip(skip, 'gap-2.5')).toBe(false);
  expect(skip.current).toBeNull();
  expect(consumeTimelineSkip(skip, 'gap-2')).toBe(false);
  skip.current = 'gap-2';
  expect(consumeTimelineSkip(skip, 'gap-2')).toBe(true);
  expect(consumeTimelineSkip(skip, 'gap-2')).toBe(false);
});
