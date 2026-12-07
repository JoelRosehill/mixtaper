import { buildPhoneTimeline, PHONE_LEAD_IN } from './phoneTimeline';

test('starts after silence and preserves gaps without cutting songs', () => {
  const timeline = buildPhoneTimeline([
    { trimStart: 2, trimEnd: 12, speed: 1 },
    { trimStart: 0, trimEnd: 8, speed: 1 },
  ], 2);
  expect(PHONE_LEAD_IN).toBe(1.5);
  expect(timeline.map(item => [item.start, item.end])).toEqual([[1.5, 11.5], [13.5, 21.5]]);
});

test('zero gap puts the next song directly after the previous song', () => {
  const timeline = buildPhoneTimeline([{ trimStart: 0, trimEnd: 10, speed: 1 }, { trimStart: 0, trimEnd: 8, speed: 1 }], 0);
  expect(timeline.map(item => [item.start, item.end])).toEqual([[1.5, 11.5], [11.5, 19.5]]);
});
