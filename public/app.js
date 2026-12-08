import { createPlaybackGrid } from './playback.js';
import { downloadReport, renderReport } from './report.js';

const CLIP_SECONDS = 8;
const CLIP_FPS = 20;
const TICK_MS = 250;
const CLIP_MIME_CANDIDATES = ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'];

const $ = (id) => document.getElementById(id);

const dom = {
  windowButtons: $('windowButtons'),
  durationSelect: $('durationSelect'),
  videoFile: $('videoFile'),
  sourceRadios: [...document.querySelectorAll('input[name="sourceType"]')],
  startBtn: $('startBtn'),
  stopBtn: $('stopBtn'),
  resetBtn: $('resetBtn'),
  progress: $('runProgress'),
  statusText: $('statusText'),
  runBadge: $('runBadge'),
  countdown: $('countdown'),
  emptyState: $('emptyState'),
  videoGrid: $('videoGrid'),
  reportPanel: $('reportPanel'),
  reportBody: $('reportBody'),
  downloadBtn: $('downloadBtn'),
  docsBtn: $('docsBtn'),
  docsModal: $('docsModal'),
  closeDocsBtn: $('closeDocsBtn'),
  ruleSeconds: $('ruleSeconds'),
  ruleCompletion: $('ruleCompletion'),
  metrics: {
    rawStarts: $('rawStartsVal'),
    playing: $('playingVal'),
    buffering: $('bufferingVal'),
    errors: $('errorsVal'),
    startup: $('startupVal'),
    played: $('playedVal'),
    mockViews: $('mockViewsVal'),
    suppressed: $('suppressedVal'),
    rejected: $('rejectedVal'),
  },
};

const state = {
  windows: 16,
  duration: 30,
  sourceType: 'generated',
  busy: false,
  running: false,
  completing: false,
  clipUrl: null,
  clipPromise: null,
  fileUrl: null,
  fileClipId: null,
  run: null,
  startedAt: null,
  tickTimer: null,
  lastReport: null,
};

function makeId() {
  if (typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return [...globalThis.crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function getClientId() {
  const key = 'streamgrid-lab-client';
  const generated = makeId();
  try {
    const existing = sessionStorage.getItem(key);
    if (existing && /^[a-z0-9-]{16,64}$/i.test(existing)) return existing;
    sessionStorage.setItem(key, generated);
  } catch {
    // Storage may be disabled; this ID remains stable for this page load.
  }
  return generated;
}

const clientId = getClientId();

function setStatus(message, tone = '') {
  dom.statusText.textContent = message;
  dom.statusText.classList.toggle('is-error', tone === 'error');
  dom.statusText.classList.toggle('is-success', tone === 'success');
}

function setProgress(ratio) {
  dom.progress.value = Math.min(1, Math.max(0, ratio));
}

function formatMs(value) {
  return value == null ? '—' : `${Math.round(value)} ms`;
}

function formatSeconds(value) {
  return `${value.toFixed(1)}s`;
}

function syncControls() {
  const locked = state.running || state.busy;
  dom.startBtn.disabled = locked;
  dom.stopBtn.disabled = !state.running || state.completing;
  dom.resetBtn.disabled = locked;
  dom.durationSelect.disabled = locked;
  dom.videoFile.disabled = locked || state.sourceType !== 'file';
  for (const chip of dom.windowButtons.querySelectorAll('button[data-count]')) chip.disabled = locked;
  for (const radio of dom.sourceRadios) radio.disabled = locked;
}

function setWindowCount(count) {
  state.windows = count;
  for (const chip of dom.windowButtons.querySelectorAll('button[data-count]')) {
    const selected = Number(chip.dataset.count) === count;
    chip.classList.toggle('is-active', selected);
    chip.setAttribute('aria-pressed', String(selected));
  }
}

async function loadHealth() {
  try {
    const { viewRule } = await api('/api/health');
    dom.ruleSeconds.textContent = viewRule.minPlayedSeconds;
    dom.ruleCompletion.textContent = Math.round(viewRule.minCompletionRatio * 100);
  } catch {
    if (!state.busy && !state.running && !state.lastReport) {
      setStatus('The lab server is not reachable. Check that it is running and reload.', 'error');
    }
  }
}

dom.windowButtons.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-count]');
  if (button && !state.running && !state.busy) setWindowCount(Number(button.dataset.count));
});

