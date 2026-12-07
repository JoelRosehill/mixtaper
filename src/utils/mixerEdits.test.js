import { mixerUndoSnapshot, releaseTrackAudio } from './mixerEdits';

test('retains analysis and duration but never retains decoded audio', () => {
  const track = { id: 'one', buffer: { duration: 524 }, file: {}, waveformPeaks: [new Float32Array([0.5])], audioUrl: '/api/mixer/audio/one.mp3', levelRms: 0.2 };
  const released = releaseTrackAudio(track);
  expect(released.buffer).toBeNull();
  expect(released.file).toBeNull();
  expect(released.duration).toBe(524);
  expect(released.waveformPeaks).toBe(track.waveformPeaks);
  expect(released.audioUrl).toBe(track.audioUrl);
  expect(track.buffer).not.toBeNull();
});

test('undo keeps a metadata-only mixer snapshot and ordering mode', () => {
  const undo = mixerUndoSnapshot([{ id: 'one', duration: 12, buffer: {} }], true, 'Undo clear');
  expect(undo.tracks[0].buffer).toBeNull();
  expect(undo.manualOrder).toBe(true);
  expect(undo.label).toBe('Undo clear');
});
