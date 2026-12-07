export const getTrackPlaybackDuration = track => Math.max(0, (track.trimEnd - track.trimStart) / track.speed);
export const CASSETTE_LEAD_IN_SECONDS = 1.5;

const chooseBestFit = (tracks, capacity, trackGap) => {
  if (!tracks.length || capacity <= 0) return new Set();

  // Treat each selected track as duration + gap, then give the side one gap back.
  // Rounding upward keeps the planner conservative: a track will never cross a side boundary.
  const adjustedCapacity = Math.max(0, Math.floor(capacity + trackGap));
  const weights = tracks.map(track => Math.max(1, Math.ceil(getTrackPlaybackDuration(track) + trackGap)));
  const reachable = new Uint8Array(adjustedCapacity + 1);
  const previousSum = new Int32Array(adjustedCapacity + 1).fill(-1);
  const previousTrack = new Int32Array(adjustedCapacity + 1).fill(-1);
  reachable[0] = 1;

  weights.forEach((weight, trackIndex) => {
    if (weight > adjustedCapacity) return;
    for (let sum = adjustedCapacity; sum >= weight; sum -= 1) {
      if (!reachable[sum] && reachable[sum - weight]) {
        reachable[sum] = 1;
        previousSum[sum] = sum - weight;
        previousTrack[sum] = trackIndex;
      }
    }
  });

  let best = adjustedCapacity;
  while (best > 0 && !reachable[best]) best -= 1;

  const selected = new Set();
  while (best > 0 && previousTrack[best] >= 0) {
    selected.add(previousTrack[best]);
    best = previousSum[best];
  }
  return selected;
};

const layOutSide = (tracks, side, startOffset, trackGap) => {
  let cursor = startOffset;
  return tracks.map((track, index) => {
    const offset = index === 0 ? startOffset : cursor + trackGap;
    const arranged = {
      ...track,
      cassetteSide: side,
      cassettePosition: index + 1,
      offset,
      fadeIn: 0,
      fadeOut: 0,
    };
    cursor = offset + getTrackPlaybackDuration(arranged);
    return arranged;
  });
};

export const getSidePlaybackDuration = (tracks, trackGap = 0) => tracks.reduce(
  (duration, track, index) => duration + getTrackPlaybackDuration(track) + (index === 0 ? 0 : trackGap),
  0
);

export const layoutCassetteSides = ({ sideA = [], sideB = [], overflow = [], tray = [] }, sideCapacity, trackGap = 0) => [
  ...layOutSide(sideA, 'A', 0, trackGap),
  ...layOutSide(sideB, 'B', sideCapacity, trackGap),
  ...layOutSide(overflow, 'overflow', sideCapacity * 2, trackGap),
  ...layOutSide(tray, 'tray', 0, 0),
];

export const arrangeTracksForCassette = (tracks, sideCapacity, trackGap = 0) => {
  if (!tracks.length) return [];

  const tray = tracks.filter(track => track.cassetteSide === 'tray').sort((a, b) => a.cassettePosition - b.cassettePosition);
  const ordered = tracks.filter(track => track.cassetteSide !== 'tray').sort((a, b) => (a.sourceOrder ?? 0) - (b.sourceOrder ?? 0));
  const musicCapacity = Math.max(0, sideCapacity - CASSETTE_LEAD_IN_SECONDS);
  const sideAIndexes = chooseBestFit(ordered, musicCapacity, trackGap);
  const sideA = ordered.filter((_, index) => sideAIndexes.has(index));
  const remaining = ordered.filter((_, index) => !sideAIndexes.has(index));
  const sideBIndexes = chooseBestFit(remaining, musicCapacity, trackGap);
  const sideB = remaining.filter((_, index) => sideBIndexes.has(index));
  const overflow = remaining.filter((_, index) => !sideBIndexes.has(index));

  return layoutCassetteSides({ sideA, sideB, overflow, tray }, sideCapacity, trackGap);
};

