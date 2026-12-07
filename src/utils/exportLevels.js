import { yieldAudioWork } from './audioWorkYield.js';
export const WAV_PEAK_CEILING = 1;
const CHUNK_FRAMES = 1048576;
const yieldToUi = yieldAudioWork;

// Measure after all EQ, fades and output gain. One gain for both sides keeps
// their balance intact; per-side peak normalization would change that balance.
export const maximizeRenderedProgram = async (buffers, onProgress = () => {}, { ceiling = WAV_PEAK_CEILING, allowBoost = true } = {}) => {
  if (!Number.isFinite(ceiling) || ceiling <= 0 || ceiling > 1) throw new Error('Invalid export peak ceiling.');
  const channels = buffers.filter(Boolean).flatMap(buffer => Array.from(
    { length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index)
  ));
  let peak = 0;
  onProgress('Measuring final WAV peaks after EQ…');
  for (const data of channels) {
    for (let start = 0; start < data.length; start += CHUNK_FRAMES) {
      const end = Math.min(data.length, start + CHUNK_FRAMES);
      for (let frame = start; frame < end; frame += 1) {
        if (!Number.isFinite(data[frame])) throw new Error('The rendered audio contains invalid samples. No WAV was exported.');
        peak = Math.max(peak, Math.abs(data[frame]));
      }
      await yieldToUi();
    }
  }
  const gain = peak > 0 ? Math.min(allowBoost ? Infinity : 1, ceiling / peak) : 1;
  onProgress('Checking final headroom for both cassette sides…');
  for (const data of channels) {
    for (let start = 0; start < data.length; start += CHUNK_FRAMES) {
      const end = Math.min(data.length, start + CHUNK_FRAMES);
      for (let frame = start; frame < end; frame += 1) data[frame] *= gain;
      await yieldToUi();
    }
  }
  return { gain, gainDb: 20 * Math.log10(gain), inputPeak: peak, peak: peak * gain };
};
