const express = require('express');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const { buildPhoneStream } = require('./phoneStream');

const app = express();
const port = Number(process.env.MIXTAPER_API_PORT || 3001);
const projectRoot = path.resolve(__dirname, '..');
const playlistsRoot = path.join(projectRoot, 'playlists');
const jobsRoot = path.join(projectRoot, '.playlist-jobs');
const sharedMixerRoot = path.join(projectRoot, 'shared-mixer');
const sharedAudioRoot = path.join(sharedMixerRoot, 'tracks');
const sharedMixerFile = path.join(sharedMixerRoot, 'mixer.json');
const spotdlExecutable = process.platform === 'win32'
  ? path.join(projectRoot, '.tools', 'spotdl.exe')
  : 'spotdl';
const ffmpegExecutable = process.env.MIXTAPER_FFMPEG || (process.platform === 'win32'
  ? path.join(os.homedir(), '.spotdl', 'ffmpeg.exe')
  : 'ffmpeg');
const audioExtensions = new Set(['.mp3', '.m4a', '.aac', '.flac', '.ogg', '.oga', '.opus', '.wav', '.wave', '.webm', '.mp4', '.aif', '.aiff']);
const jobs = new Map();
const finishedPhases = new Set(['complete', 'partial', 'failed']);
const mixerListeners = new Set();
let sharedMixer = { revision: 0, updatedAt: null, state: { tracks: [], tapeSettings: null, trackPause: 2, trimSilence: true, manualOrder: false } };

app.use(express.json({ limit: '5mb' }));
app.use((request, response, next) => {
  const origin = request.headers.origin;
  if (origin) {
    try {
      const parsed = new URL(origin);
      if (parsed.port === '3000' && parsed.hostname === request.hostname) response.setHeader('Access-Control-Allow-Origin', origin);
    } catch { /* Invalid origins are not allowed. */ }
  }
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  response.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS');
  if (request.method === 'OPTIONS') return response.sendStatus(204);
  next();
});

function cleanAnsi(value) {
  return value.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r/g, '').trim();
}

function sanitizeName(value) {
  const safe = String(value || '')
    .normalize('NFKD')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return safe || 'Spotify Playlist';
}

function folderSlug(value) {
  return sanitizeName(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 54) || 'spotify-playlist';
}

function sanitizeTrackField(value, fallback) {
  const safe = String(value || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return safe || fallback;
}

function projectDirectoryFor(projectId) {
  const id = String(projectId || '');
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(id)) {
    const error = new Error('Invalid playlist id.');
    error.status = 400;
    throw error;
  }
  return path.join(playlistsRoot, id);
}

function audioPathFor(projectDirectory, relativePath) {
  const resolvedProject = path.resolve(projectDirectory);
  const resolvedAudio = path.resolve(projectDirectory, String(relativePath || ''));
  if (!resolvedAudio.startsWith(`${resolvedProject}${path.sep}`)) {
    const error = new Error('Invalid track path.');
    error.status = 400;
    throw error;
  }
  return resolvedAudio;
}

