import React, { useEffect, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import { ArrowLeft, ArrowRight, Ear, GripVertical, Inbox, Pause, Play, Volume2, X } from 'lucide-react';
import { apiUrl } from '../utils/apiUrl';
import { scheduleSongGain } from '../utils/songEnvelope';

const formatDuration = seconds => {
  const value = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
};

const formatGain = value => `${value > 0 ? '+' : ''}${Number(value || 0).toFixed(1)} dB`;

const TrackRow = ({ track, audioContext, updateTrackParam, trackNumber, trackIndex, globalPlayingState, playTransitionPreview, onMove, onRemove, isBusy, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onDragKeyDown, isDragging }) => {
  const containerRef = useRef(null);
  const wavesurfer = useRef(null);
  const previewGain = useRef(null);
  const previewEnvelope = useRef(null);
  const latestTrack = useRef(track);
  latestTrack.current = track;
  const [isPlaying, setIsPlaying] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const isPreviewing = globalPlayingState === `transition-${trackIndex}`;
  const isParked = track.cassetteSide === 'tray';
  const duration = (track.trimEnd - track.trimStart) / track.speed;
  const sideColor = track.cassetteSide === 'B' ? '#e2bd73' : track.cassetteSide === 'overflow' ? '#d27b69' : '#9fd9c3';
  const gainDb = 20 * Math.log10(Math.max(track.volume, 1e-12));

  useEffect(() => {
    if (!containerRef.current) return;
    const ws = WaveSurfer.create({
      container: containerRef.current,
      waveColor: sideColor,
      progressColor: '#f2c778',
      cursorColor: '#eef5ef',
      barWidth: 2,
      barGap: 2,
      barRadius: 1,
      height: 54,
      normalize: true,
    });
    const media = ws.getMediaElement();
    media.preload = 'none';
    media.crossOrigin = 'anonymous';
    // Native media volume stops at unity. A GainNode lets previews use exactly
    // the same boost/attenuation as the live bus and exported master.
    const source = audioContext.createMediaElementSource(media);
    const gain = audioContext.createGain();
    gain.gain.value = track.volume;
    source.connect(gain);
    gain.connect(audioContext.destination);
    previewGain.current = gain;
    const applyEnvelope = () => {
      const current = latestTrack.current;
      const now = audioContext.currentTime;
      const start = now - (media.currentTime - current.trimStart) / current.speed;
      gain.gain.cancelScheduledValues(now);
      scheduleSongGain(gain.gain, start, start + (current.trimEnd - current.trimStart) / current.speed, current.volume, 0, now);
    };
    previewEnvelope.current = applyEnvelope;
    setIsReady(false);
    wavesurfer.current = ws;
    ws.on('ready', () => {
      setIsReady(true);
      ws.setVolume(1);
      ws.setPlaybackRate(track.speed);
    });
    ws.on('finish', () => setIsPlaying(false));
    ws.on('play', applyEnvelope);
    ws.on('seeking', () => { if (!media.paused) applyEnvelope(); });
    ws.on('pause', () => {
      gain.gain.cancelScheduledValues(audioContext.currentTime);
      setIsPlaying(false);
    });
    ws.on('timeupdate', time => {
      if (time >= latestTrack.current.trimEnd && !media.paused) ws.pause();
    });

    const objectUrl = track.file ? URL.createObjectURL(track.file) : null;
    ws.load(objectUrl || apiUrl(track.audioUrl), track.waveformPeaks, track.duration || track.buffer?.duration).catch(error => {
      console.error(`Could not prepare preview for ${track.title}`, error);
    });
    return () => {
      try { ws.destroy(); } catch (error) {}
      wavesurfer.current = null;
      source.disconnect();
      gain.disconnect();
      previewGain.current = null;
      previewEnvelope.current = null;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.file, track.audioUrl, audioContext, isParked]);

  useEffect(() => {
    if (!wavesurfer.current || !isReady) return;
    if (isPlaying) previewEnvelope.current?.();
    else previewGain.current?.gain.setTargetAtTime(track.volume, audioContext.currentTime, 0.015);
    wavesurfer.current.setPlaybackRate(track.speed);
    wavesurfer.current.setOptions({ waveColor: sideColor });
  }, [track.volume, track.speed, sideColor, isReady, isPlaying, audioContext]);

  const togglePlay = async () => {
    if (!wavesurfer.current || !isReady) return;
    try {
      if (audioContext.state === 'suspended') await audioContext.resume();
      await wavesurfer.current.playPause();
      setIsPlaying(wavesurfer.current.isPlaying());
    } catch (error) {
      console.error(`Could not play ${track.title}`, error);
      setIsPlaying(false);
    }
  };

  const dragHandle = <span className="drag-handle" onPointerDown={event => !isBusy && onPointerDown(event, track.id)} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} onKeyDown={event => !isBusy && onDragKeyDown(event, track)} role="button" tabIndex={isBusy ? -1 : 0} aria-disabled={isBusy} aria-label={`Drag ${track.title} to reorder`} title="Drag to reorder. Left/right: choose side. Up/down: reorder. T: park in Swap tray."><GripVertical size={17} /></span>;
  const sideButtons = <>
    {track.cassetteSide !== 'A' && <button type="button" disabled={isBusy} aria-label={`Move ${track.title} to Side A`} onClick={() => onMove(track.id, 'A')}><ArrowLeft size={13} /> Side A</button>}
    {track.cassetteSide !== 'B' && <button type="button" disabled={isBusy} aria-label={`Move ${track.title} to Side B`} onClick={() => onMove(track.id, 'B')}>Side B <ArrowRight size={13} /></button>}
  </>;
  const removeButton = <button type="button" className="remove-mixer-track" onClick={() => onRemove(track.id)} disabled={isBusy} aria-label={`Remove ${track.title} from mixer`} title="Remove from mixer only; keep the source file"><X size={13} /> Remove</button>;

  if (isParked) return (
    <article className={`compact-track-card tray-track ${isDragging ? 'dragging' : ''}`} aria-label={track.title}>
      <div className="compact-track-head">
        {dragHandle}
        <span className="compact-track-number">{trackNumber}</span>
        <div className="compact-track-info"><strong>{track.title || track.file?.name}</strong><span>{track.artist || 'Unknown artist'}</span></div>
        <span className="track-runtime">{formatDuration(duration)}</span>
      </div>
      <div className="compact-track-actions">{sideButtons}{removeButton}</div>
    </article>
  );

  return (
    <article className={`compact-track-card ${isDragging ? 'dragging' : ''}`} aria-label={track.title}>
      <div className="compact-track-head">
        {dragHandle}
        <span className="compact-track-number">{trackNumber}</span>
        <div className="compact-track-info"><strong>{track.title || track.file?.name}</strong><span>{track.artist || 'Unknown artist'}</span></div>
        <span className="track-runtime">{formatDuration(duration)}</span>
        <button type="button" onClick={togglePlay} disabled={!isReady || isBusy} className="track-play-btn" aria-label={`${isPlaying ? 'Pause' : 'Preview'} ${track.title}`}>{isPlaying ? <Pause size={16} /> : <Play size={16} />}</button>
      </div>

      <div className="compact-track-meta"><span>{track.bpm} BPM</span><span>{track.speed.toFixed(2)}×</span><span className="side-position">{track.cassetteSide === 'overflow' ? 'Does not fit' : `Side ${track.cassetteSide} · ${track.cassettePosition}`}</span><span className={`level-match-readout ${track.levelMode === 'manual' ? 'manual' : ''}`}>{track.levelMode === 'manual' ? 'Manual' : track.levelMode === 'matched' ? 'Matched' : 'Unity'} {formatGain(track.autoGainDb)}</span></div>
      <div className="compact-waveform" ref={containerRef} />

      <div className="compact-track-actions">
        <label className="compact-volume"><Volume2 size={13} /><span>Level</span><input type="range" min={Math.min(-60, Math.floor(gainDb))} max={Math.max(24, Math.ceil(gainDb))} step="0.1" value={gainDb} disabled={isBusy} onChange={event => updateTrackParam(track.id, 'volume', Math.pow(10, Number(event.target.value) / 20))} aria-label={`${track.title} level`} aria-valuetext={formatGain(gainDb)} /><output>{formatGain(gainDb)}</output></label>
        {sideButtons}
        <button type="button" disabled={isBusy} onClick={() => onMove(track.id, 'tray')} aria-label={`Park ${track.title} in Swap tray`} title="Keep this song aside while rearranging; not played or recorded"><Inbox size={13} /> Park</button>
        {trackNumber > 1 && <button type="button" disabled={isBusy} className={isPreviewing ? 'active' : ''} onClick={playTransitionPreview}><Ear size={13} /> {isPreviewing ? 'Stop transition' : 'Check transition'}</button>}
        {removeButton}
      </div>
    </article>
  );
};

export default TrackRow;
