import { appendTracksToCassette, arrangeTracksForCassette, getCassetteStats, getSidePlaybackDuration } from './cassettePlanner';

const track = (duration, sourceOrder) => ({
  id: String(sourceOrder),
  sourceOrder,
  trimStart: 0,
  trimEnd: duration,
  speed: 1,
});

test('packs both sides without placing a track across a boundary', () => {
  const capacity = 600;
  const arranged = arrangeTracksForCassette([
    track(340, 0), track(280, 1), track(250, 2), track(220, 3),
  ], capacity, 0);
  const stats = getCassetteStats(arranged, capacity);

  expect(stats.sideAUsed).toBeLessThanOrEqual(capacity);
  expect(stats.sideBUsed).toBeLessThanOrEqual(capacity);
  expect(stats.overflowCount).toBe(0);
  arranged.forEach(item => {
    const end = item.offset + item.trimEnd;
    if (item.cassetteSide === 'A') expect(end).toBeLessThanOrEqual(capacity);
    if (item.cassetteSide === 'B') expect(end).toBeLessThanOrEqual(capacity * 2);
  });
});

test('uses best-fit packing and preserves playlist order within each side', () => {
  const arranged = arrangeTracksForCassette([
    track(420, 0), track(310, 1), track(288, 2), track(170, 3),
  ], 600, 0);
  const sideA = arranged.filter(item => item.cassetteSide === 'A');

  expect(sideA.reduce((sum, item) => sum + item.trimEnd, 0)).toBe(598);
  expect(sideA.map(item => item.sourceOrder)).toEqual([...sideA.map(item => item.sourceOrder)].sort((a, b) => a - b));
});

test('moves non-fitting tracks beyond Side B instead of cutting them', () => {
  const arranged = arrangeTracksForCassette([track(700, 0), track(400, 1), track(400, 2)], 600, 0);
  const overflow = arranged.filter(item => item.cassetteSide === 'overflow');

  expect(overflow.length).toBeGreaterThan(0);
  expect(overflow.every(item => item.offset >= 1200)).toBe(true);
});

test('adds a clean pause between songs without fades or overlap', () => {
  const arranged = arrangeTracksForCassette([track(100, 0), track(80, 1), track(60, 2)], 600, 2);
  const sideA = arranged.filter(item => item.cassetteSide === 'A');

  expect(sideA.map(item => item.offset)).toEqual([0, 102, 184]);
  expect(sideA.every(item => item.fadeIn === 0 && item.fadeOut === 0)).toBe(true);
  expect(getSidePlaybackDuration(sideA, 2)).toBe(244);
});

test('adds newcomers into free side space without changing existing song objects or order', () => {
  const original = arrangeTracksForCassette([track(500, 0), track(400, 1)], 600, 2);
  const added = appendTracksToCassette(original, [track(90, 2), track(180, 3)], 600, 2);

  expect(added.slice(0, original.length)).toEqual(original);
  expect(added[0]).toBe(original[0]);
  expect(added[1]).toBe(original[1]);
  expect(added.find(item => item.id === '2')).toMatchObject({ cassetteSide: 'A', cassettePosition: 2, offset: 502 });
  expect(added.find(item => item.id === '3')).toMatchObject({ cassetteSide: 'B', cassettePosition: 2, offset: 1002 });
});

test('puts a newcomer in overflow when the existing program leaves no room', () => {
  const original = arrangeTracksForCassette([track(590, 0), track(590, 1)], 600, 2);
  const added = appendTracksToCassette(original, [track(30, 2)], 600, 2);

  expect(added.find(item => item.id === '2').cassetteSide).toBe('overflow');
});

test('reserves the startup silence in packing and free-time counters', () => {
  const arranged = arrangeTracksForCassette([track(99, 0)], 100, 0);
  expect(arranged[0].cassetteSide).toBe('overflow');
  const fitted = arrangeTracksForCassette([track(98, 0)], 100, 0);
  expect(getCassetteStats(fitted, 100).sideAUsed).toBe(99.5);
});