function isSpotifyPlaylist(value) {
  if (/^spotify:playlist:[A-Za-z0-9]+$/.test(value)) return true;
  try {
    const parsed = new URL(value);
    return ['open.spotify.com', 'www.open.spotify.com'].includes(parsed.hostname)
      && /^\/playlist\/[A-Za-z0-9]+/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function getPlaylistName(songs) {
  for (const song of songs) {
    const value = song.list_name || song.listName;
    if (Array.isArray(value) && value[0]) return sanitizeName(value[0]);
    if (typeof value === 'string' && value.trim()) return sanitizeName(value);
  }
  return 'Spotify Playlist';
}

function normalizeSong(song, index) {
  const artists = Array.isArray(song.artists)
    ? song.artists.join(', ')
    : song.artists || song.artist || 'Unknown artist';

  return {
    id: crypto.randomUUID(),
    position: Number(song.list_position || song.listPosition || index + 1),
    title: song.name || song.title || `Track ${index + 1}`,
    artists,
    album: song.album_name || song.album || '',
    coverUrl: song.cover_url || song.coverUrl || '',
    duration: song.duration || 0,
    spotifyUrl: song.url || song.spotify_url || '',
    audioPath: null,
  };
}

async function writeJson(filePath, data) {
  await fsp.writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

async function readManifest(projectId) {
  const filePath = path.join(projectDirectoryFor(projectId), 'playlist.json');
  const manifest = JSON.parse(await fsp.readFile(filePath, 'utf8'));
  // Older projects predate per-song IDs. Derive stable IDs until their next
  // normal save persists them; reading a playlist must not rewrite it.
  manifest.tracks = manifest.tracks.map((track, index) => ({
    ...track,
    id: track.id || `legacy-${crypto.createHash('sha256')
      .update(`${manifest.id}:${index}:${track.audioPath || track.spotifyUrl || track.title}`)
      .digest('hex').slice(0, 20)}`,
  }));
  return manifest;
}

async function persistManifest(manifest) {
  const projectDirectory = projectDirectoryFor(manifest.id);
  manifest.tracks = manifest.tracks.map((track, index) => ({ ...track, position: index + 1 }));
  manifest.downloadedCount = manifest.tracks.filter(track => track.audioPath).length;
  manifest.status = manifest.tracks.length === 0
    ? 'empty'
    : manifest.downloadedCount === manifest.tracks.length ? 'complete' : 'partial';
  manifest.updatedAt = new Date().toISOString();
  await writeJson(path.join(projectDirectory, 'playlist.json'), manifest);

  const playlistLines = manifest.tracks
    .filter(track => track.audioPath)
    .map(track => track.audioPath.replace(/\//g, path.sep));
  await fsp.writeFile(
    path.join(projectDirectory, 'playlist.m3u8'),
    `#EXTM3U\n${playlistLines.join('\n')}${playlistLines.length ? '\n' : ''}`,
    'utf8',
  );
  return manifest;
}

function storedAudioFilename(position, artists, title, extension) {
  const safeArtist = sanitizeTrackField(artists, 'Unknown artist');
  const safeTitle = sanitizeTrackField(title, `Track ${position}`);
  return `${String(position).padStart(2, '0')} - ${safeArtist} - ${safeTitle}${extension}`;
}

function publicManifest(manifest) {
  return {
    ...manifest,
    tracks: manifest.tracks.map((track, index) => ({
      ...track,
      audioAvailable: Boolean(track.audioPath),
      audioUrl: track.audioPath
        ? `/api/playlists/${encodeURIComponent(manifest.id)}/tracks/by-id/${encodeURIComponent(track.id)}/audio`
        : null,
    })),
  };
}

function addJobLog(job, message) {
  const cleaned = cleanAnsi(message);
  if (!cleaned) return;
  job.logs.push(cleaned);
  if (job.logs.length > 80) job.logs.shift();
  job.updatedAt = new Date().toISOString();
}

function runSpotdl(args, cwd, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(spotdlExecutable, args, {
      cwd,
      windowsHide: true,
      env: { ...process.env, PYTHONUTF8: '1' },
    });
    let stderr = '';
    let pendingOut = '';
    let pendingErr = '';

    const drain = (chunk, isError) => {
      const key = isError ? 'err' : 'out';
      let pending = key === 'err' ? pendingErr : pendingOut;
      pending += chunk.toString('utf8');
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() || '';
      if (key === 'err') pendingErr = pending;
      else pendingOut = pending;
      for (const line of lines) onLine(line);
    };

    child.stdout.on('data', chunk => drain(chunk, false));
    child.stderr.on('data', chunk => {
      stderr += chunk.toString('utf8');
      drain(chunk, true);
    });
    child.on('error', reject);
    child.on('close', code => {
      if (pendingOut) onLine(pendingOut);
      if (pendingErr) onLine(pendingErr);
      if (code === 0) resolve();
      else reject(new Error(cleanAnsi(stderr) || `spotDL exited with code ${code}.`));
    });
  });
}

async function findAudioFiles(directory) {
  const found = [];
  if (!fs.existsSync(directory)) return found;
  const entries = await fsp.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await findAudioFiles(absolute));
    else if (audioExtensions.has(path.extname(entry.name).toLowerCase())) found.push(absolute);
  }
  return found.sort((a, b) => {
    const aNumber = Number(path.basename(a).match(/^\d+/)?.[0] || Number.MAX_SAFE_INTEGER);
    const bNumber = Number(path.basename(b).match(/^\d+/)?.[0] || Number.MAX_SAFE_INTEGER);
    return aNumber - bNumber || a.localeCompare(b);
  });
}

async function attachDownloadedFiles(manifest, projectDirectory) {
  const audioFiles = await findAudioFiles(path.join(projectDirectory, 'tracks'));
  const unclaimed = [...audioFiles];
  const tracks = manifest.tracks.map(track => {
    const byPosition = unclaimed.findIndex(file => {
      const match = path.basename(file).match(/^(\d+)\s+-/);
      return match && Number(match[1]) === Number(track.position);
    });
    const selectedIndex = byPosition >= 0 ? byPosition : (unclaimed.length ? 0 : -1);
    const selected = selectedIndex >= 0 ? unclaimed.splice(selectedIndex, 1)[0] : null;
    return {
      ...track,
      audioPath: selected ? path.relative(projectDirectory, selected).replace(/\\/g, '/') : null,
    };
  });
  return { ...manifest, tracks, downloadedCount: audioFiles.length };
}

async function importPlaylist(job, url, requestedName) {
  const temporaryDirectory = path.join(jobsRoot, job.id);
  await fsp.mkdir(temporaryDirectory, { recursive: true });

  try {
    job.phase = 'extracting';
    job.message = 'Extracting titles and artists from Spotify…';
    const temporarySaveFile = path.join(temporaryDirectory, 'playlist.spotdl');
    await runSpotdl(['save', url, '--save-file', temporarySaveFile], temporaryDirectory, line => addJobLog(job, line));

    const rawSongs = JSON.parse(await fsp.readFile(temporarySaveFile, 'utf8'));
    if (!Array.isArray(rawSongs) || rawSongs.length === 0) {
      throw new Error('Spotify returned no tracks for this playlist. Make sure it is public and not empty.');
    }

    const name = sanitizeName(requestedName || getPlaylistName(rawSongs));
    const projectId = `${folderSlug(name)}-${job.id.slice(0, 8)}`;
    const projectDirectory = path.join(playlistsRoot, projectId);
    await fsp.mkdir(path.join(projectDirectory, 'tracks'), { recursive: true });
    await fsp.copyFile(temporarySaveFile, path.join(projectDirectory, 'playlist.spotdl'));

    let manifest = {
      id: projectId,
      name,
      sourceUrl: url,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status: 'downloading',
      downloadedCount: 0,
      tracks: rawSongs.map(normalizeSong).sort((a, b) => a.position - b.position),
    };
    await writeJson(path.join(projectDirectory, 'playlist.json'), manifest);

    job.projectId = projectId;
    job.tracks = manifest.tracks;
    job.phase = 'downloading';
    job.message = `Downloading ${manifest.tracks.length} tracks…`;

    await runSpotdl([
      'download',
      'playlist.spotdl',
      '--format', 'mp3',
      '--output', 'tracks/{list-position} - {artists} - {title}.{output-ext}',
      '--m3u', 'playlist.m3u8',
    ], projectDirectory, line => addJobLog(job, line));

    manifest = await attachDownloadedFiles(manifest, projectDirectory);
    manifest.status = manifest.downloadedCount === manifest.tracks.length ? 'complete' : 'partial';
    manifest.updatedAt = new Date().toISOString();
    await writeJson(path.join(projectDirectory, 'playlist.json'), manifest);

    job.phase = manifest.status;
    job.message = manifest.status === 'complete'
      ? `Downloaded all ${manifest.downloadedCount} tracks.`
      : `Downloaded ${manifest.downloadedCount} of ${manifest.tracks.length} tracks.`;
    job.downloadedCount = manifest.downloadedCount;
    job.updatedAt = new Date().toISOString();
  } catch (error) {
    job.phase = 'failed';
    job.message = error.message;
    job.updatedAt = new Date().toISOString();
    addJobLog(job, error.stack || error.message);

    if (job.projectId) {
      try {
        const projectDirectory = path.join(playlistsRoot, job.projectId);
        let manifest = await readManifest(job.projectId);
        manifest = await attachDownloadedFiles(manifest, projectDirectory);
        manifest.status = 'failed';
        manifest.error = error.message;
        manifest.updatedAt = new Date().toISOString();
        await writeJson(path.join(projectDirectory, 'playlist.json'), manifest);
      } catch {
        // Preserve the original spotDL error if recovery cannot update the manifest.
      }
    }
  } finally {
    await fsp.rm(temporaryDirectory, { recursive: true, force: true });
  }
}

app.get('/api/health', async (_request, response) => {
  const available = process.platform !== 'win32' || fs.existsSync(spotdlExecutable);
  response.json({ ok: true, spotdlAvailable: available });
});

app.get('/api/network', (_request, response) => {
  const addresses = Object.entries(os.networkInterfaces()).flatMap(([name, interfaces]) =>
    (interfaces || []).filter(item => item.family === 'IPv4' && !item.internal &&
      (/^10\./.test(item.address) || /^192\.168\./.test(item.address) ||
       /^172\.(1[6-9]|2\d|3[01])\./.test(item.address)))
      .map(item => ({ name, address: item.address })));
  addresses.sort((a, b) => Number(/virtual|vethernet|wsl|docker|tailscale/i.test(a.name)) - Number(/virtual|vethernet|wsl|docker|tailscale/i.test(b.name)));
  response.json({ addresses });
});

app.get('/api/mixer', (_request, response) => response.json(sharedMixer));

app.get('/api/mixer/events', (request, response) => {
  response.setHeader('Content-Type', 'text/event-stream');
  response.setHeader('Cache-Control', 'no-cache, no-transform');
  response.setHeader('Connection', 'keep-alive');
  response.flushHeaders();
  response.write(`data: ${sharedMixer.revision}\n\n`);
  mixerListeners.add(response);
  const heartbeat = setInterval(() => response.write(': keepalive\n\n'), 20000);
  request.on('close', () => { clearInterval(heartbeat); mixerListeners.delete(response); });
});

app.put('/api/mixer', async (request, response) => {
  const incoming = request.body?.state;
  if (!incoming || !Array.isArray(incoming.tracks) || incoming.tracks.length > 500 ||
      !Number.isInteger(request.body?.revision) || !incoming.tracks.every(track =>
        typeof track.id === 'string' && typeof track.audioUrl === 'string' && track.audioUrl.startsWith('/api/'))) {
    return response.status(400).json({ error: 'Invalid mixer state. Every song must be stored on this host.' });
  }
  if (request.body.revision !== sharedMixer.revision) return response.status(409).json(sharedMixer);
  sharedMixer = {
    revision: sharedMixer.revision + 1,
    updatedAt: new Date().toISOString(),
    state: {
      tracks: incoming.tracks,
      tapeSettings: incoming.tapeSettings || null,
      trackPause: Number.isFinite(Number(incoming.trackPause)) ? Math.max(0, Math.min(5, Number(incoming.trackPause))) : 2,
      trimSilence: incoming.trimSilence !== false,
      manualOrder: Boolean(incoming.manualOrder),
    },
  };
  await writeJson(sharedMixerFile, sharedMixer);
  for (const listener of mixerListeners) listener.write(`data: ${sharedMixer.revision}\n\n`);
  response.json(sharedMixer);
});

app.post('/api/mixer/audio', express.raw({ type: 'application/octet-stream', limit: '1gb' }), async (request, response) => {
  const filename = String(request.query.filename || 'audio.mp3');
  const extension = path.extname(filename).toLowerCase();
  if (!audioExtensions.has(extension) || !Buffer.isBuffer(request.body) || !request.body.length) {
    return response.status(400).json({ error: 'Choose a non-empty supported audio file.' });
  }
  const storedName = `${crypto.randomUUID()}${extension}`;
  await fsp.writeFile(path.join(sharedAudioRoot, storedName), request.body);
  response.status(201).json({ audioUrl: `/api/mixer/audio/${storedName}` });
});

app.get('/api/mixer/audio/:filename', (request, response) => {
  const filename = request.params.filename;
  if (!/^[0-9a-f-]{36}\.[a-z0-9]+$/i.test(filename) || !audioExtensions.has(path.extname(filename).toLowerCase())) {
    return response.sendStatus(404);
  }
  response.sendFile(path.join(sharedAudioRoot, filename));
});

async function mixerAudioFile(track) {
  const url = String(track.audioUrl || '');
  const local = url.match(/^\/api\/mixer\/audio\/([0-9a-f-]{36}\.[a-z0-9]+)$/i);
  if (local && audioExtensions.has(path.extname(local[1]).toLowerCase())) {
    return path.join(sharedAudioRoot, local[1]);
  }
  const playlist = url.match(/^\/api\/playlists\/([a-z0-9-]+)\/tracks\/by-id\/([^/]+)\/audio$/i);
  if (playlist) {
    const manifest = await readManifest(playlist[1]);
    const stored = manifest.tracks.find(item => item.id === decodeURIComponent(playlist[2]));
    if (stored?.audioPath) return audioPathFor(projectDirectoryFor(manifest.id), stored.audioPath);
  }
  throw new Error(`Audio is unavailable for ${track.title || 'a song'}.`);
}

app.get('/api/phone/side/:side/stream', async (request, response) => {
  const side = String(request.params.side).toUpperCase();
  if (side !== 'A' && side !== 'B') return response.status(400).json({ error: 'Choose Side A or B.' });
  if (process.platform === 'win32' && !fs.existsSync(ffmpegExecutable)) {
    return response.status(503).json({ error: 'FFmpeg is missing. Run npm run setup:spotdl on the host.' });
  }
  try {
    const mixerState = sharedMixer.state;
    const selected = mixerState.tracks
      .filter(track => track.cassetteSide === side)
      .sort((a, b) => a.cassettePosition - b.cassettePosition);
    if (!selected.length) return response.status(404).json({ error: `Side ${side} has no songs.` });
    const tracks = await Promise.all(selected.map(async track => {
      const audioFile = await mixerAudioFile(track);
      if (!(await fsp.stat(audioFile)).isFile()) throw new Error(`Audio is unavailable for ${track.title}.`);
      return { ...track, audioFile };
    }));
    const strength = Math.max(0, Math.min(1, Number(request.query.strength ?? 1) || 0));
    const referenceTracks = mixerState.tracks.filter(track => ['A', 'B'].includes(track.cassetteSide));
    const plan = buildPhoneStream(tracks, mixerState.tapeSettings || {}, strength, mixerState.trackPause, referenceTracks, (mixerState.tapeSettings?.tapeMinutes || 60) * 30);
    const ffmpeg = spawn(ffmpegExecutable, plan.args, { windowsHide: true });
    let stderr = '';
    ffmpeg.stderr.on('data', chunk => { stderr = `${stderr}${chunk}`.slice(-3000); });
    ffmpeg.on('error', error => {
      if (!response.headersSent) response.status(503).json({ error: `Could not start FFmpeg: ${error.message}` });
      else response.destroy(error);
    });
    ffmpeg.on('close', code => {
      if (code && !response.destroyed) {
        console.error(`Phone side stream failed: ${stderr}`);
        response.destroy(new Error('Phone side stream failed.'));
      }
    });
    response.setHeader('Content-Type', 'audio/mpeg');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    ffmpeg.stdout.pipe(response);
    response.on('close', () => { if (!ffmpeg.killed) ffmpeg.kill(); });
  } catch (error) {
    response.status(404).json({ error: error.message || 'Could not prepare this side.' });
  }
});

app.get('/api/playlists', async (_request, response) => {
  await fsp.mkdir(playlistsRoot, { recursive: true });
  const entries = await fsp.readdir(playlistsRoot, { withFileTypes: true });
  const manifests = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      manifests.push(publicManifest(await readManifest(entry.name)));
    } catch {
      // Ignore incomplete folders that do not contain a valid manifest.
    }
  }
  manifests.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  response.json(manifests);
});

