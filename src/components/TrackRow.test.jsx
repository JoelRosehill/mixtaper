import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import WaveSurfer from 'wavesurfer.js';
import TrackRow from './TrackRow';

jest.mock('wavesurfer.js', () => ({ __esModule: true, default: { create: jest.fn() } }));

test('preview uses boosted Web Audio gain while the level slider edits in dB', () => {
  const media = {};
  const ws = {
    getMediaElement: () => media, on: jest.fn((name, callback) => { if (name === 'ready') callback(); }),
    load: jest.fn(() => Promise.resolve()), setVolume: jest.fn(), setPlaybackRate: jest.fn(),
    setOptions: jest.fn(), destroy: jest.fn(),
  };
  WaveSurfer.create.mockReturnValue(ws);
  const source = { connect: jest.fn(), disconnect: jest.fn() };
  const gain = { gain: { value: 0, setTargetAtTime: jest.fn() }, connect: jest.fn(), disconnect: jest.fn() };
  const context = { currentTime: 0, destination: {}, createMediaElementSource: jest.fn(() => source), createGain: () => gain };
  const update = jest.fn();
  const { unmount } = render(<TrackRow track={{ id: 'one', title: 'Song', trimStart: 0, trimEnd: 10, duration: 10, speed: 1, volume: 2.5, autoGainDb: 8, cassetteSide: 'A', cassettePosition: 1, levelMode: 'matched', audioUrl: '/song.mp3', waveformPeaks: [[0.5]] }} audioContext={context} updateTrackParam={update} trackNumber={1} globalPlayingState="stopped" />);
  expect(gain.gain.value).toBe(2.5);
  expect(ws.setVolume).toHaveBeenCalledWith(1);
  expect(media.crossOrigin).toBe('anonymous');
  expect(media.preload).toBe('none');
  fireEvent.change(screen.getByRole('slider', { name: 'Song level' }), { target: { value: '6' } });
  expect(update.mock.calls[0][0]).toBe('one');
  expect(update.mock.calls[0][1]).toBe('volume');
  expect(update.mock.calls[0][2]).toBeCloseTo(Math.pow(10, 6 / 20));
  unmount();
  expect(source.disconnect).toHaveBeenCalled();
  expect(gain.disconnect).toHaveBeenCalled();
});

test('parked rows are lightweight, with return buttons and no waveform or level control', () => {
  WaveSurfer.create.mockClear();
  const move = jest.fn();
  render(<TrackRow track={{ id: 'parked', title: 'Purple Rain', artist: 'Prince', trimStart: 0, trimEnd: 517, speed: 1, volume: 0.83, cassetteSide: 'tray' }} trackNumber={1} onMove={move} />);
  expect(WaveSurfer.create).not.toHaveBeenCalled();
  expect(screen.getByText('8:37')).toBeTruthy();
  expect(screen.queryByRole('slider')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Move Purple Rain to Side B' }));
  expect(move).toHaveBeenCalledWith('parked', 'B');
});

test('song preview schedules the same final-second fade when playback starts mid-song', () => {
  const events = {};
  const media = { currentTime: 9.5, paused: false };
  const ws = { getMediaElement: () => media, on: (event, callback) => { events[event] = callback; },
    load: jest.fn(async () => {}), setVolume: jest.fn(), setPlaybackRate: jest.fn(), setOptions: jest.fn(), destroy: jest.fn() };
  WaveSurfer.create.mockReturnValue(ws);
  const parameter = { value: 0, cancelScheduledValues: jest.fn(), setValueAtTime: jest.fn(), linearRampToValueAtTime: jest.fn(), setTargetAtTime: jest.fn() };
  const node = { connect: jest.fn(), disconnect: jest.fn() };
  const gain = { ...node, gain: parameter };
  const context = { currentTime: 20, destination: {}, createMediaElementSource: () => node, createGain: () => gain };
  render(<TrackRow track={{ id: 'one', title: 'Song', trimStart: 0, trimEnd: 10, duration: 10, speed: 1, volume: 0.8, cassetteSide: 'A', audioUrl: '/song.mp3' }} audioContext={context} trackNumber={1} />);
  events.play();
  expect(parameter.cancelScheduledValues).toHaveBeenCalledWith(20);
  expect(parameter.setValueAtTime).toHaveBeenCalledWith(0.4, 20);
  expect(parameter.linearRampToValueAtTime).toHaveBeenCalledWith(0, 20.5);
});
