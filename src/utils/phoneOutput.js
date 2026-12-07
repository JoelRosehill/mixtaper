import { EQ_BANDS } from './audioEngine';

const MAX_MAKEUP = 4;
const SAFE_PEAK = 0.88;

export const calculatePhoneOutput = (track, settings = {}, strength = 1, referenceTracks = [track]) => {
  const sourcePeak = Math.max(0, Number(track.levelPeak ?? 1));
  const trackVolume = Math.max(0, Number(track.volume ?? 1));
  const masterGain = Math.pow(10, (Number(settings.outputGain) || 0) / 20);
  // A broad reserve based on the strongest band is more useful than adding
  // every band as though all seven peaked at the same frequency. The final
  // safety limiter handles any overlapping-filter overs.
  const eqBoostDb = settings.enabled === false ? 0 : 1 + Math.max(
    0, ...EQ_BANDS.map(band => Number(settings[band.key]) || 0)
  );
  const eqBoost = Math.pow(10, eqBoostDb / 20);
  // A single boost for the whole cassette preserves both matched loudness and
  // intentional manual differences, including across the physical side flip.
  const programPeak = Math.max(0, ...referenceTracks.map(item =>
    Math.max(0, Number(item.levelPeak ?? 1)) * Math.max(0, Number(item.volume ?? 1))));
  const referencePeak = programPeak * masterGain * eqBoost;
  const existingPeak = sourcePeak * trackVolume * masterGain * eqBoost;
  const makeup = referencePeak > 0 ? Math.min(MAX_MAKEUP, SAFE_PEAK / referencePeak) : 1;
  const boundedStrength = Math.max(0, Math.min(1, Number(strength) || 0));
  return {
    gain: trackVolume * makeup * boundedStrength,
    makeupDb: 20 * Math.log10(Math.max(makeup, 0.0001)),
    predictedPeak: existingPeak * makeup * boundedStrength,
  };
};