app.get('/api/playlists/:id', async (request, response) => {
  response.json(publicManifest(await readManifest(request.params.id)));
});

app.post('/api/playlists', async (request, response) => {
  const url = String(request.body?.url || '').trim();
  const requestedName = String(request.body?.name || '').trim();

  if (!isSpotifyPlaylist(url)) {
    return response.status(400).json({ error: 'Enter a valid Spotify playlist URL.' });
  }
  if (process.platform === 'win32' && !fs.existsSync(spotdlExecutable)) {
    return response.status(503).json({ error: 'spotDL is not installed. Run npm run setup:spotdl first.' });
  }

  await Promise.all([
    fsp.mkdir(playlistsRoot, { recursive: true }),
    fsp.mkdir(jobsRoot, { recursive: true }),
  ]);

  const id = crypto.randomUUID();
  const job = {
    id,
    phase: 'queued',
    message: 'Queued…',
    projectId: null,
    downloadedCount: 0,
    tracks: [],
    logs: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  jobs.set(id, job);
  response.status(202).json({ jobId: id });
  setImmediate(() => importPlaylist(job, url, requestedName));
});

app.post('/api/playlists/manual', async (request, response) => {
  const name = sanitizeName(request.body?.name || 'New Playlist');
  const id = `${folderSlug(name)}-${crypto.randomUUID().slice(0, 8)}`;
  const projectDirectory = projectDirectoryFor(id);
  await fsp.mkdir(path.join(projectDirectory, 'tracks'), { recursive: true });
  const manifest = await persistManifest({
    id,
    name,
    sourceUrl: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'empty',
    downloadedCount: 0,
    tracks: [],
  });
  response.status(201).json(publicManifest(manifest));
});

app.patch('/api/playlists/:id', async (request, response) => {
  const manifest = await readManifest(request.params.id);
  manifest.name = sanitizeName(request.body?.name || manifest.name);
  await persistManifest(manifest);
  response.json(publicManifest(manifest));
});

app.delete('/api/playlists/:id', async (request, response) => {
  const activeJob = [...jobs.values()].find(job => job.projectId === request.params.id && !finishedPhases.has(job.phase));
  if (activeJob) return response.status(409).json({ error: 'Wait for this playlist import to finish before deleting it.' });
  await readManifest(request.params.id);
  await fsp.rm(projectDirectoryFor(request.params.id), { recursive: true, force: true });
  response.status(204).end();
});

app.post(
  '/api/playlists/:id/tracks',
  express.raw({ type: 'application/octet-stream', limit: '1gb' }),
  async (request, response) => {
    if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
      return response.status(400).json({ error: 'Choose a non-empty audio file.' });
    }

    const manifest = await readManifest(request.params.id);
    const originalFilename = String(request.query.filename || 'track.mp3');
    const extension = path.extname(originalFilename).toLowerCase();
    if (!audioExtensions.has(extension)) {
      return response.status(415).json({ error: `Unsupported audio format: ${extension || 'unknown'}.` });
    }

    const position = manifest.tracks.length + 1;
    const title = sanitizeTrackField(request.query.title, path.basename(originalFilename, extension));
    const artists = sanitizeTrackField(request.query.artists, 'Unknown artist');
    const projectDirectory = projectDirectoryFor(manifest.id);
    const tracksDirectory = path.join(projectDirectory, 'tracks');
    await fsp.mkdir(tracksDirectory, { recursive: true });

    let filename = storedAudioFilename(position, artists, title, extension);
    let destination = path.join(tracksDirectory, filename);
    if (fs.existsSync(destination)) {
      filename = `${path.basename(filename, extension)}-${crypto.randomUUID().slice(0, 6)}${extension}`;
      destination = path.join(tracksDirectory, filename);
    }
    await fsp.writeFile(destination, request.body);

    manifest.tracks.push({
      id: crypto.randomUUID(),
      position,
      title,
      artists,
      album: '',
      coverUrl: '',
      duration: 0,
      spotifyUrl: '',
      audioPath: `tracks/${filename}`,
    });
    await persistManifest(manifest);
    response.status(201).json(publicManifest(manifest));
  },
);

