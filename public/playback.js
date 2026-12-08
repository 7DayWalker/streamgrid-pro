export function createPlaybackGrid(grid, count, url, fallbackDuration = 0) {
  if (!url.startsWith('blob:')) throw new Error('Only browser-local video is supported.');
  grid.className = `video-grid grid-${count}`;
  const fragment = document.createDocumentFragment();
  const events = new AbortController();
  const tiles = [];

  for (let index = 1; index <= count; index += 1) {
    const tile = createTile(index, fallbackDuration, events.signal);
    tiles.push(tile);
    fragment.append(tile.card);
  }
  grid.replaceChildren(fragment);

  return {
    start() {
      for (const tile of tiles) tile.start(url);
    },
    snapshot() {
      return tiles.map((tile) => tile.sample());
    },
    stop() {
      events.abort();
      return tiles.map((tile) => tile.stop());
    },
  };
}

function el(tag, className, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function createTile(index, fallbackDuration, signal) {
  const card = el('article', 'video-card');
  const head = el('div', 'card-head');
  const badge = el('span', 'card-state', 'starting');
  badge.dataset.state = 'starting';
  head.append(el('span', 'card-index', `Win ${String(index).padStart(2, '0')}`), badge);

  const container = el('div', 'video-container');
  const video = el('video', 'video-element');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.disablePictureInPicture = true;
  video.setAttribute('aria-label', `Test video ${index}`);
  container.append(video);

  const foot = el('div', 'card-foot');
  const startup = el('span', '', 'start —');
  const played = el('strong', '', '0.0s');
  foot.append(startup, played);
  card.append(head, container, foot);

  const metrics = { index, state: 'starting', startupMs: null, playedSeconds: 0, durationSeconds: fallbackDuration, bufferingEvents: 0, errors: 0 };
  let requestedAt = 0;

  function setState(next) {
    if (metrics.state === next) return;
    metrics.state = next;
    badge.dataset.state = next;
    badge.textContent = next;
  }

  function reportError() {
    if (signal.aborted || metrics.state === 'error') return;
    metrics.errors += 1;
    setState('error');
  }

  function sample() {
    if (Number.isFinite(video.duration) && video.duration > 0) metrics.durationSeconds = video.duration;
    const ranges = video.played;
    let seconds = 0;
    for (let i = 0; i < ranges.length; i += 1) seconds += ranges.end(i) - ranges.start(i);
    metrics.playedSeconds = Math.max(metrics.playedSeconds, seconds);
    const playedLabel = `${metrics.playedSeconds.toFixed(1)}s`;
    if (played.textContent !== playedLabel) played.textContent = playedLabel;
    return { ...metrics };
  }

  const on = (name, callback) => video.addEventListener(name, callback, { signal });
  on('playing', () => {
    if (metrics.startupMs === null) {
      metrics.startupMs = Math.round(performance.now() - requestedAt);
      startup.textContent = `start ${metrics.startupMs}ms`;
    }
    setState('playing');
  });
  on('waiting', () => {
    // The initial wait belongs to startup, not rebuffering.
    if (metrics.state === 'playing') {
      metrics.bufferingEvents += 1;
      setState('buffering');
    }
  });
  on('error', reportError);
  on('pause', () => {
    if (metrics.state !== 'error' && !video.ended) setState('paused');
  });
  on('ended', () => setState('ended'));

  return {
    card,
    sample,
    start(url) {
      requestedAt = performance.now();
      video.src = url;
      video.play().catch(reportError);
    },
    stop() {
      video.pause();
      if (video.ended) setState('ended');
      else if (metrics.state !== 'error') setState('paused');
      const result = sample();
      video.removeAttribute('src');
      video.load();
      return result;
    },
  };
}
