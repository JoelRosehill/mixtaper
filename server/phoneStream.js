const LEAD_IN_SECONDS = 1.5;
const SAMPLE_RATE = 44100;
const EQ_BANDS = [
  ['eq60', 'bass=f=60'],
  ['eq150', 'equalizer=f=150:t=q:w=1.05'],
  ['eq400', 'equalizer=f=400:t=q:w=1.05'],
  ['eq1k', 'equalizer=f=1000:t=q:w=1.05'],
  ['eq2k4', 'equalizer=f=2400:t=q:w=1.05'],
  ['eq6k', 'equalizer=f=6000:t=q:w=1.05'],
  ['eq15k', 'treble=f=15000'],
];

const clamp = (value, min, max) => Math.min(max, Math.max(min, Number(value) || 0));
const number = value => Number(value).toFixed(6);

function phoneMakeup(tracks, settings) {
  const master = Math.pow(10, clamp(settings.outputGain, -24, 12) / 20);
  const maxEqBoost = settings.enabled === false ? 0 : 1 + Math.max(0, ...EQ_BANDS.map(([key]) => clamp(settings[key], -12, 12)));
  const programPeak = Math.max(0, ...tracks.map(track =>
    Math.max(0, Number(track.levelPeak ?? 1)) * Math.max(0, Number(track.volume ?? 1))));
  const estimatedPeak = programPeak * master * Math.pow(10, maxEqBoost / 20);
  return estimatedPeak > 0 ? Math.min(4, 0.88 / estimatedPeak) : 1;
}

function buildPhoneStream(tracks, settings = {}, strength = 1, gapSeconds = 2, referenceTracks = tracks, sideCapacity = Infinity) {
  if (!tracks.length || tracks.length > 100) throw new Error('Choose a side with 1–100 songs.');
  const filters = [`anullsrc=r=${SAMPLE_RATE}:cl=stereo,atrim=duration=${LEAD_IN_SECONDS},asetpts=PTS-STARTPTS[lead]`];
  const segments = ['[lead]'];
  const timeline = [];
  let position = LEAD_IN_SECONDS;
  const gap = clamp(gapSeconds, 0, 10);
  const makeup = phoneMakeup(referenceTracks, settings);

  tracks.forEach((track, index) => {
    const start = clamp(track.trimStart, 0, 86400);
    const end = clamp(track.trimEnd, start + 0.01, 86400);
    const speed = clamp(track.speed || 1, 0.5, 2);
    const gain = Math.max(0, Number(track.volume ?? 1)) * makeup * clamp(strength, 0, 1);
    const pan = clamp(track.pan, -1, 1);
    const left = pan > 0 ? 1 - pan : 1;
    const right = pan < 0 ? 1 + pan : 1;
    const duration = (end - start) / speed;
    const fadeDuration = Math.min(1, duration);
    filters.push(`[${index}:a]atrim=start=${number(start)}:end=${number(end)},asetpts=PTS-STARTPTS,aresample=${SAMPLE_RATE},aformat=channel_layouts=stereo,atempo=${number(speed)},afade=t=out:st=${number(duration - fadeDuration)}:d=${number(fadeDuration)}:curve=tri,volume=${number(gain)},pan=stereo|c0=${number(left)}*c0|c1=${number(right)}*c1[t${index}]`);
    segments.push(`[t${index}]`);
    timeline.push({ id: track.id, title: track.title, artist: track.artist, start: position, end: position + duration });
    position += duration;
    if (index < tracks.length - 1 && gap > 0) {
      filters.push(`anullsrc=r=${SAMPLE_RATE}:cl=stereo,atrim=duration=${number(gap)},asetpts=PTS-STARTPTS[g${index}]`);
      segments.push(`[g${index}]`);
      position += gap;
    }
  });

  if (position > sideCapacity + 1e-7) throw new Error('This side is too long for the cassette. Shorten the gaps or remove a song before recording.');

  const effects = settings.enabled === false ? [] : EQ_BANDS.flatMap(([key, filter]) => {
    const gain = clamp(settings[key], -12, 12);
    return gain ? [`${filter}:g=${number(gain)}`] : [];
  });
  const master = Math.pow(10, clamp(settings.outputGain, -24, 12) / 20);
  filters.push(`${segments.join('')}concat=n=${segments.length}:v=0:a=1,${[...effects, `volume=${number(master)}`, 'alimiter=limit=0.95:attack=5:release=50:level=0'].join(',')}[out]`);

  const inputArgs = tracks.flatMap(track => ['-i', track.audioFile]);
  return {
    args: ['-nostdin', '-hide_banner', '-loglevel', 'error', ...inputArgs, '-filter_complex', filters.join(';'), '-map', '[out]', '-c:a', 'libmp3lame', '-b:a', '320k', '-ar', String(SAMPLE_RATE), '-ac', '2', '-f', 'mp3', 'pipe:1'],
    timeline,
    duration: position,
    leadIn: LEAD_IN_SECONDS,
    makeup,
  };
}

module.exports = { buildPhoneStream, LEAD_IN_SECONDS };