for (const radio of dom.sourceRadios) {
  radio.addEventListener('change', () => {
    if (!radio.checked) return;
    state.sourceType = radio.value;
    syncControls();
    if (state.sourceType === 'file') dom.videoFile.focus();
  });
}

dom.docsBtn.addEventListener('click', () => dom.docsModal.showModal());
dom.closeDocsBtn.addEventListener('click', () => dom.docsModal.close());
dom.docsModal.addEventListener('click', (event) => {
  if (event.target === dom.docsModal) dom.docsModal.close();
});

function drawPattern(ctx, elapsedMs, durationMs) {
  const width = 640;
  const height = 360;
  const progress = Math.min(1, elapsedMs / durationMs);

  ctx.fillStyle = '#050b16';
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = 'rgba(79, 140, 255, 0.14)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= width; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y <= height; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  const sweepX = progress * width;
  const sweep = ctx.createLinearGradient(sweepX - 90, 0, sweepX + 20, 0);
  sweep.addColorStop(0, 'rgba(79, 140, 255, 0)');
  sweep.addColorStop(0.8, 'rgba(79, 140, 255, 0.22)');
  sweep.addColorStop(1, 'rgba(167, 139, 250, 0.5)');
  ctx.fillStyle = sweep;
  ctx.fillRect(Math.max(0, sweepX - 90), 0, 110, height);

  for (let i = 0; i < 24; i += 1) {
    const barHeight = 24 + ((i * 37 + Math.floor(elapsedMs / 90) * 11) % 118);
    ctx.fillStyle = `rgba(79, 140, 255, ${0.14 + (i % 5) * 0.05})`;
    ctx.fillRect(20 + i * 25, height - 34 - barHeight, 16, barHeight);
  }

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 40px system-ui, sans-serif';
  ctx.fillText('STREAMGRID LAB', 36, 96);
  ctx.fillStyle = '#93c5fd';
  ctx.font = '600 17px system-ui, sans-serif';
  ctx.fillText('LOCAL TEST CLIP — NOT PLATFORM MEDIA', 38, 126);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '700 26px ui-monospace, monospace';
  ctx.fillText(`${(elapsedMs / 1000).toFixed(2)}s / ${(durationMs / 1000).toFixed(1)}s`, 38, 188);
  ctx.fillStyle = '#64748b';
  ctx.font = '500 14px system-ui, sans-serif';
  ctx.fillText(`Frame ${Math.floor(elapsedMs * CLIP_FPS / 1000)} · canvas capture`, 38, 214);

  ctx.fillStyle = '#0f1b2f';
  ctx.fillRect(38, height - 74, width - 76, 10);
  const bar = ctx.createLinearGradient(38, 0, width - 38, 0);
  bar.addColorStop(0, '#4f8cff');
  bar.addColorStop(1, '#a78bfa');
  ctx.fillStyle = bar;
  ctx.fillRect(38, height - 74, (width - 76) * progress, 10);
}

