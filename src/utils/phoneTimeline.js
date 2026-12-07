import { CASSETTE_LEAD_IN_SECONDS } from './cassettePlanner';
export const PHONE_LEAD_IN = CASSETTE_LEAD_IN_SECONDS;

export const buildPhoneTimeline = (tracks, gapSeconds = 2) => {
  const timeline = [];
  let position = PHONE_LEAD_IN;
  tracks.forEach((track, index) => {
    const duration = Math.max(0, (track.trimEnd - track.trimStart) / (track.speed || 1));
    timeline.push({ track, index, start: position, end: position + duration });
    position += duration + (index < tracks.length - 1 ? gapSeconds : 0);
  });
  return timeline;
};
