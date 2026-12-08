import { CLIP_FILE, CLIP_ID, MAX_REPORT_BYTES, MAX_REPORTS, MAX_TEST_MS, createMeasurements, normalizeReport, regionLabel } from './measurements.js';

const $ = (id) => document.getElementById(id);
const video = $('probe');
const reports = new Map();
let active = null;
let latest = null;

const durations = (value) => value === null ? '—' : value < 1000 ? `${value} ms` : `${(value / 1000).toFixed(2)} s`;
const outcomeLabels = { complete: 'Finished', stopped: 'Stopped', timeout: 'Timed out', error: 'Playback error' };

function render() {
  const body = $('reports');
  if (!reports.size) return;
  body.replaceChildren();
  const sorted = [...reports.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  for (const report of sorted) {
    const row = body.insertRow();
    for (const field of [report.region, outcomeLabels[report.outcome], durations(report.startupMs), report.stalls, durations(report.rebufferMs), durations(report.playedMs), report.startedAt.slice(0, 19).replace('T', ' ')]) {
      row.insertCell().textContent = field;
    }
  }
}

function paint({ startupMs, stalls, rebufferMs, playedMs }) {
  $('startup').textContent = durations(startupMs);
  $('stalls').textContent = stalls;
  $('rebuffer').textContent = durations(rebufferMs);
  $('played').textContent = durations(playedMs);
}

function sample(run) {
  let played = 0;
  const ranges = video.played;
  for (let i = 0; i < ranges.length; i += 1) played += ranges.end(i) - ranges.start(i);
  return {
    ...run.metrics.sample(Math.min(performance.now(), run.deadline)),
    playedMs: Math.max(run.playedMs, Math.round(played * 1000)),
  };
}

function finish(run, outcome, detail = '') {
  if (active !== run) return;
  const restoreFocus = document.activeElement === $('stop');
  active = null;
  run.events.abort();
  clearTimeout(run.timeout);
  clearInterval(run.tick);
  const values = sample(run);
  video.pause();
  video.removeAttribute('src');
  video.load();
  $('standby').hidden = false;
  paint(values);
  latest = normalizeReport({ ...values, version: 1, clip: CLIP_ID, id: run.id, region: run.region, startedAt: run.startedAt, outcome });
  if (reports.size >= MAX_REPORTS) reports.delete(reports.keys().next().value);
  reports.set(latest.id, latest);
  render();
  $('start').disabled = false;
  $('stop').disabled = true;
  $('region').readOnly = false;
  $('download').disabled = false;
  $('runStatus').textContent = `${outcomeLabels[outcome]}. ${detail || 'Report ready to download.'}`;
  if (restoreFocus) $('start').focus();
}

$('testForm').addEventListener('submit', (event) => {
  event.preventDefault();
  if (active) return;
  let region;
  try {
    region = regionLabel($('region').value);
  } catch (error) {
    $('runStatus').textContent = error.message;
    $('region').focus();
    return;
  }

  const now = performance.now();
  const run = {
    id: [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join(''),
    region, startedAt: new Date().toISOString(), deadline: now + MAX_TEST_MS,
    metrics: createMeasurements(now), events: new AbortController(), playedMs: 0,
  };
  active = run;
  paint({ startupMs: null, stalls: 0, rebufferMs: 0, playedMs: 0 });
  $('start').disabled = true;
  $('stop').disabled = false;
  $('region').readOnly = true;
  $('runStatus').textContent = 'Loading the test clip…';
  $('stop').focus();

  const on = (name, callback) => video.addEventListener(name, callback, { signal: run.events.signal });
  function record(callback) {
    const time = performance.now();
    if (time >= run.deadline) finish(run, 'timeout');
    else callback(time);
  }
  on('playing', () => record((time) => {
    run.metrics.playing(time);
    $('standby').hidden = true;
    $('runStatus').textContent = 'Playing the test clip.';
  }));
  on('waiting', () => record((time) => {
    run.metrics.waiting(time);
    if (run.metrics.sample(time).startupMs !== null) $('runStatus').textContent = 'Playback is buffering…';
  }));
  on('ended', () => finish(run, performance.now() >= run.deadline ? 'timeout' : 'complete'));
  on('error', () => finish(run, 'error', 'The browser could not load or decode the MP4. A report is available.'));

  run.timeout = setTimeout(() => finish(run, 'timeout'), MAX_TEST_MS);
  run.tick = setInterval(() => {
    const values = sample(run);
    run.playedMs = values.playedMs;
    paint(values);
  }, 200);
  video.src = CLIP_FILE;
  video.play().catch(() => finish(run, 'error', 'The browser could not start the MP4. A report is available.'));
});

$('stop').addEventListener('click', () => { if (active) finish(active, 'stopped'); });

$('download').addEventListener('click', () => {
  if (!latest) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(latest, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `streamgrid-regional-${latest.id}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

$('imports').addEventListener('change', async (event) => {
  const input = event.currentTarget;
  const selected = [...input.files];
  if (!selected.length) return;
  input.disabled = true;
  let added = 0;
  let invalid = 0;
  let duplicates = 0;
  let skipped = Math.max(0, selected.length - MAX_REPORTS);
  for (const file of selected.slice(0, MAX_REPORTS)) {
    try {
      if (file.size > MAX_REPORT_BYTES) throw new Error('Report is too large.');
      const report = normalizeReport(JSON.parse(await file.text()));
      if (reports.has(report.id)) duplicates += 1;
      else if (reports.size >= MAX_REPORTS) skipped += 1;
      else {
        reports.set(report.id, report);
        added += 1;
      }
    } catch {
      invalid += 1;
    }
  }
  input.value = '';
  input.disabled = false;
  render();
  const notes = [`${added} imported`];
  if (duplicates) notes.push(`${duplicates} already present`);
  if (invalid) notes.push(`${invalid} invalid or incompatible`);
  if (skipped) notes.push(`${skipped} skipped (limit ${MAX_REPORTS})`);
  $('importStatus').textContent = `${notes.join(' · ')}.`;
});
