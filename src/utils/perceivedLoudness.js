import { yieldAudioWork } from './audioWorkYield.js';

// Stereo/mono BS.1770 loudness: K-weighting, channel-energy sum and 400 ms
// blocks with 75% overlap, absolute -70 LUFS and relative -10 LU gating.
// Measurement only: these filters never change the exported audio.
// https://www.itu.int/rec/R-REC-BS.1770
const toLufs = energy => energy > 0 ? -0.691 + 10 * Math.log10(energy) : null;
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;

export const kWeightingCoefficients = sampleRate => {
  if (!Number.isFinite(sampleRate) || sampleRate < 8000) throw new Error('Unsupported loudness measurement sample rate.');
  const k = Math.tan(Math.PI * 1681.974450955533 / sampleRate);
  const q = 0.7071752369554196;
  const high = Math.pow(10, 3.999843853973347 / 20);
  const middle = Math.pow(high, 0.4996667741545416);
  const denominator = 1 + k / q + k * k;
  const shelf = { b: [(high + middle * k / q + k * k) / denominator,
    2 * (k * k - high) / denominator, (high - middle * k / q + k * k) / denominator],
    a: [2 * (k * k - 1) / denominator, (1 - k / q + k * k) / denominator] };
  const r = Math.tan(Math.PI * 38.13547087602444 / sampleRate);
  const d = 1 + r / 0.5003270373238773 + r * r;
  return [shelf, { b: [1, -2, 1], a: [2 * (r * r - 1) / d, (1 - r / 0.5003270373238773 + r * r) / d] }];
};

export const analyzePerceivedLoudness = async buffer => {
  if (![1, 2].includes(buffer.numberOfChannels)) throw new Error('Recording loudness requires mono or stereo audio.');
  const [shelf, highPass] = kWeightingCoefficients(buffer.sampleRate);
  const [b0, b1, b2] = shelf.b;
  const [a1, a2] = shelf.a;
  const [h1, h2] = highPass.a;
  const step = Math.max(1, Math.round(buffer.sampleRate * 0.1));
  const energies = new Float64Array(Math.ceil(buffer.length / step));
  let peak = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    let shelf0 = 0, shelf1 = 0, high0 = 0, high1 = 0;
    // Accumulate per 100 ms bucket: no allocations or coefficient lookups in
    // the sample loop, while retaining every sample and identical filtering.
    for (let bucket = 0; bucket < energies.length; bucket += 1) {
      let energy = 0;
      const end = Math.min(buffer.length, (bucket + 1) * step);
      for (let frame = bucket * step; frame < end; frame += 1) {
        const input = data[frame];
        if (!Number.isFinite(input)) throw new Error('Audio contains invalid samples.');
        peak = Math.max(peak, Math.abs(input));
        const pre = b0 * input + shelf0;
        shelf0 = b1 * input - a1 * pre + shelf1;
        shelf1 = b2 * input - a2 * pre;
        const filtered = pre + high0;
        high0 = -2 * pre - h1 * filtered + high1;
        high1 = pre - h2 * filtered;
        energy += filtered * filtered;
      }
      energies[bucket] += energy;
      if ((bucket + 1) % 128 === 0) await yieldAudioWork();
    }
  }
  const blocks = [];
  // Incomplete 400 ms blocks are excluded for normal-length songs.
  for (let start = 0; (start + 4) * step <= buffer.length; start += 1) {
    blocks.push((energies[start] + energies[start + 1] + energies[start + 2] + energies[start + 3]) / (4 * step));
  }
  // Short previews/test tones still have a well-defined measurement.
  if (!blocks.length && buffer.length) blocks.push(Array.from(energies).reduce((sum, value) => sum + value, 0) / buffer.length);
  const audible = blocks.filter(energy => toLufs(energy) !== null && toLufs(energy) > -70);
  if (!audible.length) return { integratedLufs: null, peak };
  const threshold = toLufs(mean(audible)) - 10;
  const gated = audible.filter(energy => toLufs(energy) > threshold);
  return { integratedLufs: toLufs(mean(gated)), peak };
};
