import React, { useState, useRef, useEffect } from 'react';
import TrackRow from './components/TrackRow';
import SpotifyImporter from './components/SpotifyImporter';
import TapeStudioPanel from './components/TapeStudioPanel';
import SharedStudioPanel from './components/SharedStudioPanel';
import { createRealtimeEqualizer, createWaveformPeaks, decodeFileToBuffer, detectBPM, exportMix, exportTapeSides, detectActiveAudio, flatEqSettings, generateMixBuffer } from './utils/audioEngine';
import { appendTracksToCassette, arrangeTracksForCassette, CASSETTE_LEAD_IN_SECONDS, getCassetteStats, getSidePlaybackDuration, getTrackPlaybackDuration, layoutCassetteSides } from './utils/cassettePlanner';
import { changeCassetteGap, consumeTimelineSkip, getGapBudget, repairMixerTiming } from './utils/mixerTiming';
import { moveCassetteTrack } from './utils/cassetteEdits';
import { scheduleSongGain } from './utils/songEnvelope';
import { analyzeBufferLevel, LEVEL_ANALYSIS_VERSION, matchTrackLevels, withTrackLevelAnalysis } from './utils/levelMatching';
import { DEFAULT_RECORDING_LOUDNESS_DB, withRecordingDefaults } from './utils/recordingLoudness';
import { getPendingPlaylistTracks } from './utils/playlistMixer';
import { restoreMixerTracks, serializeMixerState } from './utils/sharedMixer';
import { apiUrl } from './utils/apiUrl';
import { mixerUndoSnapshot, releaseTrackAudio } from './utils/mixerEdits';
import { getLocalAudioMetadata, getSelectedFolderName, LOCAL_AUDIO_ACCEPT, prepareLocalAudioFiles } from './utils/localAudioFiles';
import { Clock3, Download, FileAudio, FolderOpen, Gauge, Inbox, Layers, LoaderCircle, Radio, RefreshCw, StopCircle, Trash2, Undo2, X } from 'lucide-react';
import './App.css';
import './Studio.css';

const formatClock = value => {
  const seconds = Math.max(0, Math.round(value || 0));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};
const LIVE_LEAD_IN_SECONDS = CASSETTE_LEAD_IN_SECONDS;