// Keep the existing cassette program untouched when a playlist gains songs.
// Only the newcomers are packed into the remaining space on each side.
export const appendTracksToCassette = (existingTracks, newTracks, sideCapacity, trackGap = 0) => {
  if (!newTracks.length) return existingTracks;
  if (!existingTracks.length) return arrangeTracksForCassette(newTracks, sideCapacity, trackGap);

  const byPosition = (a, b) => a.cassettePosition - b.cassettePosition;
  const sideA = existingTracks.filter(track => track.cassetteSide === 'A').sort(byPosition);
  const sideB = existingTracks.filter(track => track.cassetteSide === 'B').sort(byPosition);
  const overflow = existingTracks.filter(track => track.cassetteSide === 'overflow').sort(byPosition);
  const freeSpace = sideTracks => Math.max(0, sideCapacity - CASSETTE_LEAD_IN_SECONDS - getSidePlaybackDuration(sideTracks, trackGap) - (sideTracks.length ? trackGap : 0));
  const orderedNew = [...newTracks].sort((a, b) => (a.sourceOrder ?? 0) - (b.sourceOrder ?? 0));
  const sideAIndexes = chooseBestFit(orderedNew, freeSpace(sideA), trackGap);
  const sideANew = orderedNew.filter((_, index) => sideAIndexes.has(index));
  const remaining = orderedNew.filter((_, index) => !sideAIndexes.has(index));
  const sideBIndexes = chooseBestFit(remaining, freeSpace(sideB), trackGap);
  const sideBNew = remaining.filter((_, index) => sideBIndexes.has(index));
  const overflowNew = remaining.filter((_, index) => !sideBIndexes.has(index));

  const append = (placed, incoming, side, sideStart) => {
    let cursor = placed.length
      ? placed[placed.length - 1].offset + getTrackPlaybackDuration(placed[placed.length - 1]) + trackGap
      : sideStart;
    return incoming.map((track, index) => {
      const arranged = { ...track, cassetteSide: side, cassettePosition: placed.length + index + 1, offset: cursor, fadeIn: 0, fadeOut: 0 };
      cursor += getTrackPlaybackDuration(arranged) + trackGap;
      return arranged;
    });
  };

  return [
    ...existingTracks,
    ...append(sideA, sideANew, 'A', 0),
    ...append(sideB, sideBNew, 'B', sideCapacity),
    ...append(overflow, overflowNew, 'overflow', sideCapacity * 2),
  ];
};

export const getCassetteStats = (tracks, sideCapacity) => {
  const endWithinSide = (track, sideStart) => track.offset + getTrackPlaybackDuration(track) - sideStart;
  const sideA = tracks.filter(track => track.cassetteSide === 'A');
  const sideB = tracks.filter(track => track.cassetteSide === 'B');
  const sideAUsed = sideA
    .reduce((used, track) => Math.max(used, endWithinSide(track, 0)), 0);
  const sideBUsed = sideB
    .reduce((used, track) => Math.max(used, endWithinSide(track, sideCapacity)), 0);
  const overflowUsed = tracks
    .filter(track => track.cassetteSide === 'overflow')
    .reduce((used, track) => Math.max(used, endWithinSide(track, sideCapacity * 2)), 0);

  return {
    sideAUsed: sideAUsed + (sideA.length ? CASSETTE_LEAD_IN_SECONDS : 0),
    sideBUsed: sideBUsed + (sideB.length ? CASSETTE_LEAD_IN_SECONDS : 0),
    overflowUsed,
    overflowCount: tracks.filter(track => track.cassetteSide === 'overflow').length,
    programDuration: sideAUsed + sideBUsed + overflowUsed + (sideA.length ? CASSETTE_LEAD_IN_SECONDS : 0) + (sideB.length ? CASSETTE_LEAD_IN_SECONDS : 0),
  };
};
