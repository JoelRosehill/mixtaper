import { CASSETTE_LEAD_IN_SECONDS, getTrackPlaybackDuration, layoutCassetteSides } from './cassettePlanner';

const groupedTracks = tracks => {
  const side = name => tracks.filter(track => track.cassetteSide === name).sort((a, b) => a.cassettePosition - b.cassettePosition);
  return { sideA: side('A'), sideB: side('B'), overflow: side('overflow'), tray: side('tray') };
};

export const getGapBudget = (tracks, sideCapacity, gap) => {
  const sides = ['A', 'B'].map(side => {
    const songs = tracks.filter(track => track.cassetteSide === side);
    const music = songs.reduce((sum, track) => sum + getTrackPlaybackDuration(track), 0);
    const gaps = Math.max(0, songs.length - 1);
    const lead = songs.length ? CASSETTE_LEAD_IN_SECONDS : 0;
    return { side, songs: songs.length, music, gaps, silence: gaps * gap, free: sideCapacity - music - lead - gaps * gap,
      maxGap: music + lead > sideCapacity ? 0 : gaps ? (sideCapacity - music - lead) / gaps : 5 };
  });
  const maxGap = Math.max(0, Math.min(5, Math.floor((Math.min(...sides.map(side => side.maxGap)) + 1e-7) * 2) / 2));
  return { sides, maxGap };
};

export const changeCassetteGap = (tracks, sideCapacity, gap) => {
  const budget = getGapBudget(tracks, sideCapacity, gap);
  const blockedSide = budget.sides.find(side => side.free < -1e-7);
  if (blockedSide) return { ok: false, tracks, blockedSide, maxGap: budget.maxGap };
  return { ok: true, tracks: layoutCassetteSides(groupedTracks(tracks), sideCapacity, gap), ...budget };
};

// Old saves may have a declared gap that disagrees with their offsets. Repair
// offsets from the single declared setting, keeping song gains, sides, and order.
export const repairMixerTiming = (tracks, sideCapacity, savedGap = 2) => {
  const gap = Number.isFinite(savedGap) ? Math.max(0, Math.min(5, savedGap)) : 2;
  const maxGap = getGapBudget(tracks, sideCapacity, gap).maxGap;
  const fittedGap = Math.min(gap, maxGap);
  return { tracks: layoutCassetteSides(groupedTracks(tracks), sideCapacity, fittedGap), gap: fittedGap };
};

export const consumeTimelineSkip = (skipRef, key) => {
  const previous = skipRef.current;
  skipRef.current = null;
  return previous === key;
};
