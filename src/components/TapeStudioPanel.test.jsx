import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import TapeStudioPanel from './TapeStudioPanel';
import { EQ_BANDS } from '../utils/audioEngine';

const defaults = { enabled: true, tapeMinutes: 90, tapeType: 'normal', tapeSpeed: 1.875,
  noiseReduction: 'off', outputGain: -3, ...Object.fromEntries(EQ_BANDS.map(band => [band.key, 0])) };
const props = { mixDuration: 120, meterLevels: { left: 0, right: 0 }, playingState: 'stopped' };

test('legacy mixer settings get a WAV loudness default without changing the live output control', () => {
  const change = jest.fn();
  render(<TapeStudioPanel {...props} settings={defaults} onChange={change} />);
  expect(screen.getByRole('slider', { name: 'WAV LOUDNESS' })).toHaveValue('-9');
  expect(screen.getByRole('slider', { name: 'LIVE OUTPUT' })).toHaveValue('-3');
  fireEvent.change(screen.getByRole('slider', { name: 'WAV LOUDNESS' }), { target: { value: '-9.5' } });
  expect(change).toHaveBeenLastCalledWith({ ...defaults, recordingTargetLufs: -9.5 });
  fireEvent.change(screen.getByRole('slider', { name: 'LIVE OUTPUT' }), { target: { value: '-6' } });
  expect(change).toHaveBeenLastCalledWith({ ...defaults, outputGain: -6 });
});

test('manual original-dynamics mode disables WAV loudness and labels the actual export path', () => {
  const change = jest.fn();
  const { rerender } = render(<TapeStudioPanel {...props} settings={{ ...defaults, balanceWav: false }} onChange={change} />);
  expect(screen.getByRole('slider', { name: 'WAV LOUDNESS' })).toBeDisabled();
  expect(screen.getByText(/MANUAL LEVELS → STATIC GAIN/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: /Stronger, matched recording WAVs/ }));
  expect(change).toHaveBeenLastCalledWith({ ...defaults, balanceWav: true });
  rerender(<TapeStudioPanel {...props} settings={{ ...defaults, balanceWav: true }} onChange={change} isProcessing />);
  expect(screen.getByRole('slider', { name: 'WAV LOUDNESS' })).toBeDisabled();
  expect(screen.getByRole('slider', { name: 'LIVE OUTPUT' })).toBeDisabled();
});

test('clean signal reset restores the flat EQ and the recording loudness starting point', () => {
  const change = jest.fn();
  render(<TapeStudioPanel {...props} settings={{ ...defaults, enabled: false, eq60: 6,
    outputGain: -10, recordingTargetLufs: -15, balanceWav: false }} onChange={change} />);
  fireEvent.click(screen.getByRole('button', { name: 'Reset clean signal' }));
  expect(change).toHaveBeenCalledWith({ ...defaults, recordingTargetLufs: -9, balanceWav: true });
});

test('maximum recording preset restores balancing without touching EQ or live volume', () => {
  const change = jest.fn();
  render(<TapeStudioPanel {...props} settings={{ ...defaults, eq60: 5, recordingTargetLufs: -15, balanceWav: false }} onChange={change} />);
  fireEvent.click(screen.getByRole('button', { name: 'Maximum recording preset' }));
  expect(change).toHaveBeenCalledWith({ ...defaults, eq60: 5, recordingTargetLufs: -9, balanceWav: true });
});