function App() {
  const [tracks, setTracks] = useState([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isLoadingPlaylist, setIsLoadingPlaylist] = useState(false);
  const [playlistLoadStatus, setPlaylistLoadStatus] = useState('');
  const [sharedReady, setSharedReady] = useState(false);
  const [sharedStatus, setSharedStatus] = useState('Connecting to the shared mixer…');
  const [syncPulse, setSyncPulse] = useState(0);
  const [isImportingLocal, setIsImportingLocal] = useState(false);
  const [localImportStatus, setLocalImportStatus] = useState('MP3 · WAV · FLAC · M4A · AAC · OGG · OPUS · WEBM');
  const [mixerUndo, setMixerUndo] = useState(null);
  
  const [playingState, setPlayingState] = useState('stopped'); 
  const [manualOrder, setManualOrder] = useState(false);
  const [draggedTrackId, setDraggedTrackId] = useState(null);
  const [arrangementMessage, setArrangementMessage] = useState('');
  const [recordingDownloads, setRecordingDownloads] = useState([]);
  const recordingUrlsRef = useRef([]);
  useEffect(() => () => recordingUrlsRef.current.forEach(url => URL.revokeObjectURL(url)), []);
  const keepRecordingDownloads = files => {
    recordingUrlsRef.current.forEach(url => URL.revokeObjectURL(url));
    const next = files.filter(file => file.blob).map(file => ({ filename: file.filename, label: file.label, url: URL.createObjectURL(file.blob) }));
    recordingUrlsRef.current = next.map(file => file.url);
    setRecordingDownloads(next);
    return next;
  };
  
  const [trackPause, setTrackPause] = useState(2);
  const [trimSilence, setTrimSilence] = useState(true);
  const [meterLevels, setMeterLevels] = useState({ left: 0, right: 0 });
  const [tapeSettings, setTapeSettings] = useState({
    enabled: true,
    tapeMinutes: 60,
    tapeType: 'chrome',
    tapeSpeed: 1.875,
    noiseReduction: 'off',
    eq60: 0,
    eq150: 0,
    eq400: 0,
    eq1k: 0,
    eq2k4: 0,
    eq6k: 0,
    eq15k: 0,
    outputGain: -3,
    recordingTargetLufs: DEFAULT_RECORDING_LOUDNESS_DB,
    balanceWav: true,
  });

  const audioContextRef = useRef(null);
  if (!audioContextRef.current) audioContextRef.current = new (window.AudioContext || window.webkitAudioContext)();
  const meterAnimationRef = useRef(null);
  const liveAudioSourcesRef = useRef([]);
  const liveEqualizerRef = useRef(null);
  const liveMasterGainRef = useRef(null);
  const playbackTokenRef = useRef(0);
  const trackOrderRef = useRef(0);
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const playlistLoadingRef = useRef(false);
  const localImportControllerRef = useRef(null);
  const sharedRevisionRef = useRef(0);
  const sharedSnapshotRef = useRef('');
  const sharedSaveRef = useRef(false);
  const currentSnapshotRef = useRef('');
  const settingsRef = useRef(null);
  const skipRecalcForRef = useRef(null);
  const pointerDragRef = useRef(null);
  const isImporting = isImportingLocal || isLoadingPlaylist;
  const sideCapacity = tapeSettings.tapeMinutes * 30;
  const cassetteStats = getCassetteStats(tracks, sideCapacity);
  const gapBudget = getGapBudget(tracks, sideCapacity, trackPause);
  const [gapMessage, setGapMessage] = useState('');
  currentSnapshotRef.current = JSON.stringify(serializeMixerState({ tracks, tapeSettings, trackPause, trimSilence, manualOrder }));
  settingsRef.current = { tapeSettings, trackPause, trimSilence, manualOrder };

  useEffect(() => {
    let active = true;
    let events;
    const applyShared = shared => {
      if (!active) return;
      sharedRevisionRef.current = shared.revision;
      sharedSnapshotRef.current = JSON.stringify(shared.state);
      const next = shared.state;
      const nextSettings = withRecordingDefaults(next.tapeSettings || settingsRef.current.tapeSettings);
      const timing = repairMixerTiming(next.tracks, nextSettings.tapeMinutes * 30, next.trackPause);
      skipRecalcForRef.current = JSON.stringify([timing.gap, next.trimSilence, nextSettings.tapeMinutes, next.manualOrder]);
      setTracks(previous => restoreMixerTracks(timing.tracks, previous));
      setMixerUndo(null);
      setTapeSettings(nextSettings);
      setTrackPause(timing.gap);
      setTrimSilence(next.trimSilence);
      setManualOrder(next.manualOrder);
      trackOrderRef.current = Math.max(0, ...next.tracks.map(track => (track.sourceOrder ?? 0) + 1));
      setSharedStatus('Synced across devices');
      setSharedReady(true);
    };
    const readShared = async initial => {
      try {
        const response = await fetch(apiUrl('/api/mixer'));
        if (!response.ok) throw new Error('Could not reach the host mixer.');
        const shared = await response.json();
        if (!active) return;
        if (initial && !shared.state.tracks.length && tracksRef.current.length) {
          sharedRevisionRef.current = shared.revision;
          sharedSnapshotRef.current = JSON.stringify(shared.state);
          setSharedReady(true);
          return;
        }
        if (shared.revision <= sharedRevisionRef.current && !initial) return;
        if (!initial && currentSnapshotRef.current !== sharedSnapshotRef.current) return;
        applyShared(shared);
      } catch (error) {
        if (active) setSharedStatus(error.message);
      }
    };
    readShared(true).then(() => {
      if (!active) return;
      events = new EventSource(apiUrl('/api/mixer/events'));
      events.onopen = () => setSharedStatus('Synced across devices');
      events.onmessage = event => {
        if (Number(event.data) > sharedRevisionRef.current && !sharedSaveRef.current) readShared(false);
      };
      events.onerror = () => setSharedStatus('Connection interrupted. Reconnecting…');
    });
    return () => { active = false; events?.close(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!sharedReady || currentSnapshotRef.current === sharedSnapshotRef.current) return;
    const timer = setTimeout(async () => {
      if (sharedSaveRef.current) { setSyncPulse(value => value + 1); return; }
      const state = serializeMixerState({ tracks, tapeSettings, trackPause, trimSilence, manualOrder });
      if (state.tracks.some(track => !track.audioUrl)) {
        setSharedStatus('A local song is not on the host yet. Re-import it to share it.');
        return;
      }
      const serialized = JSON.stringify(state);
      if (serialized === sharedSnapshotRef.current) return;
      sharedSaveRef.current = true;
      setSharedStatus('Saving mixer…');
      try {
        const response = await fetch(apiUrl('/api/mixer'), {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ revision: sharedRevisionRef.current, state }),
        });
        const result = await response.json();
        if (response.status === 409) {
          sharedRevisionRef.current = result.revision;
          sharedSnapshotRef.current = JSON.stringify(result.state);
          const timing = repairMixerTiming(result.state.tracks, (result.state.tapeSettings?.tapeMinutes || tapeSettings.tapeMinutes) * 30, result.state.trackPause);
          skipRecalcForRef.current = JSON.stringify([timing.gap, result.state.trimSilence, result.state.tapeSettings?.tapeMinutes, result.state.manualOrder]);
          setTracks(previous => restoreMixerTracks(timing.tracks, previous));
          setMixerUndo(null);
          if (result.state.tapeSettings) setTapeSettings(withRecordingDefaults(result.state.tapeSettings));
          setTrackPause(timing.gap);
          setTrimSilence(result.state.trimSilence);
          setManualOrder(result.state.manualOrder);
          setSharedStatus('Another device edited the mixer first. Its latest version is shown.');
        } else if (!response.ok) {
          throw new Error(result.error || 'Could not save mixer.');
        } else {
          sharedRevisionRef.current = result.revision;
          sharedSnapshotRef.current = JSON.stringify(result.state);
          setSharedStatus('Synced across devices');
        }
      } catch (error) {
        setSharedStatus(error.message);
      } finally {
        sharedSaveRef.current = false;
        setSyncPulse(value => value + 1);
      }
    }, 200);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedReady, tracks, tapeSettings, trackPause, trimSilence, manualOrder, syncPulse]);

  const stopMetering = () => {
    if (meterAnimationRef.current) cancelAnimationFrame(meterAnimationRef.current);
    meterAnimationRef.current = null;
    setMeterLevels({ left: 0, right: 0 });
  };

  const connectPlaybackMeters = (source) => {
    const context = audioContextRef.current;
    const splitter = context.createChannelSplitter(2);
    const merger = context.createChannelMerger(2);
    const leftAnalyser = context.createAnalyser();
    const rightAnalyser = context.createAnalyser();
    leftAnalyser.fftSize = 512;
    rightAnalyser.fftSize = 512;
    const equalizer = createRealtimeEqualizer(context, splitter, tapeSettings);
    liveEqualizerRef.current = equalizer;
    source.connect(equalizer.input);
    splitter.connect(leftAnalyser, 0);
    splitter.connect(rightAnalyser, 1);
    leftAnalyser.connect(merger, 0, 0);
    rightAnalyser.connect(merger, 0, 1);
    merger.connect(context.destination);

    const leftData = new Uint8Array(leftAnalyser.fftSize);
    const rightData = new Uint8Array(rightAnalyser.fftSize);
    const readLevel = (analyser, data) => {
      analyser.getByteTimeDomainData(data);
      const rms = Math.sqrt(data.reduce((sum, sample) => sum + Math.pow((sample - 128) / 128, 2), 0) / data.length);
      const decibels = 20 * Math.log10(Math.max(rms, 0.001));
      return Math.max(0, Math.min(1, (decibels + 48) / 48));
    };
    const updateMeters = () => {
      setMeterLevels({ left: readLevel(leftAnalyser, leftData), right: readLevel(rightAnalyser, rightData) });
      meterAnimationRef.current = requestAnimationFrame(updateMeters);
    };
    updateMeters();
  };

  useEffect(() => {
    liveEqualizerRef.current?.update(tapeSettings);
    if (liveMasterGainRef.current) {
      const context = audioContextRef.current;
      liveMasterGainRef.current.gain.setTargetAtTime(Math.pow(10, tapeSettings.outputGain / 20), context.currentTime, 0.015);
    }
  }, [tapeSettings]);

  useEffect(() => () => {
    if (meterAnimationRef.current) cancelAnimationFrame(meterAnimationRef.current);
    localImportControllerRef.current?.abort();
  }, []);

  const recalculateTimeline = (currentTracks) => {
    if (currentTracks.length === 0) return currentTracks;

    let updatedTracks = [...currentTracks].sort((a, b) => (a.sourceOrder ?? 0) - (b.sourceOrder ?? 0));

    updatedTracks = updatedTracks.map((track) => {
      let t = { ...track };

      t.trimStart = trimSilence ? (t.detectedTrimStart ?? t.trimStart) : 0;
      t.trimEnd = trimSilence ? (t.detectedTrimEnd ?? t.trimEnd) : (t.buffer?.duration ?? t.duration);
      t.speed = 1.0;
      t.fadeIn = 0;
      t.fadeOut = 0;
      return t;
    });

    if (manualOrder && updatedTracks.every(track => track.cassetteSide)) {
      const groups = {
        sideA: updatedTracks.filter(track => track.cassetteSide === 'A').sort((a, b) => a.cassettePosition - b.cassettePosition),
        sideB: updatedTracks.filter(track => track.cassetteSide === 'B').sort((a, b) => a.cassettePosition - b.cassettePosition),
        overflow: updatedTracks.filter(track => track.cassetteSide === 'overflow').sort((a, b) => a.cassettePosition - b.cassettePosition),
        tray: updatedTracks.filter(track => track.cassetteSide === 'tray').sort((a, b) => a.cassettePosition - b.cassettePosition),
      };
      if (getSidePlaybackDuration(groups.sideA, trackPause) + LIVE_LEAD_IN_SECONDS <= tapeSettings.tapeMinutes * 30 && getSidePlaybackDuration(groups.sideB, trackPause) + LIVE_LEAD_IN_SECONDS <= tapeSettings.tapeMinutes * 30) {
        return layoutCassetteSides(groups, tapeSettings.tapeMinutes * 30, trackPause);
      }
    }
    return arrangeTracksForCassette(updatedTracks, tapeSettings.tapeMinutes * 30, trackPause);
  };

  useEffect(() => {
    const key = JSON.stringify([trackPause, trimSilence, tapeSettings.tapeMinutes, manualOrder]);
    if (consumeTimelineSkip(skipRecalcForRef, key)) return;
    if (tracks.length > 0) {
      setTracks(prev => recalculateTimeline(prev));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackPause, trimSilence, tapeSettings.tapeMinutes, manualOrder]);

  const stopPlayback = () => {
    playbackTokenRef.current += 1;
    liveAudioSourcesRef.current.forEach(source => {
      try { source.stop(); } catch (error) {}
    });
    liveAudioSourcesRef.current = [];
    liveEqualizerRef.current?.disconnect();
    liveEqualizerRef.current = null;
    liveMasterGainRef.current = null;
    stopMetering();
    setPlayingState('stopped');
  };

  const changeTrackGap = gap => {
    const result = changeCassetteGap(tracksRef.current, sideCapacity, gap);
    if (!result.ok) {
      setGapMessage(`${gap.toFixed(1)} s per gap won't fit Side ${result.blockedSide.side}: ${(-result.blockedSide.free).toFixed(2)} s too long. Maximum for this order: ${result.maxGap.toFixed(1)} s. No songs were moved.`);
      return;
    }
    stopPlayback();
    setMixerUndo(null);
    skipRecalcForRef.current = JSON.stringify([gap, trimSilence, tapeSettings.tapeMinutes, manualOrder]);
    setTrackPause(gap);
    setTracks(result.tracks);
    setGapMessage('Gap updated. Song order and side assignments kept.');
  };

  const ensureTrackBuffers = async selectedTracks => {
    const prepared = [];
    for (const track of selectedTracks) {
      if (track.buffer) { prepared.push(track); continue; }
      if (!track.audioUrl) throw new Error(`${track.title} is not available on the host.`);
      const response = await fetch(apiUrl(track.audioUrl));
      if (!response.ok) throw new Error(`Could not load ${track.title} from the host.`);
      const blob = await response.blob();
      const file = new File([blob], track.title || 'song', { type: blob.type });
      const buffer = await decodeFileToBuffer(file, audioContextRef.current);
      prepared.push({ ...track, file, buffer });
    }
    return prepared;
  };

  const startLiveSide = async (side) => {
    const sideTracks = tracks.filter(track => track.cassetteSide === side).sort((a, b) => a.cassettePosition - b.cassettePosition);
    if (!sideTracks.length) return;
    if (getSidePlaybackDuration(sideTracks, trackPause) + LIVE_LEAD_IN_SECONDS > sideCapacity + 1e-7) {
      setArrangementMessage(`Side ${side} is too long for this cassette. Shorten the gaps or remove a song before recording.`);
      return;
    }
    const context = audioContextRef.current;
    if (context.state === 'suspended') await context.resume();
    stopPlayback();
    setIsProcessing(true);
    let readyTracks;
    try {
      readyTracks = await ensureTrackBuffers(sideTracks);
    } catch (error) {
      setArrangementMessage(error.message);
      setIsProcessing(false);
      return;
    }
    setIsProcessing(false);
    const token = ++playbackTokenRef.current;
    const sideStart = side === 'B' ? sideCapacity : 0;
    const startAt = context.currentTime + LIVE_LEAD_IN_SECONDS;
    const masterGain = context.createGain();
    masterGain.gain.value = Math.pow(10, tapeSettings.outputGain / 20);
    liveMasterGainRef.current = masterGain;
    connectPlaybackMeters(masterGain);

    // Keep the audio device active during the blank lead-in, then start the
    // first sample at its real beginning instead of fading/cutting it in.
    const leadIn = context.createBufferSource();
    leadIn.buffer = context.createBuffer(1, Math.ceil(context.sampleRate * LIVE_LEAD_IN_SECONDS), context.sampleRate);
    leadIn.connect(masterGain);
    leadIn.start(context.currentTime + 0.01);
    liveAudioSourcesRef.current.push(leadIn);

    let sideEnd = 0;
    readyTracks.forEach(track => {
      const relativeStart = Math.max(0, track.offset - sideStart);
      const duration = getTrackPlaybackDuration(track);
      const source = context.createBufferSource();
      const panner = context.createStereoPanner();
      const gain = context.createGain();
      const trackStart = startAt + relativeStart;
      const trackEnd = trackStart + duration;

      source.buffer = track.buffer;
      source.playbackRate.value = track.speed;
      panner.pan.value = track.pan;
      scheduleSongGain(gain.gain, trackStart, trackEnd, track.volume);
      source.connect(panner).connect(gain).connect(masterGain);
      source.start(trackStart, track.trimStart, track.trimEnd - track.trimStart);
      liveAudioSourcesRef.current.push(source);
      sideEnd = Math.max(sideEnd, relativeStart + duration);
    });

    const completion = context.createBufferSource();
    completion.buffer = context.createBuffer(1, 1, context.sampleRate);
    completion.connect(masterGain);
    completion.onended = () => {
      if (token !== playbackTokenRef.current) return;
      liveAudioSourcesRef.current = [];
      liveEqualizerRef.current?.disconnect();
      liveEqualizerRef.current = null;
      liveMasterGainRef.current = null;
      stopMetering();
      if (side === 'A' && cassetteStats.sideBUsed > 0) {
        setPlayingState('side-flip');
      } else {
        setPlayingState('stopped');
      }
    };
    completion.start(startAt + sideEnd + 0.02);
    liveAudioSourcesRef.current.push(completion);
    setPlayingState(`master-${side.toLowerCase()}`);
  };

  const playMasterMix = async () => {
    if (playingState === 'side-flip') {
      await startLiveSide('B');
      return;
    }
    if (playingState.startsWith('master-')) {
      stopPlayback();
      return;
    }
    await startLiveSide(tracks.some(track => track.cassetteSide === 'A') ? 'A' : 'B');
  };

  const playTransitionPreview = async (trackIndex) => {
    if (playingState === `transition-${trackIndex}`) {
      stopPlayback();
      return;
    }
    
    stopPlayback();
    const currentTrack = tracks[trackIndex];
    const sideTracks = tracks
      .filter(track => track.cassetteSide === currentTrack.cassetteSide)
      .sort((a, b) => a.cassettePosition - b.cassettePosition);
    const currentSideIndex = sideTracks.findIndex(track => track.id === currentTrack.id);
    if (currentSideIndex <= 0) return;
    const previousTrack = sideTracks[currentSideIndex - 1];
    const previousEnd = previousTrack.offset + getTrackPlaybackDuration(previousTrack);
    const startOffset = Math.max(currentTrack.cassetteSide === 'B' ? sideCapacity : 0, previousEnd - 2.5);
    const duration = 5 + trackPause;

    setIsProcessing(true);
    let previewTracks;
    try {
      previewTracks = await ensureTrackBuffers([previousTrack, currentTrack]);
    } catch (error) {
      setIsProcessing(false);
      setArrangementMessage(error.message);
      return;
    }
    const buffer = await generateMixBuffer(previewTracks, startOffset, duration, flatEqSettings(tapeSettings));
    setIsProcessing(false);

    if (buffer) {
      if (audioContextRef.current.state === 'suspended') await audioContextRef.current.resume();
      const source = audioContextRef.current.createBufferSource();
      source.buffer = buffer;
      connectPlaybackMeters(source);
      source.onended = () => {
        liveAudioSourcesRef.current = [];
        liveEqualizerRef.current?.disconnect();
        liveEqualizerRef.current = null;
        stopMetering();
        setPlayingState('stopped');
      };
      source.start();
      liveAudioSourcesRef.current = [source];
      setPlayingState(`transition-${trackIndex}`);
    }
  };

  const prepareMixerTrack = async (file, imported) => {
    const buffer = await decodeFileToBuffer(file, audioContextRef.current);
    const bpm = await detectBPM(buffer);
    const { trimStart, trimEnd } = detectActiveAudio(buffer);
    const level = analyzeBufferLevel(buffer, trimStart, trimEnd);
    return releaseTrackAudio({
      id: crypto.randomUUID(), file, buffer, duration: buffer.duration, bpm, trimStart, trimEnd,
      waveformPeaks: createWaveformPeaks(buffer),
      detectedTrimStart: trimStart, detectedTrimEnd: trimEnd,
      levelRms: level.rms, levelPeak: level.peak,
      levelLoudRms: level.loudRms, levelAnalysisVersion: LEVEL_ANALYSIS_VERSION,
      sourceOrder: trackOrderRef.current++,
      title: imported?.title || file.name,
      artist: imported?.artists || '',
      offset: 0, volume: 1.0, pan: 0, speed: 1.0, fadeIn: 0, fadeOut: 0
    });
  };

  const addFilesToMixer = async (files, importedTracks = [], { signal, onProgress } = {}) => {
    if (!files.length) return { added: 0, failed: [] };

    if (audioContextRef.current.state === 'suspended') {
      await audioContextRef.current.resume();
    }

    let newTracks = [];
    const failed = [];
    for (let index = 0; index < files.length; index++) {
      if (signal?.aborted) break;
      const file = files[index];
      const imported = importedTracks[index];
      onProgress?.(index, file);
      await new Promise(resolve => setTimeout(resolve, 0));
      try {
        const prepared = await prepareMixerTrack(file, imported);
        if (signal?.aborted) break;
        const query = new URLSearchParams({ filename: file.name });
        const response = await fetch(apiUrl(`/api/mixer/audio?${query}`), {
          method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file, signal,
        });
        if (!response.ok) throw new Error(`Could not store ${file.name} on the host.`);
        const hosted = await response.json();
        newTracks.push({ ...prepared, audioUrl: hosted.audioUrl });
      } catch (error) {
        if (signal?.aborted) break;
        failed.push({ file, error });
      }
    }

    if (newTracks.length) {
      setTracks(prev => {
        const balanced = matchTrackLevels([...prev, ...newTracks]);
        return recalculateTimeline(balanced);
      });
    }

    return { added: newTracks.length, failed, cancelled: Boolean(signal?.aborted) };
  };

  const handleLocalImport = async (event, source) => {
    if (localImportControllerRef.current || playlistLoadingRef.current) return;
    const selectedFiles = Array.from(event.target.files || []);
    event.target.value = '';
    if (!selectedFiles.length) return;

    const { accepted, rejected } = prepareLocalAudioFiles(selectedFiles);
    const folderName = source === 'folder' ? getSelectedFolderName(accepted) : '';
    if (!accepted.length) {
      setLocalImportStatus('No supported audio files were found in that selection.');
      return;
    }

    setIsImportingLocal(true);
    const controller = new AbortController();
    localImportControllerRef.current = controller;
    setMixerUndo(mixerUndoSnapshot(tracksRef.current, manualOrder, 'Undo import'));
    stopPlayback();
    setLocalImportStatus(`Reading ${accepted.length} ${accepted.length === 1 ? 'song' : 'songs'}${folderName ? ` from ${folderName}` : ''}…`);
    try {
      const metadata = accepted.map(getLocalAudioMetadata);
      const result = await addFilesToMixer(accepted, metadata, {
        signal: controller.signal,
        onProgress: (index, file) => setLocalImportStatus(`Song ${index + 1} of ${accepted.length}: ${file.name}`),
      });
      const skipped = rejected.length + result.failed.length;
      const importedCopy = `${result.added} ${result.added === 1 ? 'song' : 'songs'} imported${folderName ? ` from ${folderName}` : ''}`;
      if (!result.added) setMixerUndo(null);
      setLocalImportStatus(result.cancelled ? result.added
        ? `Import cancelled. ${result.added} completed songs kept; use Undo import to remove them.`
        : 'Import cancelled. Your mixer is unchanged.' : skipped
        ? `${importedCopy}. ${skipped} unsupported or unreadable ${skipped === 1 ? 'file was' : 'files were'} skipped.`
        : `${importedCopy}. Ready in the side sequencer.`);
    } catch (error) {
      setLocalImportStatus(`Import failed: ${error.message}`);
    } finally {
      localImportControllerRef.current = null;
      setIsImportingLocal(false);
    }
  };

  const loadPlaylistProject = async (project) => {
    if (playlistLoadingRef.current || localImportControllerRef.current) return;
    const pendingTracks = getPendingPlaylistTracks(project, tracksRef.current);
    if (!pendingTracks.length) {
      setPlaylistLoadStatus(`${project.name} is already in the sequencer. No new songs to add.`);
      return;
    }
    const hadSongsInMixer = tracksRef.current.length > 0;
    playlistLoadingRef.current = true;
    setIsLoadingPlaylist(true);
    setMixerUndo(mixerUndoSnapshot(tracksRef.current, manualOrder, 'Undo import'));
    setPlaylistLoadStatus(`Preparing ${pendingTracks.length} new ${pendingTracks.length === 1 ? 'song' : 'songs'} from ${project.name}…`);
    try {
      if (audioContextRef.current.state === 'suspended') await audioContextRef.current.resume();
      const newTracks = [];
      const failed = [];
      for (let index = 0; index < pendingTracks.length; index += 1) {
        const track = pendingTracks[index];
        setPlaylistLoadStatus(`Preparing new song ${index + 1} of ${pendingTracks.length}: ${track.title}`);
        // Let the progress indicator paint before processing another long file.
        await new Promise(resolve => setTimeout(resolve, 0));
        try {
          const response = await fetch(apiUrl(track.audioUrl));
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const blob = await response.blob();
          const extension = blob.type.includes('mp4') ? 'm4a' : 'mp3';
          const file = new File([blob], `${track.artists} - ${track.title}.${extension}`, { type: blob.type || 'audio/mpeg' });
          newTracks.push({
            ...await prepareMixerTrack(file, track),
            audioUrl: track.audioUrl,
            sourcePlaylistId: project.id,
            sourceTrackId: track.id,
          });
        } catch (error) {
          console.error(`Could not load ${track.title}`, error);
          failed.push(track.title);
        }
      }
      if (newTracks.length) {
        setPlaylistLoadStatus(`Placing ${newTracks.length} new ${newTracks.length === 1 ? 'song' : 'songs'} on the tape…`);
        await new Promise(resolve => setTimeout(resolve, 0));
        setTracks(prev => {
          const stillNew = newTracks.filter(track => !prev.some(existing =>
            existing.sourcePlaylistId === track.sourcePlaylistId && existing.sourceTrackId === track.sourceTrackId));
          if (!stillNew.length) return prev;
          const prepared = stillNew.map(track => ({
            ...track,
            trimStart: trimSilence ? track.detectedTrimStart : 0,
            trimEnd: trimSilence ? track.detectedTrimEnd : track.duration,
          }));
          return matchTrackLevels(appendTracksToCassette(prev, prepared, sideCapacity, trackPause));
        });
      }
      setPlaylistLoadStatus(failed.length
        ? `${newTracks.length} songs added. ${failed.length} could not be read: ${failed.join(', ')}.`
        : hadSongsInMixer
          ? `${newTracks.length} new ${newTracks.length === 1 ? 'song' : 'songs'} added to the side sequencer. Existing songs were left in place.`
          : `${newTracks.length} ${newTracks.length === 1 ? 'song' : 'songs'} added to the side sequencer.`);
    } catch (error) {
      setPlaylistLoadStatus(`Playlist load failed: ${error.message}`);
    } finally {
      playlistLoadingRef.current = false;
      setIsLoadingPlaylist(false);
    }
  };

  const clearMixer = () => {
    if (!tracksRef.current.length) return;
    setMixerUndo(mixerUndoSnapshot(tracksRef.current, manualOrder, 'Undo clear'));
    stopPlayback();
    setTracks([]);
    setManualOrder(false);
    setPlaylistLoadStatus('');
    setLocalImportStatus('Mixer cleared. Your files and saved playlists are kept.');
    setArrangementMessage('Mixer cleared on all connected screens. Your audio files and saved playlists are kept.');
  };

  const undoMixerEdit = () => {
    if (!mixerUndo) return;
    stopPlayback();
    skipRecalcForRef.current = JSON.stringify([trackPause, trimSilence, tapeSettings.tapeMinutes, mixerUndo.manualOrder]);
    setTracks(mixerUndo.tracks);
    setManualOrder(mixerUndo.manualOrder);
    trackOrderRef.current = Math.max(0, ...mixerUndo.tracks.map(track => (track.sourceOrder ?? 0) + 1));
    setMixerUndo(null);
    setLocalImportStatus(`${mixerUndo.tracks.length} songs in the mixer. Previous arrangement restored.`);
    setArrangementMessage('Previous mixer restored.');
  };

  const removeMixerTrack = id => {
    setMixerUndo(mixerUndoSnapshot(tracksRef.current, manualOrder, 'Undo remove'));
    stopPlayback();
    const remaining = tracksRef.current.filter(track => track.id !== id);
    const groups = {
      sideA: remaining.filter(track => track.cassetteSide === 'A').sort((a, b) => a.cassettePosition - b.cassettePosition),
      sideB: remaining.filter(track => track.cassetteSide === 'B').sort((a, b) => a.cassettePosition - b.cassettePosition),
      overflow: remaining.filter(track => track.cassetteSide === 'overflow').sort((a, b) => a.cassettePosition - b.cassettePosition),
      tray: remaining.filter(track => track.cassetteSide === 'tray').sort((a, b) => a.cassettePosition - b.cassettePosition),
    };
    setTracks(layoutCassetteSides(groups, sideCapacity, trackPause));
    setArrangementMessage('Song removed from the mixer only. Its source file and playlist are kept.');
  };

  const updateTrackParam = (id, param, value) => {
    setMixerUndo(null);
    if (['offset', 'fadeIn', 'fadeOut', 'speed'].includes(param)) return;
    setTracks(currentTracks => currentTracks.map(t => t.id === id ? {
      ...t,
      [param]: value,
      ...(param === 'volume' ? { autoGainDb: Number((20 * Math.log10(Math.max(value, 0.0001))).toFixed(1)), levelMode: 'manual' } : {}),
    } : t));
  };

  const moveTrack = (trackId, targetSide, targetIndex = null) => {
    const result = moveCassetteTrack(tracksRef.current, trackId, targetSide, sideCapacity, trackPause, targetIndex);
    if (!result.track) return;
    if (!result.ok) {
      setArrangementMessage(`Side ${targetSide} needs ${formatClock(Math.ceil(result.shortfall))} more space for ${result.track.title}, including song gaps. Park songs in the Swap tray first, then try again.`);
      return;
    }
    setMixerUndo(mixerUndoSnapshot(tracksRef.current, manualOrder, 'Undo move'));
    stopPlayback();
    skipRecalcForRef.current = JSON.stringify([trackPause, trimSilence, tapeSettings.tapeMinutes, true]);
    setManualOrder(true);
    setTracks(result.tracks);
    setArrangementMessage(targetSide === 'tray'
      ? `${result.track.title} parked in the Swap tray. It stays saved, but won't play or use tape space.`
      : `${result.track.title} moved to ${targetSide === 'overflow' ? 'Not on tape' : `Side ${targetSide}`}.`);
  };

  const beginPointerDrag = (event, trackId) => {
    if (isImporting || isProcessing) return;
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();
    pointerDragRef.current = { trackId, pointerId: event.pointerId };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDraggedTrackId(trackId);
  };

  const movePointerDrag = (event) => {
    if (!pointerDragRef.current || pointerDragRef.current.pointerId !== event.pointerId) return;
    event.preventDefault();
  };

  const finishPointerDrag = (event) => {
    const activeDrag = pointerDragRef.current;
    if (!activeDrag || activeDrag.pointerId !== event.pointerId) return;
    const dropTarget = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-drop-side]');
    if (dropTarget) {
      const targetIndex = Number(dropTarget.dataset.dropIndex);
      moveTrack(activeDrag.trackId, dropTarget.dataset.dropSide, Number.isFinite(targetIndex) ? targetIndex : null);
    }
    pointerDragRef.current = null;
    setDraggedTrackId(null);
  };

  const cancelPointerDrag = () => {
    pointerDragRef.current = null;
    setDraggedTrackId(null);
  };

  const handleDragKeyDown = (event, track) => {
    const currentSide = track.cassetteSide;
    if (event.key.toLowerCase() === 't' && currentSide !== 'tray') {
      event.preventDefault();
      moveTrack(track.id, 'tray');
    } else if (event.key === 'ArrowLeft' && currentSide !== 'A') {
      event.preventDefault();
      moveTrack(track.id, 'A');
    } else if (event.key === 'ArrowRight' && currentSide !== 'B') {
      event.preventDefault();
      moveTrack(track.id, 'B');
    } else if (event.key === 'ArrowUp' && currentSide !== 'overflow') {
      event.preventDefault();
      moveTrack(track.id, currentSide, Math.max(0, track.cassettePosition - 2));
    } else if (event.key === 'ArrowDown' && currentSide !== 'overflow') {
      event.preventDefault();
      moveTrack(track.id, currentSide, track.cassettePosition);
    }
  };

  const autoBalanceSides = () => {
    setMixerUndo(null);
    setManualOrder(false);
    setTracks(prev => arrangeTracksForCassette(prev, sideCapacity, trackPause));
    setArrangementMessage('Sides rebalanced for the tightest automatic fit. Parked songs stay in the Swap tray.');
  };

  const rematchLevels = async () => {
    const original = tracksRef.current;
    const snapshot = currentSnapshotRef.current;
    stopPlayback();
    setIsProcessing(true);
    try {
      const measured = [];
      for (const track of original) {
        if (track.cassetteSide === 'tray') { measured.push(track); continue; }
        setArrangementMessage(`Measuring loud passages: ${track.title}…`);
        await new Promise(resolve => setTimeout(resolve, 0));
        const [prepared] = await ensureTrackBuffers([track]);
        measured.push(releaseTrackAudio(withTrackLevelAnalysis(prepared)));
      }
      if (currentSnapshotRef.current !== snapshot) throw new Error('The mixer changed on another screen while levels were being measured. Try Rebalance levels again.');
      setMixerUndo(mixerUndoSnapshot(original, manualOrder, 'Undo levels'));
      setTracks(matchTrackLevels(measured));
      setArrangementMessage('Mixer levels reset with original dynamics; song order kept. Stronger recording WAVs use the separate WAV loudness target and peak control after EQ.');
    } catch (error) {
      setArrangementMessage(`Level balance failed: ${error.message}`);
    } finally {
      setIsProcessing(false);
    }
  };

  const downloadBlob = (blob, filename, keptUrl = null) => {
    if (!blob) return;
    const url = keptUrl || URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.style.display = 'none';
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    setTimeout(() => {
      if (!keptUrl) URL.revokeObjectURL(url);
      anchor.remove();
    }, 1000);
  };

  const handleExport = async () => {
    setIsProcessing(true);
    try {
      const master = await exportMix(await ensureTrackBuffers(tracks.filter(track => track.cassetteSide !== 'tray')), tapeSettings, setArrangementMessage);
      if (master) {
        const filename = master.normalization.mode === 'loudness' ? 'MixTaper_Full_Master_Loudness_v2.wav' : 'MixTaper_Full_Master.wav';
        const [download] = keepRecordingDownloads([{ blob: master.wav, filename, label: 'Save master WAV' }]);
        downloadBlob(master.wav, filename, download.url);
        const peak = master.normalization.peak ? `${(20 * Math.log10(master.normalization.peak)).toFixed(2)} dBFS` : 'silent';
        setArrangementMessage(master.normalization.mode === 'loudness'
          ? `Recording WAV ready. Whole-song loudness verified and matched at ${master.normalization.loudnessTargetDb.toFixed(1)} LUFS after EQ and peak control. Peak ${peak}; no hard clipping. Use the save link below if automatic downloading is blocked.`
          : `Original-dynamics WAV exported. Peak ${peak}; one static final gain, no peak limiting.`);
      }
    } catch (error) {
      alert("Error: " + error.message);
    }
    setIsProcessing(false);
  };

  const handleTapeExport = async () => {
    if (cassetteStats.sideAUsed > sideCapacity + 1e-7 || cassetteStats.sideBUsed > sideCapacity + 1e-7) {
      setArrangementMessage('A cassette side is too long. Shorten the gaps or remove a song before exporting—songs will not be cut to fit.');
      return;
    }
    setIsProcessing(true);
    try {
      const tape = await exportTapeSides(await ensureTrackBuffers(tracks.filter(track => ['A', 'B'].includes(track.cassetteSide))), tapeSettings.tapeMinutes, tapeSettings, setArrangementMessage);
      const suffix = tape.normalization.mode === 'loudness' ? '_Loudness_v2' : '';
      const downloads = keepRecordingDownloads([
        { blob: tape.sideA, filename: `MixTaper_C${tapeSettings.tapeMinutes}_Side_A${suffix}.wav`, label: 'Save Side A WAV' },
        { blob: tape.sideB, filename: `MixTaper_C${tapeSettings.tapeMinutes}_Side_B${suffix}.wav`, label: 'Save Side B WAV' },
      ]);
      if (tape.sideA) downloadBlob(tape.sideA, downloads[0].filename, downloads[0].url);
      if (tape.sideB) {
        const sideB = downloads.find(file => file.label === 'Save Side B WAV');
        setTimeout(() => downloadBlob(tape.sideB, sideB.filename, sideB.url), 250);
      }
      if (tape.overflow > 0) {
        alert(`The program exceeds this tape by ${Math.ceil(tape.overflow / 60)} minute(s). Audio beyond Side B was not included.`);
      }
      const peak = tape.normalization.peak ? `${(20 * Math.log10(tape.normalization.peak)).toFixed(2)} dBFS` : 'silent';
      setArrangementMessage(tape.normalization.mode === 'loudness'
        ? `Recording WAV sides ready. ${tape.trackLevels.length} songs verified and matched at ${tape.normalization.loudnessTargetDb.toFixed(1)} LUFS after EQ and peak control. Peak ${peak}; order and gaps kept. Use the save links below if automatic downloading is blocked.`
        : `Original-dynamics WAV sides exported. Peak ${peak}; one static final gain for both sides, no peak limiting.`);
    } catch (error) {
      alert(`Tape export failed: ${error.message}`);
    } finally {
      setIsProcessing(false);
    }
  };

  const masterIsPlaying = playingState.startsWith('master-');
  const sideATracks = tracks.filter(track => track.cassetteSide === 'A').sort((a, b) => a.cassettePosition - b.cassettePosition);
  const sideBTracks = tracks.filter(track => track.cassetteSide === 'B').sort((a, b) => a.cassettePosition - b.cassettePosition);
  const overflowTracks = tracks.filter(track => track.cassetteSide === 'overflow').sort((a, b) => a.cassettePosition - b.cassettePosition);
  const trayTracks = tracks.filter(track => track.cassetteSide === 'tray').sort((a, b) => a.cassettePosition - b.cassettePosition);
  const hasTapeTracks = sideATracks.length + sideBTracks.length > 0;

  const renderSideLane = (side, sideTracks, used) => (
    <section className={`program-side side-${side}`} aria-labelledby={`side-${side}-title`} data-drop-side={side} data-drop-index={sideTracks.length}>
      <header className="program-side-header">
        <div><span className="side-letter">{side}</span><div><h3 id={`side-${side}-title`}>Side {side}</h3><p>{sideTracks.length} {sideTracks.length === 1 ? 'song' : 'songs'}</p></div></div>
        <div className="side-time-readout"><strong>{formatClock(Math.floor(Math.max(0, sideCapacity - used)))} available</strong><span>{formatClock(Math.ceil(used))} / {formatClock(sideCapacity)} used</span></div>
      </header>
      <div className="program-capacity" role="meter" aria-label={`Side ${side} cassette capacity`} aria-valuemin="0" aria-valuemax={sideCapacity} aria-valuenow={used}><i style={{ width: `${Math.min(100, used / sideCapacity * 100)}%` }} /></div>
      <div className="program-track-list">
        {sideTracks.length === 0 && <div className="side-empty"><span>Drop songs here</span><small>This side is ready for your sequence.</small></div>}
        {sideTracks.map((track, index) => {
          const globalIndex = tracks.findIndex(item => item.id === track.id);
          return (
            <div className="track-drop-target" key={track.id} data-drop-side={side} data-drop-index={index}>
              <TrackRow
                track={track}
                audioContext={audioContextRef.current}
                updateTrackParam={updateTrackParam}
                trackNumber={track.cassettePosition}
                trackIndex={globalIndex}
                globalPlayingState={playingState}
                playTransitionPreview={() => playTransitionPreview(globalIndex)}
                onMove={moveTrack}
                onRemove={removeMixerTrack}
                isBusy={isImportingLocal || isLoadingPlaylist || isProcessing}
                onPointerDown={beginPointerDrag}
                onPointerMove={movePointerDrag}
                onPointerUp={finishPointerDrag}
                onPointerCancel={cancelPointerDrag}
                onDragKeyDown={handleDragKeyDown}
                isDragging={draggedTrackId === track.id}
              />
            </div>
          );
        })}
      </div>
    </section>
  );

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="brand">
          <h1><span className="brand-mark" aria-hidden="true">m<span>t</span></span> MixTaper <span className="studio-word">STUDIO</span></h1>
          <p>Analog soul. Digital precision.</p>
        </div>
        <div className="header-actions">
          <label className="upload-btn">
            <FileAudio size={17} /> Add songs
            <input type="file" multiple accept={LOCAL_AUDIO_ACCEPT} disabled={isImportingLocal || isLoadingPlaylist || isProcessing} onChange={event => handleLocalImport(event, 'files')} aria-label="Add songs from local storage" />
          </label>
          <label className={`upload-btn folder-upload-btn ${isImportingLocal ? 'disabled' : ''}`}>
            {isImportingLocal ? <LoaderCircle className="spin" size={17} /> : <FolderOpen size={17} />} {isImportingLocal ? 'Importing…' : 'Import folder'}
            <input type="file" multiple webkitdirectory="" directory="" accept={LOCAL_AUDIO_ACCEPT} disabled={isImportingLocal || isLoadingPlaylist || isProcessing} onChange={event => handleLocalImport(event, 'folder')} aria-label="Import a music folder from local storage" />
          </label>
          <button type="button" className="clear-mixer-button" onClick={clearMixer} disabled={!tracks.length || isImportingLocal || isLoadingPlaylist || isProcessing} title="Remove songs from the mixer, keeping all files and playlists"><Trash2 size={16} /> Clear mixer</button>
          {mixerUndo && <button type="button" className="undo-mixer-button" onClick={undoMixerEdit} disabled={isImportingLocal || isLoadingPlaylist || isProcessing}><Undo2 size={16} /> {mixerUndo.label}</button>}
          <button 
            className={`play-master-btn ${masterIsPlaying || playingState === 'side-flip' ? 'active' : ''}`} 
            onClick={playMasterMix} 
            disabled={!hasTapeTracks || isProcessing || isImporting}
          >
            {masterIsPlaying ? <StopCircle size={18}/> : <Radio size={18}/>}
            {masterIsPlaying ? 'Stop Live Output' : playingState === 'side-flip' ? 'Continue Side B' : 'Start Live Output'}
          </button>
          <button className="export-btn" onClick={handleExport} disabled={!hasTapeTracks || isProcessing || isImporting}>
            <Download size={18}/> {isProcessing ? 'Rendering…' : 'Export WAV'}
          </button>
        </div>
      </header>

      <div className={`local-import-strip ${isImportingLocal ? 'busy' : ''}`} role="status" aria-live="polite">
        <FolderOpen size={15} aria-hidden="true" />
        <span><strong>Local library</strong>{localImportStatus}</span>
        {isImportingLocal && <button type="button" className="cancel-import-button" onClick={() => { localImportControllerRef.current?.abort(); setLocalImportStatus('Cancelling—finishing the current analysis safely…'); }}><X size={14} /> Cancel import</button>}
      </div>

      <SharedStudioPanel status={sharedStatus} />

      <TapeStudioPanel
        settings={tapeSettings}
        onChange={setTapeSettings}
        mixDuration={cassetteStats.programDuration}
        cassetteStats={cassetteStats}
        meterLevels={meterLevels}
        onExportSides={handleTapeExport}
        isProcessing={isProcessing}
        isImporting={isImporting}
        playingState={playingState}
        onContinueSide={() => startLiveSide('B')}
      />

      <div className="spotify-engine-panel track-spacing-panel">
        <div className="engine-header">
          <Clock3 size={20} color="#a6dac9" />
          <h3>Track spacing <span>No overlap or crossfade between songs.</span></h3>
          <span className="spacing-status">NO TRANSITIONS</span>
        </div>
        
        <div className="engine-controls">
          <div className="control-item">
            <label htmlFor="track-pause">Gap between each song</label>
            <div className="flex-row">
              <input id="track-pause" type="range" min="0" max="5" step="0.5" value={trackPause} onChange={e => changeTrackGap(parseFloat(e.target.value))} disabled={!sharedReady || isImporting || isProcessing} aria-describedby="gap-budget" />
              <span>{trackPause.toFixed(1)}s</span>
            </div>
          </div>
          <div className="control-item">
            <label><input type="checkbox" checked={trimSilence} onChange={e => setTrimSilence(e.target.checked)} /> Trim silence already inside files</label>
          </div>
        </div>
        <div className="gap-budget" id="gap-budget">
          <p>Blank silence between every pair of songs—not leftover space at the end. Up to {gapBudget.maxGap.toFixed(1)} s per gap fits this order.</p>
          <div>{gapBudget.sides.map(side => <span key={side.side}>Side {side.side}: {side.gaps} gaps × {trackPause.toFixed(1)} s = {side.silence.toFixed(1)} s silence</span>)}</div>
          <p>The {LIVE_LEAD_IN_SECONDS} s startup silence is also counted. Free time means unused space after all music and silence.</p>
          {gapMessage && <p role="status">{gapMessage}</p>}
        </div>
      </div>

      <SpotifyImporter onLoadPlaylist={loadPlaylistProject} isLoadingPlaylist={isLoadingPlaylist || isImportingLocal} />
      {playlistLoadStatus && <p className="playlist-load-status" role="status" aria-live="polite">{playlistLoadStatus}</p>}

      <main className="setlist">
        <div className="program-toolbar">
          <div><h2>Side sequencer</h2><p>Drag songs into the exact cassette order you want.</p></div>
          <div className="program-toolbar-actions">
            <button type="button" className="level-match-button" onClick={rematchLevels} disabled={!tracks.length || isImporting || isProcessing} title="Re-measure sustained loud passages, reset manual levels, and maximize the balanced program without changing song order"><Gauge size={14} /> Rebalance levels</button>
            <button type="button" onClick={autoBalanceSides} disabled={!tracks.length || isImporting || isProcessing}><RefreshCw size={14} /> Auto-balance</button>
            <button type="button" className={`live-output-button ${masterIsPlaying ? 'active' : ''}`} onClick={playMasterMix} disabled={!hasTapeTracks || isProcessing || isImporting}>{masterIsPlaying ? <StopCircle size={14} /> : <Radio size={14} />}{masterIsPlaying ? 'Stop output' : playingState === 'side-flip' ? 'Continue Side B' : 'Live output'}</button>
          </div>
        </div>
        <p className="level-balance-note">Rebalance levels resets manual live-mixer levels with original dynamics. Recording WAVs default to the maximum supported preset: whole-song perceived loudness matched after EQ and rechecked after peak control—not just the loudest passages. Live and phone playback use separate levels. Intentional quiet intros and musical dynamics remain.</p>
        <div className="live-output-strip"><span className={`live-status-light ${masterIsPlaying ? 'on' : ''}`} /><strong>LIVE DECK OUT</strong><span>{LIVE_LEAD_IN_SECONDS}s silent lead-in, then original-speed playback with a {trackPause.toFixed(1)}s pause between songs—no crossfades.</span></div>
        {arrangementMessage && <p className="arrangement-message" role="status">{arrangementMessage}</p>}
        {recordingDownloads.length > 0 && <div className="recording-save-links" aria-label="Finished recording files"><span>Finished masters · save without rendering again</span>{recordingDownloads.map(file => <a key={file.filename} href={file.url} download={file.filename}><Download size={15} aria-hidden="true" />{file.label}</a>)}</div>}
        <section className={`swap-tray ${draggedTrackId ? 'drop-ready' : ''}`} aria-labelledby="swap-tray-title" data-drop-side="tray" data-drop-index={trayTracks.length}>
          <header className="swap-tray-header">
            <div className="swap-tray-heading"><Inbox size={22} aria-hidden="true" /><div><h3 id="swap-tray-title">Swap tray <span>{trayTracks.length} parked</span></h3><p>Park songs here to make room, then move them to either side. Saved, not recorded.</p></div></div>
            <div className="swap-capacity-summary" aria-label="Available tape time">
              {['A', 'B'].map(side => {
                const used = side === 'A' ? cassetteStats.sideAUsed : cassetteStats.sideBUsed;
                return <div className={`swap-side-time side-${side}`} key={side}><span>Side {side} · {formatClock(Math.ceil(used))} / {formatClock(sideCapacity)}</span><strong>{formatClock(Math.floor(Math.max(0, sideCapacity - used)))} <small>available</small></strong></div>;
              })}
            </div>
          </header>
          <div className="swap-tray-list">
            {trayTracks.length === 0 ? <div className="swap-tray-empty"><Inbox size={19} aria-hidden="true" /><span>Drop songs here or press <strong>Park</strong> on a song to start an exchange.</span></div> : trayTracks.map((track, index) => (
              <div className="track-drop-target" key={track.id} data-drop-side="tray" data-drop-index={index}>
                <TrackRow track={track} audioContext={audioContextRef.current} trackNumber={track.cassettePosition} onMove={moveTrack} onRemove={removeMixerTrack} isBusy={isImporting || isProcessing} onPointerDown={beginPointerDrag} onPointerMove={movePointerDrag} onPointerUp={finishPointerDrag} onPointerCancel={cancelPointerDrag} onDragKeyDown={handleDragKeyDown} isDragging={draggedTrackId === track.id} />
              </div>
            ))}
          </div>
          <p className="swap-tray-help">Available time includes startup silence and song gaps. Drag between sides and tray, or use the Side A / Side B buttons.</p>
        </section>
        {tracks.length === 0 ? (
          <div className="empty-state">
            <Layers size={48} opacity={0.5} />
            <h3>Every good tape starts with a first track.</h3>
            <p>Choose Add songs, import a folder, or load a playlist to build your program.</p>
          </div>
        ) : (
          <div className="side-program-grid">
            {renderSideLane('A', sideATracks, cassetteStats.sideAUsed)}
            {renderSideLane('B', sideBTracks, cassetteStats.sideBUsed)}
            {overflowTracks.length > 0 && (
              <section className="program-overflow">
                <header><div><span className="side-letter">!</span><div><h3>Not on tape</h3><p>Move or remove tracks until they fit.</p></div></div></header>
                <div className="program-track-list">
                  {overflowTracks.map(track => {
                    const globalIndex = tracks.findIndex(item => item.id === track.id);
                    return <TrackRow key={track.id} track={track} audioContext={audioContextRef.current} updateTrackParam={updateTrackParam} trackNumber={track.cassettePosition} trackIndex={globalIndex} globalPlayingState={playingState} playTransitionPreview={() => playTransitionPreview(globalIndex)} onMove={moveTrack} onRemove={removeMixerTrack} isBusy={isImportingLocal || isLoadingPlaylist || isProcessing} onPointerDown={beginPointerDrag} onPointerMove={movePointerDrag} onPointerUp={finishPointerDrag} onPointerCancel={cancelPointerDrag} onDragKeyDown={handleDragKeyDown} isDragging={draggedTrackId === track.id} />;
                  })}
                </div>
              </section>
            )}
          </div>
        )}
      </main>
      <footer className="studio-footer"><span>MIXTAPER STUDIO <i> / </i> MT–1200</span><span>Made for the art of the mixtape.</span></footer>
    </div>
  );
}

export default App;
