import test from 'node:test';
import assert from 'node:assert/strict';
import { loopOnFinish } from '../public/wall/facebook-player.js';

test('a Facebook player repeats after finishing, not after a pause', () => {
  const callbacks = new Map();
  const calls = [];
  const player = {
    subscribe(event, callback) {
      callbacks.set(event, callback);
      return { release: () => callbacks.delete(event) };
    },
    seek(position) { calls.push(['seek', position]); },
    play() { calls.push(['play']); },
  };

  const dispose = loopOnFinish(player);
  assert.deepEqual([...callbacks.keys()], ['finishedPlaying']);
  callbacks.get('paused')?.();
  assert.deepEqual(calls, []);
  for (let i = 0; i < 3; i += 1) callbacks.get('finishedPlaying')();
  assert.deepEqual(calls, [['seek', 0], ['play'], ['seek', 0], ['play'], ['seek', 0], ['play']]);
  dispose();
});

test('disposing a Facebook loop releases its subscription and ignores a late finish', () => {
  let finish;
  let releases = 0;
  const stop = loopOnFinish({
    subscribe(event, callback) {
      finish = callback;
      return { release(name) { assert.equal(name, event); releases += 1; } };
    },
    seek() { assert.fail('A stopped video must not seek'); },
    play() { assert.fail('A stopped video must not start again'); },
  });

  stop();
  stop();
  finish();
  assert.equal(releases, 1);
});