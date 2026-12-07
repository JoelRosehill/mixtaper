import { analyzePerceivedLoudness, kWeightingCoefficients } from './perceivedLoudness';
import { withRecordingDefaults } from './recordingLoudness';

const tone = (hz, amplitude = 0.1, duration = 2, rate = 48000, channels = 1) => {
  const data = Float32Array.from({ length: Math.round(duration * rate) }, (_, i) => amplitude * Math.sin(2 * Math.PI * hz * i / rate));
  return { length: data.length, sampleRate: rate, duration, numberOfChannels: channels, getChannelData: () => data };
};

test('K-weighting agrees with the ITU 48 kHz reference coefficients', () => {
  const [shelf, highPass] = kWeightingCoefficients(48000);
  expect(shelf.b[0]).toBeCloseTo(1.53512485958697, 10);
  expect(shelf.a[0]).toBeCloseTo(-1.69065929318241, 10);
  expect(highPass.a[0]).toBeCloseTo(-1.99004745483398, 10);
});

test('997 Hz mono reference and stereo channel summation work at 44.1 and 48 kHz', async () => {
  for (const rate of [44100, 48000]) {
    const mono = await analyzePerceivedLoudness(tone(997, 0.1, 2, rate));
    const stereo = await analyzePerceivedLoudness(tone(997, 0.1, 2, rate, 2));
    expect(mono.integratedLufs).toBeCloseTo(-23.01, 1);
    expect(stereo.integratedLufs - mono.integratedLufs).toBeCloseTo(3.0103, 3);
  }
});

test('equal RMS does not falsely equate bass-heavy music and upper-mid music', async () => {
  const bass = await analyzePerceivedLoudness(tone(80));
  const mid = await analyzePerceivedLoudness(tone(5000));
  expect(mid.integratedLufs - bass.integratedLufs).toBeGreaterThan(4);
});

test('whole audible song is measured, but blank pauses do not lower its loudness', async () => {
  const base = tone(997, 0.1, 4);
  const samples = new Float32Array(base.length * 3);
  samples.set(base.getChannelData());
  const original = await analyzePerceivedLoudness(base);
  const silentTail = await analyzePerceivedLoudness({ ...base, length: samples.length, getChannelData: () => samples });
  expect(silentTail.integratedLufs).toBeCloseTo(original.integratedLufs, 0);
  const uneven = tone(997, 0.1, 4);
  uneven.getChannelData().forEach((value, i, data) => { if (i < data.length * 0.8) data[i] *= 0.5; });
  expect((await analyzePerceivedLoudness(uneven)).integratedLufs).toBeLessThan(original.integratedLufs - 3);
  expect((await analyzePerceivedLoudness(tone(997, 0))).integratedLufs).toBeNull();
});

test('legacy RMS settings migrate to the maximum perceptual preset without altering other settings', () => {
  expect(withRecordingDefaults({ eq60: 5, recordingLoudnessDb: -12 })).toEqual({ eq60: 5,
    recordingLoudnessDb: -12, balanceWav: true, recordingTargetLufs: -9 });
  expect(withRecordingDefaults({ balanceWav: false, recordingTargetLufs: -14 })).toEqual({ balanceWav: false, recordingTargetLufs: -14 });
});
