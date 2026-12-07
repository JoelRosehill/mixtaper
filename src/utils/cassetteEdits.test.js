import { moveCassetteTrack } from './cassetteEdits';
import { appendTracksToCassette, arrangeTracksForCassette, getCassetteStats, layoutCassetteSides } from './cassettePlanner';
import { changeCassetteGap, repairMixerTiming } from './mixerTiming';
import { restoreMixerTracks, serializeMixerState } from './sharedMixer';

const song = (id, duration) => ({ id, title: id, trimStart: 0, trimEnd: duration, duration, speed: 1,
  volume: 0.83, autoGainDb: -1.6, sourceTrackId: id, audioUrl: `/${id}.mp3` });

test('a full side rejects a long song, then the tray permits an exchange without loss or clipping', () => {
  const original = layoutCassetteSides({ sideA: [song('Purple Rain', 517)], sideB: [song('exchange', 500)] }, 600, 3);
  const blocked = moveCassetteTrack(original, 'Purple Rain', 'B', 600, 3);
  expect(blocked.ok).toBe(false);
  expect(blocked.tracks).toBe(original);
  expect(blocked.shortfall).toBe(421.5);
  const parked = moveCassetteTrack(original, 'exchange', 'tray', 600, 3);
  expect(parked.ok).toBe(true);
  expect(getCassetteStats(parked.tracks, 600).sideBUsed).toBe(0);
  const rainOnB = moveCassetteTrack(parked.tracks, 'Purple Rain', 'B', 600, 3);
  expect(rainOnB.ok).toBe(true);
  const exchanged = moveCassetteTrack(rainOnB.tracks, 'exchange', 'A', 600, 3);
  expect(exchanged.ok).toBe(true);
  expect(exchanged.tracks.map(track => track.id).sort()).toEqual(original.map(track => track.id).sort());
  const stats = getCassetteStats(exchanged.tracks, 600);
  expect(stats.sideAUsed).toBe(501.5);
  expect(stats.sideBUsed).toBe(518.5);
  exchanged.tracks.forEach(track => {
    expect(track.volume).toBe(0.83);
    expect(track.autoGainDb).toBe(-1.6);
    expect(track.sourceTrackId).toBe(track.id);
  });
});

test('the tray has no capacity limit and supports ordering and insertion back into a side', () => {
  const program = layoutCassetteSides({ sideA: [song('one', 20)], tray: [song('two', 800), song('three', 30)] }, 100, 3);
  const reordered = moveCassetteTrack(program, 'three', 'tray', 100, 3, 0);
  expect(reordered.ok).toBe(true);
  expect(reordered.tracks.filter(track => track.cassetteSide === 'tray').map(track => track.id)).toEqual(['three', 'two']);
  const returned = moveCassetteTrack(reordered.tracks, 'three', 'A', 100, 3, 0);
  expect(returned.tracks.filter(track => track.cassetteSide === 'A').map(track => track.id)).toEqual(['three', 'one']);
  expect(getCassetteStats(returned.tracks, 100).sideAUsed).toBe(54.5);
});

test('auto-balance, newcomers, gap changes and shared-save repair retain parked songs', () => {
  const program = layoutCassetteSides({ sideA: [song('one', 20)], tray: [song('parked', 90)] }, 100, 3);
  const balanced = arrangeTracksForCassette(program, 100, 3);
  const appended = appendTracksToCassette(balanced, [song('new', 10)], 100, 3);
  const retimed = changeCassetteGap(appended, 100, 2).tracks;
  const repaired = repairMixerTiming(retimed, 100, 2).tracks;
  [balanced, appended, retimed, repaired].forEach(tracks => {
    expect(tracks.find(track => track.id === 'parked')).toEqual(program.find(track => track.id === 'parked'));
  });
  const serialized = serializeMixerState({ tracks: repaired, tapeSettings: {}, trackPause: 2, manualOrder: true });
  const restored = restoreMixerTracks(serialized.tracks);
  expect(restored.find(track => track.id === 'parked').cassetteSide).toBe('tray');
  expect(restored.find(track => track.id === 'parked').volume).toBe(0.83);
  expect(getCassetteStats(restored, 100).programDuration).toBe(33.5);
});
