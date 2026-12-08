const MAX_TILES = 96;
const API = '../api/routed-wall';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createRoutedView() {
  const panel = document.getElementById('routedWall');
  const list = document.getElementById('routeScreens');
  const title = document.getElementById('routedTitle');
  const summary = document.getElementById('routeSummary');
  const startAll = document.getElementById('routeStart');
  const stopAll = document.getElementById('routeStop');
  const tiles = [];
  let mode = 'loading';
  let screenCount = 0;
  let configRequest;
  let batch;

  const isAvailable = (tile) => tiles.indexOf(tile) < screenCount && ['demo', 'wireguard', 'diagnostic'].includes(mode);
  const isActive = (tile) => ['loading', 'ready', 'playing'].includes(tile.state);
  const ipLabel = (tile) => tile.ipv4
    ? `${mode === 'diagnostic' ? 'Observed' : 'Verified'} ${tile.ipv4}`
    : 'Local demo - no VPN';
  const activeTiles = () => tiles.slice(0, screenCount);

  function createTile(screen) {
    const label = String(screen).padStart(3, '0');
    const node = el('li', 'tile route-tile');
    const heading = el('header', 'tile-head');
    const badge = el('span', 'platform');
    heading.append(el('h3', 'tile-title', `Screen ${label}`), badge);
    const display = el('div', 'display');
    const number = el('span', 'display-number', label);
    number.setAttribute('aria-hidden', 'true');
    display.append(number);
    const controls = el('div', 'tile-controls');
    const start = el('button', 'tile-action', 'Start');
    const stop = el('button', 'tile-action', 'Stop');
    start.type = stop.type = 'button';
    start.setAttribute('aria-label', `Start routed screen ${screen}`);
    stop.setAttribute('aria-label', `Stop routed screen ${screen}`);
    const meta = el('p', 'route-meta');
    meta.setAttribute('role', 'status');
    controls.append(start, stop, meta);
    node.append(heading, display, controls);
    list.append(node);
    const tile = { screen, node, badge, display, meta, start, stop, state: 'idle' };
    start.addEventListener('click', () => void run([tile]));
    stop.addEventListener('click', () => stopTile(tile));
    return tile;
  }

  function setScreenCount(next) {
    screenCount = Math.max(0, Math.min(next, MAX_TILES));
    while (tiles.length < screenCount) tiles.push(createTile(tiles.length + 1));
    while (tiles.length > screenCount) tiles.pop().node.remove();
  }

  function refresh() {
    const ready = mode === 'demo' || mode === 'wireguard' || mode === 'diagnostic';
    const active = activeTiles();
    startAll.disabled = !ready || !!batch || active.length === 0 || active.some(isActive);
    stopAll.disabled = !active.some(isActive);
    for (const tile of tiles) {
      const usable = isAvailable(tile);
      tile.node.hidden = !usable;
      tile.start.disabled = !usable || !!batch || isActive(tile);
    }
    if (mode === 'demo') summary.textContent = 'Local demo - no VPN and no public IPs.';
    else if (mode === 'diagnostic') summary.textContent = 'One-route diagnostic - Screen 001 only. The IP is observed, not pinned.';
    else if (mode === 'wireguard') {
      const exits = new Set(active.filter((tile) => tile.ipv4).map((tile) => tile.ipv4));
      const done = active.filter((tile) => tile.ipv4).length;
      summary.textContent = `WireGuard wall - ${done} of ${screenCount} screens on ${exits.size} verified public IPv4s.`;
    }
  }

  function paint(tile, state, message) {
    tile.state = state;
    tile.node.dataset.state = state;
    tile.badge.textContent = { idle: 'Standby', loading: 'Checking', ready: 'Ready', playing: 'Playing', complete: 'Finished', error: 'Blocked' }[state];
    tile.meta.textContent = message;
    tile.stop.disabled = !isActive(tile);
    refresh();
  }

  function release(tile) {
    if (tile.controller) tile.controller.abort();
    tile.controller = null;
    if (tile.video) {
      tile.video.pause();
      tile.video.removeAttribute('src');
      tile.video.load();
      tile.video.remove();
      tile.video = null;
    }
    if (tile.url) URL.revokeObjectURL(tile.url);
    tile.url = null;
  }

  function stopTile(tile) {
    release(tile);
    tile.ipv4 = null;
    paint(tile, 'idle', isAvailable(tile) ? 'Not started' : 'Route not configured');
  }

  async function prepare(tile) {
    stopTile(tile);
    const controller = new AbortController();
    tile.controller = controller;
    const message = mode === 'demo' ? 'Loading the local test clip...'
      : mode === 'diagnostic' ? 'Checking the exit IP and loading the clip...' : 'Verifying the route and loading the clip...';
    paint(tile, 'loading', message);
    try {
      const response = await fetch(`${API}/${tile.screen}/clip`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: controller.signal,
      });
      if (!response.ok) throw new Error((await response.json()).error || 'Could not load the clip.');
      const ipv4 = response.headers.get('X-StreamGrid-IPv4');
      if (mode !== 'demo' && !ipv4) throw new Error('The route did not report a public IPv4.');
      const clip = await response.blob();
      if (tile.controller !== controller) return null;
      tile.ipv4 = ipv4;
      tile.url = URL.createObjectURL(clip);
      paint(tile, 'ready', ipLabel(tile));
      return controller;
    } catch (error) {
      if (tile.controller !== controller) return null;
      release(tile);
      paint(tile, 'error', error.message);
      return null;
    }
  }

  function play(tile) {
    const video = el('video');
    tile.video = video;
    video.muted = true;
    video.playsInline = true;
    video.controls = true;
    video.setAttribute('aria-label', `StreamGrid test clip for screen ${tile.screen}`);
    const label = ipLabel(tile);
    const finish = (state, message) => {
      if (tile.video !== video) return;
      release(tile);
      paint(tile, state, message);
    };
    video.addEventListener('ended', () => finish('complete', label), { once: true });
    video.addEventListener('error', () => finish('error', `${label} - clip could not play.`), { once: true });
    video.addEventListener('playing', () => {
      if (tile.video === video) paint(tile, 'playing', label);
    }, { once: true });
    video.src = tile.url;
    tile.display.append(video);
    paint(tile, 'ready', label);
    video.play().catch(() => {
      if (tile.video === video) paint(tile, 'ready', `${label} - press Play in this screen.`);
    });
  }

  async function run(group) {
    if (!group.length || group.some((tile) => !isAvailable(tile) || isActive(tile))) return;
    const together = group.length > 1 ? {} : null;
    if (together) batch = together;
    const prepared = await Promise.all(group.map(prepare));
    if (together && batch !== together) return;
    if (together) batch = null;
    if (together && !group.every((tile, index) => prepared[index] && tile.controller === prepared[index])) {
      group.forEach((tile, index) => {
        if (prepared[index] && tile.controller === prepared[index]) {
          const label = tile.ipv4 ? `Verified ${tile.ipv4}` : 'Clip ready';
          release(tile);
          paint(tile, 'error', `${label} - batch stopped because not all screens were ready.`);
        }
      });
      refresh();
      return;
    }
    group.forEach((tile, index) => {
      if (prepared[index] && tile.controller === prepared[index]) play(tile);
    });
    refresh();
  }

  function stopBatch() {
    batch = null;
    tiles.forEach(stopTile);
  }

  startAll.addEventListener('click', () => void run(activeTiles()));
  stopAll.addEventListener('click', stopBatch);

  return {
    async show(visible) {
      panel.hidden = !visible;
      if (configRequest) configRequest.abort();
      configRequest = null;
      mode = 'loading';
      stopBatch();
      setScreenCount(0);
      if (!visible) return;
      summary.textContent = 'Checking configuration...';
      const request = new AbortController();
      configRequest = request;
      try {
        const response = await fetch(`${API}/config`, { signal: request.signal });
        if (!response.ok) throw new Error('Unavailable');
        const config = await response.json();
        if (request.signal.aborted) return;
        const count = config.screenCount;
        const supported = Number.isInteger(count) && count >= 1 && count <= MAX_TILES &&
          (config.mode === 'diagnostic' ? count === 1 : ['demo', 'wireguard'].includes(config.mode));
        mode = supported ? config.mode : 'off';
        if (supported) setScreenCount(count);
      } catch {
        if (request.signal.aborted) return;
        mode = 'off';
      }
      if (mode === 'diagnostic') {
        title.textContent = 'Routed playback - 01';
        startAll.textContent = 'Start screen 1';
      } else if (mode !== 'off') {
        title.textContent = `Routed playback - ${String(screenCount).padStart(2, '0')}`;
        startAll.textContent = `Start all ${screenCount}`;
      }
      if (mode === 'off') summary.textContent = 'Routed test requires the local StreamGrid server and a configured demo or WireGuard pilot.';
      tiles.forEach(stopTile);
    },
  };
}