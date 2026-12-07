import { restoreMixerTracks, serializeMixerState } from './sharedMixer';

test('shares metadata without serializing decoded audio or File objects', () => {
  const buffer = { duration: 12 };
  const track = { id: 'one', audioUrl: '/api/mixer/audio/example.mp3', title: 'One', buffer,
    file: { name: 'one.mp3' }, waveformPeaks: [Float32Array.from([0.1, 0.7])],
    trimStart: 0, trimEnd: 12, speed: 1, volume: 0.8, cassetteSide: 'A', cassettePosition: 1 };
  const state = serializeMixerState({ tracks: [track], tapeSettings: { outputGain: -3 }, trackPause: 2, trimSilence: true, manualOrder: false });

  expect(state.tracks[0].buffer).toBeUndefined();
  expect(state.tracks[0].file).toBeUndefined();
  expect(state.tracks[0].duration).toBe(12);
  expect(state.tracks[0].waveformPeaks[1]).toBeCloseTo(0.7);
  expect(restoreMixerTracks(state.tracks, [track])[0].buffer).toBe(buffer);
  expect(restoreMixerTracks(state.tracks)[0].buffer).toBeNull();
});
