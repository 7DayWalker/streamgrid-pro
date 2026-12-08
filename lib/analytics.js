export const MIN_WINDOWS = 1;
export const MAX_WINDOWS = 128;
export const MAX_RUN_DURATION_SECONDS = 600;
export const MIN_RUN_DURATION_SECONDS = 5;

// Mock counting rule used by the lab. This is deliberately NOT a copy of any
// platform's real rule; it exists so a run can show raw plays vs. qualified views.
export const VIEW_RULE = Object.freeze({
  minPlayedSeconds: 5,
  minCompletionRatio: 0.8,
});

const TILE_STATES = new Set(['idle', 'starting', 'playing', 'buffering', 'paused', 'ended', 'error']);

export function clampWindowCount(value) {
  const count = Number(value);
  if (!Number.isInteger(count) || count < MIN_WINDOWS || count > MAX_WINDOWS) {
    throw new RangeError(`Window count must be an integer between ${MIN_WINDOWS} and ${MAX_WINDOWS}.`);
  }
  return count;
}

export function clampDurationSeconds(value) {
  const seconds = Number(value);
  if (!Number.isInteger(seconds) || seconds < MIN_RUN_DURATION_SECONDS || seconds > MAX_RUN_DURATION_SECONDS) {
    throw new RangeError(`Run duration must be an integer between ${MIN_RUN_DURATION_SECONDS} and ${MAX_RUN_DURATION_SECONDS} seconds.`);
  }
  return seconds;
}

function finiteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function round(value, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function normalizeTile(raw, tileCount) {
  if (!raw || typeof raw !== 'object') {
    throw new TypeError('Each tile must be an object.');
  }
  const index = Number(raw.index);
  if (!Number.isInteger(index) || index < 1 || index > tileCount) {
    throw new RangeError(`Tile index must be between 1 and ${tileCount}.`);
  }
  return {
    index,
    state: TILE_STATES.has(raw.state) ? raw.state : 'idle',
    startupMs: raw.startupMs == null ? null : Math.max(0, Math.round(finiteNumber(raw.startupMs))),
    playedSeconds: Math.max(0, round(finiteNumber(raw.playedSeconds), 2)),
    durationSeconds: Math.max(0, round(finiteNumber(raw.durationSeconds), 2)),
    bufferingEvents: Math.max(0, Math.floor(finiteNumber(raw.bufferingEvents))),
    errors: Math.max(0, Math.floor(finiteNumber(raw.errors))),
  };
}

export function percentile(values, percentileValue) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const position = Math.min(sorted.length - 1, Math.max(0, Math.ceil((percentileValue / 100) * sorted.length) - 1));
  return sorted[position];
}

export function evaluateTile(tile, rule = VIEW_RULE) {
  const playedSeconds = Math.max(0, Number(tile.playedSeconds) || 0);
  const durationSeconds = Math.max(0, Number(tile.durationSeconds) || 0);
  const completionRatio = durationSeconds > 0 ? Math.min(1, playedSeconds / durationSeconds) : 0;
  const reasons = [];

  if (tile.startupMs == null && playedSeconds <= 0) reasons.push('no-playback');
  if (playedSeconds < rule.minPlayedSeconds) reasons.push('below-min-playback');
  if (durationSeconds <= 0 && playedSeconds > 0) reasons.push('unknown-duration');
  if (durationSeconds > 0 && completionRatio < rule.minCompletionRatio) reasons.push('below-completion');
  if (tile.errors > 0 || tile.state === 'error') reasons.push('playback-error');

  return {
    index: tile.index,
    counted: reasons.length === 0,
    playedSeconds: round(playedSeconds, 2),
    completionRatio: round(completionRatio, 3),
    reasons,
  };
}

export function summarizeTiles(tiles, { tileCount, startedAt = null, completedAt = null } = {}) {
  clampWindowCount(tileCount);
  const latestByIndex = new Map();
  for (const raw of tiles ?? []) {
    try {
      const tile = normalizeTile(raw, tileCount);
      latestByIndex.set(tile.index, tile);
    } catch {
      // Ignore malformed telemetry entries instead of failing the whole summary.
    }
  }

  const list = [...latestByIndex.values()];
  const counts = { idle: 0, starting: 0, playing: 0, buffering: 0, paused: 0, ended: 0, error: 0 };
  for (const tile of list) counts[tile.state] += 1;

  const startupValues = list.map((tile) => tile.startupMs).filter((value) => Number.isFinite(value) && value !== null);
  const evaluations = list.map((tile) => evaluateTile(tile));
  const rejectionReasons = {};
  for (const evaluation of evaluations) {
    for (const reason of evaluation.reasons) rejectionReasons[reason] = (rejectionReasons[reason] ?? 0) + 1;
  }

  const totalPlayedSeconds = list.reduce((total, tile) => total + tile.playedSeconds, 0);
  const completionRatios = list
    .filter((tile) => tile.durationSeconds > 0)
    .map((tile) => Math.min(1, tile.playedSeconds / tile.durationSeconds));

  return {
    tileCount,
    reportedTiles: list.length,
    started: list.filter((tile) => tile.startupMs !== null || tile.playedSeconds > 0).length,
    playing: counts.playing,
    buffering: counts.buffering,
    paused: counts.paused,
    ended: counts.ended,
    errored: counts.error,
    idle: counts.idle,
    avgStartupMs: startupValues.length ? round(startupValues.reduce((a, b) => a + b, 0) / startupValues.length, 0) : null,
    p95StartupMs: startupValues.length ? percentile(startupValues, 95) : null,
    totalPlayedSeconds: round(totalPlayedSeconds, 2),
    avgCompletionRatio: completionRatios.length ? round(completionRatios.reduce((a, b) => a + b, 0) / completionRatios.length, 3) : 0,
    qualifiedViews: evaluations.filter((evaluation) => evaluation.counted).length,
    rejectedViews: evaluations.filter((evaluation) => !evaluation.counted).length,
    rejectionReasons,
    elapsedMs: startedAt ? Math.max(0, (completedAt ? new Date(completedAt).getTime() : Date.now()) - new Date(startedAt).getTime()) : null,
  };
}

export function buildMockAnalytics(runs, { videoKey = 'generated-test-clip' } = {}) {
  const relevant = [...runs].filter((run) => run.videoKey === videoKey);
  const viewers = new Set();
  let rawStarts = 0;
  let qualifiedTiles = 0;
  let rejectedTiles = 0;

  for (const run of relevant) {
    const tileValues = run.tiles instanceof Map ? [...run.tiles.values()] : [...(run.tiles ?? [])];
    const summary = run.summary ?? summarizeTiles(tileValues, {
      tileCount: run.tileCount,
      startedAt: run.createdAt,
      completedAt: run.completedAt,
    });
    rawStarts += summary.started;
    qualifiedTiles += summary.qualifiedViews;
    rejectedTiles += summary.rejectedViews;
    if (summary.qualifiedViews > 0) viewers.add(run.clientId);
  }

  return {
    videoKey,
    runs: relevant.length,
    rawStarts,
    qualifiedTiles,
    rejectedTiles,
    uniqueCountedViews: viewers.size,
    suppressedDuplicateViews: Math.max(0, qualifiedTiles - viewers.size),
    rule: VIEW_RULE,
    note: 'Mock analytics: one counted view per viewer per clip. Multiple windows in one session collapse to one view.',
  };
}
