import { yieldAudioWork } from './audioWorkYield';

test('audio yields use a message task and close both ports instead of a chained timer', async () => {
  const original = global.MessageChannel;
  const port1 = { close: jest.fn() };
  const port2 = { close: jest.fn(), postMessage: jest.fn(() => Promise.resolve().then(() => port1.onmessage())) };
  global.MessageChannel = jest.fn(() => ({ port1, port2 }));
  try {
    await yieldAudioWork();
    expect(port2.postMessage).toHaveBeenCalledWith(null);
    expect(port1.close).toHaveBeenCalledTimes(1);
    expect(port2.close).toHaveBeenCalledTimes(1);
  } finally { global.MessageChannel = original; }
});
