const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPhoneStream } = require('./phoneStream');

const song = (id, start = 0, end = 10) => ({ id, title: id, artist: 'Artist', audioFile: `C:/music/${id}.mp3`, trimStart: start, trimEnd: end, speed: 1, volume: 0.35, levelPeak: 1, pan: 0 });

test('one continuous stream contains a blank lead-in and exact inter-song gap', () => {
  const plan = buildPhoneStream([song('one', 2, 12), song('two', 0, 8)], { outputGain: -3 }, 1, 2);
  const graph = plan.args[plan.args.indexOf('-filter_complex') + 1];
  assert.equal(plan.timeline[0].start, 1.5);
  assert.equal(plan.timeline[1].start, 13.5);
  assert.equal(plan.duration, 21.5);
  assert.match(graph, /anullsrc.*duration=1\.5/);
  assert.match(graph, /concat=n=4:v=0:a=1/);
  assert.match(graph, /atrim=start=2\.000000:end=12\.000000/);
});

test('applies EQ, master, and a safety ceiling to the stream', () => {
  const plan = buildPhoneStream([song('one')], { outputGain: -3, eq60: 5, eq1k: -2 });
  const graph = plan.args[plan.args.indexOf('-filter_complex') + 1];
  assert.match(graph, /bass=f=60:g=5\.000000/);
  assert.match(graph, /equalizer=f=1000:t=q:w=1\.05:g=-2\.000000/);
  assert.match(graph, /alimiter=limit=0\.95/);
});

test('boosted track gains are preserved and one common makeup spans both sides', () => {
  const first = { ...song('one'), volume: 4, levelPeak: 0.25 };
  const second = { ...song('two'), volume: 0.5, levelPeak: 1 };
  const reference = [first, second];
  const a = buildPhoneStream([first], { enabled: false, outputGain: 0 }, 1, 2, reference);
  const b = buildPhoneStream([second], { enabled: false, outputGain: 0 }, 1, 2, reference);
  assert.equal(a.makeup, b.makeup);
  assert.match(a.args[a.args.indexOf('-filter_complex') + 1], /volume=3\.520000,pan/);
  assert.match(b.args[b.args.indexOf('-filter_complex') + 1], /volume=0\.440000,pan/);
});

test('zero gap is preserved without inserting a default two-second pause', () => {
  const plan = buildPhoneStream([song('one', 0, 10), song('two', 0, 8)], {}, 1, 0);
  const graph = plan.args[plan.args.indexOf('-filter_complex') + 1];
  assert.equal(plan.timeline[1].start, 11.5);
  assert.equal(plan.duration, 19.5);
  assert.match(graph, /concat=n=3:v=0:a=1/);
});

test('rejects a side that would exceed its capacity including the startup silence', () => {
  assert.throws(() => buildPhoneStream([song('one', 0, 99)], {}, 1, 0, undefined, 100), /too long/);
  assert.equal(buildPhoneStream([song('one', 0, 98.5)], {}, 1, 0, undefined, 100).duration, 100);
});

test('every phone song fades during its final playback second without changing gaps or duration', () => {
  const tracks = [song('one', 2, 12), { ...song('short', 0, 0.4), speed: 2 }];
  const plan = buildPhoneStream(tracks, {}, 1, 3);
  const graph = plan.args[plan.args.indexOf('-filter_complex') + 1];
  assert.match(graph, /afade=t=out:st=9\.000000:d=1\.000000:curve=tri/);
  assert.match(graph, /atempo=2\.000000,afade=t=out:st=0\.000000:d=0\.200000:curve=tri/);
  assert.equal(plan.timeline[1].start, 14.5);
  assert.equal(plan.duration, 14.7);
});
