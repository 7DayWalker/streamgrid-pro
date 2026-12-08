import { parseEmbedLink } from './embed-sources.js';
import { mountFacebookPlayer } from './facebook-player.js';
import { createRoutedView } from './routed-view.js';

const sizes = document.getElementById('sizes');
const form = document.getElementById('linkForm');
const select = document.getElementById('screenSelect');
const input = document.getElementById('videoLink');
const status = document.getElementById('formStatus');
const wallStatus = document.getElementById('wallStatus');
const list = document.getElementById('screens');
const startAll = document.getElementById('startAll');
const stopAll = document.getElementById('stopAll');
const embedMode = document.getElementById('embedMode');
const routedMode = document.getElementById('routedMode');
const embeddedWall = document.getElementById('embeddedWall');
const modeLabel = document.getElementById('modeLabelText');
const modeIntro = document.getElementById('modeIntro');
const embeddedIntro = modeIntro.textContent;
const routedView = createRoutedView();
const tiles = new Map();
const ALL_SCREENS = 'all';
let size = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function action(label, name, index, onClick) {
  const button = el('button', 'tile-action', label);
  button.type = 'button';
  button.setAttribute('aria-label', `${name} for screen ${index}`);
  button.addEventListener('click', onClick);
  return button;
}

function setStatus(message = '', isError = false) {
  status.textContent = message;
  status.classList.toggle('error', isError);
  if (isError) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

function refreshWallStatus() {
  let assigned = 0;
  let enabled = 0;
  for (let index = 1; index <= size; index += 1) {
    const tile = tiles.get(index);
    if (tile.source) assigned += 1;
    if (tile.playerEnabled) enabled += 1;
  }
  wallStatus.textContent = `${size} screens · ${assigned} assigned · ${enabled} active`;
  startAll.disabled = enabled === assigned;
  stopAll.disabled = ![...tiles.values()].some((tile) => tile.playerEnabled);
}

function chooseScreen(target) {
  select.value = String(target);
  if (target !== ALL_SCREENS) input.value = tiles.get(Number(target)).source?.watchUrl ?? '';
  setStatus();
}

function editScreen(index) {
  chooseScreen(index);
  input.focus();
  input.select();
}

function disposePlayer(tile) {
  tile.disposePlayer?.();
  tile.disposePlayer = null;
}

function paintTile(tile, focusPrimary = false) {
  const { index, node, source } = tile;
  const number = String(index).padStart(3, '0');
  const title = el('h3', 'tile-title', `Screen ${number}`);
  const tag = el('span', 'platform', source?.platform ?? 'Unassigned');
  if (source) tag.dataset.platform = source.platform;
  const header = el('header', 'tile-head');
  header.append(title, tag);

  const panel = el('div', 'display');
  const controls = el('div', 'tile-controls');
  const loopStatus = el('span', 'loop-status', 'Loop unavailable');
  loopStatus.hidden = true;
  let primary;

  function configureFrame(frame) {
    frame.title = `${source.platform} video — Screen ${number}`;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.allow = "autoplay 'src'; encrypted-media; fullscreen; picture-in-picture";
    frame.loading = 'eager';
    frame.allowFullscreen = true;
  }

  function changePlayback(enabled) {
    tile.playerEnabled = enabled;
    renderPlayer(true);
    refreshWallStatus();
  }

  function renderPlayer(restoreFocus = false) {
    disposePlayer(tile);
    panel.replaceChildren();
    loopStatus.hidden = true;
    let frame;
    let next;
    if (source && tile.playerEnabled) {
      if (source.platform === 'Facebook') {
        tile.disposePlayer = mountFacebookPlayer(panel, source, configureFrame, () => {
          loopStatus.hidden = false;
        });
      } else {
        frame = document.createElement('iframe');
        configureFrame(frame);
        frame.src = source.embedUrl;
        panel.append(frame);
      }
      next = action('Stop', 'Stop player', index, () => changePlayback(false));
    } else {
      const marker = el('span', 'display-number', number);
      marker.setAttribute('aria-hidden', 'true');
      panel.append(marker, el('span', 'display-label', source ? 'Playback stopped' : 'No video assigned'));
      next = source
        ? action('Start', 'Start player', index, () => changePlayback(true))
        : action('Add link', 'Add link', index, () => editScreen(index));
    }
    if (primary) primary.replaceWith(next);
    else controls.prepend(next);
    primary = next;
    if (restoreFocus) (frame ?? primary).focus();
  }

  renderPlayer();
  if (source) {
    controls.append(action('Edit', 'Edit link', index, () => editScreen(index)));
    controls.append(action('Clear', 'Clear link', index, () => {
      tile.source = null;
      tile.playerEnabled = false;
      paintTile(tile, true);
      if (Number(select.value) === index) chooseScreen(index);
      refreshWallStatus();
      setStatus(`Cleared screen ${index}.`);
    }));
    const link = el('a', 'original', `Watch on ${source.platform} ↗`);
    link.href = source.watchUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    controls.append(loopStatus, link);
  }
  node.replaceChildren(header, panel, controls);
  if (focusPrimary) primary.focus();
}

function setSize(next) {
  if (next === size) return;
  if (next < size) {
    for (let index = next + 1; index <= size; index += 1) {
      const tile = tiles.get(index);
      disposePlayer(tile);
      tile.node.replaceChildren();
      tile.node.remove();
    }
  } else {
    const fragment = document.createDocumentFragment();
    for (let index = size + 1; index <= next; index += 1) {
      const tile = tiles.get(index) ?? { index, node: el('li', 'tile'), source: null, playerEnabled: false };
      tiles.set(index, tile);
      paintTile(tile);
      fragment.append(tile.node);
    }
    list.append(fragment);
  }
  const selected = select.value || ALL_SCREENS;
  size = next;
  const allOption = el('option', '', 'All screens');
  allOption.value = ALL_SCREENS;
  select.replaceChildren(allOption, ...Array.from({ length: size }, (_, offset) => {
    const option = el('option', '', `Screen ${String(offset + 1).padStart(3, '0')}`);
    option.value = offset + 1;
    return option;
  }));
  if (selected !== ALL_SCREENS && Number(selected) > size) {
    input.value = '';
    chooseScreen(ALL_SCREENS);
  } else {
    select.value = selected;
    setStatus();
  }
  for (const button of sizes.querySelectorAll('button')) button.setAttribute('aria-pressed', String(Number(button.dataset.size) === size));
  refreshWallStatus();
}

function changeWallPlayback(enabled, moveFocus = true) {
  for (const tile of tiles.values()) {
    if (!tile.source || tile.playerEnabled === enabled) continue;
    // Stop even remembered screens outside the current layout, so growing the wall won't restart them.
    if (enabled && tile.index > size) continue;
    tile.playerEnabled = enabled;
    if (tile.index <= size) paintTile(tile);
  }
  refreshWallStatus();
  if (moveFocus) (enabled ? stopAll : startAll).focus();
}

function selectMode(routed) {
  if (routed === embeddedWall.hidden) return;
  if (routed) changeWallPlayback(false, false);
  embeddedWall.hidden = routed;
  modeLabel.textContent = routed ? 'Per-screen route pilot' : 'YouTube / Facebook';
  modeIntro.textContent = routed ? 'One display for testing separate clip downloads. Start the configured screens together or test one at a time.' : embeddedIntro;
  document.getElementById('embedFooter').hidden = routed;
  document.getElementById('routedFooter').hidden = !routed;
  embedMode.setAttribute('aria-pressed', String(!routed));
  routedMode.setAttribute('aria-pressed', String(routed));
  routedView.show(routed);
}

embedMode.addEventListener('click', () => selectMode(false));
routedMode.addEventListener('click', () => selectMode(true));
startAll.addEventListener('click', () => changeWallPlayback(true));
stopAll.addEventListener('click', () => changeWallPlayback(false));
sizes.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-size]');
  if (button) setSize(Number(button.dataset.size));
});
select.addEventListener('change', () => chooseScreen(select.value));
input.addEventListener('input', () => setStatus());
form.addEventListener('submit', (event) => {
  event.preventDefault();
  let source;
  try {
    source = parseEmbedLink(input.value);
  } catch (error) {
    setStatus(error.message, true);
    input.focus();
    return;
  }
  const all = select.value === ALL_SCREENS;
  const target = Number(select.value);
  for (let index = 1; index <= size; index += 1) {
    if (!all && index !== target) continue;
    const tile = tiles.get(index);
    if (tile.source?.embedUrl === source.embedUrl && tile.playerEnabled) continue;
    tile.source = source;
    tile.playerEnabled = true;
    paintTile(tile);
  }
  input.value = source.watchUrl;
  refreshWallStatus();
  const summary = all ? `Assigned to all ${size} screens.` : `Assigned to screen ${target}.`;
  setStatus(`${summary} If a player doesn’t start automatically, press Play.`);
});

const initialLayout = sizes.querySelector('button[data-size][aria-pressed="true"]');
setSize(Number(initialLayout.dataset.size));
if (location.hash === '#routed') selectMode(true);
