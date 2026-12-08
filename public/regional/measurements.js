export const CLIP_ID = 'streamgrid-pattern-v1';
export const CLIP_FILE = 'test-pattern-v1.mp4';
export const MAX_TEST_MS = 45_000;
export const MAX_REPORTS = 50;
export const MAX_REPORT_BYTES = 4096;

const outcomes = new Set(['complete', 'stopped', 'timeout', 'error']);

export function regionLabel(value) {
  if (typeof value !== 'string') throw new Error('Enter a location label.');
  const label = value.trim();
  if (!label || label.length > 60 || /[\x00-\x1f\x7f]/.test(label)) throw new Error('Enter a location label of 1–60 characters.');
  return label;
}

export function normalizeReport(raw) {
  if (!raw || raw.version !== 1 || raw.clip !== CLIP_ID || !outcomes.has(raw.outcome)) {
    throw new Error('Not a report for this version of the test clip.');
  }
  if (typeof raw.id !== 'string' || !/^[a-f0-9]{32}$/.test(raw.id)) throw new Error('Invalid run ID.');
  const started = new Date(raw.startedAt);
  if (typeof raw.startedAt !== 'string' || !Number.isFinite(started.getTime()) || started.toISOString() !== raw.startedAt) {
    throw new Error('Invalid run time.');
  }
  return {
    version: 1,
    clip: CLIP_ID,
    id: raw.id,
    region: regionLabel(raw.region),
    startedAt: raw.startedAt,
    outcome: raw.outcome,
    startupMs: raw.startupMs === null ? null : metric(raw.startupMs, MAX_TEST_MS + 1000),
    stalls: metric(raw.stalls, 10_000),
    rebufferMs: metric(raw.rebufferMs, MAX_TEST_MS + 1000),
    playedMs: metric(raw.playedMs, 13_000),
  };
}

function metric(value, max) {
  if (!Number.isInteger(value) || value < 0 || value > max) throw new Error('Invalid playback measurement.');
  return value;
}

export function createMeasurements(startMs) {
  let startupMs = null;
  let stalls = 0;
  let waitStart = null;
  let rebufferMs = 0;

  function resume(now) {
    if (waitStart === null) return;
    rebufferMs += Math.max(0, now - waitStart);
    waitStart = null;
  }

  return {
    playing(now) {
      startupMs ??= Math.max(0, now - startMs);
      resume(now);
    },
    waiting(now) {
      if (startupMs === null || waitStart !== null) return;
      waitStart = now;
      stalls += 1;
    },
    sample(now) {
      const waitingMs = waitStart === null ? 0 : Math.max(0, now - waitStart);
      return { startupMs: startupMs === null ? null : Math.round(startupMs), stalls, rebufferMs: Math.round(rebufferMs + waitingMs) };
    },
  };
}
