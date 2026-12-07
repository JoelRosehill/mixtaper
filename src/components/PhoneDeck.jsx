import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Cable, Pause, Play, RotateCcw, Square } from 'lucide-react';
import { apiUrl } from '../utils/apiUrl';
import { calculatePhoneOutput } from '../utils/phoneOutput';
import { buildPhoneTimeline, PHONE_LEAD_IN } from '../utils/phoneTimeline';
import '../PhoneDeck.css';

const formatTime = seconds => {
  const value = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
};

const sideTracks = (mixer, side) => (mixer?.tracks || [])
  .filter(track => track.cassetteSide === side)
  .sort((a, b) => a.cassettePosition - b.cassettePosition);

export default function PhoneDeck() {
  const [mixer, setMixer] = useState(null);
  const [connection, setConnection] = useState('Connecting to the host…');
  const [transport, setTransport] = useState('stopped');
  const [phase, setPhase] = useState('idle');
  const [activeTrack, setActiveTrack] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [message, setMessage] = useState('Connect a wired audio adapter to your cassette deck’s line input.');
  const [outputStrength, setOutputStrength] = useState(100);
  const [playingStrength, setPlayingStrength] = useState(1);
  const [playingSettings, setPlayingSettings] = useState(null);
  const audioRef = useRef(null);
  const programRef = useRef(null);
  const playTokenRef = useRef(0);
  const transportRef = useRef('stopped');

  const changeTransport = value => { transportRef.current = value; setTransport(value); };

  useEffect(() => {
    let active = true;
    const read = async () => {
      try {
        const response = await fetch(apiUrl('/api/mixer'));
        if (!response.ok) throw new Error('Host unavailable');
        const result = await response.json();
        if (active) { setMixer(result.state); setConnection('Connected to shared mixer'); }
      } catch (error) { if (active) setConnection(error.message); }
    };
    read();
    const events = new EventSource(apiUrl('/api/mixer/events'));
    events.onmessage = read;
    events.onerror = () => { if (active) setConnection('Reconnecting to host…'); };
    events.onopen = () => { if (active) setConnection('Connected to shared mixer'); };
    const audio = audioRef.current;
    return () => { active = false; events.close(); audio?.pause(); };
  }, []);

  useEffect(() => {
    if (!('mediaSession' in navigator)) return undefined;
    const session = navigator.mediaSession;
    const handlers = {
      play: () => {
        if (audioRef.current?.src) audioRef.current.play().then(() => {
          changeTransport('playing');
          session.playbackState = 'playing';
        }).catch(() => {});
      },
      pause: () => {
        audioRef.current?.pause();
        changeTransport('paused');
        setMessage('Paused from the phone or lock screen.');
      },
      stop: () => {
        playTokenRef.current += 1;
        audioRef.current?.pause();
        if (audioRef.current) { audioRef.current.removeAttribute('src'); audioRef.current.load(); }
        programRef.current = null;
        changeTransport('stopped');
        session.playbackState = 'none';
        setActiveTrack(null);
        setPhase('idle');
        setMessage('Output stopped.');
      },
    };
    Object.entries(handlers).forEach(([action, handler]) => {
      try { session.setActionHandler(action, handler); } catch { /* Unsupported lock-screen action. */ }
    });
    return () => Object.keys(handlers).forEach(action => {
      try { session.setActionHandler(action, null); } catch { /* Unsupported action. */ }
    });
  }, []);

  const stop = () => {
    playTokenRef.current += 1;
    programRef.current = null;
    const audio = audioRef.current;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
    changeTransport('stopped');
    setActiveTrack(null);
    setPhase('idle');
    setElapsed(0);
    setMessage('Output stopped. The cassette deck can be stopped now.');
  };

  const playSide = async side => {
    const tracks = sideTracks(mixer, side);
    if (!tracks.length) { setMessage(`Side ${side} has no songs.`); return; }
    const strength = outputStrength / 100;
    const gap = mixer?.trackPause ?? 2;
    const timeline = buildPhoneTimeline(tracks, gap);
    if (timeline[timeline.length - 1].end > (mixer?.tapeSettings?.tapeMinutes || 60) * 30 + 1e-7) {
      setMessage(`Side ${side} is too long for this cassette. Shorten the gaps or remove a song in the studio before recording.`);
      return;
    }
    const token = ++playTokenRef.current;
    programRef.current = { side, timeline, tracks, gap, referenceTracks: (mixer?.tracks || []).filter(track => ['A', 'B'].includes(track.cassetteSide)) };
    const audio = audioRef.current;
    audio.pause();
    audio.crossOrigin = 'anonymous';
    audio.src = apiUrl(`/api/phone/side/${side}/stream?strength=${strength}&session=${token}-${Date.now()}`);
    audio.preload = 'auto';
    audio.load();
    setPlayingStrength(strength);
    setPlayingSettings(mixer?.tapeSettings || {});
    setActiveTrack(null);
    setElapsed(0);
    setPhase('lead');
    changeTransport('preparing');
    setMessage(`Preparing Side ${side}. The first ${PHONE_LEAD_IN}s are silent so the deck can settle.`);
    if ('audioSession' in navigator) {
      try { navigator.audioSession.type = 'playback'; } catch { /* Not supported by this browser. */ }
    }
    if ('mediaSession' in navigator) {
      const session = navigator.mediaSession;
      if ('MediaMetadata' in window) session.metadata = new window.MediaMetadata({
        title: `Side ${side} · MixTaper`,
        artist: `${tracks.length} songs · cassette recording`,
        album: 'MixTaper Studio',
      });
      session.playbackState = 'playing';
    }
    try {
      await audio.play();
      if (token === playTokenRef.current) changeTransport('playing');
    } catch (error) {
      if (token === playTokenRef.current) {
        changeTransport('paused');
        setMessage(`Playback could not start: ${error.message}. Tap Resume, or check that FFmpeg is installed on the host.`);
      }
    }
  };

  const togglePause = async () => {
    const audio = audioRef.current;
    if (transport === 'playing' || transport === 'preparing') {
      audio.pause();
      changeTransport('paused');
      setMessage('Paused. Recording is not advancing.');
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    } else if (transport === 'paused') {
      try {
        await audio.play();
        changeTransport('playing');
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
        setMessage('Playback resumed.');
      } catch { setMessage('Tap Resume again to allow audio playback.'); }
    }
  };

  const onTimeUpdate = () => {
    const program = programRef.current;
    if (!program) return;
    const time = audioRef.current.currentTime;
    const segment = program.timeline.find(item => time >= item.start && time < item.end);
    if (segment) {
      setActiveTrack(segment.track);
      setPhase('song');
      setElapsed(time - segment.start);
      if (transportRef.current !== 'paused') setMessage(`Playing Side ${program.side} · song ${segment.index + 1} of ${program.tracks.length}`);
    } else if (time < PHONE_LEAD_IN) {
      setActiveTrack(null);
      setPhase('lead');
      if (transportRef.current !== 'paused') setMessage(`Silent lead-in · ${Math.max(0, PHONE_LEAD_IN - time).toFixed(1)}s before the first song`);
    } else {
      setActiveTrack(null);
      setPhase('gap');
      if (transportRef.current !== 'paused') setMessage(`${program.gap}s blank gap before the next song. No crossfade.`);
    }
  };

  const onEnded = () => {
    const side = programRef.current?.side;
    programRef.current = null;
    changeTransport(side === 'A' && sideTracks(mixer, 'B').length ? 'flip' : 'stopped');
    setActiveTrack(null);
    setPhase('idle');
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
    setMessage(side === 'A' ? 'Side A complete. Flip the cassette, then tap Play Side B.' : 'Side B complete. Stop the cassette deck.');
  };

  const sideA = sideTracks(mixer, 'A');
  const sideB = sideTracks(mixer, 'B');
  const sideDuration = tracks => {
    const timeline = buildPhoneTimeline(tracks, mixer?.trackPause ?? 2);
    return timeline.length ? timeline[timeline.length - 1].end : 0;
  };
  const output = activeTrack ? calculatePhoneOutput(activeTrack, playingSettings || {}, playingStrength, programRef.current?.referenceTracks) : null;
  const outputLocked = ['playing', 'preparing', 'paused'].includes(transport);
  const readout = activeTrack?.title || (phase === 'lead' ? 'Silent lead-in' : phase === 'gap' ? 'Blank tape gap' : transport === 'flip' ? 'Flip the cassette' : 'Ready to record');

  return (
    <main className="phone-deck">
      <audio ref={audioRef} onTimeUpdate={onTimeUpdate} onEnded={onEnded} onError={() => { if (programRef.current && transportRef.current !== 'stopped') { changeTransport('paused'); setMessage('The side stream failed. Check the host connection and FFmpeg, then restart this side.'); } }} />
      <header className="phone-topbar"><a href="/"><ArrowLeft size={16} /> Studio</a><span>MT–1200 / REMOTE DECK</span></header>
      <div className="phone-heading"><span className="phone-led" /><div><h1>Phone output deck</h1><p>{connection}</p></div></div>
      <div className="phone-readout"><span>NOW ON LINE OUT</span><strong>{readout}</strong><small>{activeTrack?.artist || message}</small>{activeTrack && <p>{formatTime(elapsed)} / {formatTime((activeTrack.trimEnd - activeTrack.trimStart) / (activeTrack.speed || 1))}</p>}</div>
      <div className="phone-transport"><button type="button" className="phone-primary" onClick={() => playSide('A')} disabled={!sideA.length}><Play size={18} /> Play Side A</button><button type="button" className={transport === 'flip' ? 'phone-primary' : ''} onClick={() => playSide('B')} disabled={!sideB.length}><RotateCcw size={18} /> Play Side B</button><button type="button" onClick={togglePause} disabled={!['playing', 'paused', 'preparing'].includes(transport)}>{transport === 'paused' ? <Play size={18} /> : <Pause size={18} />}{transport === 'paused' ? 'Resume' : 'Pause'}</button><button type="button" onClick={stop} disabled={transport === 'stopped'}><Square size={17} /> Stop</button></div>
      <p className="phone-status" role="status">{message}</p>
      <section className="phone-output" aria-label="Phone output calibration">
        <div className="phone-output-heading"><div><span>LINE OUTPUT / CALIBRATION</span><h2>Clean phone level</h2></div><strong>{outputStrength}%</strong></div>
        <label htmlFor="phone-output-strength">Output strength {outputLocked ? '· set before starting a side' : ''}</label>
        <input id="phone-output-strength" type="range" min="0" max="100" step="1" value={outputStrength} onChange={event => setOutputStrength(Number(event.target.value))} disabled={outputLocked} />
        <div className="phone-meter-label"><span>Shared output gain {output ? `${output.makeupDb >= 0 ? '+' : ''}${output.makeupDb.toFixed(1)} dB` : 'ready'}</span><span>Peak safety on</span></div>
        <p>One shared output gain preserves the mixer's song balance across both sides. The continuous, peak-protected stream keeps music playing when the screen locks. Mixer levels, EQ, and this output setting are captured when you press Play.</p>
      </section>
      <div className="phone-side-list">{[['A', sideA], ['B', sideB]].map(([side, tracks]) => <section key={side}><header><b>Side {side}</b><span>{tracks.length} songs · {formatTime(sideDuration(tracks))}</span></header><ol>{tracks.map(track => <li key={track.id} className={activeTrack?.id === track.id ? 'active' : ''}><span>{track.title}</span><small>{formatTime((track.trimEnd - track.trimStart) / (track.speed || 1))}</small></li>)}</ol></section>)}</div>
      <footer className="phone-guidance"><Cable size={17} /><p>Use a wired phone output into the cassette deck’s line input. Set phone media volume to maximum, then set the deck’s record level. You can lock the screen after playback starts; leave the browser tab open and the host running. Test a short section before recording a full side.</p></footer>
    </main>
  );
}
