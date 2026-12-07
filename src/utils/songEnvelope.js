export const SONG_FADE_OUT_SECONDS = 1;

// All transports reach silence at the same trimmed song boundary. Negative
// starts occur in cropped previews; begin at the correct point in the envelope.
export const scheduleSongGain = (parameter, start, end, volume, fadeIn = 0, now = 0) => {
  const duration = Math.max(0, end - start);
  const fadeOut = Math.min(SONG_FADE_OUT_SECONDS, duration);
  const fadeStart = end - fadeOut;
  const first = Math.max(now, start);
  if (end <= first || !duration) return;
  const incoming = Math.min(Math.max(0, fadeIn), duration - fadeOut);
  const initial = first >= fadeStart ? volume * (end - first) / fadeOut
    : incoming && first < start + incoming ? volume * (first - start) / incoming : volume;
  parameter.setValueAtTime(initial, first);
  if (incoming && start + incoming > first) parameter.linearRampToValueAtTime(volume, start + incoming);
  if (fadeStart > first) parameter.setValueAtTime(volume, fadeStart);
  parameter.linearRampToValueAtTime(0, end);
};
