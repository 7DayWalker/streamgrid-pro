import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_WINDOWS,
  VIEW_RULE,
  buildMockAnalytics,
  clampDurationSeconds,
  clampWindowCount,
  evaluateTile,
  normalizeTile,
  percentile,
  summarizeTiles,
} from '../lib/analytics.js';

test('clampWindowCount accepts the supported range and rejects invalid values', () => {
  assert.equal(clampWindowCount(8), 8);
  assert.equal(clampWindowCount(String(MAX_WINDOWS)), MAX_WINDOWS);
  assert.throws(() => clampWindowCount(0), RangeError);
  assert.throws(() => clampWindowCount(129), RangeError);
  assert.throws(() => clampWindowCount(8.5), RangeError);
  assert.throws(() => clampWindowCount('many'), RangeError);
});

test('clampDurationSeconds enforces the run duration range', () => {
  assert.equal(clampDurationSeconds(30), 30);
  assert.throws(() => clampDurationSeconds(2), RangeError);
  assert.throws(() => clampDurationSeconds(601), RangeError);
});

test('normalizeTile clamps numbers and rejects out-of-range indexes', () => {
  const tile = normalizeTile({
    index: 3,
    state: 'playing',
    startupMs: 125.6,
    playedSeconds: -4,
    durationSeconds: 8,
    bufferingEvents: 2.9,
    errors: 1.8,
  }, 8);

  assert.deepEqual(tile, {
    index: 3,
    state: 'playing',
    startupMs: 126,
    playedSeconds: 0,
    durationSeconds: 8,
    bufferingEvents: 2,
    errors: 1,
  });
  assert.throws(() => normalizeTile({ index: 0 }, 8), RangeError);
  assert.throws(() => normalizeTile({ index: 9 }, 8), RangeError);
});

test('evaluateTile applies the mock playback thresholds', () => {
  const qualified = evaluateTile({
    index: 1,
    state: 'playing',
    startupMs: 400,
    playedSeconds: 7,
    durationSeconds: 8,
    errors: 0,
  });
  assert.equal(qualified.counted, true);
  assert.equal(qualified.completionRatio, 0.875);

  const tooShort = evaluateTile({
    index: 2,
    state: 'playing',
    startupMs: 400,
    playedSeconds: VIEW_RULE.minPlayedSeconds - 1,
    durationSeconds: 8,
    errors: 0,
  });
  assert.equal(tooShort.counted, false);
  assert.deepEqual(tooShort.reasons, ['below-min-playback', 'below-completion']);

  const errored = evaluateTile({
    index: 3,
    state: 'error',
    startupMs: 400,
    playedSeconds: 8,
    durationSeconds: 8,
    errors: 1,
  });
  assert.equal(errored.counted, false);
  assert.deepEqual(errored.reasons, ['playback-error']);
});

test('a clip without a known duration cannot qualify', () => {
  const result = evaluateTile({ index: 1, state: 'ended', startupMs: 0, playedSeconds: 8, durationSeconds: 0, errors: 0 });
  assert.equal(result.counted, false);
  assert.deepEqual(result.reasons, ['unknown-duration']);
});

test('percentile returns the expected p95 value', () => {
  assert.equal(percentile([], 95), 0);
  assert.equal(percentile([100, 200, 300, 400], 95), 400);
  assert.equal(percentile([100, 200, 300, 400], 50), 200);
});

test('summarizeTiles keeps the latest tile per index and aggregates metrics', () => {
  const summary = summarizeTiles([
    { index: 1, state: 'starting', startupMs: 500, playedSeconds: 1, durationSeconds: 8, bufferingEvents: 0, errors: 0 },
    { index: 1, state: 'playing', startupMs: 480, playedSeconds: 8, durationSeconds: 8, bufferingEvents: 1, errors: 0 },
    { index: 2, state: 'playing', startupMs: 900, playedSeconds: 7, durationSeconds: 8, bufferingEvents: 0, errors: 0 },
    { index: 3, state: 'error', startupMs: null, playedSeconds: 0, durationSeconds: 0, bufferingEvents: 0, errors: 1 },
    { index: 99, state: 'playing', startupMs: 1, playedSeconds: 8, durationSeconds: 8, bufferingEvents: 0, errors: 0 },
  ], { tileCount: 4, startedAt: '2026-01-01T00:00:00.000Z', completedAt: '2026-01-01T00:00:10.000Z' });

  assert.equal(summary.reportedTiles, 3);
  assert.equal(summary.started, 2);
  assert.equal(summary.playing, 2);
  assert.equal(summary.errored, 1);
  assert.equal(summary.qualifiedViews, 2);
  assert.equal(summary.rejectedViews, 1);
  assert.equal(summary.totalPlayedSeconds, 15);
  assert.equal(summary.avgStartupMs, 690);
  assert.equal(summary.p95StartupMs, 900);
  assert.equal(summary.avgCompletionRatio, 0.938);
  assert.equal(summary.elapsedMs, 10000);
  assert.deepEqual(summary.rejectionReasons, { 'no-playback': 1, 'below-min-playback': 1, 'playback-error': 1 });
});

test('buildMockAnalytics collapses multiple windows and repeat runs to unique viewers', () => {
  const tiles = (count, playedSeconds) => new Map(
    Array.from({ length: count }, (_, index) => [index + 1, {
      index: index + 1,
      state: 'playing',
      startupMs: 300,
      playedSeconds,
      durationSeconds: 8,
      bufferingEvents: 0,
      errors: 0,
    }]),
  );

  const runs = [
    { id: 'run-1', clientId: 'viewer-a', videoKey: 'clip', tileCount: 16, tiles: tiles(16, 8) },
    { id: 'run-2', clientId: 'viewer-a', videoKey: 'clip', tileCount: 8, tiles: tiles(8, 8) },
    { id: 'run-3', clientId: 'viewer-b', videoKey: 'clip', tileCount: 4, tiles: tiles(4, 2) },
  ];

  const analytics = buildMockAnalytics(runs, { videoKey: 'clip' });
  assert.equal(analytics.runs, 3);
  assert.equal(analytics.rawStarts, 28);
  assert.equal(analytics.qualifiedTiles, 24);
  assert.equal(analytics.rejectedTiles, 4);
  assert.equal(analytics.uniqueCountedViews, 1);
  assert.equal(analytics.suppressedDuplicateViews, 23);
});
