import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareHeldLoop, createHeldPlayer} from '../src/held-player.js';
import {design} from '../src/design.js';
import {playableNotes} from '../src/playback.js';

test('held loop preserves attack once and joins with matching waveform', () => {
 const rate = 8000, length = rate * 2;
 const phase = Float32Array.from({length}, (_, i) => i * 120 / rate);
 const samples = Float32Array.from({length}, (_, i) => Math.sin(2 * Math.PI * phase[i]) * Math.min(1, i / (rate * .1)));
 const loop = prepareHeldLoop(samples, rate, phase);
 assert.ok(loop.loopStart > .3 && loop.loopEnd < 1.65);
 assert.equal(loop.data[0], samples[0]);
 const a = Math.round(loop.loopStart * rate), b = Math.round(loop.loopEnd * rate);
 assert.ok(Math.abs(loop.data[b - 1] - loop.data[a - 1]) < 1e-6);
 assert.ok(Math.abs(loop.data[b - 1] - loop.data[a]) < .1);
});

function fixture() {
 const sources = [], gains = [], events = [];
 const context = {
  sampleRate: 8000, currentTime: 10, destination: {}, resume: async () => {},
  createBuffer: () => ({copyToChannel(data) { this.data = data; }}),
  createBufferSource() {
   const source = {connect() {}, disconnect() {}, start(at, offset) { this.started = [at, offset]; },
    stop(at) { this.stopped = at; }};
   sources.push(source);
   return source;
  },
  createGain() {
   const param = {value: 1, events: [], cancelScheduledValues(t) { this.events.push(['cancel', t]); },
    setValueAtTime(v, t) { this.value = v; this.events.push(['set', v, t]); },
    linearRampToValueAtTime(v, t) { this.value = v; this.events.push(['ramp', v, t]); }};
   const gain = {gain: param, connect() {}, disconnect() {}};
   gains.push(gain);
   return gain;
  }
 };
 const player = {context, createContext: () => context, stop() { events.push('player-stop'); }};
 const held = createHeldPlayer(player, {
  onState: state => events.push(['state', state]),
  onTrace: traces => events.push(['trace', traces]),
  onError: error => { throw error; }
 });
 return {held, context, sources, gains, events};
}

test('held player updates in steady region, crossfades, wraps trace and stops', async () => {
 const f = fixture();
 const d = design();
 const n = playableNotes(d)[0];
 await f.held.start(d, n, {model: 'physical', droneLevel: 0, volume: .2});
 assert.equal(f.held.active, true);
 assert.equal(f.sources[0].started[1], 0);
 assert.equal(f.events.find(e => e[0] === 'trace')?.[1].length, 1);
 f.context.currentTime += 2.5;
 assert.ok(f.held.elapsed < 1.6);
 assert.ok(f.held.unwrappedElapsed > 2.4);
 assert.equal(f.held.wrap(f.held.unwrappedElapsed), f.held.elapsed);
 await f.held.update(d, n, {model: 'physical', droneLevel: 0, volume: .25});
 assert.ok(f.sources[1].started[1] > .3, 'replacement skips the attack');
 assert.ok(f.sources[0].stopped > f.context.currentTime);
 assert.equal(f.events.filter(e => e[0] === 'state').length, 1);
 f.held.stop();
 assert.equal(f.held.active, false);
 assert.equal(f.held.elapsed, null);
 assert.ok(f.sources[1].stopped > f.context.currentTime);
 assert.deepEqual(f.events.at(-1), ['state', false]);
});

test('stop invalidates pending context resume', async () => {
 const f = fixture();
 let resume;
 f.context.resume = () => new Promise(resolve => { resume = resolve; });
 const d = design();
 const task = f.held.start(d, playableNotes(d)[0], {model: 'simple', volume: .2});
 f.held.stop();
 resume();
 await task;
 assert.equal(f.sources.length, 0);
 assert.equal(f.held.active, false);
});