app.patch('/api/playlists/:id/tracks/:index', async (request, response) => {
  const manifest = await readManifest(request.params.id);
  const index = Number(request.params.index);
  const track = manifest.tracks[index];
  if (!track) return response.status(404).json({ error: 'Track not found.' });

  track.title = sanitizeTrackField(request.body?.title, track.title || `Track ${index + 1}`);
  track.artists = sanitizeTrackField(request.body?.artists, track.artists || 'Unknown artist');

  if (track.audioPath) {
    const projectDirectory = projectDirectoryFor(manifest.id);
    const currentAudio = audioPathFor(projectDirectory, track.audioPath);
    const extension = path.extname(currentAudio).toLowerCase();
    let nextFilename = storedAudioFilename(track.position || index + 1, track.artists, track.title, extension);
    let nextAudio = path.join(path.dirname(currentAudio), nextFilename);
    if (nextAudio !== currentAudio && fs.existsSync(nextAudio)) {
      nextFilename = `${path.basename(nextFilename, extension)}-${crypto.randomUUID().slice(0, 6)}${extension}`;
      nextAudio = path.join(path.dirname(currentAudio), nextFilename);
    }
    if (nextAudio !== currentAudio) await fsp.rename(currentAudio, nextAudio);
    track.audioPath = `tracks/${nextFilename}`;
  }

  await persistManifest(manifest);
  response.json(publicManifest(manifest));
});

