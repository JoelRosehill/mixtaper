import { CASSETTE_LEAD_IN_SECONDS, getSidePlaybackDuration, layoutCassetteSides } from './cassettePlanner';

// Parking is an arrangement edit, not a removal: keep audio, levels and source IDs.
export const moveCassetteTrack = (tracks, trackId, targetSide, sideCapacity, gap, targetIndex = null) => {
  const track = tracks.find(item => item.id === trackId);
  const key = { A: 'sideA', B: 'sideB', overflow: 'overflow', tray: 'tray' }[targetSide];
  if (!track || !key) return { ok: false, tracks, shortfall: 0 };
  const group = side => tracks.filter(item => item.id !== trackId && item.cassetteSide === side)
    .sort((a, b) => a.cassettePosition - b.cassettePosition);
  const groups = { sideA: group('A'), sideB: group('B'), overflow: group('overflow'), tray: group('tray') };
  const index = targetIndex === null ? groups[key].length : Math.max(0, Math.min(targetIndex, groups[key].length));
  groups[key].splice(index, 0, track);
  const shortfall = ['A', 'B'].includes(targetSide)
    ? getSidePlaybackDuration(groups[key], gap) + CASSETTE_LEAD_IN_SECONDS - sideCapacity : 0;
  if (shortfall > 1e-7) return { ok: false, tracks, track, shortfall };
  return { ok: true, track, tracks: layoutCassetteSides(groups, sideCapacity, gap) };
};
