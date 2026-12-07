// Read-only verification of actual browser-exported 16-bit stereo WAVs.
// Measures whole-song LUFS and the legacy sustained RMS, song by song.
import { open, writeFile } from 'node:fs/promises';
import { analyzeBufferLevel } from '../src/utils/levelMatching.js';
import { analyzePerceivedLoudness } from '../src/utils/perceivedLoudness.js';

const [sideAPath, sideBPath, reportPath] = process.argv.slice(2);
if (!sideAPath || !sideBPath) throw new Error('Usage: node scripts/measure-recording-wavs.mjs Side_A.wav Side_B.wav [report.json]');
const response = await fetch('http://localhost:3001/api/mixer');
if (!response.ok) throw new Error('The mixer host is unavailable.');
const { state } = await response.json();
const sideCapacity = state.tapeSettings.tapeMinutes * 30;
const report = { sides: [], songs: [] };

for (const [side, filePath] of [['A', sideAPath], ['B', sideBPath]]) {
  const file = await open(filePath, 'r');
  try {
    const header = Buffer.alloc(44);
    await file.read(header, 0, 44, 0);
    if (header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WAVE'
      || header.readUInt16LE(20) !== 1 || header.readUInt16LE(22) !== 2 || header.readUInt16LE(34) !== 16
      || header.toString('ascii', 36, 40) !== 'data') throw new Error(`Unsupported export header: ${filePath}`);
    const sampleRate = header.readUInt32LE(24);
    const frames = header.readUInt32LE(40) / 4;
    let peak = 0, energy = 0, samples = 0;
    const chunk = Buffer.alloc(4 * 65536);
    for (let frame = 0; frame < frames; frame += 65536) {
      const bytes = Math.min(65536, frames - frame) * 4;
      const { bytesRead } = await file.read(chunk, 0, bytes, 44 + frame * 4);
      if (bytesRead !== bytes) throw new Error('Truncated WAV data.');
      for (let position = 0; position < bytes; position += 2) {
        const pcm = chunk.readInt16LE(position);
        const sample = pcm / (pcm < 0 ? 32768 : 32767);
        peak = Math.max(peak, Math.abs(sample));
        energy += sample * sample;
        samples += 1;
      }
    }
    report.sides.push({ side, filePath, duration: frames / sampleRate,
      peakDb: peak ? 20 * Math.log10(peak) : null, rmsDb: energy ? 10 * Math.log10(energy / samples) : null });
    const tracks = state.tracks.filter(track => track.cassetteSide === side).sort((a, b) => a.cassettePosition - b.cassettePosition);
    for (const track of tracks) {
      const start = Math.round((track.offset - (side === 'B' ? sideCapacity : 0)) * sampleRate);
      const length = Math.min(frames - start, Math.round((track.trimEnd - track.trimStart) / track.speed * sampleRate));
      if (start < 0 || length <= 0) throw new Error(`Invalid recording range: ${track.title}`);
      const pcm = Buffer.alloc(length * 4);
      const { bytesRead } = await file.read(pcm, 0, pcm.length, 44 + start * 4);
      if (bytesRead !== pcm.length) throw new Error(`Incomplete song: ${track.title}`);
      const channels = [new Float32Array(length), new Float32Array(length)];
      for (let frame = 0; frame < length; frame += 1) {
        for (let channel = 0; channel < 2; channel += 1) {
          const sample = pcm.readInt16LE(frame * 4 + channel * 2);
          channels[channel][frame] = sample / (sample < 0 ? 32768 : 32767);
        }
      }
      const songBuffer = { length, duration: length / sampleRate, sampleRate,
        numberOfChannels: 2, getChannelData: channel => channels[channel] };
      const perceived = await analyzePerceivedLoudness(songBuffer);
      const level = analyzeBufferLevel({ length, duration: length / sampleRate, sampleRate,
        numberOfChannels: 2, getChannelData: channel => channels[channel] });
      report.songs.push({ side, position: track.cassettePosition, title: track.title,
        integratedLufs: perceived.integratedLufs, loudnessDb: level.loudRms ? 20 * Math.log10(level.loudRms) : null,
        peakDb: level.peak ? 20 * Math.log10(level.peak) : null });
    }
  } finally { await file.close(); }
}
if (reportPath) await writeFile(reportPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
