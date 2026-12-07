import { getPendingPlaylistTracks } from './playlistMixer';

test('returns only newly added playable songs from the same playlist', () => {
  const project = { id: 'playlist-one', tracks: [
    { id: 'song-a', audioUrl: '/a' },
    { id: 'song-b', audioUrl: '/b' },
    { id: 'song-c', audioUrl: null },
  ] };
  const mixerTracks = [
    { sourcePlaylistId: 'playlist-one', sourceTrackId: 'song-a' },
    { sourcePlaylistId: 'other-playlist', sourceTrackId: 'song-b' },
  ];

  expect(getPendingPlaylistTracks(project, mixerTracks).map(track => track.id)).toEqual(['song-b']);
  expect(getPendingPlaylistTracks(project, [
    ...mixerTracks, { sourcePlaylistId: 'playlist-one', sourceTrackId: 'song-b' },
  ])).toEqual([]);
});
