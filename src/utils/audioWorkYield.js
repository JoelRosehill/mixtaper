// Let UI/input tasks run between audio chunks without relying on chained
// timers, which browsers throttle when an export tab is in the background.
// Close both ports after each task so Node/test processes can also finish.
export const yieldAudioWork = () => new Promise(resolve => {
  if (typeof MessageChannel === 'undefined') { setTimeout(resolve, 0); return; }
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    channel.port2.close();
    resolve();
  };
  channel.port2.postMessage(null);
});