app.delete('/api/playlists/:id/tracks/:index', async (request, response) => {
  const manifest = await readManifest(request.params.id);
  const index = Number(request.params.index);
  const track = manifest.tracks[index];
  if (!track) return response.status(404).json({ error: 'Track not found.' });

  if (track.audioPath) {
    const projectDirectory = projectDirectoryFor(manifest.id);
    await fsp.rm(audioPathFor(projectDirectory, track.audioPath), { force: true });
  }
  manifest.tracks.splice(index, 1);
  await persistManifest(manifest);
  response.status(204).end();
});

app.get('/api/jobs/:id', (request, response) => {
  const job = jobs.get(request.params.id);
  if (!job) return response.status(404).json({ error: 'Import job not found.' });
  response.json(job);
});

app.get('/api/playlists/:id/tracks/:index/audio', async (request, response) => {
  try {
    const manifest = await readManifest(request.params.id);
    const index = Number(request.params.index);
    const track = manifest.tracks[index];
    if (!track?.audioPath) return response.status(404).json({ error: 'Track audio is not available.' });

    const projectDirectory = path.resolve(playlistsRoot, request.params.id);
    const audioFile = path.resolve(projectDirectory, track.audioPath);
    if (!audioFile.startsWith(`${projectDirectory}${path.sep}`)) {
      return response.status(400).json({ error: 'Invalid track path.' });
    }
    response.sendFile(audioFile);
  } catch {
    response.status(404).json({ error: 'Playlist or track not found.' });
  }
});

