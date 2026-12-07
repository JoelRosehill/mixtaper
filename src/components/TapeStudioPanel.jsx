import React from 'react';
import { Cable, Gauge, Info, Play, Power, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { EQ_BANDS } from '../utils/audioEngine';
import { DEFAULT_RECORDING_LOUDNESS_DB, getRecordingLoudnessDb } from '../utils/recordingLoudness';

const durations = [30, 60, 90, 100, 120];

const formatTime = value => {
  const seconds = Math.max(0, Math.round(value || 0));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
};

function Knob({ label, value, min, max, step = 1, unit = '', onChange, disabled = false }) {
  const rotation = -135 + ((value - min) / (max - min)) * 270;
  return (
    <label className="tape-knob">
      <span className="knob-control">
        <span className="knob-shell" style={{ '--knob-rotation': `${rotation}deg` }} aria-hidden="true">
          <span className="knob-indicator" />
        </span>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={event => onChange(Number(event.target.value))}
          aria-label={label}
        />
      </span>
      <strong>{label}</strong>
      <span className="knob-readout">{value > 0 && min < 0 ? '+' : ''}{value}{unit}</span>
    </label>
  );
}

function VuMeter({ label, level }) {
  const degrees = -48 + Math.max(0, Math.min(1, level)) * 96;
  return (
    <div className="vu-meter" aria-label={`${label} level ${Math.round(level * 100)} percent`}>
      <svg viewBox="0 0 240 146" aria-hidden="true">
        <path d="M 30 71 Q 120 -3 210 71" className="meter-arc" />
        <path d="M 160 43 Q 188 49 210 71" className="meter-redline" />
        {Array.from({ length: 25 }, (_, index) => {
          const angle = (-54 + index * 4.5) * Math.PI / 180;
          const major = index % 4 === 0;
          return <line key={index} x1={120 + Math.sin(angle) * 105} y1={128 - Math.cos(angle) * 105} x2={120 + Math.sin(angle) * (major ? 93 : 99)} y2={128 - Math.cos(angle) * (major ? 93 : 99)} className={index > 17 ? 'meter-tick hot' : 'meter-tick'} />;
        })}
        <g className="meter-numbers"><text x="24" y="72">−20</text><text x="67" y="35">−10</text><text x="116" y="25">−3</text><text x="160" y="35">0</text><text x="205" y="72" className="hot">+3</text></g>
        <text x="120" y="89" className="meter-unit">VU</text>
        <text x="120" y="104" className="meter-caption">{label} CHANNEL</text>
        <g className="meter-hand" style={{ transform: `rotate(${degrees}deg)` }}><line x1="120" y1="132" x2="120" y2="33" /></g>
        <circle cx="120" cy="132" r="8" className="meter-hub" />
      </svg>
    </div>
  );
}

function SideMeter({ side, used, capacity }) {
  const ratio = capacity ? Math.min(1, used / capacity) : 0;
  const remaining = Math.floor(Math.max(0, capacity - used));
  return (
    <div className="side-meter">
      <div className="side-label"><strong><b>{side}</b> SIDE {side}</strong><span>{formatTime(capacity)} CAPACITY</span></div>
      <div className="tape-window" aria-label={`Side ${side}: ${formatTime(remaining)} remaining`}>
        <span className="reel reel-left" style={{ '--reel-scale': 1 - ratio * 0.3 }} />
        <span className="tape-path"><i style={{ width: `${ratio * 100}%` }} /></span>
        <span className="reel reel-right" style={{ '--reel-scale': 0.7 + ratio * 0.3 }} />
      </div>
      <div className="side-readout"><strong>{formatTime(Math.ceil(used))}</strong><span className="remaining-time">{formatTime(remaining)} <small>remaining</small></span></div>
      <div className="side-capacity" role="meter" aria-label={`Side ${side} capacity used`} aria-valuemin={0} aria-valuemax={capacity} aria-valuenow={used}><i style={{ width: `${ratio * 100}%` }} /></div>
    </div>
  );
}

export default function TapeStudioPanel({ settings, onChange, mixDuration, cassetteStats, meterLevels, onExportSides, isProcessing, isImporting, playingState, onContinueSide }) {
  const sideCapacity = settings.tapeMinutes * 30;
  const sideAUsed = cassetteStats?.sideAUsed || 0;
  const sideBUsed = cassetteStats?.sideBUsed || 0;
  const overflowCount = cassetteStats?.overflowCount || 0;
  const set = (name, value) => onChange({ ...settings, [name]: value });
  const maximumRecording = () => onChange({ ...settings, balanceWav: true, recordingTargetLufs: DEFAULT_RECORDING_LOUDNESS_DB });
  const resetSignal = () => onChange({ ...settings, enabled: true, ...Object.fromEntries(EQ_BANDS.map(band => [band.key, 0])), outputGain: -3, balanceWav: true, recordingTargetLufs: DEFAULT_RECORDING_LOUDNESS_DB });

  return (
    <section className={`tape-deck ${settings.enabled ? '' : 'bypassed'}`} aria-labelledby="tape-studio-title">
      <div className="deck-topbar">
        <div>
          <span className="deck-model">MT–1200 <span>STEREO CASSETTE SYSTEM</span></span>
          <h2 id="tape-studio-title">Cassette recording console</h2>
        </div>
        <div className="deck-vents" aria-hidden="true" />
        <div className="deck-power">
          <span className={`power-lamp ${settings.enabled ? 'on' : ''}`} />
          <button className="hardware-button" type="button" onClick={() => set('enabled', !settings.enabled)} aria-pressed={settings.enabled}>
            <Power size={15} /> {settings.enabled ? 'EQ on' : 'EQ bypassed'}
          </button>
        </div>
      </div>

      {playingState === 'side-flip' && (
        <div className="side-flip-panel" role="status" aria-live="polite">
          <div className="flip-cassette" aria-hidden="true"><span>A</span><RotateCcw size={20} /><span>B</span></div>
          <div><strong>Side A finished</strong><span>Flip the cassette, then continue with Side B.</span></div>
          <button type="button" onClick={onContinueSide} disabled={isImporting || isProcessing}><Play size={15} /> Play Side B</button>
        </div>
      )}

      <div className="deck-main">
        <div className="tape-transport">
          <div className="duration-bank" role="group" aria-label="Cassette duration">
            <span className="panel-label">Cassette length</span>
            <div className="hardware-tabs">
              {durations.map(duration => (
                <button key={duration} type="button" aria-pressed={settings.tapeMinutes === duration} className={settings.tapeMinutes === duration ? 'active' : ''} onClick={() => set('tapeMinutes', duration)}>
                  C-{duration}<small>{duration / 2}m / side</small>
                </button>
              ))}
            </div>
          </div>

          <div className="side-meters">
            <SideMeter side="A" used={sideAUsed} capacity={sideCapacity} />
            <SideMeter side="B" used={sideBUsed} capacity={sideCapacity} />
          </div>

          <div className={`tape-counter ${overflowCount > 0 ? 'overflow' : ''}`}>
            <span>Program incl. silence</span>
            <strong>{formatTime(mixDuration)}</strong>
            <span>of {formatTime(sideCapacity * 2)}</span>
            {overflowCount > 0 && <em>{overflowCount} {overflowCount === 1 ? 'track does' : 'tracks do'} not fit</em>}
          </div>
          <div className="fit-status"><span className="fit-lamp" /> Whole-track auto-fit active <i>Original order preserved within each side</i></div>

          <div className="deck-setting-note">
            <Info size={15} />
            <div><strong>Set these on the cassette deck</strong><span>Reference only—the software does not digitally imitate tape formulation, transport, or noise reduction.</span></div>
          </div>

          <div className="transport-settings">
            <label>
              <span>Tape in deck</span>
              <select value={settings.tapeType} onChange={event => set('tapeType', event.target.value)}>
                <option value="normal">Type I · Normal</option>
                <option value="chrome">Type II · Chrome</option>
                <option value="ferrichrome">Type III · Ferrichrome</option>
                <option value="metal">Type IV · Metal</option>
              </select>
            </label>
            <label>
              <span>Deck speed</span>
              <select value={settings.tapeSpeed} onChange={event => set('tapeSpeed', Number(event.target.value))}>
                <option value={1.875}>1⅞ ips · Cassette</option>
                <option value={3.75}>3¾ ips · High speed</option>
                <option value={7.5}>7½ ips · Studio</option>
              </select>
            </label>
            <label>
              <span>Deck noise reduction</span>
              <select value={settings.noiseReduction} onChange={event => set('noiseReduction', event.target.value)}>
                <option value="off">NR off</option>
                <option value="b">B-style · Light</option>
                <option value="c">C-style · Strong</option>
              </select>
            </label>
          </div>
        </div>

        <div className="meter-bridge">
          <div className="monitor-title"><span className="panel-label"><Gauge size={14} /> Output monitor</span><span className={`monitor-status ${playingState !== 'stopped' ? 'running' : ''}`}>{isProcessing ? 'RENDERING' : playingState === 'side-flip' ? 'FLIP TAPE' : playingState === 'master-a' ? 'SIDE A' : playingState === 'master-b' ? 'SIDE B' : playingState !== 'stopped' ? 'PLAYING' : 'STANDBY'}</span></div>
          <div className="vu-pair">
            <VuMeter label="LEFT" level={meterLevels.left} />
            <VuMeter label="RIGHT" level={meterLevels.right} />
          </div>
          <div className="signal-display"><span>RECORD BUS</span><strong>CLEAN</strong><span>{settings.outputGain > 0 ? '+' : ''}{settings.outputGain} dB</span></div>
          <p>VU meters show average live signal, not the WAV’s highest sample peak.</p>
        </div>
      </div>

      <div className="deck-controls">
        <div className="control-module equalizer-module">
          <div className="module-heading"><SlidersHorizontal size={16} /><div><strong>7-band equalizer <span className="live-eq-badge">LIVE</span></strong><span>Optional correction before the deck. Leave flat for a transparent transfer.</span></div></div>
          <div className="knob-row eq-knobs">
            {EQ_BANDS.map(band => (
              <Knob key={band.key} label={band.label} value={settings[band.key]} min={-12} max={12} step={0.5} unit=" dB" onChange={value => set(band.key, value)} />
            ))}
          </div>
        </div>

        <div className="control-module recording-output-module">
          <div className="module-heading"><Cable size={16} /><div><strong>Recording output</strong><span>Live output and exported-song loudness have separate controls.</span></div></div>
          <div className="recording-output-grid">
            <div className="recording-level-knobs">
              <Knob label="LIVE OUTPUT" value={settings.outputGain} min={-18} max={0} unit=" dB" onChange={value => set('outputGain', value)} disabled={isProcessing || isImporting} />
              <Knob label="WAV LOUDNESS" value={getRecordingLoudnessDb(settings)} min={-18} max={-9} step={0.5} unit=" LUFS" onChange={value => set('recordingTargetLufs', value)} disabled={settings.balanceWav === false || isProcessing || isImporting} />
            </div>
            <div className="recording-guidance">
              <div><strong>No digital tape simulation</strong><span>No saturation, hiss, wow/flutter, bias, or tape-tone processing is added.</span></div>
              <div><strong>{settings.balanceWav === false ? 'Original dynamics · 0 dBFS peak' : getRecordingLoudnessDb(settings) === DEFAULT_RECORDING_LOUDNESS_DB ? 'Maximum recording preset · −9 LUFS' : 'Whole-song perceived loudness'}</strong><span>{settings.balanceWav === false ? 'One static gain. No limiting; a very dynamic song may keep the entire program quiet.' : 'Match perceived loudness across the whole audible song, after EQ and peak control. −9 is the strongest supported target; lower it for less limiting. −2 dBFS sample headroom allows for conversion overs.'}</span></div>
            </div>
          </div>
          <label className="wav-balance-setting"><input type="checkbox" checked={settings.balanceWav !== false} disabled={isProcessing || isImporting} onChange={event => set('balanceWav', event.target.checked)} /><span><strong>Stronger, matched recording WAVs</strong><small>On by default: perceptual whole-song matching, verified after limiting. Quiet intros, pauses and fades are not forced loud. Off: keep manual levels and original dynamics. Set the physical deck's record level before recording.</small></span></label>
        </div>
      </div>

      <div className="deck-footer">
        <div className="preset-bank signal-actions">
          <span className="panel-label">Transfer defaults</span>
          <button type="button" onClick={resetSignal}><RotateCcw size={14} /> Reset clean signal</button>
          <button type="button" onClick={maximumRecording} disabled={isProcessing || isImporting}>Maximum recording preset</button>
        </div>
        <button className="record-button" type="button" onClick={onExportSides} disabled={isProcessing || isImporting || mixDuration === 0}>
          <span className="record-dot" /> {isProcessing ? 'Rendering…' : 'Export clean WAV sides'}
        </button>
      </div>
      <div className="deck-signal-path"><span>RECORDING WAV: EQ <i>→</i> {settings.balanceWav === false ? 'MANUAL LEVELS → STATIC GAIN' : 'LOUDNESS MATCH → PEAK CONTROL'}</span><span>LIVE OUTPUT: ORIGINAL DYNAMICS</span></div>
    </section>
  );
}