function createGeneratedClip(onProgress) {
  if (state.clipUrl) return Promise.resolve(state.clipUrl);
  if (state.clipPromise) return state.clipPromise;

  state.clipPromise = new Promise((resolve, reject) => {
    if (typeof MediaRecorder === 'undefined') {
      reject(new Error('This browser has no MediaRecorder support. Use Chrome/Edge or provide a custom test stream.'));
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    if (typeof canvas.captureStream !== 'function') {
      reject(new Error('This browser cannot capture a canvas stream. Use Chrome/Edge or provide a custom test stream.'));
      return;
    }

    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(CLIP_FPS);
    const mimeType = CLIP_MIME_CANDIDATES.find((candidate) => MediaRecorder.isTypeSupported?.(candidate));
    if (!ctx || !mimeType) {
      stream.getTracks().forEach((track) => track.stop());
      reject(new Error('No supported WebM recorder found. Use Chrome/Edge or provide a custom test stream.'));
      return;
    }

    ctx.scale(0.5, 0.5);
    let recorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 450_000 });
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop());
      reject(error);
      return;
    }

    const chunks = [];
    let settled = false;
    let frameId;
    let stopTimer;
    const cleanup = () => {
      cancelAnimationFrame(frameId);
      clearTimeout(stopTimer);
      for (const track of stream.getTracks()) track.stop();
    };

    recorder.addEventListener('dataavailable', (event) => {
      if (event.data && event.data.size) chunks.push(event.data);
    });
    recorder.addEventListener('error', (event) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(event.error ?? new Error('Clip recording failed.'));
    });
    recorder.addEventListener('stop', () => {
      cleanup();
      if (settled) return;
      settled = true;
      const blob = new Blob(chunks, { type: mimeType.split(';')[0] });
      if (!blob.size) {
        reject(new Error('The generated clip is empty.'));
        return;
      }
      state.clipUrl = URL.createObjectURL(blob);
      onProgress?.(1);
      resolve(state.clipUrl);
    }, { once: true });

    const durationMs = CLIP_SECONDS * 1000;
    const started = performance.now();
    const renderFrame = () => {
      const elapsed = Math.min(durationMs, performance.now() - started);
      drawPattern(ctx, elapsed, durationMs);
      onProgress?.(elapsed / durationMs);
      if (elapsed < durationMs) frameId = requestAnimationFrame(renderFrame);
    };

    try {
      recorder.start(250);
      stopTimer = setTimeout(() => {
        if (recorder.state === 'recording') recorder.stop();
      }, durationMs);
      renderFrame();
    } catch (error) {
      settled = true;
      cleanup();
      reject(error);
    }
  }).catch((error) => {
    state.clipPromise = null;
    throw error;
  });

  return state.clipPromise;
}