app.get('/api/playlists/:id/tracks/by-id/:trackId/audio', async (request, response) => {
  try {
    const manifest = await readManifest(request.params.id);
    const track = manifest.tracks.find(item => item.id === request.params.trackId);
    if (!track?.audioPath) return response.sendStatus(404);
    response.sendFile(audioPathFor(projectDirectoryFor(manifest.id), track.audioPath));
  } catch {
    response.sendStatus(404);
  }
});

app.use((error, _request, response, _next) => {
  console.error(error);
  const status = error.status || (error.code === 'ENOENT' ? 404 : 500);
  response.status(status).json({ error: status === 404 ? 'Playlist or track not found.' : error.message || 'Unexpected server error.' });
});

Promise.all([
  fsp.mkdir(playlistsRoot, { recursive: true }),
  fsp.mkdir(jobsRoot, { recursive: true }),
  fsp.mkdir(sharedAudioRoot, { recursive: true }),
]).then(() => {
  fsp.readFile(sharedMixerFile, 'utf8')
    .then(contents => { sharedMixer = JSON.parse(contents); })
    .catch(error => { if (error.code !== 'ENOENT') console.error('Could not restore shared mixer:', error); })
    .finally(() => app.listen(port, () => console.log(`MixTaper API listening on http://localhost:${port}`)));
});
