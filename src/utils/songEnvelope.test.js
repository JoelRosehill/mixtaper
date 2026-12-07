import { scheduleSongGain } from './songEnvelope';

const parameter = () => ({ setValueAtTime: jest.fn(), linearRampToValueAtTime: jest.fn() });

test('holds the track level, then fades to silence over its final second', () => {
  const gain = parameter();
  scheduleSongGain(gain, 5, 15, 0.83);
  expect(gain.setValueAtTime.mock.calls).toEqual([[0.83, 5], [0.83, 14]]);
  expect(gain.linearRampToValueAtTime.mock.calls).toEqual([[0, 15]]);
});

test('a short song fades over its duration without a negative scheduling time', () => {
  const gain = parameter();
  scheduleSongGain(gain, 0, 0.4, 1);
  expect(gain.setValueAtTime.mock.calls).toEqual([[1, 0]]);
  expect(gain.linearRampToValueAtTime.mock.calls).toEqual([[0, 0.4]]);
});

test('cropping or seeking into the fade starts at its already-reduced level', () => {
  const gain = parameter();
  scheduleSongGain(gain, -9.5, 0.5, 0.8);
  expect(gain.setValueAtTime.mock.calls).toEqual([[0.4, 0]]);
  expect(gain.linearRampToValueAtTime.mock.calls).toEqual([[0, 0.5]]);
  const live = parameter();
  scheduleSongGain(live, 10, 20, 0.8, 0, 19.5);
  expect(live.setValueAtTime.mock.calls).toEqual([[0.4, 19.5]]);
  expect(live.linearRampToValueAtTime.mock.calls).toEqual([[0, 20]]);
});
