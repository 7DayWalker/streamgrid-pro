import test from 'node:test';
import assert from 'node:assert/strict';
import { CLIP_ID, createMeasurements, normalizeReport, regionLabel } from '../public/regional/measurements.js';

const example = {
  version: 1, clip: CLIP_ID, id: 'b'.repeat(32), region: '  Lagos, Nigeria  ',
  startedAt: '2026-12-03T09:30:00.000Z', outcome: 'complete', startupMs: 540,
  stalls: 1, rebufferMs: 125, playedMs: 12_000,
};

test('tracks initial startup separately from later buffering', () => {
  const timer = createMeasurements(100);
  timer.waiting(130);
  assert.deepEqual(timer.sample(200), { startupMs: null, stalls: 0, rebufferMs: 0 });
  timer.playing(350.6);
  timer.waiting(1100);
  timer.waiting(1250);
  assert.deepEqual(timer.sample(1300), { startupMs: 251, stalls: 1, rebufferMs: 200 });
  timer.playing(1400);
  timer.waiting(1500);
  timer.playing(1600);
  assert.deepEqual(timer.sample(2000), { startupMs: 251, stalls: 2, rebufferMs: 400 });
});

test('imports only the known report shape and clip', () => {
  assert.deepEqual(normalizeReport({ ...example, unused: 'ignore' }), { ...example, region: 'Lagos, Nigeria' });
  assert.equal(normalizeReport({ ...example, outcome: 'error', startupMs: null }).startupMs, null);
  for (const override of [
    { clip: 'external-video' }, { version: 2 }, { id: 'bad' }, { startedAt: 'tomorrow' },
    { outcome: 'unknown' }, { startupMs: -1 }, { stalls: 1.5 }, { rebufferMs: Infinity }, { playedMs: '1234' },
    { region: '' }, { region: 'a'.repeat(61) }, { region: 'two\nlines' },
  ]) assert.throws(() => normalizeReport({ ...example, ...override }));
  assert.equal(regionLabel('  Zürich  '), 'Zürich');
});