async function api(path, body) {
  const response = await fetch(path, {
    signal: AbortSignal.timeout(8000),
    ...(body === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Server returned ${response.status}.`);
  return result;
}

function paintMetrics(tiles) {
  const starts = tiles.filter((tile) => tile.startupMs !== null);
  dom.metrics.rawStarts.textContent = tiles.filter((tile) => tile.startupMs !== null || tile.playedSeconds > 0).length;
  dom.metrics.playing.textContent = tiles.filter((tile) => tile.state === 'playing').length;
  dom.metrics.buffering.textContent = tiles.filter((tile) => tile.state === 'buffering').length;
  dom.metrics.errors.textContent = tiles.reduce((total, tile) => total + tile.errors, 0);
  dom.metrics.startup.textContent = formatMs(starts.length ? starts.reduce((total, tile) => total + tile.startupMs, 0) / starts.length : null);
  dom.metrics.played.textContent = formatSeconds(tiles.reduce((total, tile) => total + tile.playedSeconds, 0));
}

function paintBadge(label, live = false) {
  dom.runBadge.textContent = label;
  dom.runBadge.classList.toggle('is-live', live);
}

function clearResult() {
  state.lastReport = null;
  dom.reportPanel.hidden = true;
  dom.reportBody.replaceChildren();
  dom.videoGrid.replaceChildren();
  dom.emptyState.hidden = false;
  for (const metric of ['mockViews', 'suppressed', 'rejected']) dom.metrics[metric].textContent = '—';
  paintMetrics([]);
  setProgress(0);
  dom.countdown.textContent = '—';
  paintBadge('No active run');
}

async function startRun() {
  if (state.busy || state.running) return;
  const file = state.sourceType === 'file' ? dom.videoFile.files[0] : null;
  if (state.sourceType === 'file' && !file) {
    setStatus('Choose a local video file before starting.', 'error');
    dom.videoFile.focus();
    return;
  }

  state.busy = true;
  state.duration = Number(dom.durationSelect.value);
  clearResult();
  syncControls();
  try {
    const source = file ? { type: 'file', clipId: state.fileClipId ??= makeId() } : { type: 'generated' };
    if (!file && !state.clipUrl) setStatus('Recording the test pattern. Keep this tab visible.');
    const url = file ? (state.fileUrl = URL.createObjectURL(file)) : await createGeneratedClip(setProgress);
    setStatus('Preparing the players…');
    setProgress(0);
    const { id } = await api('/api/test-runs', { clientId, source, tileCount: state.windows, durationSeconds: state.duration });
    state.run = { id, grid: createPlaybackGrid(dom.videoGrid, state.windows, url, file ? 0 : CLIP_SECONDS) };
    state.startedAt = performance.now();
    state.running = true;
    dom.emptyState.hidden = true;
    setStatus(`Testing ${state.windows} muted players in this tab.`);
    paintBadge(`${state.windows} windows · Running`, true);
    state.run.grid.start();
    state.tickTimer = setInterval(updateRun, TICK_MS);
    updateRun();
  } catch (error) {
    clearInterval(state.tickTimer);
    state.run?.grid.stop();
    state.run = null;
    state.running = false;
    releaseFile();
    clearResult();
    setStatus(`Run could not start: ${error.message}`, 'error');
  } finally {
    state.busy = false;
    syncControls();
  }
}

function updateRun() {
  if (!state.running || state.completing) return;
  const tiles = state.run.grid.snapshot();
  paintMetrics(tiles);
  const elapsed = (performance.now() - state.startedAt) / 1000;
  setProgress(elapsed / state.duration);
  dom.countdown.textContent = `${Math.max(0, Math.ceil(state.duration - elapsed))}s max remaining`;
  if (tiles.every(({ state }) => state === 'ended' || state === 'error')) void finishRun('Players finished');
  else if (elapsed >= state.duration) void finishRun('Time limit reached');
}

function releaseFile() {
  if (state.fileUrl) URL.revokeObjectURL(state.fileUrl);
  state.fileUrl = null;
}

async function finishRun(reason) {
  if (!state.running || state.completing) return;
  state.completing = true;
  syncControls();
  clearInterval(state.tickTimer);
  const { id, grid } = state.run;
  const tiles = grid.stop();
  releaseFile();
  paintMetrics(tiles);
  paintBadge('Saving report');
  dom.countdown.textContent = '—';
  setProgress(1);
  try {
    const report = await api(`/api/test-runs/${id}/complete`, { tiles });
    state.lastReport = report;
    dom.metrics.mockViews.textContent = report.mockAnalytics.uniqueCountedViews;
    dom.metrics.suppressed.textContent = report.mockAnalytics.suppressedDuplicateViews;
    dom.metrics.rejected.textContent = report.summary.rejectedViews;
    renderReport(dom.reportBody, report);
    dom.reportPanel.hidden = false;
    paintBadge('Run finished');
    setStatus(`${reason}. Report ready.`, 'success');
  } catch (error) {
    paintBadge('Report unavailable');
    setStatus(`Playback stopped, but the report could not be saved: ${error.message}`, 'error');
  } finally {
    state.run = null;
    state.running = false;
    state.completing = false;
    syncControls();
  }
}

dom.videoFile.addEventListener('change', () => { state.fileClipId = null; });
dom.startBtn.addEventListener('click', startRun);
dom.stopBtn.addEventListener('click', () => { void finishRun('Stopped'); });
dom.resetBtn.addEventListener('click', () => {
  clearResult();
  setStatus('Ready. Choose a source and start a run.');
});
dom.downloadBtn.addEventListener('click', () => {
  if (state.lastReport) downloadReport(state.lastReport);
});

setWindowCount(state.windows);
paintMetrics([]);
syncControls();
void loadHealth();
