import {
  getLocalAudioMetadata,
  getSelectedFolderName,
  isPotentialAudioFile,
  prepareLocalAudioFiles,
} from './localAudioFiles';

const mockFile = (name, options = {}) => ({
  name,
  type: options.type || '',
  webkitRelativePath: options.path || '',
});

test('recognizes popular audio formats and rejects unrelated files', () => {
  expect(isPotentialAudioFile(mockFile('song.MP3'))).toBe(true);
  expect(isPotentialAudioFile(mockFile('master.flac'))).toBe(true);
  expect(isPotentialAudioFile(mockFile('recording', { type: 'audio/ogg' }))).toBe(true);
  expect(isPotentialAudioFile(mockFile('cover.jpg', { type: 'image/jpeg' }))).toBe(false);
  expect(isPotentialAudioFile(mockFile('.hidden.mp3'))).toBe(false);
});

test('keeps folder imports in natural path order', () => {
  const tenth = mockFile('10 - Finale.mp3', { path: 'Tape/Disc 1/10 - Finale.mp3' });
  const second = mockFile('02 - Middle.wav', { path: 'Tape/Disc 1/02 - Middle.wav' });
  const first = mockFile('01 - Start.flac', { path: 'Tape/Disc 1/01 - Start.flac' });
  const cover = mockFile('cover.png', { path: 'Tape/cover.png', type: 'image/png' });
  const result = prepareLocalAudioFiles([tenth, cover, second, first]);

  expect(result.accepted).toEqual([first, second, tenth]);
  expect(result.rejected).toEqual([cover]);
  expect(getSelectedFolderName(result.accepted)).toBe('Tape');
});

test('derives readable artist and title from common filenames', () => {
  expect(getLocalAudioMetadata(mockFile('01 - Boards of Canada - Roygbiv.flac'))).toEqual({
    artists: 'Boards of Canada',
    title: 'Roygbiv',
  });
  expect(getLocalAudioMetadata(mockFile('Music Has the Right to Children.wav'))).toEqual({
    artists: '',
    title: 'Music Has the Right to Children',
  });
});
